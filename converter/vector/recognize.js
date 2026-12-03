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
	if (h >= 1.2 && h <= 4.2 && w >= 0.55 && w <= 1.45) return 'tall'; // accidental, rest or flag: decided by context
	// (narrower: brackets around courtesy accidentals, small notes in metronome marks)
	return 'other';
}
const accType = (g, sp) => {
	const up = (g.oy - g.y0) / sp, dn = (g.y1 - g.oy) / sp;
	if (up > 1.6 * Math.max(dn, 0.1)) return -1;      // flat: the bowl sits on the note, the stem rises above it
	return g.s.rTop >= 2 ? 1 : 0;                      // sharp: two uprights reach the top; natural: one
};

/* ---------- one page ---------- */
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
	for (const g of G.filter(g => g.cls.startsWith('head'))) {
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
	const clefs = G.filter(g => g.cls.startsWith('clef'));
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
		if (acc) { g.cls = 'acc'; g.alter = accType(g, sp); (acc.accs = acc.accs || []).push(g); continue; }
		const flagOf = stems.find(st => Math.abs(g.x0 - st.x) < 0.4 * sp &&
			(st.dir === 'up' ? g.y0 < st.top + 1.0 * sp && g.y1 > st.top - 0.5 * sp : g.y1 > st.bot - 1.0 * sp && g.y0 < st.bot + 0.5 * sp));
		if (flagOf) { g.cls = 'flag'; flagOf.flags += (g.y1 - g.y0) / sp > 3.6 ? 2 : 1; continue; }
		// rests sit on or near the staff (a tall glyph far above it is e.g. the note in a metronome mark)
		const rs = staffOf(g.cy);
		if (!rs || g.cy < rs.top - 2 * sp || g.cy > rs.bot + 2 * sp) { g.cls = 'other'; continue; }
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
		// time signatures: two digits stacked on a staff (only where they are printed matters: the meter of each
		// stretch between them is worked out from the bars themselves, since digits can't be told apart by shape)
		const digits = G.filter(g => g.cls === 'digit' && S.includes(staffOf(g.cy)));
		const tsX = digits.filter(d => digits.some(o => o !== d && Math.abs(o.cx - d.cx) < 0.5 * sp && Math.abs(o.cy - d.cy) > 1.2 * sp && staffOf(o.cy) === staffOf(d.cy))).map(d => d.cx);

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
			const keyAlter = d => {
				const step = STEP_NAMES[((d % 7) + 7) % 7];
				const f = st.fifths;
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
					evs.push({ x: t.x, dir: t.dir, heads: hs, dur, nh: hs.length, beams: Math.max(t.beams, t.flags) });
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
				// split into voices
				const V = [...Array(nVoices)].map(() => []);
				const both = [];
				for (const e of evs) {
					if (nVoices === 1) { V[0].push({ ...e, head: e.heads && e.heads[0] }); continue; }
					if (e.rest) { if (e.v) V[e.v - 1].push(e); else both.push(e); continue; }
					// several heads on one stem: both parts share the stem, unless the other part has its own stem here
					const partner = e.dir && evs.some(o => o !== e && o.dir && o.dir !== e.dir && Math.abs(o.x - e.x) < 2 * sp);
					if (e.heads.length >= 2 && !partner) { V[0].push({ ...e, head: e.heads[0] }); V[1].push({ ...e, head: e.heads.at(-1) }); continue; }
					if (e.heads.length >= 2) { if (e.dir === 'up') V[0].push({ ...e, head: e.heads[0] }); else V[1].push({ ...e, head: e.heads.at(-1) }); continue; }
					if (e.dir === 'up') V[0].push({ ...e, head: e.heads[0] });
					else if (e.dir === 'down') V[1].push({ ...e, head: e.heads[0] });
					else both.push({ ...e, head: e.heads[0] });
				}
				for (const e of both) V.forEach(v => { if (!v.some(o => Math.abs(o.x - e.x) < 1.5 * sp)) v.push(e); });
				// a stem's length comes from the head this part sings (a neighbour a second away may touch the same stem)
				V.forEach(v => v.forEach(e => {
					if (e.beams === undefined || !e.head) return;
					const same = e.heads.filter(h => h.cls === e.head.cls);
					e.dur = (e.head.cls === 'headBlack' ? 1 / 2 ** e.beams : 2) * (e.head.dotted || (same.length === e.heads.length && same.some(h => h.dotted)) ? 1.5 : 1);
				}));
				V.forEach(v => v.sort((a, b) => a.x - b.x));
				const firstX = Math.min(x1, ...V.flat().map(e => e.x));
				return { x0, x1, voices: V, ts: tsX.some(x => x >= x0 - 0.5 * sp && x < firstX) };
			});

			// pitches, with accidentals carrying through the bar
			for (const m of measures) {
				const memo = new Map();
				const all = m.voices.flat().filter(e => e.head).sort((a, b) => a.x - b.x);
				const seen = new Set();
				for (const e of all) {
					const h = e.head;
					const d = diat(h);
					if (!seen.has(h)) {
						seen.add(h);
						if (h.accs && h.accs.length) memo.set(d, h.accs[0].alter);
						h.alter = memo.has(d) ? memo.get(d) : keyAlter(d);
						h.d = d;
					}
				}
			}
			// lyrics under this staff
			const next = S[st.si + 1];
			const lyr = page.words.filter(w => w.y > s.bot + 0.6 * sp && w.y < (next ? next.top - 0.3 * sp : s.bot + 9 * sp) && w.x0 > s.x0 + 2 * sp && !/^\d+$/.test(w.text));
			const bandBot = next ? next.top - 0.3 * sp : s.bot + 9 * sp;
			const hyph = page.segs.map(norm).filter(g => Math.abs(g.y1 - g.y2) < 0.2 * sp && g.x2 - g.x1 > 0.3 * sp && g.x2 - g.x1 < 2.5 * sp && g.t < 0.4 * sp && g.y1 > s.bot + 1.5 * sp && g.y1 < bandBot)
				.map(g => ({ x0: g.x1, x1: g.x2, y: g.y1 }));
			// hyphens sit at x-height, a little above the words' baseline
			hyph.forEach(h => { const w = lyr.find(w => Math.abs(w.y - h.y) < 1.2 * sp); if (w) h.y = w.y; });
			out.push({ sys: sy, staff: st, measures, lyrics: lyr, hyphens: hyph.filter(h => lyr.some(w => w.y === h.y)), sp });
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
		// the staff whose edge it is nearest; above the middle line means the upper part
		let best = null, bd = Infinity;
		for (const o of out) { const s = o.staff.s; const d = cy < s.top ? s.top - cy : cy > s.bot ? cy - s.bot : 0; if (d < bd) { bd = d; best = o; } }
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
				Math.abs((g.x1 + g.x2) / 2 - cx) < 1.0 * sp && Math.abs((g.y1 + g.y2) / 2 - cy) < 2.0 * sp);
			if (!beam) continue;
			grp = v.filter(e => e.x >= beam.x1 - 0.5 * sp && e.x <= beam.x2 + 0.5 * sp);
			if (grp.length !== 3) continue;
		}
		// the other part on the staff joins in when it shares those stems (notes at every one of the same places)
		const other = m.voices[1 - vi];
		const twin = other && grp.length >= 2 ? grp.map(e => other.find(o => Math.abs(o.x - e.x) < 0.3 * sp)) : [];
		if (twin.length && twin.every(Boolean)) grp = grp.concat(twin);
		for (const e of grp) if (!scaled.has(e)) { scaled.add(e); e.dur = e.dur * 2 / 3; e.tuplet = true; }
	}

	// lyrics: each word goes to the notes it sits under
	for (const o of out) {
		const evs = o.measures.flatMap(m => m.voices.flat()).filter(e => e.head);
		const nearestX = x => evs.reduce((b, e) => (Math.abs(e.head.cx - x) < Math.abs(b - x) ? e.head.cx : b), Infinity);
		// a word made of separate text runs that sit under different notes is several syllables printed
		// without a hyphen (engravers drop it when space is tight)
		const words = o.lyrics.flatMap(w => {
			const ps = w.parts || [];
			// (some programs place every letter on its own: then runs say nothing about syllables)
			if (ps.length < 2 || med(ps.map(pt => pt.text.length)) < 2) return [w];
			const xs = ps.map(pt => nearestX((pt.x0 + pt.x1) / 2));
			if (new Set(xs).size < 2) return [w];
			// re-join neighbouring pieces under the same note (kerning also starts new pieces)
			const syls = [];
			ps.forEach((pt, i) => { const last = syls.at(-1); if (last && last.nx === xs[i]) { last.text += pt.text; last.x1 = pt.x1; } else syls.push({ ...pt, nx: xs[i] }); });
			return syls.map((pt, i) => ({ ...w, text: pt.text + (i < syls.length - 1 ? '-' : ''), x0: pt.x0, x1: pt.x1 }));
		}).sort((a, b) => a.x0 - b.x0);
		// hyphens drawn as short lines between syllables
		for (const h of o.hyphens) {
			const left = words.filter(w => w.x1 <= h.x1 + 0.5 && Math.abs(w.y - h.y) < 1.2 * o.sp).sort((a, b) => b.x1 - a.x1)[0];
			if (left && !/[-–]$/.test(left.text)) left.text += '-';
			// a hyphen at the start of a line continues the last syllable of the line before
			if (!left) { const right = words.filter(w => w.x0 >= h.x0 && Math.abs(w.y - h.y) < 1.2 * o.sp).sort((a, b) => a.x0 - b.x0)[0]; if (right) right.afterHyphen = true; }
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
			if (best && bd < 3 * o.sp) {
				const text = w.text.replace(/[-–]$/, '');
				const item = { text, cont: /[-–]$/.test(w.text), x: best.head.cx, afterHyphen: !!w.afterHyphen };
				syl.push(item);
				evs.filter(e => Math.abs(e.head.cx - best.head.cx) < 0.8 * o.sp).forEach(e => { e.lyric = item; });
			}
		}
	}
	return out;
}

/* ---------- whole document ---------- */
export function buildScore(pages) {
	const ctx = { issues: [], fifths: null, stavesPerSystem: 0 };
	const parts = PARTS.map(name => ({ name, measures: [] }));
	const tsAt = []; // per bar: is a time signature printed at its start?
	let title = '', arranger = '', clefs = ['clefG', 'clefG', 'clefF', 'clefF'];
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
			if (arr.length) arranger = above.filter(w => Math.abs(w.y - arr[0].y) < 2 && w.x0 >= arr[0].x0).sort((a, b) => a.x0 - b.x0).map(w => w.text).join(' ').replace(/^arr(anged)?\.?( by)?:?\s*/i, '');
		}
		const bySys = new Map();
		for (const r of staffRows) { if (!bySys.has(r.sys)) bySys.set(r.sys, []); bySys.get(r.sys).push(r); }
		for (const rows of bySys.values()) {
			const n = rows[0].measures.length;
			const lanes = [];
			rows.forEach(r => r.measures[0] && r.measures[0].voices.forEach((_, vi) => lanes.push({ r, vi })));
			if (lanes.length !== 4) ctx.issues.push(`Found ${lanes.length} voices in a system instead of 4.`);
			lanes.slice(0, 4).forEach((ln, k) => { clefs[k] = ln.r.staff.clef; });
			for (let mi = 0; mi < n; mi++) {
				tsAt.push(rows.some(r => r.measures[mi] && r.measures[mi].ts));
				lanes.slice(0, 4).forEach((ln, k) => {
					const m = ln.r.measures[mi];
					parts[k].measures.push(m ? m.voices[ln.vi] : []);
				});
			}
		}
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
	// meter: the most common bar length, worked out separately for each stretch between printed time signatures
	const nBars = parts[0].measures.length;
	const lens = parts[0].measures.map((_, mi) => Math.max(...parts.map(p => (p.measures[mi] || []).reduce((a, e) => a + (e.whole ? 0 : e.dur), 0))));
	const commonest = ls => {
		const counts = new Map();
		ls.filter(l => l > 0).forEach(l => counts.set(l, (counts.get(l) || 0) + 1));
		return [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] || 4;
	};
	const starts = [0, ...tsAt.map((t, i) => (t && i > 0 ? i : -1)).filter(i => i > 0)];
	const barLen = new Array(nBars);
	starts.forEach((a, k) => {
		const b = starts[k + 1] ?? nBars;
		// a pickup bar at the very start doesn't vote unless it's all there is
		const ls = lens.slice(a, b), vote = a === 0 && ls.length > 1 ? ls.slice(1) : ls;
		const len = commonest(vote);
		for (let i = a; i < b; i++) barLen[i] = len;
	});
	const nominal = commonest(barLen);
	const timeOf = len => (Number.isInteger(len) ? [len, 4] : [len * 2, 8]);
	const time = timeOf(barLen[0] ?? nominal);
	const times = barLen.map(timeOf);
	// whole-bar rests take the bar's length; check every bar adds up
	parts.forEach(p => p.measures.forEach((m, mi) => {
		const want = barLen[mi];
		m.forEach(e => { if (e.whole) e.dur = want; });
		const tot = m.reduce((a, e) => a + e.dur, 0);
		const last = mi === p.measures.length - 1, first = mi === 0;
		if (Math.abs(tot - want) > 1e-6 && !((first || last) && tot < want))
			ctx.issues.push(`${p.name}, bar ${mi + 1}: notes add up to ${tot} beats, expected ${want}.`);
	}));
	return { title, arranger, parts, clefs, fifths: ctx.fifths || 0, time, times, nominal, issues: ctx.issues };
}
