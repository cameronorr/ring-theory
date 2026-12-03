/* Tiny MusicXML reader for the tests: per (part, voice) a list of { bar, on, k, dur, midi, ts, te, ly },
   timed in quarters from the start of each bar (so one mistake doesn't shift everything after it). */
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function lines(xml) {
	const out = new Map();
	for (const [, pid, body] of xml.matchAll(/<part id="([^"]+)"[^>]*>([\s\S]*?)<\/part>/g)) {
		let div = 1, trans = 0;
		[...body.matchAll(/<measure\b[^>]*>([\s\S]*?)<\/measure>/g)].forEach(([, mb], bar) => {
			const d = /<divisions>(\d+)<\/divisions>/.exec(mb); if (d) div = +d[1];
			const tr = /<transpose>[\s\S]*?<octave-change>(-?\d+)<\/octave-change>/.exec(mb); if (tr) trans = 12 * +tr[1];
			let pos = 0, last = 0;
			for (const [el] of mb.matchAll(/<note\b[^>]*>[\s\S]*?<\/note>|<backup>[\s\S]*?<\/backup>|<forward>[\s\S]*?<\/forward>/g)) {
				const dur = +(/<duration>(\d+)<\/duration>/.exec(el) || [0, 0])[1];
				if (el.startsWith('<backup')) { pos -= dur; continue; }
				if (el.startsWith('<forward')) { pos += dur; continue; }
				if (/<grace\b/.test(el) || /<cue\s*\/>/.test(el)) continue;
				const chord = /<chord\s*\/>/.test(el);
				const on = chord ? last : pos;
				if (!chord) { last = pos; pos += dur; }
				const v = (/<voice>(\d+)<\/voice>/.exec(el) || [0, '1'])[1];
				const p = /<step>([A-G])<\/step>\s*(?:<alter>(-?[\d.]+)<\/alter>\s*)?<octave>(\d+)<\/octave>/.exec(el);
				const midi = p ? (+p[3] + 1) * 12 + PC[p[1]] + (+p[2] || 0) + trans : null;
				const key = pid + ':' + v;
				if (!out.has(key)) out.set(key, []);
				out.get(key).push({ bar: bar + 1, on: on / div, k: (bar + 1) + '@' + (on / div).toFixed(3), dur: dur / div, midi, ts: /<tie type="start"/.test(el), te: /<tie type="stop"/.test(el), ly: (/<text[^>]*>([^<]*)<\/text>/.exec(el) || [0, ''])[1] });
			}
		});
	}
	return [...out.values()];
}
