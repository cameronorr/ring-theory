/* Score the reader against ground truth: node test/score.mjs [chart.pdf truth.musicxml]...
   With no arguments, runs every test/*.pdf that has a matching .musicxml next to it.
   Notes are matched by bar and position in the bar, so one mistake doesn't shift everything after it.
   Truth files may hold the four singers as four parts, or as two parts with two voices each (tenor/lead, bari/bass). */
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readVectorPdf } from '../index.js';

const here = dirname(fileURLToPath(import.meta.url));
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/* tiny MusicXML reader: per (part, voice) a list of { bar, on, dur, midi, ts, te, ly } in quarters */
export function lines(xml) {
	const out = new Map();
	const parts = [...xml.matchAll(/<part id="([^"]+)">([\s\S]*?)<\/part>/g)];
	for (const [, pid, body] of parts) {
		let div = 1, trans = 0;
		const measures = [...body.matchAll(/<measure\b[^>]*>([\s\S]*?)<\/measure>/g)];
		let t0 = 0;
		measures.forEach(([, mb], bar) => {
			const d = /<divisions>(\d+)<\/divisions>/.exec(mb); if (d) div = +d[1];
			const tr = /<transpose>[\s\S]*?<octave-change>(-?\d+)<\/octave-change>/.exec(mb); if (tr) trans = 12 * +tr[1];
			let pos = 0, last = 0, len = 0;
			for (const [el] of mb.matchAll(/<note>[\s\S]*?<\/note>|<backup>[\s\S]*?<\/backup>|<forward>[\s\S]*?<\/forward>/g)) {
				const dur = +(/<duration>(\d+)<\/duration>/.exec(el) || [0, 0])[1];
				if (el.startsWith('<backup')) { pos -= dur; continue; }
				if (el.startsWith('<forward')) { pos += dur; len = Math.max(len, pos); continue; }
				const chord = el.includes('<chord/>');
				const on = chord ? last : pos;
				if (!chord) { last = pos; pos += dur; len = Math.max(len, pos); }
				const v = (/<voice>(\d+)<\/voice>/.exec(el) || [0, '1'])[1];
				const p = /<step>([A-G])<\/step>(?:<alter>(-?\d+)<\/alter>)?<octave>(\d+)<\/octave>/.exec(el);
				const midi = p ? (+p[3] + 1) * 12 + PC[p[1]] + (+p[2] || 0) + trans : null;
				const key = pid + ':' + v;
				if (!out.has(key)) out.set(key, []);
				out.get(key).push({ bar: bar + 1, on: on / div, k: (bar + 1) + '@' + (on / div).toFixed(3), dur: dur / div, midi, ts: /<tie type="start"/.test(el), te: /<tie type="stop"/.test(el), ly: (/<text>([^<]*)<\/text>/.exec(el) || [0, ''])[1] });
			}
			t0 += len / div;
		});
	}
	return [...out.values()];
}

function compare(truth, got) {
	const r = { notes: 0, pitch: 0, rhythm: 0, ties: 0, tieN: 0, lyrics: 0, lyN: 0, extra: 0, problems: [] };
	const names = ['Tenor', 'Lead', 'Baritone', 'Bass'];
	truth.forEach((T, k) => {
		const Gt = got[k] || [];
		const at = new Map(Gt.map(e => [e.k, e]));
		const tOn = new Set(T.map(e => e.k));
		r.extra += Gt.filter(e => !tOn.has(e.k)).length;
		for (const e of T) {
			r.notes++;
			const g = at.get(e.k);
			const ok = g && g.midi === e.midi;
			if (ok) r.pitch++;
			if (g && Math.abs(g.dur - e.dur) < 1e-6 && (g.midi == null) === (e.midi == null)) r.rhythm++;
			if (e.ts || e.te) { r.tieN++; if (g && g.ts === e.ts && g.te === e.te) r.ties++; }
			if (e.ly) { r.lyN++; if (g && g.ly === e.ly) r.lyrics++; }
			if (!ok || !g || Math.abs(g.dur - e.dur) > 1e-6 || (e.ly && g.ly !== e.ly) || ((e.ts || e.te) && (g.ts !== e.ts || g.te !== e.te)))
				r.problems.push(`${names[k]} bar ${e.bar} beat ${(e.on + 1).toFixed(2)}: expected ${e.midi ?? 'rest'}/${e.dur}${e.ts ? '~' : ''}${e.ly ? ' "' + e.ly + '"' : ''}, got ${g ? `${g.midi ?? 'rest'}/${g.dur}${g.ts ? '~' : ''}${g.ly ? ' "' + g.ly + '"' : ''}` : 'nothing'}`);
		}
	});
	return r;
}

const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : '–');
let pairs = process.argv.slice(2);
if (!pairs.length) {
	const files = await readdir(here);
	// chart-ly.pdf and chart-4staff.pdf are engravings of chart.musicxml
	const truthOf = f => [f.replace(/\.pdf$/, '.musicxml'), f.replace(/(-ly|-4staff)?\.pdf$/, '.musicxml')].find(t => files.includes(t));
	pairs = files.filter(f => f.endsWith('.pdf') && truthOf(f)).flatMap(f => [join(here, f), join(here, truthOf(f))]);
}
await mkdir(join(here, 'out'), { recursive: true });
let failed = false;
for (let i = 0; i < pairs.length; i += 2) {
	const [pdf, truthFile] = [pairs[i], pairs[i + 1]];
	const t0 = performance.now();
	const res = await readVectorPdf(new Uint8Array(await readFile(pdf)));
	const ms = Math.round(performance.now() - t0);
	if (!res.ok) { console.log(`${basename(pdf)}: not read (${res.reason})`); failed = true; continue; }
	await writeFile(join(here, 'out', basename(pdf, '.pdf') + '.musicxml'), res.xml);
	const truth = lines(await readFile(truthFile, 'utf8'));
	const r = compare(truth, lines(res.xml));
	console.log(`${basename(pdf)} (${ms} ms): ${r.notes} notes | pitch ${pct(r.pitch, r.notes)} | rhythm ${pct(r.rhythm, r.notes)} | ties ${pct(r.ties, r.tieN)} | lyrics ${pct(r.lyrics, r.lyN)} | extra events ${r.extra}`);
	r.problems.slice(0, 25).forEach(p => console.log('   ', p));
	res.issues.forEach(p => console.log('    issue:', p));
	if (r.pitch < r.notes || r.rhythm < r.notes) failed = true;
}
process.exitCode = failed ? 1 : 0;
