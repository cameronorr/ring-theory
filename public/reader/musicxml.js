/* Score → MusicXML (partwise): one part per singer, sounding pitches, tenor and lead on treble-8vb clefs. */
const STEP_NAMES = 'CDEFGAB';
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const TYPES = [[4, 'whole', 0], [3, 'half', 1], [2, 'half', 0], [1.5, 'quarter', 1], [1, 'quarter', 0], [0.75, 'eighth', 1], [0.5, 'eighth', 0], [0.375, '16th', 1], [0.25, '16th', 0], [0.1875, '32nd', 1], [0.125, '32nd', 0], [6, 'whole', 1]];
const typeOf = q => TYPES.find(t => Math.abs(t[0] - q) < 1e-6) || null;

export function toMusicXML(score) {
	const { title, arranger, parts, clefs, fifths, time } = score;
	const x = [];
	// divisions per quarter: room for eighths, sixteenths and triplets, and for thirty-seconds where there are any
	const fits = d => parts.every(p => p.measures.every(m => m.every(e => Math.abs(e.dur * d - Math.round(e.dur * d)) < 1e-6)));
	const DIV = [12, 24, 48].find(fits) || 12;
	x.push('<?xml version="1.0" encoding="UTF-8"?>');
	x.push('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">');
	x.push('<score-partwise version="4.0">');
	if (title) x.push(`<work><work-title>${esc(title)}</work-title></work>`);
	// where every bar and note sits on the PDF's pages, so the app can follow along on the sheet music itself
	const misc = `<miscellaneous><miscellaneous-field name="ring-theory-layout">${esc(JSON.stringify(score.layout || null))}</miscellaneous-field><miscellaneous-field name="ring-theory-doubts">${esc(JSON.stringify(score.doubts || []))}</miscellaneous-field></miscellaneous>`;
	x.push('<identification>' + (arranger ? `<creator type="arranger">${esc(arranger)}</creator>` : '') + '<encoding><software>Ring Theory sheet music reader</software></encoding>' + misc + '</identification>');
	x.push('<part-list>' + parts.map((p, i) => `<score-part id="P${i + 1}"><part-name>${p.name}</part-name></score-part>`).join('') + '</part-list>');
	parts.forEach((p, pi) => {
		x.push(`<part id="P${pi + 1}">`);
		const ly = new Set();
		p.measures.forEach((m, mi) => {
			x.push(`<measure number="${mi + 1}">`);
			const ts = score.times && score.times[mi], prevTs = score.times && score.times[mi - 1];
			if (mi > 0 && ts && prevTs && (ts[0] !== prevTs[0] || ts[1] !== prevTs[1]))
				x.push(`<attributes><time><beats>${ts[0]}</beats><beat-type>${ts[1]}</beat-type></time></attributes>`);
			if (mi === 0) {
				const clef = clefs[pi] === 'clefF' ? '<clef><sign>F</sign><line>4</line></clef>' : '<clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>';
				x.push(`<attributes><divisions>${DIV}</divisions><key><fifths>${fifths}</fifths></key><time><beats>${time[0]}</beats><beat-type>${time[1]}</beat-type></time>${clef}</attributes>`);
			}
			const rd = (score.road && score.road[mi]) || {};
			if (mi > 0 && score.keys && score.keys[mi] !== score.keys[mi - 1]) x.push(`<attributes><key><fifths>${score.keys[mi]}</fifths></key></attributes>`);
			if (rd.fwd || rd.endStart) x.push('<barline location="left">' + (rd.endStart ? `<ending number="${rd.ending.join(',')}" type="start"/>` : '') + (rd.fwd ? '<repeat direction="forward"/>' : '') + '</barline>');
			if (pi === 0) {
				if (mi === 0 && score.swing) x.push('<direction placement="above"><direction-type><words>Swing</words></direction-type><sound><swing><first>2</first><second>1</second><swing-type>eighth</swing-type></swing></sound></direction>');
				if (rd.tempo) x.push(`<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${rd.tempo}</per-minute></metronome></direction-type><sound tempo="${rd.tempo}"/></direction>`);
				if (rd.segno) x.push('<direction placement="above"><direction-type><segno/></direction-type><sound segno="segno"/></direction>');
				if (rd.coda) x.push('<direction placement="above"><direction-type><coda/></direction-type><sound coda="coda"/></direction>');
			}
			for (const e of m) {
				const dur = Math.round(e.dur * DIV);
				const tri = !typeOf(e.dur) && typeOf(e.dur * 1.5);
				const t = typeOf(e.dur) || tri;
				const n = ['<note>'];
				if (e.rest || !e.head) n.push('<rest/>');
				else {
					const h = e.head, d = h.d;
					const step = STEP_NAMES[((d % 7) + 7) % 7], oct = Math.floor(d / 7);
					n.push(`<pitch><step>${step}</step>${h.alter ? `<alter>${h.alter}</alter>` : ''}<octave>${oct}</octave></pitch>`);
				}
				n.push(`<duration>${dur}</duration>`);
				const h = !e.rest && e.head;
				if (h && h.te) n.push('<tie type="stop"/>');
				if (h && h.ts) n.push('<tie type="start"/>');
				n.push('<voice>1</voice>');
				if (t) n.push(`<type>${t[1]}</type>` + (t[2] ? '<dot/>' : ''));
				if (tri) n.push('<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>');
				const nots = [];
				if (h && h.te) nots.push('<tied type="stop"/>');
				if (h && h.ts) nots.push('<tied type="start"/>');
				if (h && h.ferm) nots.push('<fermata type="upright"/>');
				if (h && e.breath) nots.push('<articulations><breath-mark/></articulations>');
				if (nots.length) n.push(`<notations>${nots.join('')}</notations>`);
				if (h && e.lyric && !ly.has(e.lyric)) {
					ly.add(e.lyric);
					const L = e.lyric;
					const prevCont = L.prevCont;
					const syl = L.cont ? (prevCont ? 'middle' : 'begin') : (prevCont ? 'end' : 'single');
					n.push(`<lyric number="1"><syllabic>${syl}</syllabic><text>${esc(L.text)}</text></lyric>`);
				}
				n.push('</note>');
				x.push(n.join(''));
			}
			if (pi === 0) {
				if (rd.tocoda) x.push('<direction placement="above"><direction-type><words>To Coda</words></direction-type><sound tocoda="coda"/></direction>');
				if (rd.fine) x.push('<direction placement="above"><direction-type><words>Fine</words></direction-type><sound fine="yes"/></direction>');
				if (rd.ds) x.push('<direction placement="above"><direction-type><words>D.S.</words></direction-type><sound dalsegno="segno"/></direction>');
				if (rd.dc) x.push('<direction placement="above"><direction-type><words>D.C.</words></direction-type><sound dacapo="yes"/></direction>');
			}
			if (rd.bwd || rd.endStop) x.push('<barline location="right">' + (rd.endStop ? `<ending number="${rd.ending.join(',')}" type="${rd.endStop}"/>` : '') + (rd.bwd ? '<repeat direction="backward"/>' : '') + '</barline>');
			x.push('</measure>');
		});
		x.push('</part>');
	});
	x.push('</score-partwise>');
	return x.join('\n') + '\n';
}
