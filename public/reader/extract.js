/* Vector PDF → drawing primitives, using pdf.js (passed in: the app loads it from a CDN, the tests from npm).
   Every page becomes { w, h, glyphs, segs, curves, words } in points, y pointing down:
   - glyphs: music-font characters with their outline box, origin and a few shape measurements
   - segs:   straight strokes and thin filled boxes, as centre lines with a thickness (staff lines, stems, beams…)
   - curves: paths with curves that aren't thin boxes (ties, slurs, brackets)
   - words:  text from ordinary fonts (lyrics, title, credits)
   No rendering and no image recognition: the PDF already says where every symbol is. */
// Fonts that hold music symbols. Subset fonts often lose their Unicode map, so a font is also
// treated as music when its glyphs map to nothing or to the private-use area (where SMuFL lives).
// handwritten-style *letter* fonts that come with some music fonts (lyrics, tuplet numbers). They often have no
// Unicode mapping, so pdf.js gives private-use codes; the original character codes are plain ASCII.
const TEXT_FONT = /(broadwaycopyist|jazz|helsinki)\s*text|engravertext/i;
const MUSIC_FONT = /maestro|opus|petrucci|jazz|bravura|leland|emmentaler|mscore|feta|sonata|engraver|november|broadway|helsinki|kousaku|golden|reprise|tamburo|toccata|finale|musescore|sebastian|norfolk|ekmelos|musisync|music/i;

const mul = (A, B) => [A[0] * B[0] + A[1] * B[2], A[0] * B[1] + A[1] * B[3], A[2] * B[0] + A[3] * B[2], A[2] * B[1] + A[3] * B[3], A[4] * B[0] + A[5] * B[2] + B[4], A[4] * B[1] + A[5] * B[3] + B[5]];
const app = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const m6 = a => [a[0], a[1], a[2], a[3], a[4], a[5]];

// maxPages: read no further. A first page with no music symbols means a scan: stop there rather than walk
// (and decode the images of) every page.
export async function extractPdf(pdfjs, bytes, { maxPages = 40, options = {} } = {}) {
	const { OPS } = pdfjs;
	const task = pdfjs.getDocument({ ...options, data: bytes, disableFontFace: true, fontExtraProperties: true, isEvalSupported: false });
	const pdf = await task.promise;
	const pages = [];
	try {
		for (let n = 1; n <= Math.min(pdf.numPages, maxPages); n++) {
			const page = await pdf.getPage(n);
			pages.push(await extractPage(page, OPS));
			page.cleanup();
			// (a chart can start with a cover page)
			if (n === Math.min(3, pdf.numPages) && pages.every(p => p.glyphs.length < 10) && !isOutlined(pages)) break;
		}
	} finally {
		await task.destroy();
	}
	return pages;
}

/* Hardly any symbols from fonts, but plenty of drawn ones, and staff lines to go with them. */
export const isOutlined = pages => pages.every(p => p.glyphs.length < 20) && pages.some(p => p.shapes.length > 60 && p.segs.length > 20);

/* A filled path's outline as point lists on the page. */
function flatten(d, ctm, flip) {
	const polys = [];
	let cur = null, px = 0, py = 0;
	const add = (x, y) => cur.push(flip(...app(ctm, x, y)));
	for (let i = 0; i < d.length;) {
		const op = d[i++];
		if (op === 0) { cur = []; polys.push(cur); add(d[i], d[i + 1]); px = d[i]; py = d[i + 1]; i += 2; }
		else if (op === 1) { add(d[i], d[i + 1]); px = d[i]; py = d[i + 1]; i += 2; }
		else if (op === 2) {
			const [x1, y1, x2, y2, x3, y3] = d.slice(i, i + 6); i += 6;
			for (let t = 1; t <= 4; t++) { const s = t / 4, u = 1 - s; add(u * u * u * px + 3 * u * u * s * x1 + 3 * u * s * s * x2 + s * s * s * x3, u * u * u * py + 3 * u * u * s * y1 + 3 * u * s * s * y2 + s * s * s * y3); }
			px = x3; py = y3;
		} else if (op === 3) {
			const [x1, y1, x2, y2] = d.slice(i, i + 4); i += 4;
			for (let t = 1; t <= 4; t++) { const s = t / 4, u = 1 - s; add(u * u * px + 2 * u * s * x1 + s * s * x2, u * u * py + 2 * u * s * y1 + s * s * y2); }
			px = x2; py = y2;
		}
	}
	return polys.filter(p => p.length > 2);
}
const boxOf = polys => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of polys) for (const [x, y] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return [x0, y0, x1, y1]; };
/* Usually one path is one symbol. A path that holds many (a whole word) is taken apart: holes stay with their letter, and
   the dot over an i or under a ? with its stem. */
function splitShapes(polys) {
	if (!polys.length) return [];
	const make = ps => { const [x0, y0, x1, y1] = boxOf(ps); return { polys: ps, x0, y0, x1, y1, pts: ps[0], s: measure(ps.map(p => p.map(([x, y]) => [x, -y]))) }; };
	const B = polys.map(p => boxOf([p])), up = polys.map((_, i) => i), root = i => (up[i] === i ? i : (up[i] = root(up[i])));
	for (let i = 0; i < polys.length; i++) for (let j = 0; j < polys.length; j++) {
		if (i === j) continue;
		const a = B[i], b = B[j], w = b[2] - b[0], cx = (b[0] + b[2]) / 2;
		const inside = b[0] >= a[0] - 0.05 && b[2] <= a[2] + 0.05 && b[1] >= a[1] - 0.05 && b[3] <= a[3] + 0.05;
		const gap = Math.max(b[1] - a[3], a[1] - b[3]);
		if (inside || (cx > a[0] - 0.3 * w && cx < a[2] + 0.3 * w && gap > 0 && gap < 0.5 * (a[3] - a[1]) && b[3] - b[1] < 0.5 * (a[3] - a[1]) && w < 0.8 * (a[3] - a[1])) || polys.length < 3) up[root(j)] = root(i);
	}
	const g = new Map();
	polys.forEach((p, i) => { const r = root(i); if (!g.has(r)) g.set(r, []); g.get(r).push(p); });
	return [...g.values()].map(make).filter(s => s.x1 - s.x0 > 0.2 && s.y1 - s.y0 > 0.2);
}

/* Shape of one glyph outline (em units, y up): box, contours, and how many separate ink runs a horizontal
   line crosses at a few heights (a hollow notehead has two runs across its middle, a sharp two near its top…). */
function glyphShape(cmds) {
	const polys = [];
	let cur = null, px = 0, py = 0;
	for (let i = 0; i < cmds.length;) {
		const op = cmds[i++];
		if (op === 0) { cur = [[cmds[i], cmds[i + 1]]]; polys.push(cur); px = cmds[i]; py = cmds[i + 1]; i += 2; }
		else if (op === 1) { cur.push([cmds[i], cmds[i + 1]]); px = cmds[i]; py = cmds[i + 1]; i += 2; }
		else if (op === 2) {
			const [x1, y1, x2, y2, x3, y3] = cmds.slice(i, i + 6); i += 6;
			for (let t = 1; t <= 6; t++) { const s = t / 6, u = 1 - s; cur.push([u * u * u * px + 3 * u * u * s * x1 + 3 * u * s * s * x2 + s * s * s * x3, u * u * u * py + 3 * u * u * s * y1 + 3 * u * s * s * y2 + s * s * s * y3]); }
			px = x3; py = y3;
		} else if (op === 3) {
			const [x1, y1, x2, y2] = cmds.slice(i, i + 4); i += 4;
			for (let t = 1; t <= 4; t++) { const s = t / 4, u = 1 - s; cur.push([u * u * px + 2 * u * s * x1 + s * s * x2, u * u * py + 2 * u * s * y1 + s * s * y2]); }
			px = x2; py = y2;
		} else if (op === 4) { /* closePath */ }
	}
	return measure(polys);
}
function measure(polys) {
	let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
	for (const p of polys) for (const [x, y] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
	if (!polys.length) return null;
	// ink runs along y = yy, non-zero winding
	const runs = yy => {
		const xs = [];
		for (const p of polys) for (let k = 0; k < p.length; k++) {
			const [ax, ay] = p[k], [bx, by] = p[(k + 1) % p.length];
			if ((ay <= yy) !== (by <= yy)) xs.push([ax + (yy - ay) / (by - ay) * (bx - ax), by > ay ? 1 : -1]);
		}
		xs.sort((a, b) => a[0] - b[0]);
		let w = 0, n = 0, inside = false;
		for (const [, d] of xs) { w += d; const now = w !== 0; if (now && !inside) n++; inside = now; }
		return n;
	};
	const at = f => runs(y1 - (y1 - y0) * f); // f measured from the top
	return { box: [x0, y0, x1, y1], contours: polys.length, rTop: at(0.1), rMid: at(0.5), rLow: at(0.85) };
}

async function extractPage(page, OPS) {
	const [vx0, vy0, vx1, vy1] = page.view;
	const W = vx1 - vx0, H = vy1 - vy0;
	const flip = (x, y) => [x - vx0, vy1 - y];
	const ops = await page.getOperatorList();
	const glyphs = [], segs = [], curves = [], chars = [];
	const shapeCache = new Map();
	const fontInfo = id => {
		let f;
		try { f = page.commonObjs.get(id); } catch { return { music: false, name: '' }; }
		const name = f.name || '';
		return { f, name, music: MUSIC_FONT.test(name) && !TEXT_FONT.test(name), text: TEXT_FONT.test(name) };
	};
	const fonts = new Map();

	const shapes = []; // filled drawings, in case the symbols are drawings too (see outline.js)
	let ctm = [1, 0, 0, 1, 0, 0], lw = 1;
	const stack = [];
	let tm = [1, 0, 0, 1, 0, 0], lm = [1, 0, 0, 1, 0, 0], tx = 0;
	let font = null, fsize = 1, hs = 1, cs = 0, ws = 0, rise = 0, leading = 0, run = 0, tj = false;
	const scaleOf = m => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

	const moveText = (x, y) => { lm = mul([1, 0, 0, 1, x, y], lm); tm = lm.slice(); tx = 0; };

	const showText = arr => {
		run++; tj = false;
		const fi = font;
		const fm = (fi && fi.f && fi.f.fontMatrix) || [0.001, 0, 0, 0.001, 0, 0];
		for (const g of arr) {
			if (typeof g === 'number') { tx -= g * fsize / 1000 * hs; if (Math.abs(g) > 50) { run++; tj = true; } continue; } // a positioned gap starts a new piece
			if (!g) continue;
			const full = mul(tm, ctm);
			let uni = g.unicode || '';
			if (fi && fi.text && (!uni || /[\ue000-\uf8ff]/.test(uni)) && g.originalCharCode >= 0x20 && g.originalCharCode < 0x7f) uni = String.fromCharCode(g.originalCharCode);
			const cp = uni ? uni.codePointAt(0) : 0;
			const musical = fi && !fi.text && (fi.music || !uni || (cp >= 0xe000 && cp <= 0xf8ff));
			const [ox, oy] = flip(...app(full, tx, rise));
			if (musical && fi.f) {
				const key = fi.f.loadedName + '|' + g.fontChar;
				let sh = shapeCache.get(key);
				if (sh === undefined) {
					let cmds = null;
					try { cmds = page.commonObjs.get(fi.f.loadedName + '_path_' + g.fontChar).path; } catch { /* no outline */ }
					sh = cmds && cmds.length ? glyphShape(cmds) : null;
					shapeCache.set(key, sh);
				}
				if (sh) {
					// outline (em, y up) → page; text space is fsize*hs wide per em, fsize tall
					const pts = [[sh.box[0], sh.box[1]], [sh.box[2], sh.box[1]], [sh.box[0], sh.box[3]], [sh.box[2], sh.box[3]]]
						.map(([u, v]) => flip(...app(full, tx + u * fsize * hs, rise + v * fsize)));
					const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
					glyphs.push({ key, font: fi.name, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), ox, oy, s: sh });
				}
			} else if (uni.trim() || uni === ' ') {
				chars.push({ ch: uni, x: ox, y: oy, size: fsize * Math.hypot(full[2], full[3]), adv: 0, run, tj }); tj = false;
			}
			const adv = ((g.width || 0) * fsize * fm[0] + cs + (g.isSpace ? ws : 0)) * hs;
			if (chars.length && !musical) chars[chars.length - 1].adv = adv * Math.hypot(full[0], full[1]);
			tx += adv;
		}
	};

	const addPath = (paintOp, data) => {
		const stroke = [OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(paintOp);
		const fill = [OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(paintOp);
		if (!stroke && !fill) return;
		const subs = [];
		let cur = null;
		for (let i = 0; i < data.length;) {
			const op = data[i++];
			if (op === 0) { cur = { pts: [flip(...app(ctm, data[i], data[i + 1]))], curved: false }; subs.push(cur); i += 2; }
			else if (op === 1) { cur.pts.push(flip(...app(ctm, data[i], data[i + 1]))); i += 2; }
			else if (op === 2) { for (let k = 0; k < 3; k++) cur.pts.push(flip(...app(ctm, data[i + 2 * k], data[i + 2 * k + 1]))); cur.curved = true; i += 6; }
			else if (op === 3) { for (let k = 0; k < 2; k++) cur.pts.push(flip(...app(ctm, data[i + 2 * k], data[i + 2 * k + 1]))); cur.curved = true; i += 4; }
			else if (op === 4) { if (cur) cur.closed = true; }
		}
		const width = lw * scaleOf(ctm);
		const drawn = fill && subs.length < 400 && subs.some(q => q.curved || q.pts.length > 5);
		if (drawn) shapes.push(...splitShapes(flatten(data, ctm, flip)));
		for (const sp of subs) {
			const xs = sp.pts.map(p => p[0]), ys = sp.pts.map(p => p[1]);
			const bx0 = Math.min(...xs), bx1 = Math.max(...xs), by0 = Math.min(...ys), by1 = Math.max(...ys);
			const bw = bx1 - bx0, bh = by1 - by0;
			if (fill) {
				// thin filled boxes (also rounded ones) are lines; four-cornered slanted shapes are beams
				const pts = sp.pts.length > 1 && sp.pts[0][0] === sp.pts.at(-1)[0] && sp.pts[0][1] === sp.pts.at(-1)[1] ? sp.pts.slice(0, -1) : sp.pts;
				if (!sp.curved && pts.length === 4) {
					const byX = pts.slice().sort((a, b) => a[0] - b[0]);
					const L = byX.slice(0, 2), R = byX.slice(2);
					if (bw >= bh && Math.abs(L[0][0] - L[1][0]) < 0.25 * bw) {
						const lm_ = [(L[0][0] + L[1][0]) / 2, (L[0][1] + L[1][1]) / 2], rm = [(R[0][0] + R[1][0]) / 2, (R[0][1] + R[1][1]) / 2];
						segs.push({ x1: lm_[0], y1: lm_[1], x2: rm[0], y2: rm[1], t: (Math.abs(L[0][1] - L[1][1]) + Math.abs(R[0][1] - R[1][1])) / 2, fill: true, ...(subs.length === 1 && Math.abs(lm_[1] - rm[1]) < 0.1 && { box: [bx0, by0, bx1, by1] }) });
						continue;
					}
					if (bh > bw) { segs.push({ x1: (bx0 + bx1) / 2, y1: by0, x2: (bx0 + bx1) / 2, y2: by1, t: bw, fill: true }); continue; }
				}
				if (sp.curved && Math.min(bw, bh) > 0 && Math.max(bw, bh) / Math.min(bw, bh) > 6 && Math.min(bw, bh) < 3) {
					if (bw > bh) segs.push({ x1: bx0, y1: (by0 + by1) / 2, x2: bx1, y2: (by0 + by1) / 2, t: bh, fill: true });
					else segs.push({ x1: (bx0 + bx1) / 2, y1: by0, x2: (bx0 + bx1) / 2, y2: by1, t: bw, fill: true });
					continue;
				}
				if (sp.curved) { curves.push({ pts: sp.pts, x0: bx0, x1: bx1, y0: by0, y1: by1, fill: true, shape: drawn }); continue; }
				if (pts.length > 4) { curves.push({ pts: sp.pts, x0: bx0, x1: bx1, y0: by0, y1: by1, fill: true, poly: true, shape: drawn }); continue; }
			}
			if (stroke && !fill && sp.closed && !sp.curved) {
				// a stroked thin box is one thick line, not four thin ones
				const pts = sp.pts.length > 1 && sp.pts[0][0] === sp.pts.at(-1)[0] && sp.pts[0][1] === sp.pts.at(-1)[1] ? sp.pts.slice(0, -1) : sp.pts;
				if (pts.length === 4 && Math.min(bw, bh) < 4 && Math.max(bw, bh) > 2 * Math.min(bw, bh)) {
					if (bw >= bh) segs.push({ x1: bx0, y1: (by0 + by1) / 2, x2: bx1, y2: (by0 + by1) / 2, t: bh + width, fill: true });
					else segs.push({ x1: (bx0 + bx1) / 2, y1: by0, x2: (bx0 + bx1) / 2, y2: by1, t: bw + width, fill: true });
					continue;
				}
			}
			if (stroke) {
				if (sp.curved) { curves.push({ pts: sp.pts, x0: bx0, x1: bx1, y0: by0, y1: by1, fill: false, w: width }); continue; }
				for (let k = 1; k < sp.pts.length; k++) segs.push({ x1: sp.pts[k - 1][0], y1: sp.pts[k - 1][1], x2: sp.pts[k][0], y2: sp.pts[k][1], t: width, fill: false });
				if (sp.closed && sp.pts.length > 2) segs.push({ x1: sp.pts.at(-1)[0], y1: sp.pts.at(-1)[1], x2: sp.pts[0][0], y2: sp.pts[0][1], t: width, fill: false });
			}
		}
	};

	const { fnArray: fns, argsArray: args } = ops;
	for (let i = 0; i < fns.length; i++) {
		const f = fns[i], a = args[i];
		switch (f) {
			case OPS.save: stack.push({ ctm, lw }); break;
			case OPS.restore: { const s = stack.pop(); if (s) ({ ctm, lw } = s); break; }
			case OPS.transform: ctm = mul(m6(a), ctm); break;
			case OPS.paintFormXObjectBegin: stack.push({ ctm, lw }); if (a[0]) ctm = mul(m6(a[0]), ctm); break;
			case OPS.paintFormXObjectEnd: { const s = stack.pop(); if (s) ({ ctm, lw } = s); break; }
			case OPS.setLineWidth: lw = a[0]; break;
			case OPS.beginText: tm = [1, 0, 0, 1, 0, 0]; lm = tm.slice(); tx = 0; break;
			case OPS.setFont: { if (!fonts.has(a[0])) fonts.set(a[0], fontInfo(a[0])); font = fonts.get(a[0]); fsize = a[1]; break; }
			case OPS.setTextMatrix: tm = m6(a.length >= 6 ? a : a[0]); lm = tm.slice(); tx = 0; break;
			case OPS.moveText: moveText(a[0], a[1]); break;
			case OPS.setLeadingMoveText: leading = -a[1]; moveText(a[0], a[1]); break;
			case OPS.setLeading: leading = a[0]; break;
			case OPS.nextLine: moveText(0, -leading); break;
			case OPS.setCharSpacing: cs = a[0]; break;
			case OPS.setWordSpacing: ws = a[0]; break;
			case OPS.setHScale: hs = a[0] / 100; break;
			case OPS.setTextRise: rise = a[0]; break;
			case OPS.showText: case OPS.showSpacedText: showText(a[0]); break;
			case OPS.nextLineShowText: moveText(0, -leading); showText(a[0]); break;
			case OPS.nextLineSetSpacingShowText: ws = a[0]; cs = a[1]; moveText(0, -leading); showText(a[2]); break;
			case OPS.constructPath: if (a[1] && a[1][0]) addPath(a[0], a[1][0]); break;
		}
	}
	// note: older pdf.js versions encode constructPath differently; this targets pdf.js 5+.
	return { w: W, h: H, shapes, glyphs, segs: dedupe(segs, s => [s.x1, s.y1, s.x2, s.y2]), curves: dedupe(curves, c => [c.x0, c.y0, c.x1, c.y1]), words: toWords(chars) };
}

/* Some programs draw a shape twice (outline, then fill): keep one, the thicker. */
function dedupe(list, key) {
	const grid = new Map(), out = [];
	for (const o of list) {
		const k = key(o);
		const cell = Math.round(k[0]) + ',' + Math.round(k[1]);
		let dup = null;
		for (let dx = -1; dx <= 1 && !dup; dx++) for (let dy = -1; dy <= 1 && !dup; dy++) {
			const b = grid.get((Math.round(k[0]) + dx) + ',' + (Math.round(k[1]) + dy));
			if (b) dup = b.find(p => key(p).every((v, i) => Math.abs(v - k[i]) < 0.3));
		}
		if (dup) { if ((o.t || 0) > (dup.t || 0)) out[out.indexOf(dup)] = Object.assign(dup, o); continue; }
		if (!grid.has(cell)) grid.set(cell, []);
		grid.get(cell).push(o);
		out.push(o);
	}
	return out;
}

/* Group text characters into words: same baseline, small gaps. */
export function toWords(chars) {
	const words = [];
	let w = null;
	for (const c of chars) {
		const gap = w ? c.x - w.xe : 0;
		// a new text run usually means a new item (each lyric syllable is placed on its own)
		const same = w && Math.abs(c.y - w.y) < 0.3 * w.size && gap > -0.3 * w.size && gap < (c.run === w.run ? 0.25 : 0.05) * w.size && c.ch !== ' ';
		if (same) {
			if (c.run !== w.run) w.parts.push({ text: '', x0: c.x, x1: c.x });
			const pt = w.parts.at(-1); pt.text += c.ch; pt.x1 = c.x + c.adv;
			w.text += c.ch; w.xe = c.x + c.adv; w.x1 = Math.max(w.x1, w.xe); w.run = c.run;
		}
		else if (c.ch !== ' ') { w = { text: c.ch, x0: c.x, x1: c.x + c.adv, xe: c.x + c.adv, y: c.y, size: c.size, it: c.it, run: c.run, tj: c.tj, parts: [{ text: c.ch, x0: c.x, x1: c.x + c.adv }] }; words.push(w); }
		else if (w) w = null;
	}
	// tj: the word continues the same text command after a positioned gap (syllables printed without a hyphen)
	return words.map(({ text, x0, x1, y, size, parts, tj, it }) => ({ text, x0, x1, y, size, parts, tj: !!tj, ...(it && { it }) }));
}
