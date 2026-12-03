# Vector PDF reader (prototype)

Reads barbershop charts from **born-digital PDFs** (exported from a notation program) straight into MusicXML,
in plain JavaScript that runs inside a Cloudflare Worker. No container, no Java, no image recognition: in such a
PDF every notehead, stem, beam and lyric is already a drawing instruction with exact coordinates, so the reader
only has to interpret them. Scans have no such symbols; the reader says so (`ok: false`), so they can still go to
Audiveris.

```js
import { readVectorPdf } from './index.js';
const r = await readVectorPdf(pdfBytes);   // Uint8Array
// { ok: true, xml, issues, title, bars, notes }   or   { ok: false, reason: 'no-vector-music', issues }
```

`node cli.mjs chart.pdf out.musicxml` converts one file locally.

## How it works

1. **`extract.js`**: walks the PDF's drawing operators with pdf.js (through `unpdf`, a build made for serverless
   and Workers) and keeps track of the transforms itself. Out come music-font glyphs with their outlines'
   boxes, straight lines with a thickness (staff lines, stems, barlines, beams, hyphens), curves (ties), and
   words of text.
2. **`recognize.js`**: everything is measured in staff spaces, so engraving size doesn't matter.
   - *Staves*: five evenly spaced thin lines. *Systems*: staves joined by a line at the left.
   - *Glyphs* are classified by **size and shape**, not by character code. Music fonts are usually subset with
     made-up codes, so codes differ from file to file. Each outline gives its box, its origin and how many ink
     runs a horizontal line crosses at a few heights. For example: black notehead ~1.3×1.1 sp with one run across
     its middle, hollow notehead two runs, flat taller above its origin than below, natural one upright at the top.
   - *Context* settles the rest: a tall glyph level with a notehead just to its right is an accidental, on a stem
     end a flag, after the clef on the standard positions a key signature, otherwise a rest.
   - *Stems* attach noteheads on their natural side (right of the head for stems up, left for stems down).
     Beams crossing a stem halve the duration; dots right of a head add half.
   - *Barbershop rules* do the voice work. On a shared staff, stems up are the upper part (tenor or baritone)
     and stems down the lower (lead or bass). A unison head drawn twice, or a shared head with two stems,
     counts for both. Treble clefs sound an octave lower.
   - *Ties* join heads of the same pitch, also across system and page breaks. *Lyrics* go to the notes they
     sit under, including syllables printed without a hyphen when space is tight.
   - The time signature isn't read; it's inferred from the most common bar length. Every bar is checked to add
     up, and the mismatches go into `issues`.
3. **`musicxml.js`**: four parts (Tenor, Lead, Baritone, Bass), sounding pitches, tenor and lead on treble-8vb.

## Tested on

Generated charts (`test/make_charts.py`: random but valid progressions with pickups, dotted rhythms, swipes,
rests, ties across bars and systems, accidentals in flat and sharp keys, hyphenated lyrics). Each was engraved
three ways: MuseScore 3 with two staves, MuseScore 3 with four staves, and LilyPond 2.24 (a different music
font and a different way of drawing). The original MusicXML is the reference answer.

| | PDFs | notes | pitch | rhythm | ties | notes as the app plays them* |
| --- | --- | --- | --- | --- | --- | --- |
| development set | 9 + 1 tag | 3,555 | 100% | 100% | 100% | identical |
| held-out set (first run, before fixes) | 12 | 5,418 | 10 PDFs ≥99.2%, one at 15% | | | |
| held-out set (after fixes) | 12 | 5,418 | 100% | 100% | 100% | identical |

\* both files parsed with `parseMusicXML` from `public/songs.js`; start, end and pitch of every note per part.
Lyrics are 98.5% identical. Every difference is a begin/end-of-word hyphen flag, mostly at system breaks.

The held-out set was new when first run. Its six failures (a beam taken for a staff line, dots placed further
out, ties at system breaks and others) were fixed afterwards, so the 100% is no longer a blind result.

Speed: 50–300 ms for a 1–2 page chart in Node; 120–180 ms per chart in `wrangler dev` (workerd). The bundle
is ~600 KB gzipped.

`npm test` re-checks the fixtures in `test/`: the note-level score (`test/score.mjs`), then the app-level
comparison (`test/app-check.mjs`).

## Not handled yet

- **Real charts.** Only MuseScore and LilyPond output has been tried. Finale (most published barbershop charts),
  Sibelius and Dorico draw differently, so expect a round of fixes like LilyPond needed (it started at 40%).
  Next step: a dozen real charts.
- Repeats, voltas, D.S./coda, key and time changes mid-piece, triplets, grace notes, 16th rests, cue notes,
  C clefs, a third voice on one staff, text-only parts ("Bari: hum").
- Time signatures are inferred, not read (e.g. 2/2 comes out as 4/4, which plays the same).
- Tempo marks and dynamics are ignored.
