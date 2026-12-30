/* Ring Theory vector reader: PDF bytes → { xml, issues }.
   Works only on born-digital PDFs (exported from a notation program); scans have no vector symbols,
   and readVectorPdf says so (ok: false) so the caller can send them to Audiveris instead. */
import { extractPdf, isOutlined, toWords } from './extract.js';
import { readOutlines } from './outline.js';
import { buildScore, staffSpace } from './recognize.js';
import { toMusicXML } from './musicxml.js';

export async function readVectorPdf(pdfjs, bytes, opt = {}) {
	const pages = await extractPdf(pdfjs, bytes, opt);
	if (isOutlined(pages)) readOutlines(pages, staffSpace, toWords);
	const glyphs = pages.reduce((a, p) => a + p.glyphs.length, 0);
	if (glyphs < 20) return { ok: false, reason: 'no-vector-music', issues: ['No music symbols in the PDF (probably a scan).'] };
	const score = buildScore(pages);
	// mark syllables that continue a word, so the writer can label begin/middle/end
	for (const p of score.parts) {
		let prev = null;
		for (const m of p.measures) for (const e of m) if (e.lyric) {
			if (e.lyric === prev) continue;
			if (e.lyric.afterHyphen && prev) prev.cont = true;
			e.lyric.prevCont = e.lyric.prevCont ?? !!(prev && prev.cont);
			prev = e.lyric;
		}
	}
	const notes = score.parts.reduce((a, p) => a + p.measures.flat().filter(e => !e.rest).length, 0);
	if (!notes) return { ok: false, reason: 'no-notes', issues: score.issues };
	return { ok: true, xml: toMusicXML(score), issues: score.issues, title: score.title, bars: score.parts[0].measures.length, notes, doubts: score.doubts, layout: score.layout };
}
