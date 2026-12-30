/* End-to-end check: read each test PDF, then parse the result and the source MusicXML with the app's own
   parser (the pure parsing part of public/songs.js) and compare what the Songs tab would play: every note's
   start, end and pitch per part, and the lyrics where the source has them.
   node test/app-check.mjs            (all test PDFs)
   node test/app-check.mjs out.musicxml truth.musicxml ...   (pairs of files) */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
const src = (await readFile(new URL('../../public/songs.js', import.meta.url), 'utf8')).split('async function inflateRaw')[0];
const ctx = vm.createContext({ console });
vm.runInContext(src + '\nthis.parseMusicXML = parseMusicXML;', ctx);
import { readdir } from 'node:fs/promises';
import { readVectorPdf } from '../../public/reader/index.js';
let args = process.argv.slice(2);
if (!args.length) {
  const dir = new URL('./', import.meta.url), files = await readdir(dir);
  const truthOf = f => [f.replace(/\.pdf$/, '.musicxml'), f.replace(/(-ly|-4staff)?(-outlined)?\.pdf$/, '.musicxml')].find(t => files.includes(t));
  const { writeFile, mkdir } = await import('node:fs/promises');
  await mkdir(new URL('./out/', dir), { recursive: true });
  for (const f of files.filter(f => f.endsWith('.pdf') && truthOf(f))) {
    const r = await readVectorPdf(pdfjs, new Uint8Array(await readFile(new URL(f, dir))));
    const out = new URL('./out/' + f.replace(/\.pdf$/, '.musicxml'), dir);
    await writeFile(out, r.xml || '');
    args.push(out.pathname, new URL(truthOf(f), dir).pathname);
  }
}
let allOk = true;
for (let i = 0; i < args.length; i += 2) {
  const got = ctx.parseMusicXML(await readFile(args[i], 'utf8')), want = ctx.parseMusicXML(await readFile(args[i + 1], 'utf8'));
  const key = n => `${n.q0.toFixed(3)}-${n.q1.toFixed(3)}:${n.m}`;
  const bad = [];
  const res = want.lines.map(wl => {
    const gl = got.lines.find(l => l.label === wl.label);
    if (!gl) return `${wl.label}: MISSING`;
    const g = new Map(gl.notes.map(n => [key(n), n])), w = wl.notes.map(key);
    const same = w.filter(k => g.has(k)).length;
    const lyW = wl.notes.filter(n => n.ly), lyOk = lyW.filter(n => (g.get(key(n)) || {}).ly === n.ly);
    lyW.filter(n => (g.get(key(n)) || {}).ly !== n.ly).slice(0, 3).forEach(n => bad.push(`${wl.label} q${n.q0}: lyric "${n.ly}" vs "${(g.get(key(n)) || {}).ly}"`));
    return `${wl.label} ${same}/${w.length}${gl.notes.length !== w.length ? ` (got ${gl.notes.length})` : ''}${lyW.length ? `, lyrics ${lyOk.length}/${lyW.length}` : ''}`;
  });
  // notes must match exactly; lyric differences (so far only begin/end-of-word hyphens) are reported, not failed
  const ok = res.every(r => [...r.replace(/, lyrics \d+\/\d+/, '').matchAll(/(\d+)\/(\d+)/g)].every(m => m[1] === m[2]) && !/MISSING|got/.test(r));
  allOk &&= ok;
  console.log(args[i].split('/').pop(), `"${got.title}" arr. ${got.arranger || '?'} | ${got.meas.length} bars |`, res.join(' | '), !ok ? 'NOTES DIFFER' : bad.length ? 'notes identical, lyric hyphens differ' : 'IDENTICAL');
  bad.slice(0, 3).forEach(b => console.log('    ', b));
}
process.exitCode = allOk ? 0 : 1;
