// Ring Theory converter: PDF sheet music → MusicXML.
// Born-digital PDFs (exported from a notation program) are read right here in the Worker by the vector reader
// (../vector), in well under a second. Anything else (scans, or a chart the reader isn't sure about) goes to
// Audiveris, running in Cloudflare Containers.
//
//   POST /jobs              (signed in) body: the PDF       → { id, state, ... }
//   GET  /jobs/:id          (signed in) conversion progress
//   GET  /jobs/:id/result   (signed in) the .mxl file
//   GET  /health            no sign-in, never starts a container
//
// Only people signed in to Ring Theory (Supabase) can convert, each with a daily limit, and at most
// POOL containers ever run, so the bill stays bounded. Containers sleep after a few idle minutes.
import { DurableObject } from "cloudflare:workers";
import { readVectorPdf } from "../vector/index.js";

const PORT = 8080;
const POOL = 2;                         // container instances (each converts one chart at a time)
const INACTIVITY_TIMEOUT_MS = 3 * 60 * 1000;
const MAX_PDF_BYTES = 40 * 1024 * 1024;
const INSTANCE = "standard-2";          // 1 vCPU, 6 GiB: about 20 s a page, 1.7 GB peak for a scan

const CHECK_IN_MS = 60 * 1000;          // while a chart is converting, look in this often (well under the timeout)
const KEEP_RESULTS_MS = 24 * 60 * 60 * 1000;
const MAX_SAVED_RESULT_BYTES = 1.9 * 1024 * 1024;

// Vector reader: only for PDFs small enough to parse in a Worker's memory (exported charts are rarely over 1 MB),
// and only when the result looks right: four parts, and nearly every bar adds up. Otherwise Audiveris has a go.
const VECTOR_MAX_BYTES = 15 * 1024 * 1024;
const VECTOR_MAX_BAD_BARS = 0.1;        // share of the bars (of all four parts) whose notes don't add up

// Lifetime: the container sleeps INACTIVITY_TIMEOUT_MS after this Durable Object was last active. Requests and
// alarms count; nothing else may hold the object open (a pending ctx.container.monitor() would, for up to
// 15 minutes, keeping a 6 GiB machine up long after the work is done). So:
// - While a chart is queued or converting, an alarm checks in every minute. That keeps the container awake even
//   when the singer's phone is locked and the app stops asking for progress.
// - Each check-in copies finished jobs (status and .mxl) into this object's storage, so the result is still there
//   when the singer comes back after the container has gone to sleep. Saved jobs are kept for a day.
// - Once nothing is left to do, the alarm stops and the container sleeps a few minutes later.
export class Converter extends DurableObject {
	constructor(ctx, env) {
		super(ctx, env);
		const container = ctx.container;
		if (container?.running) {
			void ctx.blockConcurrencyWhile(() => container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS));
		}
	}

	async fetch(request) {
		const path = new URL(request.url).pathname;
		const m = /^\/jobs\/([A-Za-z0-9-]+)(\/result)?$/.exec(path);
		if (request.method === "GET" && m) {
			const saved = await this.ctx.storage.get(`job:${m[1]}`);
			if (saved && saved.owner === request.headers.get("X-Owner")) return this.savedResponse(m[1], saved, !!m[2]);
		}
		// Only an upload starts the container. A status check on a sleeping one with nothing saved: the job is gone.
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
		const res = await this.ctx.container.getTcpPort(PORT).fetch(forwarded);
		if (request.method === "POST" && res.status === 202 && !(await this.ctx.storage.getAlarm())) {
			await this.ctx.storage.setAlarm(Date.now() + CHECK_IN_MS);
		}
		return res;
	}

	// A chart the Worker read itself: kept like a finished Audiveris job, so the app fetches it the same way.
	async saveResult(id, owner, view, data) {
		await this.ctx.storage.put(`result:${id}`, data);
		await this.ctx.storage.put(`job:${id}`, { owner, view, at: Date.now() });
		if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + KEEP_RESULTS_MS + 60 * 1000);
	}

	async savedResponse(id, saved, wantResult) {
		if (!wantResult) return new Response(JSON.stringify(saved.view), { headers: { "Content-Type": "application/json" } });
		const data = saved.view.state === "done" ? await this.ctx.storage.get(`result:${id}`) : null;
		if (!data) return new Response(JSON.stringify({ error: "not ready" }), { status: 409, headers: { "Content-Type": "application/json" } });
		return new Response(data, { headers: { "Content-Type": "application/vnd.recordare.musicxml" } });
	}

	async alarm() {
		const container = this.ctx.container;
		let busy = 0;
		if (container.running) {
			try {
				const port = container.getTcpPort(PORT);
				const list = await (await port.fetch("http://container/finished")).json();
				busy = list.busy || 0;
				for (const job of list.jobs || []) {
					if (await this.ctx.storage.get(`job:${job.id}`)) continue;
					const { owner, ...view } = job;
					if (view.state === "done") {
						const res = await port.fetch(`http://container/jobs/${job.id}/result`, { headers: { "X-Owner": owner } });
						if (!res.ok) continue;
						const data = await res.arrayBuffer();
						if (data.byteLength > MAX_SAVED_RESULT_BYTES) continue; // storage values are capped at 2 MB
						await this.ctx.storage.put(`result:${job.id}`, data);
					}
					await this.ctx.storage.put(`job:${job.id}`, { owner, view, at: Date.now() });
				}
				await this.ctx.storage.delete("check-in-failures");
			} catch (error) {
				// Try again next minute rather than letting a working container sleep, but not forever.
				const failures = ((await this.ctx.storage.get("check-in-failures")) || 0) + 1;
				await this.ctx.storage.put("check-in-failures", failures);
				console.error(`Converter check-in failed (${failures}):`, error);
				busy = failures < 5 ? 1 : 0;
			}
		}
		const old = [...(await this.ctx.storage.list({ prefix: "job:" }))].filter(([, v]) => Date.now() - v.at > KEEP_RESULTS_MS);
		if (old.length) await this.ctx.storage.delete(old.flatMap(([k]) => [k, "result:" + k.slice(4)]));
		if (busy > 0 && container.running) await this.ctx.storage.setAlarm(Date.now() + CHECK_IN_MS);
		else {
			// come back to clear out the saved results that are left, once the oldest is a day old
			const left = [...(await this.ctx.storage.list({ prefix: "job:" })).values()];
			if (left.length) await this.ctx.storage.setAlarm(Math.min(...left.map((v) => v.at)) + KEEP_RESULTS_MS + 60 * 1000);
		}
	}

	async startAndWaitForPort() {
		const container = this.ctx.container;
		if (!container.running) {
			container.start({ image: container.images.base, instance: INSTANCE, enableInternet: false });
		}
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

// Read the chart in the Worker if it's a born-digital PDF. Returns the MusicXML and the reader's notes, or null.
async function readHere(body) {
	if (body.byteLength > VECTOR_MAX_BYTES) return null;
	const t0 = Date.now();
	try {
		const r = await readVectorPdf(new Uint8Array(body));
		if (!r.ok) return null;
		const parts = r.issues.some((i) => /voices in a system/.test(i));
		const bad = r.issues.filter((i) => /add up/.test(i)).length / Math.max(1, r.bars * 4);
		const data = new TextEncoder().encode(r.xml);
		const good = !parts && bad <= VECTOR_MAX_BAD_BARS && data.byteLength <= MAX_SAVED_RESULT_BYTES;
		console.log(`Vector reader: ${r.bars} bars, ${r.notes} notes, ${Math.round(bad * 100)}% bars off, ${Date.now() - t0} ms: ${good ? "used" : "passed to Audiveris"}`);
		return good ? { data, issues: r.issues, bars: r.bars } : null;
	} catch (error) {
		console.error("Vector reader failed, passing to Audiveris:", error);
		return null;
	}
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
				const body = await request.arrayBuffer();
				if (body.byteLength > MAX_PDF_BYTES) return json({ error: "The PDF must be under 40 MB." }, 413, cors);
				const slot = Math.floor(Math.random() * POOL), id = `s${slot}-${crypto.randomUUID()}`;
				// born-digital: done here and now, without a container (and without using up the daily limit)
				const here = await readHere(body);
				if (here) {
					const view = { id, state: "done", page: 0, pages: 0, step: "", progress: 1, queue: 0, error: null, kind: null, engine: "vector", bars: here.bars, warnings: here.issues.slice(0, 20) };
					await env.CONVERTER.getByName(`slot-${slot}`).saveResult(id, user.id, view, here.data);
					return json(view, 200, cors);
				}
				const quota = await env.QUOTA.getByName("global").take(user.id, +env.DAILY_LIMIT || 15);
				if (!quota.ok) return json({ error: `You’ve converted ${quota.limit} charts today. Try again tomorrow.` }, 429, cors);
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
