/* Drawing primitives → a four-part barbershop score.
   Everything is measured in staff spaces (sp), so it doesn't matter how large the chart is engraved.
   Barbershop assumptions that make this much simpler than general music recognition:
   - two staves per system (tenor + lead on top, baritone + bass below), or four (one per part)
   - on a shared staff the upper part has stems up and the lower part stems down
   - treble clefs are tenor/lead clefs and sound an octave lower */

const PARTS = ['Tenor', 'Lead', 'Baritone', 'Bass'];
const FLAT_ORDER = 'BEADGCF', SHARP_ORDER = 'FCGDAEB';
const STEP_NAMES = 'CDEFGAB';

const med = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const norm = s => (s.x1 <= s.x2 ? s : { ...s, x1: s.x2, y1: s.y2, x2: s.x1, y2: s.y1 });

/* ---------- staves ---------- */
function findStaves(segs) {
	let hz = segs.map(norm).filter(s => Math.abs(s.y2 - s.y1) < 0.3 && s.x2 - s.x1 > 25 && s.t < 2.5);
	// staff lines are the thin ones (a flat beam is long and horizontal too, but several times thicker)
	const tLine = med(hz.filter(s => s.x2 - s.x1 > 150).map(s => s.t)) || med(hz.map(s => s.t));
	hz = hz.filter(s => s.t < 2.5 * tLine + 0.1);
	hz.sort((a, b) => a.y1 - b.y1 || a.x1 - b.x1);
	// merge pieces of the same line (some programs draw staff lines bar by bar)
	const lines = [];
	for (const s of hz) {
		const y = (s.y1 + s.y2) / 2;
		const l = lines.find(l => Math.abs(l.y - y) < 0.3 && s.x1 <= l.x2 + 3 && s.x2 >= l.x1 - 3);
		if (l) { l.x1 = Math.min(l.x1, s.x1); l.x2 = Math.max(l.x2, s.x2); }
		else lines.push({ y, x1: s.x1, x2: s.x2 });
	}
	lines.sort((a, b) => a.y - b.y);
	const staves = [], used = new Set();
	for (let i = 0; i < lines.length; i++) {
		if (used.has(i)) continue;
		// next four lines below that overlap this one horizontally
		const grp = [i];
		for (let j = i + 1; j < lines.length && grp.length < 5; j++) {
			if (used.has(j)) continue;
			const a = lines[i], b = lines[j];
			if (Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) < 0.6 * Math.max(a.x2 - a.x1, b.x2 - b.x1)) continue;
			grp.push(j);
		}
		if (grp.length < 5) continue;
		const ys = grp.map(k => lines[k].y), gaps = ys.slice(1).map((y, k) => y - ys[k]);
		const g = med(gaps);
		if (g < 2.5 || g > 16 || gaps.some(d => Math.abs(d - g) > 0.15 * g)) continue;
		grp.forEach(k => used.add(k));
		staves.push({ lines: ys, top: ys[0], bot: ys[4], sp: g, x0: Math.min(...grp.map(k => lines[k].x1)), x1: Math.max(...grp.map(k => lines[k].x2)) });
	}
	return staves;
}

export const staffSpace = page => med(findStaves(page.segs).map(s => s.sp));

/* ---------- glyph classes, from size and shape alone ---------- */
function shapeClass(g, sp) {
	const w = (g.x1 - g.x0) / sp, h = (g.y1 - g.y0) / sp;
	const up = (g.oy - g.y0) / sp, dn = (g.y1 - g.oy) / sp;
	if (h >= 5.5 && w >= 1.6) return 'clefG';
	if (h >= 2.6 && h < 4.8 && w >= 2.0 && w < 3.8) return Math.abs(up - dn) < 0.6 ? 'clefC' : 'clefF';
	// noteheads sit centred on their staff position (their origin); same-sized symbols that don't aren't heads
	const centred = Math.abs(up - dn) < 0.3;
	// an X (two ink runs at top and bottom, one where the strokes cross): a double sharp, or an X notehead (a snap)
	if (centred && h >= 0.75 && h <= 1.25 && w >= 0.75 && w <= 1.25 && g.s.rTop >= 2 && g.s.rMid === 1 && g.s.rLow >= 2) return 'xshape';
	// hollow heads: half notes are ~1.2–1.35 sp wide, whole notes ~1.55–2 (Finale's Maestro whole is 1.68)
	if (centred && h >= 0.7 && h <= 1.5 && w >= 1.5 && w < 2.25 && g.s.rMid >= 2) return 'headWhole';
	if (centred && h >= 0.7 && h <= 1.45 && w >= 0.95 && w < 1.7) return g.s.rMid >= 2 ? 'headHollow' : 'headBlack';
	if (centred && h >= 0.7 && h <= 1.5 && w >= 1.7 && w < 2.25) return 'headWhole';
	if (h >= 0.9 && h <= 2.2 && w >= 2.2 && w < 3.4) return 'fermata';
	if (h < 0.75 && w < 0.75 && w / h > 0.6 && w / h < 1.6) return 'dot';
	if (h <= 0.8 && w >= 0.8 && w <= 2.1) return 'blockRest';
	if (h >= 1.4 && h <= 2.5 && w >= 1.3 && w <= 2.2) return 'digit';
	// a big comma: where to breathe (an eighth rest is about as tall, but has a hook that splits its top in two)
	if (h >= 1.05 && h <= 1.7 && w >= 0.5 && w <= 0.95 && g.s.contours === 1 && g.s.rTop === 1 && g.s.rMid === 1 && g.s.rLow === 1) return 'breath';
	if (h >= 1.2 && h <= 4.2 && w >= 0.55 && w <= 1.45) return 'tall'; // accidental, rest or flag: decided by context
	// (narrower: brackets around courtesy accidentals, small notes in metronome marks)
	return 'other';
}
// the same symbol on another page can come from another subset of the font: know it by its outline
const sigOf = g => g.kind || g.s.box.map(v => v.toFixed(2)).join() + '|' + [g.s.contours, g.s.rTop, g.s.rMid, g.s.rLow].join();
const accType = (g, sp) => {
	const up = (g.oy - g.y0) / sp, dn = (g.y1 - g.oy) / sp;
	if (up > 1.6 * Math.max(dn, 0.1)) return -1;      // flat: the bowl sits on the note, the stem rises above it
	return g.s.rTop >= 2 ? 1 : 0;                      // sharp: two uprights reach the top; natural: one
};

/* ---------- one page ---------- */
/* The events of one bar as each part sings them. */
function voicesOf(evs, nVoices) {
	return [...Array(nVoices)].map((_, i) => evs.filter(e => e.mask & (1 << i)).map(ev => {
		if (ev.rest) return { ev, x: ev.x, rest: true, whole: ev.whole, dur: ev.dur * (ev.scale || 1) };
		const head = i === 0 ? ev.heads[0] : ev.heads.at(-1);
		let dur = ev.dur;
		// a stem's length comes from the head this part sings (a neighbour a second away may touch the same stem)
		if (ev.beams !== undefined) {
			const same = ev.heads.filter(h => h.cls === head.cls);
			dur = (head.cls === 'headBlack' ? 1 / 2 ** ev.beams : 2) * (head.dotted || (same.length === ev.heads.length && same.some(h => h.dotted)) ? 1.5 : 1);
		}
		return { ev, x: ev.x, heads: ev.heads, head, dur: dur * (ev.mul || 1) * (ev.scale || 1), lyric: ev.ly && ev.ly[i + 1], breath: !!(ev.breath & (1 << i)) };
	}));
}

export function readPage(page, ctx) {
	const staves = findStaves(page.segs);
	if (!staves.length) return [];
	const sp = med(staves.map(s => s.sp));
	const staffOf = y => staves.find(s => y >= s.top - 6 * sp && y <= s.bot + 6 * sp && Math.abs((s.top + s.bot) / 2 - y) === Math.min(...staves.map(t => Math.abs((t.top + t.bot) / 2 - y))));

	// glyphs
	const G = page.glyphs.map(g => ({ ...g, cls: shapeClass(g, sp), cx: (g.x0 + g.x1) / 2, cy: (g.y0 + g.y1) / 2 }));
	// a wide hollow head could be a whole note (Maestro's is 1.68 sp) or a half note in a broad handwritten font
	// (Jazz: 1.56–1.82): the stem decides
	G.forEach(g => { if (g.cls === 'headWhole' && (g.x1 - g.x0) / sp < 1.95) g.maybeHalf = true; });
	// noteheads; a unison is often drawn as two identical heads on top of each other (one per voice)
	const heads = [];
	// the note in a tempo mark (♩ = 96) isn't one to sing
	const equals = page.words.filter(w => /^=/.test(w.text));
	for (const g of G.filter(g => g.cls.startsWith('head'))) {
		if (equals.some(w => w.x0 > g.x0 && w.x0 < g.x1 + 2.5 * sp && Math.abs(w.y - g.cy) < 2 * sp) && !staves.some(s => g.cy > s.top - 0.4 * sp && g.cy < s.bot + 0.4 * sp)) { g.cls = 'tempoHead'; continue; }
		if (heads.some(h => h.cls === g.cls && Math.abs(h.cx - g.cx) < 0.2 * sp && Math.abs(h.cy - g.cy) < 0.2 * sp)) { g.cls = 'dupHead'; continue; }
		heads.push(g);
	}
	heads.forEach(h => { h.staff = staffOf(h.cy); h.stems = []; });

	// vertical lines: stems and barlines
	const vert = page.segs.filter(s => Math.abs(s.x1 - s.x2) < 0.15 * sp && Math.abs(s.y2 - s.y1) > 1.5 * sp && s.t < 0.9 * sp)
		.map(s => ({ x: (s.x1 + s.x2) / 2, top: Math.min(s.y1, s.y2), bot: Math.max(s.y1, s.y2), t: s.t }));
	const stems = [];
	for (const v of vert) {
		if (v.t > 0.35 * sp) continue;
		const att = heads.filter(h => (h.cls !== 'headWhole' || (h.maybeHalf && v.bot - v.top > 2.5 * sp)) && (Math.abs(h.x1 - v.x) < 0.3 * sp || Math.abs(h.x0 - v.x) < 0.3 * sp) && h.cy >= v.top - 0.7 * sp && h.cy <= v.bot + 0.7 * sp);
		if (!att.length) continue;
		// a line from exactly the top staff line to the bottom one is a bar line, unless a head sits at one end
		// (heads right next to a bar line touch it, but sit somewhere along it)
		const barShaped = staves.some(s => Math.abs(v.top - s.top) < 0.2 * sp && Math.abs(v.bot - s.bot) < 0.2 * sp);
		if (barShaped && !att.some(h => Math.abs(h.cy - v.top) < 0.7 * sp || Math.abs(h.cy - v.bot) < 0.7 * sp)) continue;
		const mid = att.reduce((a, h) => a + h.cy, 0) / att.length;
		const dir = Math.abs(mid - v.bot) < Math.abs(mid - v.top) ? 'up' : 'down';
		// a head sits left of an up stem and right of a down stem; on the other side only in a chord with a second
		att.forEach(h => { h.cand = h.cand || []; h.cand.push({ v, natural: dir === 'up' ? Math.abs(h.x1 - v.x) < 0.3 * sp : Math.abs(h.x0 - v.x) < 0.3 * sp }); });
		stems.push({ ...v, heads: [], dir, beams: 0, flags: 0 });
	}
	for (const h of heads) {
		if (!h.cand) continue;
		const nat = h.cand.filter(c => c.natural);
		if (h.maybeHalf) { if (!nat.length) continue; h.cls = 'headHollow'; }
		for (const c of (nat.length ? nat : h.cand)) { const st = stems.find(t => t.x === c.v.x && t.top === c.v.top); st.heads.push(h); h.stems.push(st); }
	}
	// a round letter beside a word, clear of the staff, isn't a note
	for (const h of heads.slice()) if (h.cls !== 'headBlack' && !h.stems.length && h.x1 - h.x0 < 1.45 * sp && !staves.some(s => h.cy > s.top - 1.5 * sp && h.cy < s.bot + 1.5 * sp) &&
		page.words.some(w => /[a-z]/i.test(w.text) && Math.abs(w.y - h.y1) < 0.35 * sp && w.x0 - h.x1 < 1.5 * sp && h.x0 - w.x1 < 1.5 * sp)) { h.cls = 'other'; heads.splice(heads.indexOf(h), 1); }
	const isStem = new Set(stems.map(s => s.x.toFixed(2) + '|' + s.top.toFixed(2)));
	const bars = vert.filter(v => !isStem.has(v.x.toFixed(2) + '|' + v.top.toFixed(2)) && staves.some(s => v.top <= s.top + 0.3 * sp && v.bot >= s.bot - 0.3 * sp && v.x > s.x0 - sp && v.x < s.x1 + sp));

	// beams: thick straight segments that cross a stem near its free end
	const beams = page.segs.map(norm).filter(s => s.t >= 0.3 * sp && s.t <= 0.9 * sp && s.x2 - s.x1 > 0.6 * sp && Math.abs(s.y2 - s.y1) < (s.x2 - s.x1));
	for (const st of stems) {
		const ys = [];
		for (const b of beams) {
			if (st.x < b.x1 - 0.25 * sp || st.x > b.x2 + 0.25 * sp) continue;
			const y = b.y1 + (b.y2 - b.y1) * Math.min(1, Math.max(0, (st.x - b.x1) / ((b.x2 - b.x1) || 1)));
			if (y < st.top - 0.6 * sp || y > st.bot + 0.6 * sp) continue;
			if (!ys.some(o => Math.abs(o - y) < 0.4 * sp)) ys.push(y);
		}
		st.beams = ys.length;
	}

	// tall glyphs: accidental (a notehead right after it), flag (on a stem end), key signature, or rest
	// (a clef sits on its staff: a coda or segno sign above it is about the same size)
	const clefs = G.filter(g => g.cls.startsWith('clef') && staves.some(s => g.cy > s.top - 0.5 * sp && g.cy < s.bot + 0.5 * sp));
	// (a bass clef's two dots can be drawings of their own)
	for (const c of clefs) for (const d of G) if (d.cls === 'dot' && d.x0 > c.x1 - 0.3 * sp && d.x1 < c.x1 + 1.2 * sp && d.cy > c.y0 && d.cy < c.y1) { d.cls = 'other'; d.ofClef = c; }
	for (const d of G) if (d.ofClef) d.ofClef.x1 = Math.max(d.ofClef.x1, d.x1);
	// key signatures: right after each clef, accidentals on the standard staff positions, in order
	const KEY_POS = { clefG: { '-1': [4, 7, 3, 6, 2, 5, 1], '1': [8, 5, 9, 6, 3, 7, 4] }, clefF: { '-1': [2, 5, 1, 4, 0, 3, -1], '1': [6, 3, 7, 4, 1, 5, 2] } };
	for (const c of clefs) {
		const s = staffOf(c.cy);
		if (!s || c.x0 > s.x0 + 6 * sp || !KEY_POS[c.cls]) continue;
		const cand = G.filter(g => (g.cls === 'tall') && g.x0 > c.x1 - 0.3 * sp && g.x0 < c.x1 + 12 * sp && staffOf(g.cy) === s).sort((a, b) => a.x0 - b.x0);
		let x = c.x1, alt = null, i = 0;
		for (const g of cand) {
			if (g.x0 - x > 1.6 * sp) break;
			const a = accType(g, sp), pos = Math.round((s.bot - g.oy) / (sp / 2));
			if (a === 0 || (alt !== null && a !== alt) || KEY_POS[c.cls][a][i] !== pos) break;
			alt = a; i++; x = g.x1; g.cls = 'key'; g.alter = a; g.staff = s;
		}
	}
	// key changes in the middle of a system: the same run of accidentals right after a bar line on every staff
	const midKeys = []; // { x, staff, fifths }
	const barXs = [...new Set(bars.map(b => Math.round(b.x * 10) / 10))];
	for (const s of staves) for (const bx of barXs) {
		const clef = clefs.find(c => staffOf(c.cy) === s && c.x0 < s.x0 + 6 * sp);
		const pos = KEY_POS[clef ? clef.cls : 'clefG'];
		if (!pos || !bars.some(b => Math.abs(b.x - bx) < 0.2 && b.top <= s.top + 0.3 * sp && b.bot >= s.bot - 0.3 * sp)) continue;
		const cand = G.filter(g => g.cls === 'tall' && g.s.contours >= 2 && (ctx.votes.get(sigOf(g)) || { rest: 0 }).rest === 0 && g.x0 > bx && g.x0 < bx + 16 * sp && staffOf(g.cy) === s).sort((a, b) => a.x0 - b.x0);
		let x = bx, alt = null, i = 0;
		const run = [];
		for (const g of cand) {
			if (g.x0 - x > (run.length ? 0.9 : 2.5) * sp) break;
			const a = accType(g, sp), p = Math.round((s.bot - g.oy) / (sp / 2));
			if (a === 0) { if (alt !== null) break; run.push(g); x = g.x1; continue; } // naturals cancel the old key first
			if ((alt !== null && a !== alt) || pos[a][i] !== p) break;
			alt = a; i++; run.push(g); x = g.x1;
		}
		if (!run.length) continue;
		// an ordinary accidental sits tight against its note; a key signature leaves room after it
		if (heads.some(h => h.staff === s && h.x0 >= x - 0.3 * sp && h.x0 - x < 0.7 * sp && Math.abs(h.cy - run.at(-1).oy) < 0.4 * sp)) continue;
		midKeys.push({ x: bx, staff: s, run, fifths: alt === null ? 0 : alt * i });
	}
	const mates = k => midKeys.filter(o => Math.abs(o.x - k.x) < 0.5 * sp && o.fifths === k.fifths && Math.abs(staves.indexOf(o.staff) - staves.indexOf(k.staff)) < 4);
	const keyChanges = midKeys.filter(k => mates(k).length >= 2);
	keyChanges.forEach(k => k.run.forEach(g => { g.cls = 'keychange'; }));

	for (const g of G) {
		if (g.cls !== 'xshape') continue;
		const h = heads.find(h => h.x0 - g.x1 > -0.3 * sp && h.x0 - g.x1 < 2.5 * sp && Math.abs(h.cy - g.oy) < 0.4 * sp);
		if (h) { g.cls = 'acc'; g.alter = 2; (h.accs = h.accs || []).push(g); } else g.cls = 'other'; // snaps aren't sung
	}
	for (const g of G) {
		if (g.cls !== 'tall') continue;
		const acc = (g.s.rMid >= 2 || g.s.rLow >= 2 || g.s.contours >= 2) // an open shape (a filled-in handwritten flat may cross once)
			 && heads.filter(h => h.x0 - g.x1 > -0.3 * sp && h.x0 - g.x1 < 3.5 * sp && Math.abs(h.cy - g.oy) < 0.4 * sp)
			.sort((a, b) => a.x0 - b.x0)[0];
		// (a quarter rest just before a note can look like its accidental: go by what this symbol is elsewhere)
		const votes = ctx.votes.get(sigOf(g)) || { acc: 0, rest: 0 };
		if (acc && !(votes.rest > votes.acc || (votes.rest === votes.acc && votes.rest && g.s.contours < 2))) {
			if (ctx.learning) { votes.acc++; ctx.votes.set(sigOf(g), votes); }
			g.cls = 'acc'; g.alter = accType(g, sp); (acc.accs = acc.accs || []).push(g); continue; }
		const flagOf = stems.find(st => Math.abs(g.x0 - st.x) < 0.4 * sp &&
			(st.dir === 'up' ? g.y0 < st.top + 1.0 * sp && g.y1 > st.top - 0.5 * sp : g.y1 > st.bot - 1.0 * sp && g.y0 < st.bot + 0.5 * sp));
		if (flagOf) { g.cls = 'flag'; flagOf.flags += (g.y1 - g.y0) / sp > 3.6 ? 2 : 1; continue; }
		// rests sit on or near the staff (a tall glyph far above it is e.g. the note in a metronome mark), but where
		// two parts share a staff one part's rests can be pushed well clear of it: then the same symbol is seen
		// closer in somewhere else in the chart
		const rs = staffOf(g.cy);
		const out = rs ? Math.max(rs.top - g.cy, g.cy - rs.bot, 0) / sp : 99;
		if (out > 6 || (out > 2 && !ctx.restKeys.has(sigOf(g)))) { g.cls = 'other'; continue; }
		if (out <= 2) ctx.restKeys.add(sigOf(g));
		if (ctx.learning) { votes.rest++; ctx.votes.set(sigOf(g), votes); }
		g.cls = 'rest'; g.dur = (g.y1 - g.y0) / sp >= 2.2 ? 1 : 0.5;
	}
	for (const g of G) {
		if (g.cls === 'blockRest') {
			const s = staffOf(g.cy);
			if (!s) continue;
			const onLine = y => s.lines.some(l => Math.abs(l - y) < 0.2 * sp);
			g.cls = 'rest';
			// whole rests hang from a line, half rests sit on one. Above or below the staff there's no staff line to
			// test, so trust the origin when it's on an edge: at the bottom for a half rest, at the top for a whole.
			const atBot = Math.abs(g.y1 - g.oy) < 0.1 * sp;
			const whole = onLine(g.y0) ? true : onLine(g.y1) ? false : atBot ? false : true;
			g.dur = whole ? 4 : 2;
			g.whole = whole;
		}
	}

	// dots: right of a notehead or rest, roughly level with it
	// (two dots level with the 2nd and 3rd spaces, next to a bar line, are a repeat sign)
	const repeats = []; // { x, dir, staff }
	const isRep = G.filter(g => (g.cls === 'dot' || g.cls === 'other') && (g.x1 - g.x0) < 0.75 * sp).map(g => ({ g, s: staffOf(g.cy) })).filter(o => o.s);
	for (const b of bars) for (const s of staves) {
		if (b.top > s.top + 0.3 * sp || b.bot < s.bot - 0.3 * sp) continue;
		const mid = s.lines[2];
		for (const dir of [-1, 1]) {
			const near = isRep.filter(o => o.s === s && (dir < 0 ? b.x - o.g.x1 > -0.1 * sp && b.x - o.g.x1 < 1.3 * sp : o.g.x0 - b.x > -0.1 * sp && o.g.x0 - b.x < 1.3 * sp));
			const up = near.find(o => o.g.cls === 'dot' && Math.abs(o.g.cy - (mid - sp / 2)) < 0.2 * sp), dn = near.find(o => o.g.cls === 'dot' && Math.abs(o.g.cy - (mid + sp / 2)) < 0.2 * sp);
			const pair = near.find(o => o.g.s.contours === 2 && Math.abs(o.g.cy - mid) < 0.2 * sp && (o.g.y1 - o.g.y0) > 1.1 * sp && (o.g.y1 - o.g.y0) < 1.8 * sp);
			if (!(up && dn && Math.abs(up.g.cx - dn.g.cx) < 0.2 * sp) && !pair) continue;
			(pair ? [pair] : [up, dn]).forEach(o => { o.g.rep = true; });
			repeats.push({ x: b.x, dir, staff: s });
		}
	}
	G.forEach(g => { if (g.rep) g.cls = 'repeat'; });
	const dots = G.filter(g => g.cls === 'dot');
	for (const d of dots) {
		let best = null, bd = Infinity;
		for (const h of [...heads, ...G.filter(g => g.cls === 'rest')]) {
			const dx = d.x0 - h.x1, dy = Math.abs(d.cy - h.cy);
			if (dx < -0.1 * sp || dx > 2.6 * sp || dy > (h.cls === 'rest' ? (h.y1 - h.y0) / 2 + 0.3 * sp : 0.8 * sp)) continue;
			const score = dx + 3 * dy; // a dot sits level with its own head; a neighbour a second away is closer sideways
			if (score < bd) { bd = score; best = h; }
		}
		if (best) {
			best.dotted = true;
			// a unison drawn as two different heads side by side shares one dot
			heads.forEach(h => { if (h !== best && Math.abs(h.cy - best.cy) < 0.2 * sp && d.x0 - h.x1 > -0.1 * sp && d.x0 - h.x1 < 2.6 * sp && Math.abs(h.cx - best.cx) < 2 * sp) h.dotted = true; });
		}
	}

	// ties: curves from one notehead to the next notehead of the same pitch
	const ties = [];
	for (const c of page.curves) {
		const wsp = (c.x1 - c.x0) / sp, hsp = (c.y1 - c.y0) / sp;
		if (wsp < 0.8 || hsp > 2.2) continue;
		const L = c.pts.reduce((a, p) => (p[0] < a[0] ? p : a)), R = c.pts.reduce((a, p) => (p[0] > a[0] ? p : a));
		const near = (pt, side) => heads.filter(h => Math.abs(h.cy - pt[1]) < 1.3 * sp && (side < 0 ? h.cx > pt[0] - 2.8 * sp && h.cx < pt[0] + 0.8 * sp : h.cx < pt[0] + 3.8 * sp && h.cx > pt[0] - 0.8 * sp))
			.map(h => [h, Math.abs(h.cy - pt[1]) + 0.5 * Math.abs(pt[0] - (side < 0 ? h.x1 : h.x0))]).sort((a, b) => a[1] - b[1]).map(x => x[0])[0];
		ties.push({ a: near(L, -1), b: near(R, 1), L, R });
	}

	// rests' and heads' staves
	const rests = G.filter(g => g.cls === 'rest');
	rests.forEach(r => { r.staff = staffOf(r.cy); });
	const keys = G.filter(g => g.cls === 'key');
	const fermatas = G.filter(g => g.cls === 'fermata');

	// systems: staves joined by a vertical line at their left end, else consecutive staves in groups
	const sysOf = staves.map((_, i) => i);
	// some programs draw that line in pieces (one per staff, one per gap): join pieces that touch
	const joined = [];
	for (const v of vert.slice().sort((a, b) => a.x - b.x || a.top - b.top)) {
		const j = joined.find(o => Math.abs(o.x - v.x) < 0.2 * sp && v.top <= o.bot + 0.5 * sp && v.bot >= o.top - 0.5 * sp);
		if (j) { j.top = Math.min(j.top, v.top); j.bot = Math.max(j.bot, v.bot); } else joined.push({ ...v });
	}
	for (const v of joined) for (let i = 0; i + 1 < staves.length; i++) {
		const a = staves[i], b = staves[i + 1];
		if (Math.abs(v.x - a.x0) < 1.2 * sp && v.top <= a.top + 0.3 * sp && v.bot >= b.bot - 0.3 * sp) sysOf[i + 1] = sysOf[i];
	}
	let systems = [];
	staves.forEach((s, i) => { const k = sysOf[i]; let sy = systems.find(x => x.k === k); if (!sy) { sy = { k, staves: [] }; systems.push(sy); } sy.staves.push(s); });
	const per = ctx.stavesPerSystem || med(systems.map(s => s.staves.length));
	if (systems.some(s => s.staves.length !== per) || per === 1) {
		// no joining lines (or ambiguous): fall back to the layout seen elsewhere, else pairs
		const n = per > 1 ? per : (staves.length % 2 === 0 ? 2 : staves.length % 4 === 0 ? 4 : 1);
		systems = [];
		for (let i = 0; i < staves.length; i += n) systems.push({ staves: staves.slice(i, i + n) });
		if (n !== per) ctx.issues.push(`Staves aren't joined into systems; assumed ${n} staves per system.`);
	}
	ctx.stavesPerSystem = ctx.stavesPerSystem || systems[0].staves.length;

	// text
	const out = [];
	for (const sy of systems) {
		const S = sy.staves;
		// bar lines of the system, from its top staff (every staff should agree)
		const barX = s => {
			const xs = bars.filter(b => b.top <= s.top + 0.3 * sp && b.bot >= s.bot - 0.3 * sp && b.x > s.x0 + 1.0 * sp).map(b => b.x).sort((a, b) => a - b);
			const cl = [];
			for (const x of xs) { const c = cl.at(-1); if (c && x - c[1] < 1.5 * sp) c[1] = x; else cl.push([x, x]); }
			return cl;
		};
		const bl = barX(S[0]);
		S.slice(1).forEach(s => { if (barX(s).length !== bl.length) ctx.issues.push(`A system's staves have different numbers of bar lines (${bl.length} and ${barX(s).length}).`); });
		const bounds = [];
		let start = S[0].x0;
		for (const [a, b] of bl) { bounds.push([start, a]); start = b; }
		if (S[0].x1 - start > 3 * sp) bounds.push([start, S[0].x1]);
		// a stretch with nothing sung or rested in any staff isn't a bar: a repeat sign's own width, or the new key or
		// meter announced after the last bar line of a line of music
		const holds = ([x0, x1]) => heads.some(h => S.includes(h.staff) && h.cx > x0 - 0.2 * sp && h.cx < x1 + 0.2 * sp) || rests.some(r => S.includes(r.staff) && r.cx > x0 && r.cx < x1);
		for (let i = bounds.length - 1; i >= 0; i--) if (!holds(bounds[i])) {
			if (i > 0 && i < bounds.length - 1 && bounds[i][1] - bounds[i][0] > 6 * sp) continue;
			bounds.splice(i, 1);
		}
		// time signatures: two digits stacked on a staff (only where they are printed matters: the meter of each
		// stretch between them is worked out from the bars themselves, since digits can't be told apart by shape)
		const digits = G.filter(g => g.cls === 'digit' && S.includes(staffOf(g.cy)));
		const tsX = digits.filter(d => digits.some(o => o !== d && Math.abs(o.cx - d.cx) < 0.5 * sp && Math.abs(o.cy - d.cy) > 1.2 * sp && staffOf(o.cy) === staffOf(d.cy))).map(d => d.cx);

		// a C (or a C with a stroke through it) in the middle of the staff: four quarter notes to the bar
		const commonX = digits.filter(d => { const s = staffOf(d.cy); return d.s.contours <= 3 && d.s.rTop <= 2 && Math.abs(d.cy - s.lines[2]) < 0.3 * sp && !tsX.includes(d.cx) && S.every(o => digits.some(q => staffOf(q.cy) === o && Math.abs(q.cx - d.cx) < 0.5 * sp && Math.abs(q.cy - o.lines[2]) < 0.3 * sp)); }).map(d => d.cx);

		const sysStaves = S.map((s, si) => {
			const clef = clefs.filter(c => staffOf(c.cy) === s && c.x0 < s.x0 + 6 * sp).sort((a, b) => a.x0 - b.x0)[0];
			const kind = clef ? clef.cls : (si === 0 && S.length === 2 ? 'clefG' : 'clefF');
			const base = kind === 'clefG' ? 30 - 7 : kind === 'clefF' ? 18 : 24; // diatonic number of the bottom line (G clef sounding 8vb)
			const ks = keys.filter(k => k.staff === s);
			const fifths = ks.length ? (ks.every(k => k.alter < 0) ? -ks.length : ks.every(k => k.alter > 0) ? ks.length : 0) : 0;
			return { s, si, clef: kind, base, fifths };
		});
		ctx.fifths = ctx.fifths ?? sysStaves[0].fifths;

		// three staves (e.g. S/A, Tenor, Bass): the staff where stems go both ways at the same time holds two parts
		let shared = null;
		if (S.length === 3) {
			const both = s => {
				const st = stems.filter(t => t.heads.some(h => h.staff === s));
				return st.filter(t => st.some(o => o.dir !== t.dir && Math.abs(o.x - t.x) < 2 * sp)).length / (st.length || 1);
			};
			shared = S.reduce((b, s) => (both(s) > both(b) ? s : b), S[0]);
		}
		for (const st of sysStaves) {
			const { s } = st;
			const nVoices = S.length === 2 ? 2 : S.length === 4 ? 1 : S.length === 3 ? (s === shared ? 2 : 1) : Math.max(1, Math.round(4 / S.length));
			const diat = h => st.base + Math.round((s.bot - h.cy) / (sp / 2));
			const keyAlter = (d, f) => {
				const step = STEP_NAMES[((d % 7) + 7) % 7];
				return f < 0 && FLAT_ORDER.slice(0, -f).includes(step) ? -1 : f > 0 && SHARP_ORDER.slice(0, f).includes(step) ? 1 : 0;
			};
			const measures = bounds.map(([x0, x1]) => {
				const inM = x => x >= x0 - 0.2 * sp && x < x1 - 0.2 * sp;
				// events
				const evs = [];
				for (const t of stems) {
					if (!t.heads.some(h => h.staff === s) || !inM(t.x)) continue;
					const hs = t.heads.filter(h => h.staff === s).sort((a, b) => a.cy - b.cy);
					const black = hs.some(h => h.cls === 'headBlack');
					let dur = black ? 1 / 2 ** Math.max(t.beams, t.flags) : 2;
					if (hs.some(h => h.dotted)) dur *= 1.5;
					evs.push({ x: t.x, top: t.top, bot: t.bot, dir: t.dir, heads: hs, dur, nh: hs.length, beams: Math.max(t.beams, t.flags) });
				}
				const loose = heads.filter(h => h.staff === s && !h.stems.length && inM(h.cx)).sort((a, b) => a.cx - b.cx);
				for (const h of loose) {
					// heads a second apart are drawn side by side, touching
					const e = evs.find(e => !e.dir && !e.rest && e.heads.some(o => h.x0 <= o.x1 + 0.4 * sp && h.x1 >= o.x0 - 0.4 * sp));
					if (e) { e.heads.push(h); e.heads.sort((a, b) => a.cy - b.cy); continue; }
					evs.push({ x: h.cx, dir: null, heads: [h], dur: (h.cls === 'headWhole' ? 4 : h.cls === 'headHollow' ? 2 : 1) * (h.dotted ? 1.5 : 1) });
				}
				for (const r of rests) {
					if (r.staff !== s || !inM(r.cx)) continue;
					const mid = s.lines[2];
					const v = nVoices === 1 ? 1 : r.cy < mid - 0.75 * sp ? 1 : r.cy > mid + 0.75 * sp ? 2 : 0;
					evs.push({ x: r.cx, rest: true, v, dur: r.dur * (r.dotted ? 1.5 : 1), whole: r.whole });
				}
				// split into voices: each event gets a mask (1 = upper part, 2 = lower part, 3 = both)
				evs.sort((a, b) => a.x - b.x);
				for (const e of evs) {
					if (nVoices === 1) { e.mask = 1; continue; }
					if (e.rest) { e.mask = e.v || 3; e.soft = !e.v; continue; }
					// several heads on one stem: both parts share the stem, unless the other part has its own stem here
					const partner = e.dir && evs.some(o => o !== e && o.dir && o.dir !== e.dir && Math.abs(o.x - e.x) < 2 * sp);
					e.mask = e.heads.length >= 2 && !partner ? 3 : e.dir === 'up' ? 1 : e.dir === 'down' ? 2 : 3;
					e.soft = !e.dir && e.heads.length < 2;
				}
				if (nVoices > 1) {
					// a stemless head or a rest on the middle line belongs to both parts, except where one has something of its own
					const own = [1, 2].map(b => evs.filter(e => !e.soft && e.mask & b));
					for (const e of evs) if (e.soft) {
						e.mask = [1, 2].reduce((m, b, i) => m | (own[i].some(o => Math.abs(o.x - e.x) < 1.5 * sp) ? 0 : b), 0) || 3;
						own.forEach((l, i) => { if (e.mask & (1 << i)) l.push(e); });
					}
				}
				const V = voicesOf(evs, nVoices);
				const firstX = Math.min(x1, ...V.flat().map(e => e.x));
				const kc = keyChanges.find(k => k.staff === s && k.x > x0 - 1.5 * sp && k.x < firstX);
				return { x0, x1, evs, nVoices, voices: V, ts: tsX.concat(commonX).some(x => x >= x0 - 0.5 * sp && x < firstX), common: commonX.some(x => x >= x0 - 0.5 * sp && x < firstX), kc };
			});
			let fifthsNow = st.fifths;
			for (const m of measures) { if (m.kc) fifthsNow = m.kc.fifths; m.fifths = fifthsNow; }

			// pitches, with accidentals carrying through the bar
			for (const m of measures) {
				const memo = new Map();
				const all = m.evs.flatMap(e => e.heads || []).sort((a, b) => a.cx - b.cx);
				for (const h of all) {
					const d = diat(h);
					if (h.accs && h.accs.length) memo.set(d, h.accs[0].alter);
					h.alter = memo.has(d) ? memo.get(d) : keyAlter(d, m.fifths);
					h.d = d;
				}
			}
			// where to breathe: after the note before the comma; over the staff for everyone on it, at its foot for the lower part
			for (const g of G.filter(g => g.cls === 'breath' && staffOf(g.cy) === s && g.cy > s.top - 4 * sp && g.cy < s.bot + 3 * sp)) {
				const m = measures.find(m => g.cx >= m.x0 && g.cx < m.x1 + 0.5 * sp);
				if (!m) continue;
				const who = m.nVoices > 1 && g.cy > s.lines[2] ? [1] : m.voices.map((_, i) => i);
				for (const i of who) { const e = m.evs.filter(e => !e.rest && e.mask & (1 << i) && e.heads.some(h => h.x1 < g.cx)).at(-1); if (e) e.breath = (e.breath || 0) | (1 << i); }
			}
			// lyrics under this staff
			const next = S[st.si + 1];
			const lyr = page.words.filter(w => w.y > s.bot + 0.6 * sp && w.y < (next ? next.top - 0.3 * sp : s.bot + 9 * sp) && w.x0 > s.x0 + 2 * sp && !/^\d+$/.test(w.text));
			const bandBot = next ? next.top - 0.3 * sp : s.bot + 9 * sp;
			const hyph = page.segs.map(norm).filter(g => Math.abs(g.y1 - g.y2) < 0.2 * sp && g.x2 - g.x1 > 0.3 * sp && g.x2 - g.x1 < 2.5 * sp && g.t < 0.4 * sp && g.y1 > s.bot + 1.5 * sp && g.y1 < bandBot)
				.map(g => ({ x0: g.x1, x1: g.x2, y: g.y1 }));
			// hyphens sit at x-height, a little above the words' baseline
			hyph.forEach(h => { const w = lyr.find(w => Math.abs(w.y - h.y) < 1.2 * sp); if (w) h.y = w.y; });
			out.push({ sys: sy, staff: st, repeats, measures, lyrics: lyr, hyphens: hyph.filter(h => lyr.some(w => w.y === h.y)), sp });
		}
	}

	// ties (now that heads have pitches)
	for (const t of ties) {
		if (t.a && t.b && t.a !== t.b && t.a.d === t.b.d && t.a.staff === t.b.staff) { t.a.ts = true; t.b.te = true; t.b.alter = t.a.alter; }
		// ties cut by a system break: nothing of that staff beyond the loose end
		else if (t.a && !t.b && t.a.staff && !heads.some(h => h.staff === t.a.staff && h.cx > t.R[0] && h.cx < t.a.staff.x1)) t.a.ts = true;
		else if (t.b && !t.a && t.b.staff && !heads.some(h => h.staff === t.b.staff && h.cx < t.L[0] && h.cx > t.b.staff.x0)) t.b.te = true;
	}
	// fermatas: over the nearest event on the nearest staff
	for (const f of fermatas) {
		const s = staffOf(f.cy);
		const cand = heads.filter(h => h.staff === s && Math.abs(h.cx - f.cx) < 1.5 * sp);
		cand.forEach(h => { h.ferm = true; });
	}
	// triplets: a "3" with a bracket either side, or centred on a beam over three notes, makes its notes two-thirds as long
	const scaled = new Set();
	for (const w of page.words.filter(w => /^3$/.test(w.text))) {
		const cy = w.y - w.size * 0.35, cx = (w.x0 + w.x1) / 2;
		// the staff whose edge it is nearest (between two staves, the one whose notes reach closest); above the middle line
		// means the upper part
		const edge = o => { const s = o.staff.s; return cy < s.top ? s.top - cy : cy > s.bot ? cy - s.bot : 0; };
		const reach = o => Math.min(edge(o), ...o.measures.flatMap(m => m.evs).filter(e => e.top !== undefined && Math.abs(e.x - cx) < 6 * sp).map(e => (cy < e.top ? e.top - cy : cy > e.bot ? cy - e.bot : 0)));
		const byEdge = out.slice().sort((a, b) => edge(a) - edge(b)).slice(0, 2);
		let best = byEdge[0], bd = best ? edge(best) : Infinity;
		if (byEdge.length > 1 && bd > 0 && edge(byEdge[1]) < 8 * sp && reach(byEdge[1]) < reach(best) - 0.5 * sp) best = byEdge[1];
		if (!best || bd > 8 * sp) continue; // a bracket over notes on ledger lines sits well clear of the staff
		const s = best.staff.s, vi = best.measures[0] && best.measures[0].voices.length > 1 && cy > (s.top + s.bot) / 2 ? 1 : 0;
		const m = best.measures.find(m => cx >= m.x0 - sp && cx < m.x1);
		if (!m) continue;
		const v = m.voices[vi];
		// bracket arms: thin, nearly level (they follow the notes' slope a little), level with the 3 where they meet it
		const hz = page.segs.map(norm).filter(g => g.t < 0.3 * sp && g.x2 - g.x1 > 1.5 * sp && Math.abs(g.y2 - g.y1) < 0.3 * (g.x2 - g.x1));
		const left = hz.filter(g => g.x2 <= w.x0 + 0.3 * sp && g.x2 > w.x0 - 1.5 * sp && Math.abs(g.y2 - cy) < 1.2 * sp).sort((a, b) => b.x2 - a.x2)[0];
		const right = hz.filter(g => g.x1 >= w.x1 - 0.3 * sp && g.x1 < w.x1 + 1.5 * sp && Math.abs(g.y1 - cy) < 1.2 * sp).sort((a, b) => a.x1 - b.x1)[0];
		let grp;
		if (left && right) grp = v.filter(e => e.x >= left.x1 - 0.8 * sp && e.x <= right.x2 + 0.8 * sp);
		else {
			// no bracket: it must sit centred just over (or under) a beam; a bare "3" elsewhere is likely a bar number
			const beam = page.segs.map(norm).find(g => g.t >= 0.3 * sp && g.t <= 0.9 * sp && g.x2 - g.x1 > 1.5 * sp &&
				Math.abs((g.x1 + g.x2) / 2 - cx) < 1.3 * sp && Math.abs((g.y1 + g.y2) / 2 - cy) < 2.0 * sp);
			if (!beam) continue;
			grp = v.filter(e => e.x >= beam.x1 - 0.5 * sp && e.x <= beam.x2 + 0.5 * sp);
			// (three equal parts, some of them split in two or joined)
			const tot = grp.reduce((a, e) => a + e.dur, 0) / 3;
			if (grp.length !== 3 && !(grp.length > 1 && grp.length < 7 && Math.abs(Math.log2(tot) % 1) < EPS)) continue;
		}
		// the other part on the staff joins in when it shares those stems (notes at every one of the same places)
		const other = m.voices[1 - vi];
		const twin = other && grp.length >= 2 ? grp.map(e => other.find(o => Math.abs(o.x - e.x) < 0.3 * sp)) : [];
		if (twin.length && twin.every(Boolean)) grp = grp.concat(twin);
		for (const { ev } of grp) if (!scaled.has(ev)) { scaled.add(ev); ev.scale = 2 / 3; }
	}

	// lyrics: each word goes to the notes it sits under (or over)
	const lay = (lyr, hyphens, evs) => {
		const nearestX = x => evs.reduce((b, e) => (Math.abs(e.head.cx - x) < Math.abs(b - x) ? e.head.cx : b), Infinity);
		// a word made of separate text runs that sit under different notes is several syllables printed
		// without a hyphen (engravers drop it when space is tight)
		const words = lyr.flatMap(w => {
			// "oh,moon": a new word right after a comma
			const cut = /^(.*[a-z][,;!?])([a-z].*)$/i.exec(w.text);
			if (cut && (w.parts || []).length < 2) { const x = w.x0 + (w.x1 - w.x0) * cut[1].length / w.text.length; return [{ ...w, text: cut[1], x1: x - 0.1 * w.size, parts: null }, { ...w, text: cut[2], x0: x, parts: null }]; }
			return [w];
		}).flatMap(w => {
			const ps = w.parts || [];
			// (some programs place every letter on its own: then runs say nothing about syllables)
			if (ps.length < 2 || med(ps.map(pt => pt.text.length)) < 2) return [w];
			const xs = ps.map(pt => nearestX((pt.x0 + pt.x1) / 2));
			if (new Set(xs).size < 2) return [w];
			// re-join neighbouring pieces under the same note (kerning also starts new pieces)
			const syls = [];
			ps.forEach((pt, i) => { const last = syls.at(-1); if (last && (last.nx === xs[i] || ((last.text.length < 2 || pt.text.length < 2) && pt.x0 - last.x1 < 0.08 * w.size))) { last.text += pt.text; last.x1 = pt.x1; } else syls.push({ ...pt, nx: xs[i] }); });
			return syls.map((pt, i) => ({ ...w, text: pt.text + (i < syls.length - 1 ? '-' : ''), x0: pt.x0, x1: pt.x1 }));
		}).map(w => ({ ...w })).sort((a, b) => a.x0 - b.x0);
		// hyphens drawn as short lines between syllables
		for (const h of hyphens) {
			const left = words.filter(w => w.x1 <= h.x1 + 0.5 && Math.abs(w.y - h.y) < 1.2 * sp).sort((a, b) => b.x1 - a.x1)[0];
			if (left && !/[-–]$/.test(left.text)) left.text += '-';
			// a hyphen at the start of a line continues the last syllable of the line before
			if (!left) { const right = words.filter(w => w.x0 >= h.x0 && Math.abs(w.y - h.y) < 1.2 * sp).sort((a, b) => a.x0 - b.x0)[0]; if (right) right.afterHyphen = true; }
		}
		// syllables printed touching (no room for a hyphen) belong to one word
		for (let i = 0; i + 1 < words.length; i++) {
			const a = words[i], b = words[i + 1];
			if (Math.abs(a.y - b.y) < 0.3 * a.size && (b.x0 - a.x1 < 0.06 * a.size || (b.tj && b.x0 - a.x1 < 0.6 * a.size)) && !/[-–]$/.test(a.text)) a.text += '-';
		}
		const syl = [];
		for (const w of words) {
			if (/^[-–—]+$/.test(w.text)) { if (syl.length) syl.at(-1).cont = true; continue; }
			if (/^_+$/.test(w.text)) continue;
			const cx = (w.x0 + w.x1) / 2;
			let best = null, bd = Infinity;
			for (const e of evs) {
				const d = Math.min(Math.abs(cx - e.head.cx), Math.abs(w.x0 - e.head.x0));
				if (d < bd) { bd = d; best = e; }
			}
			if (best && bd < 3 * sp) syl.push({ text: w.text.replace(/[-–]$/, ''), cont: /[-–]$/.test(w.text), x: best.head.cx, afterHyphen: !!w.afterHyphen });
		}
		return syl;
	};
	const give = (syl, evs, bit, replace) => syl.forEach(item => {
		// (parts a second apart are drawn side by side: take the part's nearest note)
		const e = evs.reduce((b, e) => (!b || Math.abs(e.head.cx - item.x) < Math.abs(b.head.cx - item.x) ? e : b), null);
		if (!e || Math.abs(e.head.cx - item.x) > 1.5 * sp) return;
		const ly = e.ev.ly = e.ev.ly || {};
		if (replace || !ly[bit]) ly[bit] = item;
	});
	const hyphensIn = (top, bot, words) => {
		const hs = page.segs.map(norm).filter(g => Math.abs(g.y1 - g.y2) < 0.2 * sp && g.x2 - g.x1 > 0.3 * sp && g.x2 - g.x1 < 2.5 * sp && g.t < 0.4 * sp && g.y1 > top && g.y1 < bot).map(g => ({ x0: g.x1, x1: g.x2, y: g.y1 }));
		// hyphens sit at x-height, a little above the words' baseline
		hs.forEach(h => { const w = words.find(w => Math.abs(w.y - h.y) < 1.2 * sp); if (w) h.y = w.y; });
		return hs.filter(h => words.some(w => w.y === h.y));
	};
	const sung = (o, vi) => o.measures.flatMap(m => m.voices[vi] || []).filter(e => e.head);
	for (const sy of systems) {
		const O = out.filter(o => o.sys === sy);
		if (O.length !== 2 || !O.every(o => o.measures[0] && o.measures[0].nVoices === 2)) {
			for (const o of O) { const evs = o.measures.flatMap(m => m.voices.flat()).filter(e => e.head), syl = lay(o.lyrics, o.hyphens, evs); [0, 1].forEach(v => give(syl, sung(o, v), v + 1, false)); }
			continue;
		}
		// two parts to a staff: words between the staves belong to everyone unless a part has its own line of words:
		// over the top staff for the tenor, just over the lower staff for the baritone, below it for the bass
		const [A, B] = O, a = A.staff.s, b = B.staff.s, i = staves.indexOf(a), j = staves.indexOf(b);
		const ceil = Math.max(0, i > 0 ? staves[i - 1].bot + 1.5 * sp : 0, a.top - 9 * sp), floor = Math.min(page.h, b.bot + 9 * sp, j + 1 < staves.length ? staves[j + 1].top - 4 * sp : page.h);
		const band = (t, u) => page.words.filter(w => w.y > t && w.y < u && w.x0 > a.x0 + 2 * sp && !/^\d+$/.test(w.text));
		const rowsOf = ws => { const r = []; for (const w of ws.slice().sort((p, q) => p.y - q.y)) { const l = r.find(r => Math.abs(r[0].y - w.y) < 0.35 * w.size); if (l) l.push(w); else r.push([w]); } return r; };
		const mid = rowsOf(band(a.bot + 0.6 * sp, b.top - 0.3 * sp));
		if (!mid.length) continue;
		const size = med(mid.flat().map(w => w.size)), slant = med(mid.flat().map(w => (w.it ? 1 : 0))), isLyric = w => Math.abs(w.size - size) < 0.05 * size && !w.it === !slant && /[a-z]|^[-–]+$/i.test(w.text);
		const verses = mid.length > 1 && mid.every(r => /^\d\.?$/.test(r.slice().sort((p, q) => p.x0 - q.x0)[0].text));
		const near = (r, evs) => r.filter(w => evs.some(e => Math.abs(e.head.cx - (w.x0 + w.x1) / 2) < 2 * sp || Math.abs(e.head.x0 - w.x0) < 2 * sp)).length >= 0.6 * r.length;
		// a line of words that runs only under some notes can sit alone between the staves and belong to the lower one
		// (the space between two lines of music can hold the bass's words of the one above, the tenor's of the one below, or
		// both: a single row goes to the side whose usual distance it keeps)
		const above = rowsOf(band(ceil, a.top - 0.6 * sp).filter(isLyric)), under = rowsOf(band(b.bot + 0.6 * sp, floor).filter(isLyric));
		const dOver = r => (a.top - r[0].y) / sp, dUnder = r => (r[0].y - b.bot) / sp, L = ctx.rowGap;
		if (ctx.learning) {
			if (i === 0 || above.length > 1) { if (above.length) L.over.push(dOver(above.at(-1))); }
			if (j + 1 >= staves.length || under.length > 1) { if (under.length) L.under.push(dUnder(under[0])); }
		}
		const usual = (l, d) => (l.length ? Math.abs(med(l) - d) : 1.5);
		const mineOver = r => !r || i === 0 || above.length > 1 || usual(L.over, dOver(r)) <= usual(L.under, (r[0].y - staves[i - 1].bot) / sp);
		const mineUnder = r => !r || j + 1 >= staves.length || under.length > 1 || usual(L.under, dUnder(r)) < usual(L.over, (staves[j + 1].top - r[0].y) / sp);
		const top = above.at(-1), over = mineOver(top) ? top : undefined, low4 = mineUnder(under[0]) ? under[0] : undefined, same = over && mid.length === 1 && mid[0].filter(w => over.some(o => o.text === w.text)).length > 0.7 * mid[0].length;
		const main = same ? null : mid.length > 1 || (mid[0][0].y - a.bot) < (b.top - mid[0][0].y) + 2 * sp ? mid[0] : null;
		const all = [0, 1].flatMap(v => sung(A, v));
		if (main) {
			const syl = lay(main, hyphensIn(a.bot + 1.5 * sp, b.top - 0.3 * sp, main), all);
			[[A, 0], [A, 1], [B, 0], [B, 1]].forEach(([o, v]) => give(syl, sung(o, v), v + 1, false));
		}
		const low = verses ? null : mid.length > 1 ? mid.at(-1) : main ? null : mid[0];
		const own = [[A, 0, over, ceil, a.top], [B, 0, low, a.bot, b.top], [B, 1, low, a.bot, b.top], [B, 1, low4, b.bot, floor]];
		for (const [o, v, row, t, u] of own) if (row) { const evs = sung(o, v); if (near(row, evs)) give(lay(row, hyphensIn(t, u, row), evs), evs, v + 1, true); }
	}
	return out;
}

/* ---------- making a bar add up ---------- */
const EPS = 1e-6;
/* How badly one staff's bar fits: parts that don't fill the bar, notes sounding out of the order they're printed in,
   and one symbol that would have to happen at two different times. ref: [x, beat] pairs known from another staff. */
function barCost(voices, want, sp, ref, open) {
	let c = 0;
	const at = new Map(), cols = [];
	voices.forEach((v, vi) => {
		let q = 0;
		for (const e of v) {
			const on = q;
			if (!e.whole && !(e.head && e.head.cls === 'headWhole')) {
				if (at.has(e.ev) && Math.abs(at.get(e.ev) - on) > EPS) c += 6;
				at.set(e.ev, on);
				cols.push([e.head ? e.head.cx : e.x, on, vi]);
			}
			q += e.whole ? want : e.dur;
		}
		const miss = Math.abs(q - want);
		if (miss > EPS) c += open && q < want ? 1 : 10 + 2 * miss;
	});
	for (let i = 0; i < cols.length; i++) for (let j = i + 1; j < cols.length; j++) {
		const a = cols[i], b = cols[j];
		if (a[2] === b[2]) continue;
		const dx = b[0] - a[0], dq = b[1] - a[1];
		if (Math.abs(dx) < 0.5 * sp ? Math.abs(dq) > EPS : Math.abs(dx) > 1.6 * sp && dx * dq < -EPS) c += 2;
	}
	if (ref) for (const [x, on] of cols) {
		const r = ref.find(p => Math.abs(p[0] - x) < 0.5 * sp);
		if (r && Math.abs(r[1] - on) > EPS) c += 2;
	}
	return c;
}
const beatsOf = (voices, want) => voices.flatMap(v => { let q = 0; return v.map(e => { const r = [e.head ? e.head.cx : e.x, q, e]; q += e.whole ? want : e.dur; return r; }); })
	.filter(r => !r[2].whole && !(r[2].head && r[2].head.cls === 'headWhole')).map(r => [r[0], r[1]]);

/* Re-read a staff's bar that doesn't add up: try giving shared rests and stemless notes to one part or the other,
   and as a last resort a different length for one symbol. Few changes win over many. */
function solveBar(m, want, sp, ref, open) {
	const n = m.nVoices;
	const cost = () => barCost(voicesOf(m.evs, n), want, sp, ref, open);
	const base = cost();
	if (base < 1.5) return { cost: base, guess: 0 };
	const moves = [];
	for (const e of m.evs) {
		if (n > 1) for (const k of [1, 2, 3]) if (k !== e.mask) {
			const own = e.rest ? e.v || 3 : e.dir === 'up' ? 1 : e.dir === 'down' ? 2 : 3;
			const p = !e.dir && !e.rest ? 0.4 : e.rest ? (own === 3 || k === own ? 0.4 : k === 3 ? 1 : 2.5) : k === own ? 0.2 : k === 3 ? 1.5 : 5;
			moves.push({ e, set: { mask: k }, p, guess: p > 2 ? 1 : 0 });
		}
		if (!e.whole) {
			// parts moving together often share one printed dot
			const twinDot = !e.rest && !e.heads.some(h => h.dotted) && m.evs.some(o => o !== e && !o.rest && Math.abs(o.x - e.x) < 2 * sp && o.heads.some(h => h.dotted) && Math.abs(o.dur - 1.5 * e.dur) < EPS);
			if (twinDot) moves.push({ e, set: { mul: 1.5 }, p: 0.5, guess: 0 });
			for (const f of [1.5, 2 / 3, 2, 0.5]) moves.push({ e, set: { mul: f }, p: 5 + (f === 2 || f === 0.5 ? 1 : 0), guess: 1 });
			if (e.scale) moves.push({ e, set: { scale: undefined }, p: 3, guess: 1 });
		}
	}
	// three equal neighbours in a part can be an unmarked triplet
	voicesOf(m.evs, n).forEach(v => { for (let i = 0; i + 2 < v.length; i++) {
		const g = v.slice(i, i + 3);
		if (g.every(e => !e.ev.scale && Math.abs(e.dur - g[0].dur) < EPS && e.dur <= 1)) moves.push({ g: g.map(e => e.ev), p: 4, guess: 1 });
	} });
	const apply = mv => {
		if (mv.g) { mv.g.forEach(e => { e.scale = 2 / 3; }); return () => mv.g.forEach(e => { delete e.scale; }); }
		const old = {};
		for (const k in mv.set) { old[k] = mv.e[k]; mv.e[k] = mv.set[k]; }
		return () => { for (const k in old) if (old[k] === undefined) delete mv.e[k]; else mv.e[k] = old[k]; };
	};
	let best = { c: base, list: [] };
	let front = [{ list: [], p: 0 }];
	for (let depth = 1; depth <= 4; depth++) {
		const next = [];
		for (const f of front) {
			const undo = f.list.map(apply);
			for (const mv of moves) {
				if (f.list.some(o => o.e && o.e === mv.e && Object.keys(o.set)[0] === Object.keys(mv.set || {})[0]) || f.list.includes(mv)) continue;
				const p = f.p + mv.p;
				if (p >= best.c) continue;
				const u = apply(mv), c = cost() + p;
				u();
				const list = [...f.list, mv];
				if (c < best.c - EPS) best = { c, list };
				next.push({ list, p, c });
			}
			undo.reverse().forEach(u => u());
		}
		if (best.c < 2) break;
		front = next.sort((a, b) => a.c - b.c).slice(0, 40);
	}
	best.list.forEach(apply);
	return { cost: cost(), guess: best.list.reduce((a, m) => a + m.guess, 0), changed: best.list.length };
}

/* ---------- words that steer the performance ---------- */
/* Repeats' endings, D.S. / D.C. / Fine / To Coda, segno and coda signs, tempo and swing. */
function readRoadmap(page, rows, sp, ctx) {
	const top = rows[0].staff.s, bars = rows[0].measures;
	const prevBot = Math.max(0, ...ctx.sysBots.filter(y => y < top.top - sp));
	const inBand = y => y > Math.max(prevBot + sp, top.top - 14 * sp) && y < top.top - 0.2 * sp;
	const bot = rows.at(-1).staff.s.bot, nextTop = Math.min(Infinity, ...ctx.sysTops.filter(y => y > bot));
	const below = y => y > bot && y < bot + 10 * sp && y - bot < nextTop - y;
	const barAt = x => bars.findIndex(m => x >= m.x0 - 1.5 * sp && x < m.x1 - 0.3 * sp);
	const out = bars.map(() => ({}));
	// words on one line, joined when close
	const ws = page.words.filter(w => inBand(w.y) || below(w.y)).sort((a, b) => a.y - b.y || a.x0 - b.x0);
	const phrases = [];
	for (const w of ws.sort((a, b) => Math.round(a.y) - Math.round(b.y) || a.x0 - b.x0)) {
		const p = phrases.at(-1);
		if (p && Math.abs(p.y - w.y) < 1.5 && w.x0 - p.x1 < 1.2 * w.size) { p.text += ' ' + w.text; p.x1 = w.x1; } else phrases.push({ text: w.text, x0: w.x0, x1: w.x1, y: w.y, size: w.size });
	}
	for (const p of phrases) {
		const t = p.text.replace(/\s+/g, ' ').trim();
		// these are set up against the end of their bar, or start under its last note and run past it
		const flush = bars.findIndex(m => Math.abs(p.x1 - m.x1) < 1.2 * sp), from = bars.findIndex(m => p.x0 + sp < m.x1);
		const b = flush >= 0 ? flush : from >= 0 ? from : bars.length - 1;
		if (/\bD\.?\s?S\.?(\s|$)|dal segno/i.test(t) && /^(D\.?\s?S\.?|dal segno)/i.test(t)) out[b].ds = true;
		else if (/^(D\.?\s?C\.?(\s|$)|da capo)/i.test(t)) out[b].dc = true;
		else if (/^to coda/i.test(t)) out[b].tocoda = true;
		else if (/^fine$/i.test(t)) out[b].fine = true;
		else if (/^coda$/i.test(t)) { const k = barAt((p.x0 + p.x1) / 2); if (k >= 0) out[k].coda = true; }
		const tm = /=\s*(?:ca?\.?\s*)?(\d{2,3})\b/.exec(t);
		if (tm && inBand(p.y) && +tm[1] >= 30 && +tm[1] <= 300) {
			const g = page.glyphs.filter(g => g.x1 < p.x1 && g.x0 > p.x0 - 6 * sp && Math.abs(g.y1 - p.y) < 1.2 * sp).sort((a, b) => a.x0 - b.x0);
			const note = g.find(o => (o.y1 - o.y0) > 1.2 * (o.x1 - o.x0) && o.s.contours <= 2);
			const half = note && note.s.contours === 2;
			const k = Math.max(0, barAt(p.x0));
			out[k].tempo = +tm[1] * (half ? 2 : 1);
		}
	}
	// signs: a coda is a cross on a ring (four holes), a segno a leaning S with a stroke and two dots
	for (const g of page.glyphs) {
		const w = (g.x1 - g.x0) / sp, h = (g.y1 - g.y0) / sp;
		if (g.y1 > top.top - 0.8 * sp || rows[0].measures.some(m => m.evs.some(e => (e.heads || []).some(o => o.x0 > g.x0 && o.x0 - g.x1 < 2 * sp && Math.abs(o.cy - (g.y0 + g.y1) / 2) < sp)))) continue;
		if (!inBand(g.y1) || h < 2 || h > 4.5 || w < 1.4 || w > 4.2 || g.s.contours < 3) continue;
		const k = barAt((g.x0 + g.x1) / 2); if (k < 0) continue;
		const coda = Math.abs(w / h - 1) < 0.25 && g.s.contours >= 4 && g.s.rMid <= 1 || g.s.contours >= 5;
		const nearEnd = bars[k].x1 - (g.x0 + g.x1) / 2 < 0.35 * (bars[k].x1 - bars[k].x0);
		if (coda) { if (nearEnd && !out[k].coda) out[k].tocoda = true; else out[k].coda = true; } else out[k].segno = true;
	}
	// first and second endings: a line over the bars with a hook down at its left end and "1." beside it
	const hz = page.segs.map(norm).filter(g => g.t < 0.3 * sp && Math.abs(g.y1 - g.y2) < 0.2 * sp && g.x2 - g.x1 > 3 * sp && inBand(g.y1));
	const vt = page.segs.filter(g => Math.abs(g.x1 - g.x2) < 0.15 * sp && g.t < 0.3 * sp).map(g => ({ x: g.x1, top: Math.min(g.y1, g.y2), bot: Math.max(g.y1, g.y2) }));
	for (const l of hz) {
		if (!vt.some(v => Math.abs(v.x - l.x1) < 0.3 * sp && Math.abs(v.top - l.y1) < 0.4 * sp && v.bot - v.top > 0.7 * sp && v.bot < top.top + 0.5 * sp)) continue;
		const num = page.words.filter(w => w.x0 > l.x1 - 0.2 * sp && w.x0 < l.x1 + 4 * sp && w.y > l.y1 && w.y < l.y1 + 3.5 * sp).sort((a, b) => a.x0 - b.x0).map(w => w.text).join('');
		let nums = (/^[\d.,\s–-]+$/.test(num) ? num.match(/\d/g) : null);
		// numbers drawn in a music font come through as shapes: the bracket that follows on from another is the second ending
		if (!nums && !num && page.glyphs.some(g => g.x0 > l.x1 && g.x1 < l.x1 + 4 * sp && g.y0 > l.y1 - 0.3 * sp && g.y1 < l.y1 + 3.5 * sp)) nums = [hz.some(o => o !== l && Math.abs(o.x2 - l.x1) < 1.5 * sp && Math.abs(o.y1 - l.y1) < 0.4 * sp) ? 2 : 1];
		if (!nums) continue;
		const a = bars.findIndex(m => Math.abs(m.x0 - l.x1) < 3 * sp || (l.x1 >= m.x0 && l.x1 < m.x1 - 2 * sp));
		if (a < 0) continue;
		let z = a; while (z + 1 < bars.length && bars[z + 1].x0 < l.x2 - 2 * sp) z++;
		const closed = vt.some(v => Math.abs(v.x - l.x2) < 0.3 * sp && Math.abs(v.top - l.y1) < 0.4 * sp && v.bot - v.top > 0.7 * sp);
		for (let k = a; k <= z; k++) out[k].ending = nums.map(Number);
		out[a].endStart = true; out[z].endStop = closed ? 'stop' : 'discontinue';
	}
	// repeat signs count when the staves agree
	const reps = rows.flatMap(r => r.repeats).filter(r => rows.some(o => o.staff.s === r.staff));
	bars.forEach((m, k) => {
		const has = (x, dir) => rows.filter(o => reps.some(r => r.staff === o.staff.s && r.dir === dir && Math.abs(r.x - x) < 1.6 * sp)).length * 2 >= rows.length;
		if (has(m.x0, 1) || (k === 0 && has(top.x0, 1))) out[k].fwd = true;
		if (has(m.x1, -1)) out[k].bwd = true;
	});
	return out;
}

/* ---------- whole document ---------- */
const r1 = v => Math.round(v * 10) / 10;
export function buildScore(pages) {
	const ctx = { issues: [], fifths: null, stavesPerSystem: 0, restKeys: new Set(), votes: new Map(), learning: true, sysBots: [], rowGap: { over: [], under: [] } };
	pages.forEach(p => readPage(p, ctx)); // a first look, to learn which symbols are rests in this chart's font
	ctx.issues = []; ctx.fifths = null; ctx.learning = false;
	const parts = PARTS.map(name => ({ name, measures: [] }));
	const bars = []; // per bar: where it is on the page, its staves, and its road signs
	const layout = { pages: pages.map(p => [r1(p.w), r1(p.h)]), systems: [], bars: [] };
	let title = '', arranger = '', swing = false, clefs = ['clefG', 'clefG', 'clefF', 'clefF'];
	pages.forEach((page, pi) => {
		const staffRows = readPage(page, ctx);
		if (pi === 0) {
			const firstTop = Math.min(...staffRows.map(r => r.staff.s.top), page.h);
			const above = page.words.filter(w => w.y < firstTop);
			const big = above.slice().sort((a, b) => b.size - a.size);
			if (big.length) {
				const sz = big[0].size;
				title = above.filter(w => Math.abs(w.size - sz) < 0.5 && Math.abs(w.y - big[0].y) < sz).sort((a, b) => a.x0 - b.x0).map(w => w.text).join(' ');
			}
			const arr = above.filter(w => /^arr/i.test(w.text));
			if (arr.length) arranger = above.filter(w => Math.abs(w.y - arr[0].y) < 2 && w.x0 >= arr[0].x0).sort((a, b) => a.x0 - b.x0).map(w => w.text).join(' ').replace(/^arr(anged|angement)?\.?( by)?:?\s*/i, '');
			swing = above.some(w => /^(swing|swung|shuffle)\b/i.test(w.text.replace(/^[^a-z]+/i, '')) && Math.abs(w.size - (big[0] || w).size) > 1);
		}
		const bySys = new Map();
		for (const r of staffRows) { if (!bySys.has(r.sys)) bySys.set(r.sys, []); bySys.get(r.sys).push(r); }
		ctx.sysBots = [...bySys.values()].map(rows => rows.at(-1).staff.s.bot);
		ctx.sysTops = [...bySys.values()].map(rows => rows[0].staff.s.top);
		for (const rows of bySys.values()) {
			const n = rows[0].measures.length, sp = rows[0].sp;
			const lanes = [];
			rows.forEach(r => r.measures[0] && r.measures[0].voices.forEach((_, vi) => lanes.push({ r, vi })));
			if (lanes.length !== 4) ctx.issues.push(`Found ${lanes.length} voices in a system instead of 4.`);
			lanes.slice(0, 4).forEach((ln, k) => { clefs[k] = ln.r.staff.clef; });
			const road = readRoadmap(page, rows, sp, ctx);
			const si = layout.systems.length, S = rows.map(r => r.staff.s);
			layout.systems.push({ p: pi, x0: r1(S[0].x0), x1: r1(S[0].x1), sp: r1(sp), st: S.map(s => [r1(s.top), r1(s.bot)]) });
			for (let mi = 0; mi < n; mi++) {
				const ms = rows.map(r => r.measures[mi]).filter(Boolean);
				bars.push({ rows, mi, ms, sp, si, lanes: lanes.slice(0, 4), ts: ms.some(m => m.ts), road: road[mi], fifths: ms[0].fifths });
			}
		}
	});
	// meter: the most common bar length, worked out separately for each stretch between printed time signatures
	const nBars = bars.length;
	const lenOf = v => v.reduce((a, e) => a + (e.whole ? 0 : e.dur), 0);
	const lens = bars.map(b => { // the length most of the bar's parts agree on
		const ls = b.lanes.map(ln => lenOf(b.rows.find(r => r === ln.r).measures[b.mi]?.voices[ln.vi] || [])).filter(l => l > 0);
		return ls.length ? commonest(ls) : 0;
	});
	const starts = [0, ...bars.map((b, i) => (b.ts && i > 0 ? i : -1)).filter(i => i > 0)];
	const barLen = new Array(nBars);
	starts.forEach((a, k) => {
		const b = starts[k + 1] ?? nBars;
		// a pickup bar at the very start doesn't vote unless it's all there is
		const ls = lens.slice(a, b), vote = a === 0 && ls.length > 1 ? ls.slice(1) : ls;
		const len = bars[a] && bars[a].ms.some(m => m.common) ? 4 : commonest(vote);
		for (let i = a; i < b; i++) barLen[i] = len;
	});
	// every bar: make its parts add up, the staff that already does helping the one that doesn't
	const doubts = [];
	bars.forEach((b, i) => {
		const want = barLen[i], open = i === 0 || i === nBars - 1;
		// a pickup, or a bar split by a repeat sign: all parts agree on something shorter
		const own = b.lanes.map(ln => lenOf(b.rows.find(r => r === ln.r).measures[b.mi]?.voices[ln.vi] || []));
		const split = own.every(l => l > 0 && Math.abs(l - own[0]) < EPS) && own[0] < want && !b.ms.some(m => m.evs.some(e => e.whole));
		b.len = split ? own[0] : want;
		const st = b.ms.map(m => ({ m, c: barCost(voicesOf(m.evs, m.nVoices), b.len, b.sp, null, open) }));
		st.sort((x, y) => x.c - y.c);
		let ref = null;
		for (const o of st) {
			const r = solveBar(o.m, b.len, b.sp, ref, open);
			if (r.cost < 1.5) ref = (ref || []).concat(beatsOf(voicesOf(o.m.evs, o.m.nVoices), b.len));
			o.m.guess = r.guess; o.m.cost = r.cost;
		}
	});
	bars.forEach((b, i) => {
		const anchors = new Map(), spots = [];
		b.lanes.forEach((ln, k) => {
			const m = b.rows.find(r => r === ln.r).measures[b.mi];
			const v = m ? voicesOf(m.evs, m.nVoices)[ln.vi] || [] : [];
			let q = 0;
			const pts = [];
			for (const e of v) {
				if (e.whole) e.dur = b.len;
				const x = e.head ? e.head.cx : e.x;
				if (!e.whole) { const key = q.toFixed(3); if (!anchors.has(key) || (e.head && x < anchors.get(key))) anchors.set(key, x); }
				if (e.head) pts.push([+q.toFixed(3), r1(e.head.cx), r1(e.head.cy)]);
				q += e.dur;
			}
			spots.push(pts);
			parts[k].measures.push(v);
			const tot = q, edge = i === 0 || i === nBars - 1;
			if (Math.abs(tot - b.len) > EPS && !(edge && tot < b.len)) {
				ctx.issues.push(`${PARTS[k]}, bar ${i + 1}: notes add up to ${+tot.toFixed(3)} beats, expected ${b.len}.`);
				doubts.push([i, k, 'sum']);
			} else if (m && m.guess) doubts.push([i, k, 'guess']);
		});
		const xs = b.rows[0].measures[b.mi];
		layout.bars.push({ s: b.si, x: [r1(xs.x0), r1(xs.x1)], a: [...anchors].map(([q, x]) => [+q, r1(x)]).sort((p, q) => p[0] - q[0]), n: spots });
	});
	// a tied note keeps its pitch, also across system and page breaks (where its accidental is out of sight)
	for (const p of parts) {
		let prev = null;
		for (const m of p.measures) for (const e of m) {
			if (e.rest || !e.head) { prev = null; continue; }
			// (some engravers draw only the first half of a tie cut by a system break)
			if (prev && prev.head.ts && prev.head.d === e.head.d && !e.head.te) e.head = { ...e.head, te: true };
			if (e.head.te && prev && prev.head.ts && prev.head.d === e.head.d && !(e.head.accs && e.head.accs.length)) e.head = { ...e.head, alter: prev.head.alter };
			prev = e;
		}
	}
	const nominal = commonest(barLen);
	const timeOf = len => (Number.isInteger(len) ? [len, 4] : [len * 2, 8]);
	const times = barLen.map(timeOf);
	return { title, arranger, parts, clefs, fifths: ctx.fifths || 0, keys: bars.map(b => b.fifths), time: timeOf(barLen[0] ?? nominal), times, nominal, road: bars.map(b => b.road), swing, layout, doubts, issues: ctx.issues };
}
function commonest(ls) {
	const counts = new Map();
	ls.filter(l => l > 0).forEach(l => { const k = +l.toFixed(3); counts.set(k, (counts.get(k) || 0) + 1); });
	return [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] || 4;
}
