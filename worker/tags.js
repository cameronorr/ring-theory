// Tag browser backed by the public barbershoptags.com API (https://www.barbershoptags.com/dbpage.php?pg=api).
//
//   GET /api/tags/search?q=&start=1&n=20&parts=4&sort=title|rating|downloaded|posted
//       → { available, start, count, tags: [{ id, title, arranger, parts, rating, sheet, notation, readable, url }] }
//   GET /api/tags/:id
//       → { tag, kind: 'musicxml' | 'mxl' | 'pdf', name, xml?, mxl? (base64), pdf? (base64), issues }
//
// Charts are fetched from barbershoptags.com on demand and only cached briefly; nothing is stored in this repo.
// The arrangements are the arrangers' work, so every answer carries the arranger and the tag's page on the site.
import { readVectorPdf } from '../converter/vector/index.js';

const API = 'https://www.barbershoptags.com/api.php';
const SITE = 'https://www.barbershoptags.com';
const CLIENT = 'RingTheory';
const UA = 'RingTheory/1.0 (tag browser)';
const SEARCH_TTL = 10 * 60;            // seconds
const TAG_TTL = 24 * 60 * 60;
const READER_V = 1;                   // bump to drop cached PDF readings after the vector reader changes
const MAX_FILE_BYTES = 12 * 1024 * 1024;
const FIELDS = 'id,Title,AltTitle,Version,Arranger,Parts,Type,Rating,RatingCount,Downloaded,SheetMusic,Notation';
const SORTS = { title: 'Title', rating: 'Rating', downloaded: 'Downloaded', posted: 'Posted' };
const XML_TYPES = ['musicxml', 'xml', 'mxl'];

/* ---- tiny XML reading: the API's <tag> blocks are flat, so regexes do ---- */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function decodeEntities(s) {
	return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
		if (e[0] === '#') {
			const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
			return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
		}
		return ENT[e.toLowerCase()] ?? m;
	});
}
function field(block, name) {
	const m = new RegExp(`<${name}(\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${name}>)`).exec(block);
	if (!m) return null;
	let text = m[2] ?? '';
	const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(text);
	text = cdata ? cdata[1] : decodeEntities(text);
	const type = /\btype="([^"]*)"/.exec(m[1] || '');
	return { text: text.trim(), type: type ? decodeEntities(type[1]).trim().toLowerCase() : '' };
}
const txt = (b, n) => (field(b, n) || { text: '' }).text;

export function tagUrl(id, title) {
	const slug = String(title || 'tag').replace(/[^\p{L}\p{N}'()]+/gu, '-').replace(/^-+|-+$/g, '') || 'tag';
	return `${SITE}/tag-${id}-${encodeURIComponent(slug).replace(/%27/g, "'").replace(/%28/g, '(').replace(/%29/g, ')')}`;
}

function fileOf(block, name) {
	const f = field(block, name);
	if (!f || !/^https?:\/\//i.test(f.text)) return null;
	return { type: f.type || (/\.([a-z0-9]{2,8})(?:$|\?)/i.exec(f.text) || [])[1]?.toLowerCase() || '', url: f.text };
}

/** What the app can do with a tag: read its MusicXML, read its PDF, or nothing (images, other formats). */
function readableOf(sheet, notation) {
	if (notation && XML_TYPES.includes(notation.type)) return 'musicxml';
	if (sheet && sheet.type === 'pdf') return 'pdf';
	return null;
}

export function parseTags(xml) {
	const root = /<tags\b([^>]*)>/.exec(xml);
	if (!root) {
		const e = new Error('The tag site answered with something that isn’t tag data.');
		e.status = 502;
		throw e;
	}
	const attr = n => +((new RegExp(`\\b${n}="(\\d+)"`).exec(root[1]) || [])[1] || 0);
	const tags = [];
	for (const m of xml.matchAll(/<tag\b[^>]*>([\s\S]*?)<\/tag>/g)) {
		const b = m[1], id = txt(b, 'id');
		if (!/^\d+$/.test(id)) continue;
		const sheet = fileOf(b, 'SheetMusic'), notation = fileOf(b, 'Notation');
		const title = txt(b, 'Title');
		const rating = parseFloat(txt(b, 'Rating'));
		tags.push({
			id: +id,
			title,
			altTitle: txt(b, 'AltTitle'),
			version: txt(b, 'Version'),
			arranger: txt(b, 'Arranger'),
			parts: +txt(b, 'Parts') || null,
			type: txt(b, 'Type'),
			rating: Number.isFinite(rating) ? Math.round(rating * 100) / 100 : null,
			ratingCount: +txt(b, 'RatingCount') || 0,
			downloaded: +txt(b, 'Downloaded') || 0,
			sheet,
			notation,
			readable: readableOf(sheet, notation),
			url: tagUrl(id, title),
		});
	}
	return { available: attr('available'), count: attr('count'), tags };
}

/* ---- caching: per-isolate memory first, then the Cache API (a no-op where Cloudflare doesn't offer it) ---- */
const mem = new Map();
const MEM_MAX = 200;
async function cached(key, ttl, make) {
	const hit = mem.get(key);
	if (hit && hit.until > Date.now()) return hit.value;
	const cache = typeof caches !== 'undefined' ? caches.default : null;
	const ckey = new Request(`https://ring-theory.cache/${encodeURIComponent(key)}`);
	if (cache) {
		try {
			const res = await cache.match(ckey);
			if (res) {
				const value = await res.json();
				remember(key, value, ttl);
				return value;
			}
		} catch { /* cache unavailable: fall through */ }
	}
	const value = await make();
	remember(key, value, ttl);
	if (cache) {
		try {
			await cache.put(ckey, new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${ttl}` } }));
		} catch { /* too large or unavailable */ }
	}
	return value;
}
function remember(key, value, ttl) {
	if (mem.size >= MEM_MAX) mem.delete(mem.keys().next().value);
	mem.set(key, { value, until: Date.now() + ttl * 1000 });
}

function failure(message, status) {
	const e = new Error(message);
	e.status = status;
	return e;
}

async function upstream(url, what) {
	let res;
	try {
		res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
	} catch {
		throw failure(`Couldn’t reach barbershoptags.com to get the ${what}. Try again in a minute.`, 502);
	}
	if (!res.ok) {
		await res.body?.cancel();
		throw failure(`barbershoptags.com answered with an error (${res.status}) for the ${what}.`, 502);
	}
	return res;
}
async function download(url, what) {
	const res = await upstream(url, what);
	const len = +res.headers.get('Content-Length') || 0;
	if (len > MAX_FILE_BYTES) {
		await res.body?.cancel();
		throw failure(`The ${what} is too large to load.`, 413);
	}
	const buf = new Uint8Array(await res.arrayBuffer());
	if (buf.byteLength > MAX_FILE_BYTES) throw failure(`The ${what} is too large to load.`, 413);
	return { buf, type: res.headers.get('Content-Type') || '', disposition: res.headers.get('Content-Disposition') || '' };
}

/* ---- search ---- */
export function searchParams(url) {
	const p = url.searchParams;
	const q = (p.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 100);
	const start = Math.max(1, Math.min(100000, parseInt(p.get('start'), 10) || 1));
	const n = Math.max(1, Math.min(40, parseInt(p.get('n'), 10) || 20));
	const parts = p.get('parts') === 'any' ? null : /^[1-9]$/.test(p.get('parts') || '') ? +p.get('parts') : 4;
	const sort = SORTS[p.get('sort')] ? p.get('sort') : 'downloaded';
	return { q, start, n, parts, sort };
}
export function searchUrl({ q, start, n, parts, sort }) {
	const u = new URL(API);
	if (q) u.searchParams.set('q', q);
	u.searchParams.set('start', String(start));
	u.searchParams.set('n', String(n));
	if (parts) u.searchParams.set('Parts', String(parts));
	u.searchParams.set('Sortby', SORTS[sort]);
	u.searchParams.set('fldlist', FIELDS);
	u.searchParams.set('client', CLIENT);
	return u.toString();
}
async function search(url) {
	const params = searchParams(url);
	const key = `search:${params.q.toLowerCase()}|${params.start}|${params.n}|${params.parts}|${params.sort}`;
	const data = await cached(key, SEARCH_TTL, async () => {
		const xml = await (await upstream(searchUrl(params), 'search results')).text();
		const r = parseTags(xml);
		// The upstream index is 1-based; keep the caller's start so the app can page on.
		return { available: r.available, start: params.start, count: r.tags.length, tags: r.tags };
	});
	return json(data, 200, SEARCH_TTL);
}

/* ---- one tag ---- */
const isZip = b => b[0] === 0x50 && b[1] === 0x4b;
const isPdf = b => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;
function looksLikeMusicXML(b) {
	const head = new TextDecoder().decode(b.subarray(0, 2000));
	return /<score-(partwise|timewise)\b|<!DOCTYPE\s+score-/i.test(head);
}
function b64(u8) {
	let s = '';
	for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
	return btoa(s);
}
function fileName(tag, ext) {
	return `${(tag.title || 'Tag ' + tag.id).replace(/[\\/:*?"<>|]+/g, ' ').trim()}.${ext}`;
}

async function loadTag(id, prefer) {
	const xml = await (await upstream(`${API}?id=${id}&fldlist=${FIELDS}&client=${CLIENT}`, 'tag')).text();
	const tag = parseTags(xml).tags.find(t => t.id === id);
	if (!tag) throw failure('That tag isn’t on barbershoptags.com any more.', 404);
	const meta = { id: tag.id, title: tag.title, version: tag.version, arranger: tag.arranger, parts: tag.parts, rating: tag.rating, url: tag.url };
	const notes = [];

	// 1. The arranger's own notation file, when it's MusicXML.
	if (prefer !== 'pdf' && tag.notation && XML_TYPES.includes(tag.notation.type)) {
		try {
			const { buf } = await download(tag.notation.url, 'MusicXML');
			if (isZip(buf)) return { tag: meta, kind: 'mxl', name: fileName(tag, 'mxl'), mxl: b64(buf), issues: [] };
			if (looksLikeMusicXML(buf)) return { tag: meta, kind: 'musicxml', name: fileName(tag, 'musicxml'), xml: new TextDecoder().decode(buf), issues: [] };
			notes.push('The tag’s notation file isn’t MusicXML, so the notes were read from its PDF instead.');
		} catch (e) {
			if (!tag.sheet || tag.sheet.type !== 'pdf') throw e;
			notes.push('The tag’s MusicXML couldn’t be downloaded, so the notes were read from its PDF instead.');
		}
	}

	// 2. A born-digital PDF, read by the vector reader.
	if (tag.sheet && tag.sheet.type === 'pdf') {
		const { buf } = await download(tag.sheet.url, 'sheet music');
		if (!isPdf(buf)) throw failure('The tag’s sheet music isn’t a PDF the app can read.', 422);
		let r;
		try {
			r = await readVectorPdf(buf.slice());
		} catch (e) {
			console.error(`vector reader failed on tag ${id}:`, e);
			throw failure('The notes couldn’t be read from this tag’s PDF.', 422);
		}
		if (!r.ok) {
			throw failure(r.reason === 'no-vector-music'
				? 'This tag’s PDF is a scan (a picture of the page), so the notes can’t be read from it. Try another tag.'
				: 'No notes could be read from this tag’s PDF. Try another tag.', 422);
		}
		return { tag: meta, kind: 'pdf', name: fileName(tag, 'musicxml'), xml: r.xml, pdf: b64(buf), pdfName: fileName(tag, 'pdf'), issues: [...notes, ...r.issues] };
	}

	if (tag.sheet) throw failure(`This tag’s sheet music is ${/^(png|jpe?g|gif)$/.test(tag.sheet.type) ? 'an image' : `a .${tag.sheet.type} file`}, so the notes can’t be read from it. Try another tag.`, 422);
	throw failure('This tag has no sheet music to read.', 404);
}

async function oneTag(id, url) {
	const prefer = url.searchParams.get('from') === 'pdf' ? 'pdf' : '';
	const data = await cached(`tag:${id}:${prefer}:${READER_V}`, TAG_TTL, () => loadTag(id, prefer));
	return json(data, 200, TAG_TTL);
}

function json(body, status, maxAge) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			'Content-Type': 'application/json; charset=utf-8',
			'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
		},
	});
}

/** Answers /api/tags/* requests, or returns null for any other path. */
export async function handleTags(request) {
	const url = new URL(request.url);
	if (!url.pathname.startsWith('/api/tags')) return null;
	if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Method not allowed' }, 405);
	try {
		if (url.pathname === '/api/tags/search') return await search(url);
		const m = /^\/api\/tags\/(\d{1,7})$/.exec(url.pathname);
		if (m) return await oneTag(+m[1], url);
		return json({ error: 'Not found' }, 404);
	} catch (e) {
		if (!e.status) console.error(e);
		return json({ error: e.status ? e.message : 'Something went wrong on Ring Theory’s side. Try again.' }, e.status || 500);
	}
}
