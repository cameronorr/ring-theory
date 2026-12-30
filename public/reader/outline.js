/* PDFs whose letters and music symbols were turned into plain drawings ("outlined"): sheet music shops and PDF tools do
   that, so the file has no fonts left at all. Every symbol is still there as an exact shape. This sorts the shapes into
   words (matched against small pictures of the letters in common fonts) and music symbols, so the rest of the reader
   gets the same glyphs and words it would have had from fonts. */
import { LETTERS } from './letters.js';

const W = 10, H = 12;
const ITALIC = new Set([1, 3, 6, 8]); // which faces in letters.js are slanted
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const med = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
/* a little blur, so a stroke that lands one cell over still counts as nearly the same */
function soft(p) {
	const o = new Float32Array(W * H);
	for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
		let v = 0, n = 0;
		for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const k = (i ? 1 : 2) * (j ? 1 : 2); n += k; if (r + i >= 0 && r + i < H && c + j >= 0 && c + j < W) v += k * p[(r + i) * W + c + j]; }
		o[r * W + c] = v / n;
	}
	return o;
}
let FACES = null;
const faces = () => FACES || (FACES = LETTERS.map((f, fi) => f.map(([ch, l, b, r, t, adv, bits]) => {
	const pic = new Float32Array(W * H);
	for (let i = 0; i < bits.length; i++) { const v = B64.indexOf(bits[i]); pic[2 * i] = (v >> 3) / 7; pic[2 * i + 1] = (v & 7) / 7; }
	return { ch, fi, l: l / 1000, b: b / 1000, r: r / 1000, t: t / 1000, adv: adv / 1000, pic: soft(pic), asp: Math.log((r - l) / (t - b)) };
})).flat());

/* The shape squeezed into a 10 x 12 grid: how much ink each cell holds. polys: closed point lists, y down. */
function picture(polys, [x0, y0, x1, y1]) {
	const pic = new Float32Array(W * H), sub = 4, cw = (x1 - x0) / W, chh = (y1 - y0) / H;
	for (let r = 0; r < H * sub; r++) {
		const y = y0 + (r + 0.5) / sub * chh, xs = [];
		for (const p of polys) for (let k = 0; k < p.length; k++) {
			const a = p[k], b = p[(k + 1) % p.length];
			if ((a[1] <= y) !== (b[1] <= y)) xs.push([a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]), b[1] > a[1] ? 1 : -1]);
		}
		xs.sort((a, b) => a[0] - b[0]);
		let w = 0;
		for (let i = 0; i + 1 < xs.length; i++) {
			w += xs[i][1];
			if (!w) continue;
			const a = (xs[i][0] - x0) / cw, b = (xs[i + 1][0] - x0) / cw;
			for (let c = Math.max(0, Math.floor(a)); c < Math.min(W, Math.ceil(b)); c++) pic[(r / sub | 0) * W + c] += Math.max(0, Math.min(b, c + 1) - Math.max(a, c)) / sub;
		}
	}
	return pic;
}

// closed outlines in each letter (counters; the dot of an i): an e with its eye isn't a c
const PARTS = { 2: 'ADOPQRabdegopq0469ij:;!?=“”', 3: 'B8&g©' };
const partsOf = ch => [2, 3].filter(n => PARTS[n].includes(ch)).concat(PARTS[2].includes(ch) || (PARTS[3].includes(ch)) ? [] : [1]);
/* Which letters a shape could be. */
function lettersLike(s) {
	const w = s.x1 - s.x0, h = s.y1 - s.y0, asp = Math.log(w / h), out = [], pic = soft(s.pic);
	for (const f of faces()) {
		const da = Math.abs(asp - f.asp);
		if (da > 0.35) continue;
		let d = 0;
		for (let i = 0; i < W * H; i++) d += Math.abs(pic[i] - f.pic[i]);
		d = d / (W * H) + 0.25 * da + (partsOf(f.ch).includes(s.polys.length) ? 0 : 0.09);
		if (d < 0.17) out.push({ f, d });
	}
	return out.sort((a, b) => a.d - b.d).slice(0, 40).map(({ f, d }) => {
		const em = Math.max(w, h) === h || f.t - f.b > 0.4 ? h / (f.t - f.b) : w / (f.r - f.l);
		return { ch: f.ch, fi: f.fi, f, d, em };
	});
}

/* pages: from extractPdf, with .shapes. spOf(page): the page's staff space. Fills in glyphs, words and curves. */
export function readOutlines(pages, spOf, toWords) {
	const known = new Map(), kinds = [];
	for (const p of pages) for (const s of p.shapes) {
		s.pic = picture(s.polys, [s.x0, s.y0, s.x1, s.y1]);
		const key = [...s.pic].map(v => Math.round(v * 3)).join('') + (Math.round(4 * (s.x1 - s.x0))) + '|' + Math.round(4 * (s.y1 - s.y0));
		s.key = key;
		if (!known.has(key)) known.set(key, s.y1 - s.y0 < 40 && s.x1 - s.x0 < 40 ? lettersLike(s) : []);
		s.like = known.get(key);
	}
	// the type styles in the document: a face at a size that explains many different letters
	// (only shapes with a neighbour at their side vote: letters come in words, notes don't)
	const all = pages.flatMap(p => {
		const by = p.shapes.filter(s => s.like.length).sort((a, b) => a.x0 - b.x0), h = s => s.y1 - s.y0, set = new Set();
		by.forEach((s, i) => { for (let j = i + 1; j < by.length && by[j].x0 - s.x0 < 30; j++) { const t = by[j], g = t.x0 - s.x1, m = Math.max(h(s), h(t)); if (g > -0.2 * m && g < 0.25 * m && Math.abs(t.y1 - s.y1) < 0.4 * m && Math.min(s.y1, t.y1) - Math.max(s.y0, t.y0) > 0.3 * Math.min(h(s), h(t))) { set.add(s); set.add(t); } } });
		return [...set];
	}), styles = [], left = new Set(all);
	// (coordinates in these files are rounded, which matters more the smaller the letter)
	const near = (c, st, s) => Math.abs(c.em / st.em - 1) < 0.05 + 0.25 / Math.max(2, s.y1 - s.y0);
	for (let round = 0; round < 14; round++) {
		const votes = new Map();
		for (const s of left) {
			const seen = new Set();
			for (const c of s.like) {
				if (c.d > 0.1 || c.d > s.like[0].d + 0.02 || /[.,'’:;]/.test(c.ch)) continue;
				for (const k of [Math.floor(c.em * 3) / 3, Math.floor(c.em * 3) / 3 + 1 / 3]) {
					const id = c.fi + '|' + k.toFixed(2);
					if (seen.has(id)) continue;
					seen.add(id);
					const v = votes.get(id) || { fi: c.fi, k, by: new Map(), ems: [] };
					v.by.set(c.ch, (v.by.get(c.ch) || 0) + Math.max(0, 1 - c.d / 0.11) ** 2); v.ems.push(c.em); votes.set(id, v);
				}
			}
		}
		let best = null, bs = 0;
		for (const v of votes.values()) { let sc = 0; if (v.by.size < 3) continue; for (const n of v.by.values()) sc += Math.sqrt(Math.min(n, 40)); if (sc > bs) { bs = sc; best = v; } }
		if (!best || bs < 1.5) break;
		const st = { fi: best.fi, em: med(best.ems), n: 0 };
		styles.push(st);
		for (const s of [...left]) if (s.like.some(c => c.fi === st.fi && near(c, st, s) && c.d < 0.1)) { st.n++; left.delete(s); }
	}
	for (const p of pages) {
		const sp = spOf(p) || 5, taken = new Set(), chars = [];
		// a lone o in a line of words (mel - o - dy) could be a hollow note: a note has a stem or sits on the staff
		const ups = p.segs.filter(g => Math.abs(g.x1 - g.x2) < 0.15 * sp && Math.abs(g.y1 - g.y2) > 1.5 * sp), rules = p.segs.filter(g => Math.abs(g.y1 - g.y2) < 0.1 * sp && Math.abs(g.x1 - g.x2) > 20 * sp);
		const clear = s => !ups.some(g => (Math.abs(g.x1 - s.x0) < 0.35 * sp || Math.abs(g.x1 - s.x1) < 0.35 * sp) && Math.min(g.y1, g.y2) < s.y1 + 0.3 * sp && Math.max(g.y1, g.y2) > s.y0 - 0.3 * sp)
			&& !rules.some(g => g.y1 > s.y0 - sp && g.y1 < s.y1 + sp && s.x0 > Math.min(g.x1, g.x2) && s.x1 < Math.max(g.x1, g.x2));
		// letters of one style on one line, next to each other, are a word. A line of 11 pt words also looks a bit like a
		// line of 10 pt words: the readings that explain the most letters best go first
		const all = [];
		for (const st of styles) {
			const cand = [];
			for (const s of p.shapes) {
				if (taken.has(s)) continue;
				const fit = s.like.filter(c => c.fi === st.fi && (c.d < s.like[0].d + 0.05 || /[.,'’:;]/.test(c.ch)) && (near(c, st, s) || (/[.,'’:;\-]/.test(c.ch) && Math.abs(c.em / st.em - 1) < 0.25) || (/[ij]/.test(c.ch) && Math.abs(c.em / st.em - 1) < 0.13)));
				if (!fit.length) continue;
				cand.push({ s, fit: fit.map(c => ({ ...c, d: c.d + (/[ij]/.test(c.ch) ? 0.1 : 0.3) * Math.abs(c.em / st.em - 1), base: s.y1 + c.f.b * st.em, x: s.x0 - c.f.l * st.em, xe: s.x0 + (c.f.adv - c.f.l) * st.em })) });
			}
			// lines: baselines that letters agree on
			const bases = [];
			for (const c of cand) for (const f of c.fit) if (!/[.,'’:;\-“”]/.test(f.ch)) bases.push([f.base, c, 1 - 5 * f.d]);
			bases.sort((a, b) => a[0] - b[0]);
			const lines = [];
			const used = new Set();
			for (;;) {
				let bi = -1, bv = 0;
				for (let i = 0; i < bases.length; i++) {
					if (used.has(bases[i][1])) continue;
					let v = 0; const seen = new Set();
					for (let j = i; j < bases.length && bases[j][0] - bases[i][0] < 0.05 * st.em; j++) if (!used.has(bases[j][1]) && !seen.has(bases[j][1])) { seen.add(bases[j][1]); v += Math.max(0.1, bases[j][2]); }
					if (v > bv) { bv = v; bi = i; }
				}
				if (bi < 0) break;
				const lo = bases[bi][0], y = lo + 0.025 * st.em, on = [];
				for (const c of cand) {
					if (used.has(c.s)) continue;
					const fs = c.fit.filter(f => Math.abs(f.base - y) < 0.05 * st.em).sort((a, b) => a.d - b.d);
					// (an upright stroke could be a 1, an I or an l: a letter for now, tidy() looks at the word)
					const f = fs[0] && fs[0].ch === '1' && fs.find(f => /[Il]/.test(f.ch) && f.d < fs[0].d + 0.05) || fs[0];
					if (f) on.push({ s: c.s, ...f });
				}
				for (let j = bi; j < bases.length && bases[j][0] - lo < 0.05 * st.em; j++) used.add(bases[j][1]);
				on.sort((a, b) => a.x - b.x);
				lines.push({ st, y, on, fit: on.reduce((a, c) => a + Math.max(0, 1 - 8 * c.d), 0) });
			}
			all.push(...lines);
		}
		all.sort((a, b) => b.fit - a.fit);
		{
			for (const { st, y, on } of all) {
				const free = on.filter(c => !taken.has(c.s));
				const touch = (a, b) => b.x - a.xe > -0.12 * st.em && b.x - a.xe < 0.12 * st.em;
				free.forEach((c, i) => { c.word = (i > 0 && touch(free[i - 1], c)) || (i + 1 < free.length && touch(c, free[i + 1]))
					|| chars.some(o => Math.abs(o.y - y) < 0.08 * st.em && Math.abs(o.size / st.em - 1) < 0.15 && ((d => d > -0.12 * st.em && d < 0.14 * st.em)(o.x < c.x ? c.x - o.x - o.adv : o.x - c.xe))); });
				const solid = free.filter(c => c.word).length;
				for (const c of free) {
					const weak = /[.,'’:;]/.test(c.ch), digit = /\d/.test(c.ch) && c.s.y1 - c.s.y0 < 1.75 * sp;
					// on its own, a shape counts as a letter only on a line that has words, or as a number; round letters look like noteheads
					if (c.word || (solid > 3 && c.d < 0.14 && /[oO]/.test(c.ch) && clear(c.s)) || (!weak && ((solid >= 2 && c.d < (solid > 3 ? 0.14 : 0.1) && !(c.s.x1 - c.s.x0 < 0.95 * sp ? /[oO0]/ : /[oO0cCeQDU]/).test(c.ch)) || (digit && c.d < 0.13)))) {
						taken.add(c.s); chars.push({ ch: c.ch, x: c.x, y, size: st.em, adv: c.f.adv * st.em, run: 0, tj: false, it: ITALIC.has(st.fi) });
					}
				}
			}
		}
		// commas, full stops and apostrophes the pictures missed: small marks tight against a letter
		for (const s of p.shapes) {
			const w = s.x1 - s.x0, h = s.y1 - s.y0;
			if (taken.has(s) || h > 0.8 * sp || w > 0.7 * sp || h < 0.12 * sp) continue;
			const l = chars.find(c => /[a-z]/i.test(c.ch) && h < 0.35 * c.size && s.x0 - c.x - c.adv > -0.1 * c.size && s.x0 - c.x - c.adv < 0.12 * c.size && s.y1 > c.y - 0.75 * c.size && s.y0 < c.y + 0.02 * c.size);
			if (!l) continue;
			const ch = s.y1 < l.y - 0.3 * l.size ? "'" : s.y1 > l.y + 0.06 * l.size && s.y0 > l.y - 0.2 * l.size ? ',' : s.y1 > l.y - 0.1 * l.size && s.y0 > l.y - 0.2 * l.size ? '.' : '';
			if (ch) { taken.add(s); chars.push({ ch, x: l.x + l.adv, y: l.y, size: l.size, adv: (ch === "'" ? 0.333 : 0.25) * l.size, run: 0, tj: false, it: l.it }); }
		}
		// the small 3 over a triplet is often the only thing set in its style
		for (const s of p.shapes) {
			if (taken.has(s)) continue;
			const bar = s.like[0] && s.like[0].d < 0.09 && /[Il1]/.test(s.like[0].ch), h = s.y1 - s.y0; // (a bar number 1 can pass for an I)
			const c = bar ? { ...s.like[0], ch: '1' } : s.like.find(c => /\d/.test(c.ch));
			if (!c || c.d > (c.ch === '3' && c === s.like[0] ? 0.155 : 0.13) || h > 1.75 * sp || h < 0.8 * sp) continue;
			taken.add(s); chars.push({ ch: c.ch, x: s.x0 - c.f.l * c.em, y: s.y1 + c.f.b * c.em, size: c.em, adv: c.f.adv * c.em, run: 0, tj: false });
		}
		// words: letters whose advance reaches the next one belong together
		chars.sort((a, b) => a.y - b.y);
		let ln = 0, ly = -1e9;
		for (const c of chars) { if (c.y - ly > 0.12 * c.size) { ln++; ly = c.y; } c.ln = ln; c.y = ly; }
		chars.sort((a, b) => a.ln - b.ln || a.x - b.x);
		let run = 0;
		chars.forEach((c, i) => { const l = chars[i - 1]; if (!l || l.ln !== c.ln || Math.abs(c.x - l.x - l.adv) > 0.07 * c.size) run++; c.run = run; });
		tidy(chars);
		// an equals sign (in a tempo mark) is two short level strokes
		const dash = p.segs.filter(g => g.t < 0.2 * sp && Math.abs(g.y1 - g.y2) < 0.05 * sp && Math.abs(g.x2 - g.x1) > 0.5 * sp && Math.abs(g.x2 - g.x1) < 1.6 * sp);
		for (const a of dash) for (const b of dash) if (b.y1 - a.y1 > 0.15 * sp && b.y1 - a.y1 < 0.7 * sp && Math.abs(a.x1 - b.x1) < 0.1 * sp && Math.abs(a.x2 - b.x2) < 0.1 * sp) {
			const x = Math.min(a.x1, a.x2), n = chars.filter(c => /\d/.test(c.ch) && c.x > x && c.x < x + 4 * sp && c.y - b.y1 > 0 && c.y - b.y1 < c.size).sort((c, d) => c.x - d.x)[0];
			if (n) p.words.push({ text: '=', x0: x, x1: Math.max(a.x1, a.x2), y: n.y, size: n.size, parts: [{ text: '=', x0: x, x1: Math.max(a.x1, a.x2) }], tj: false });
		}
		p.words = p.words.concat(toWords(chars));
		// what's left is music
		const keep = [];
		for (const s of p.shapes) {
			if (taken.has(s)) continue;
			const w = (s.x1 - s.x0) / sp, h = (s.y1 - s.y0) / sp;
			if ((w > 2.4 * h && w > 1.3 && !(h > 0.85 && w < 3.4)) || w > 6 || h > 9 || (s.polys.length === 1 && w > 1.55 && w > 1.3 * h && h < 1.5)) { if (s.pts) keep.push({ pts: s.pts, x0: s.x0, x1: s.x1, y0: s.y0, y1: s.y1, fill: true }); continue; }
			// the same symbol comes out a hair different each time (coordinates are rounded): give all its copies one name
			let kind = kinds.find(k => Math.abs(k.w - w) < 0.09 && Math.abs(k.h - h) < 0.09 && k.s.contours === s.s.contours && s.pic.reduce((a, v, i) => a + Math.abs(v - k.pic[i]), 0) < 0.09 * W * H);
			if (!kind) kinds.push(kind = { w, h, s: s.s, pic: s.pic, id: 'k' + kinds.length });
			p.glyphs.push({ key: s.key, kind: kind.id, font: 'outlined', x0: s.x0, x1: s.x1, y0: s.y0, y1: s.y1, ox: s.x0, oy: originY(s, w, h, sp), s: s.s });
		}
		p.curves = p.curves.filter(c => !c.shape).concat(keep);
		// whole and half rests are plain boxes (a short beam is one too, but sits on a stem)
		p.segs = p.segs.filter(g => {
			if (!g.box) return true;
			const w = (g.box[2] - g.box[0]) / sp, h = (g.box[3] - g.box[1]) / sp;
			if (w < 0.9 || w > 1.9 || h < 0.35 || h > 0.75) return true;
			if (p.segs.some(v => Math.abs(v.x1 - v.x2) < 0.1 * sp && Math.abs(v.y2 - v.y1) > 1.5 * sp && v.x1 > g.box[0] - 0.2 * sp && v.x1 < g.box[2] + 0.2 * sp && Math.min(v.y1, v.y2) < g.box[3] + 0.2 * sp && Math.max(v.y1, v.y2) > g.box[1] - 0.2 * sp)) return true;
			p.glyphs.push({ key: 'box', font: 'outlined', x0: g.box[0], x1: g.box[2], y0: g.box[1], y1: g.box[3], ox: g.box[0], oy: g.box[1], s: { box: [0, 0, w, h], contours: 1, rTop: 1, rMid: 1, rLow: 1 } });
			return false;
		});
		p.outlined = true;
	}
	return styles;
}

/* I, l and 1 (and O and 0) can look alike: the letters around them decide. */
function tidy(chars) {
	const words = [];
	for (const c of chars) { const w = words.at(-1); if (w && w[0].run === c.run) w.push(c); else words.push([c]); }
	const isText = w => /[a-hj-km-z]/i.test(w.map(c => c.ch).join('').replace(/I/g, ''));
	for (const w of words) {
		const t = w.map(c => c.ch).join(''), nums = (t.match(/[02-9]/g) || []).length, low = (t.match(/[a-hj-km-z]/g) || []).length;
		// bar numbers: nothing but upright strokes, and no words on the line
		if (/^[Il1]+$/.test(t) && !words.some(o => Math.abs(o[0].y - w[0].y) < 0.3 * w[0].size && isText(o))) { w.forEach(c => { c.ch = '1'; }); continue; }
		w.forEach((c, i) => {
			if (nums && !low && /[Il]/.test(c.ch)) c.ch = '1';
			else if (nums && !low && /[Oo]/.test(c.ch)) c.ch = '0';
			else if (low && i > 0 && /[I1]/.test(c.ch)) c.ch = 'l';
			else if (/[l1]/.test(c.ch) && (w.length === 1 ? true : i === 0 && /['’]/.test(w[1].ch))) c.ch = 'I';
			else if (/[1l]/.test(c.ch) && i === 0 && /^[1l](n|t|f|s)$/.test(t)) c.ch = 'I';
			if (c.ch === '’') c.ch = "'";
		});
	}
}

/* Where a symbol sits on the staff. A font would say; from the drawing alone it's the middle, except for a flat (its bowl
   is at the bottom) and a bass clef (its line is near the top). */
function originY(s, w, h, sp) {
	const mid = (s.y0 + s.y1) / 2;
	if (h >= 2.6 && h < 4.8 && w >= 2 && w < 3.8) return s.y0 + sp;
	if (h >= 1.8 && h < 3.4 && w >= 0.55 && w <= 1.3) {
		// a flat: one upright at the left, ink at the bottom left; a natural's foot is at the right
		const col = (r, c0, c1) => { let v = 0; for (let c = c0; c < c1; c++) v += s.pic[r * W + c]; return v; };
		const topL = col(1, 0, 4), topR = col(1, 6, 10), lowL = col(H - 2, 0, 5), lowR = col(H - 2, 7, 10);
		const bowl = col(H - 5, 6, 10), waist = col(3, 5, 10);
		if (topL > 0.5 && topR < 0.3 && lowL > 0.8 && lowR < 0.6 && bowl > 0.8 && waist < 0.3) return s.y1 - 0.62 * sp;
	}
	return mid;
}
