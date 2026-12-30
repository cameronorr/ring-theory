# Sheet music reader

Reads barbershop charts from **PDFs exported from notation software** straight into MusicXML, in plain JavaScript that
runs in the browser, on the singer's own device. No server, no sign-in, no image recognition: in such a PDF every
notehead, stem, beam, rest and lyric is already a drawing instruction with exact coordinates, so the reader only has to
interpret them. That includes PDFs whose letters and symbols were turned into plain drawings, with no fonts left, as
sheet music shops and PDF tools do. Scans have no such symbols; the reader says so (`ok: false`), and the app offers the Audiveris converter
(`../converter`) for those.

The reader itself is `../public/reader/` (the app imports it from there). This folder holds its command line and tests.

```js
import { readVectorPdf } from './public/reader/index.js';
const r = await readVectorPdf(pdfjs, pdfBytes);   // pdf.js 6.5.438 (legacy build), Uint8Array
// { ok: true, xml, issues, title, bars, notes, doubts, layout }   or   { ok: false, reason: 'no-vector-music', issues }
```

`layout` says where every bar and note sits on the PDF's pages (the sing-along scrolls the page with it); `doubts` lists
bars whose rhythm the reader had to guess. Both travel inside the MusicXML as `ring-theory-…` fields.

`npm install`, then `node cli.mjs chart.pdf out.musicxml` converts one file locally.

## How it works

1. **`extract.js`**: walks the PDF's drawing operators with pdf.js and keeps track of the transforms itself. Out come music-font glyphs with their outlines'
   boxes, straight lines with a thickness (staff lines, stems, barlines, beams, hyphens), curves (ties), and
   words of text.
   **`outline.js`** steps in when a PDF has staff lines but no fonts: it compares each drawn shape with small pictures of the
   letters in common chart fonts (`letters.js`, made by `make_letters.py`), finds the type styles and lines of words
   they form, and passes on what's left as music symbols, so the next step gets the same input either way.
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
   - *Every bar has to add up* in every part. When one doesn't, `solveBar` looks for the smallest change to who sings
     which head, which dots are shared and what's a triplet that makes it add up, and marks the bar when it had to guess.
     Symbols that could be a rest or an accidental are settled by how the same outline is used elsewhere in the chart.
   - The time signature isn't read; it's inferred from the most common bar length, except C (four quarter notes).
   - *Breath marks* (big commas) go with the note before them: over the staff for both its parts, at its foot for the lower.
   - *The road map*: repeats, 1st and 2nd endings, D.S., D.C., To Coda, Coda, Fine, key changes, tempo and swing.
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

The speed and the tables in this section are from the reader's first version (December 3). `npm test` re-checks the fixtures in `test/`: the note-level score (`test/score.mjs`), then the app-level
comparison (`test/app-check.mjs`).

### Two full chorus charts with learning tracks (December 30)

Not committed (they're the arrangers' work). 57 and 69 bars, exported from Finale. Every bar of all four parts adds up,
every page was checked by eye against the reading, and the lead learning tracks agree with every note but one (where the
printed chart leaves out a natural).

### Real charts (barbershoptags.com, December 3 version)

525 tag PDFs from barbershoptags.com, run locally (not committed: they're the arrangers' work).

| made with | PDFs | read | refused (scans) | every bar adds up | ≥90% of bars add up | bars adding up, mean (before Finale fixes) |
| --- | --- | --- | --- | --- | --- | --- |
| MuseScore | 183 | 174 | 9 | 73 | 107 | 89% (87%) |
| Sibelius | 63 | 63 | 0 | 26 | 47 | 93% (90%) |
| Finale | 75 | 75 | 0 | 53 | 68 | 97% (77%) |
| Dorico / LilyPond | 5 | 5 | 0 | 1 | 3 | 85% |
| unknown (mostly scans) | 199 | 90 | 109 | 51 | 74 | 94% (84%) |

"Adds up" is only a sanity check (no reference answer). 19 tags have the arranger's own MusicXML on the site; against
those, 1,285 notes: **pitch 92.9%, rhythm 94.9%**. Ten of the 19 are 100%; two low scores are file mismatches
(a source with chords in one voice, and a PDF with a different number of bars).

Fixed from real charts: triplets (a "3" with brackets, or centred on a beam over three notes), brackets around
courtesy accidentals, the note in a metronome mark, off-centre symbols the size of a notehead; for Finale: its whole
notes (narrower than other fonts'), wide whole rests, half rests outside the staff, double sharps and X noteheads
(snaps), lyrics in handwritten letter fonts with no Unicode mapping (Broadway Copyist Text, Jazz Text), filled-in
handwritten flats, and three-staff layouts (two parts on one staff). Time signature changes mid-piece: where one is
printed, the meter of the next stretch is worked out from its bars and written into the MusicXML.

**Outlined PDFs** (December 30): Ghostscript copies of the 9 test PDFs and of two real charts with every font turned into
drawings (`-dNoOutputFonts`, also at a third of the usual precision) read the same as the originals: pitch and rhythm 100%,
lyrics 85-100%. A bought chart of this kind (43 bars, many triplets, 32nds, breath marks) was checked by eye, bar by bar.

## Not handled yet

- No Finale chart on the site has MusicXML to score against, so Finale's figures are bar sums, not note accuracy.
- A treble clef without the small 8 is still read an octave down (women's and mixed charts are written that way too).
- Outlined PDFs in letter fonts unlike the ten in `letters.js` keep their notes but lose some lyrics.
- Grace notes, 16th rests, cue notes, C clefs, a third voice on one staff, text-only parts ("Bari: hum").
- The tag charts above haven't been re-run with the December 30 version.
- Time signatures are inferred, not read (e.g. 2/2 comes out as 4/4, which plays the same); a change is noticed where one is printed.
- Dynamics are ignored.
