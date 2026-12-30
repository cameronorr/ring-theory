// node cli.mjs chart.pdf [out.musicxml]
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { readVectorPdf } from '../public/reader/index.js';

const [, , input, output] = process.argv;
if (!input) { console.error('usage: node cli.mjs chart.pdf [out.musicxml]'); process.exit(2); }
const t0 = performance.now();
const r = await readVectorPdf(pdfjs, new Uint8Array(await readFile(input)));
const ms = Math.round(performance.now() - t0);
if (!r.ok) { console.error(`not readable as a vector chart (${r.reason}):`, r.issues.join(' ')); process.exit(1); }
if (output) await writeFile(output, r.xml);
else process.stdout.write(r.xml);
console.error(`"${r.title}": ${r.bars} bars, ${r.notes} notes in ${ms} ms`);
for (const i of r.issues) console.error('  issue:', i);
