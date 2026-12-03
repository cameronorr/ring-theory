// Ring Theory converter: PDF sheet music → MusicXML with Audiveris, running in Cloudflare Containers.
//
//   POST /jobs              (signed in) body: the PDF       → { id, state, ... }
//   GET  /jobs/:id          (signed in) conversion progress
//   GET  /jobs/:id/result   (signed in) the .mxl file
//   GET  /health            no sign-in, never starts a container
//
// Only people signed in to Ring Theory (Supabase) can convert, each with a daily limit, and at most
// POOL containers ever run, so the bill stays bounded. Containers sleep after a few idle minutes.
import { DurableObject } from "cloudflare:workers";

const PORT = 8080;
const POOL = 2;                         // container instances (each converts one chart at a time)
const INACTIVITY_TIMEOUT_MS = 3 * 60 * 1000;
const MAX_PDF_BYTES = 40 * 1024 * 1024;
const INSTANCE = "standard-2";          // 1 vCPU, 6 GiB: about 20 s per page

export class Converter extends DurableObject {
	constructor(ctx, env) {
		super(ctx, env);
		const container = ctx.container;
		if (container?.running) {
			void ctx.blockConcurrencyWhile(() => container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS));
			this.observeExit();
		}
	}

	async fetch(request) {
		// Only an upload starts the container. A status check on a sleeping one means its jobs are gone.
		if (request.method !== "POST" && !this.ctx.container.running && !this.starting) {
			return new Response(JSON.stringify({ error: "unknown job" }), { status: 404, headers: { "Content-Type": "application/json" } });
		}
		this.starting ??= this.startAndWaitForPort().finally(() => {
			this.starting = undefined;
		});
		await this.starting;
		const url = new URL(request.url);
		url.protocol = "http:";
		url.host = "container";
		const forwarded = new Request(url, request);
		forwarded.headers.delete("host");
		return this.ctx.container.getTcpPort(PORT).fetch(forwarded);
	}

	async startAndWaitForPort() {
		const container = this.ctx.container;
		if (!container.running) {
			container.start({ image: container.images.base, instance: INSTANCE, enableInternet: false });
		}
		this.observeExit();
		await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);
		const port = container.getTcpPort(PORT);
		for (let attempt = 0; attempt < 150; attempt++) {
			try {
				const res = await port.fetch("http://container/health", { signal: AbortSignal.timeout(1000) });
				await res.body?.cancel();
				if (res.ok) return;
			} catch {
				// not listening yet
			}
			await scheduler.wait(200);
		}
		throw new Error("Converter did not start");
	}

	observeExit() {
		if (this.monitoring) return;
		this.monitoring = this.ctx.container
			.monitor()
			.then(() => console.log("Converter container exited"))
			.catch((error) => console.error("Converter container failed:", error))
			.finally(() => {
				this.monitoring = undefined;
			});
		this.ctx.waitUntil(this.monitoring);
	}
}

// Conversions per person per day (UTC), so one account can't run up the bill.
export class Quota extends DurableObject {
	async take(userId, limit) {
		const day = new Date().toISOString().slice(0, 10);
		const key = `${day}:${userId}`;
		const used = (await this.ctx.storage.get(key)) || 0;
		if (used >= limit) return { ok: false, used, limit };
		await this.ctx.storage.put(key, used + 1);
		if (Math.random() < 0.05) {
			const old = await this.ctx.storage.list({ end: day });
			if (old.size) await this.ctx.storage.delete([...old.keys()]);
		}
		return { ok: true, used: used + 1, limit };
	}
}

const tokenCache = new Map();
async function signedInUser(request, env) {
	const auth = request.headers.get("Authorization") || "";
	const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
	if (!token) return null;
	const hit = tokenCache.get(token);
	if (hit && hit.until > Date.now()) return hit.user;
	const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
		headers: { Authorization: `Bearer ${token}`, apikey: env.SUPABASE_KEY },
	});
	if (!res.ok) return null;
	const u = await res.json();
	if (!u || !u.id) return null;
	const user = { id: u.id, email: u.email || "" };
	if (tokenCache.size > 500) tokenCache.clear();
	tokenCache.set(token, { user, until: Date.now() + 5 * 60 * 1000 });
	return user;
}

function corsHeaders(request, env) {
	const origin = request.headers.get("Origin") || "";
	const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
	const ok = allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
	return ok
		? {
				"Access-Control-Allow-Origin": origin,
				"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
				"Access-Control-Allow-Headers": "Authorization, Content-Type, X-File-Name",
				"Access-Control-Max-Age": "86400",
				Vary: "Origin",
			}
		: { Vary: "Origin" };
}

function json(body, status, cors) {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors } });
}

function slotOf(id) {
	const m = /^s(\d+)-[0-9a-f-]{36}$/.exec(id);
	return m && +m[1] < POOL ? +m[1] : null;
}

async function toContainer(env, slot, path, init) {
	const stub = env.CONVERTER.getByName(`slot-${slot}`);
	return stub.fetch(new Request(`http://converter${path}`, init));
}

export default {
	async fetch(request, env) {
		const cors = corsHeaders(request, env);
		const url = new URL(request.url);
		if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
		if (url.pathname === "/health") return json({ ok: true }, 200, cors);
		try {
			const user = await signedInUser(request, env);
			if (!user) return json({ error: "Sign in to Ring Theory to convert sheet music." }, 401, cors);

			if (request.method === "POST" && url.pathname === "/jobs") {
				const len = +(request.headers.get("Content-Length") || 0);
				if (len > MAX_PDF_BYTES) return json({ error: "The PDF must be under 40 MB." }, 413, cors);
				const quota = await env.QUOTA.getByName("global").take(user.id, +env.DAILY_LIMIT || 15);
				if (!quota.ok) return json({ error: `You’ve converted ${quota.limit} charts today. Try again tomorrow.` }, 429, cors);
				const body = await request.arrayBuffer();
				if (body.byteLength > MAX_PDF_BYTES) return json({ error: "The PDF must be under 40 MB." }, 413, cors);
				const slot = Math.floor(Math.random() * POOL), id = `s${slot}-${crypto.randomUUID()}`;
				const res = await toContainer(env, slot, `/jobs/${id}`, {
					method: "POST",
					body,
					headers: { "Content-Type": "application/pdf", "X-Owner": user.id },
				});
				return new Response(res.body, { status: res.status, headers: { "Content-Type": "application/json", ...cors } });
			}

			const m = /^\/jobs\/([A-Za-z0-9-]+)(\/result)?$/.exec(url.pathname);
			if (request.method === "GET" && m) {
				const slot = slotOf(m[1]);
				if (slot == null) return json({ error: "unknown job" }, 404, cors);
				const res = await toContainer(env, slot, `/jobs/${m[1]}${m[2] || ""}`, { headers: { "X-Owner": user.id } });
				const headers = { "Content-Type": res.headers.get("Content-Type") || "application/json", ...cors };
				if (res.status === 404) return json({ error: "This conversion has expired. Start it again." }, 404, cors);
				return new Response(res.body, { status: res.status, headers });
			}
			return json({ error: "not found" }, 404, cors);
		} catch (error) {
			console.error("Converter request failed:", error);
			return json({ error: "The converter had a problem. Try again in a minute." }, 502, cors);
		}
	},
};
