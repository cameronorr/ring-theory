/* Score the reader against ground truth: node test/score.mjs [chart.pdf truth.musicxml]...
   With no arguments, runs every test/*.pdf that has a matching .musicxml next to it.
   Notes are matched by bar and position in the bar, so one mistake doesn't shift everything after it.
   Truth files may hold the four singers as four parts, or as two parts with two voices each (tenor/lead, bari/bass). */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readVectorPdf } from '../../public/reader/index.js';
import { lines } from './lines.mjs';

const here = dirname(fileURLToPath(import.meta.url));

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
	// chart-ly.pdf and chart-4staff.pdf are engravings of chart.musicxml; -outlined: the same with every letter and symbol
	// turned into a drawing (gs -sDEVICE=pdfwrite -dNoOutputFonts -o out.pdf in.pdf)
	const truthOf = f => [f.replace(/\.pdf$/, '.musicxml'), f.replace(/(-ly|-4staff)?(-outlined)?\.pdf$/, '.musicxml')].find(t => files.includes(t));
	pairs = files.filter(f => f.endsWith('.pdf') && truthOf(f)).flatMap(f => [join(here, f), join(here, truthOf(f))]);
}
await mkdir(join(here, 'out'), { recursive: true });
let failed = false;
for (let i = 0; i < pairs.length; i += 2) {
	const [pdf, truthFile] = [pairs[i], pairs[i + 1]];
	const t0 = performance.now();
	const res = await readVectorPdf(pdfjs, new Uint8Array(await readFile(pdf)));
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
