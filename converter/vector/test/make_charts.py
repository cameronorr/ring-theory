"""Generate random but valid barbershop-style test charts, so the reader can be scored against exact answers.

python3 test/make_charts.py OUTDIR SEED BARS FIFTHS

Writes, from the same notes:
  NAME.musicxml       two staves (tenor/lead up/down stems, bari/bass): the ground truth, and MuseScore's input
  NAME-4staff.musicxml  one staff per part
  NAME.ly             LilyPond source for the two-staff layout
Every chart has a pickup, dotted rhythms, swipes, rests, ties (some across bar lines), accidentals from
secondary dominants, and hyphenated lyrics."""
import random, sys, os, itertools

out, seed, nbars, fifths = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4])
rnd = random.Random(seed)
name = f'chart{seed}'
LETTERS = 'CDEFGAB'
NAT = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
FLATS, SHARPS = 'BEADGCF', 'FCGDAEB'
key_alter = {l: (-1 if fifths < 0 and l in FLATS[:-fifths] else 1 if fifths > 0 and l in SHARPS[:fifths] else 0) for l in LETTERS}
tonic = (7 * fifths) % 12
RANGES = {'T': (58, 70), 'L': (53, 67), 'B': (50, 63), 'S': (40, 53)}

def spell(m):
    pc = m % 12
    best = None
    for l in LETTERS:
        for a in (-1, 0, 1):
            if (NAT[l] + a) % 12 != pc: continue
            score = 0 if a == key_alter[l] else 1 if (a == 0 or (a < 0) == (fifths < 0)) else 2
            if best is None or score < best[0]: best = (score, l, a)
    _, l, a = best
    octave = (m - a - NAT[l]) // 12 - 1
    return l, a, octave

# progression: degree roots relative to tonic, as (root offset, is seventh)
CHORDS = [(0, False), (5, False), (7, True), (2, True), (9, True), (4, True), (0, True), (10, True)]
def chord_pcs(root, sev):
    r = (tonic + root) % 12
    return [r, (r + 4) % 12, (r + 7) % 12, (r + 10) % 12 if sev else r]

def voice(pcs, prev):
    best = None
    for perm in set(itertools.permutations(pcs)):
        pick, cost = {}, 0
        for part, pc in zip('TLBS', perm):
            lo, hi = RANGES[part]
            cands = [m for m in range(lo, hi + 1) if m % 12 == pc]
            if not cands: break
            m = min(cands, key=lambda m: abs(m - prev[part]) + rnd.random() * 0.5)
            pick[part] = m; cost += abs(m - prev[part])
        else:
            if pick['T'] < pick['L'] or pick['B'] <= pick['S']: continue
            if best is None or cost < best[0]: best = (cost, pick)
    return best[1]

PATTERNS = [[1, 1, 1, 1], [2, 1, 1], [1.5, 0.5, 2], [4], [3, 'r1'], [1, 0.5, 0.5, 2], [0.75, 0.25, 1, 2], [2, 2],
            ['r0.5', 0.5, 1, 2], [1, 1, 2], [3, 1], [2, 1.5, 0.5]]
WORDS = ['sing', 'har-mo-ny', 'ring', 'chord', 'and', 'the', 'night', 'sweet', 'mel-o-dy', 'my', 'heart', 'song',
         'ev-er-y', 'old', 'friend', 'lov-ing', 'you', 'moon-light', 'lull-a-by', 'home', 'to-geth-er', 'we']
syllables = []
def next_syl():
    if not syllables:
        w = rnd.choice(WORDS).split('-')
        for i, s in enumerate(w):
            syllables.append((s, 'single' if len(w) == 1 else 'begin' if i == 0 else 'end' if i == len(w) - 1 else 'middle'))
    return syllables.pop(0)

prev = {'T': 65, 'L': 60, 'B': 56, 'S': 46}
bars = []
for b in range(nbars):
    if b == 0: pat = [1]                                   # pickup
    elif b == nbars - 1: pat = [4]
    else: pat = rnd.choice(PATTERNS)
    bar = {p: [] for p in 'TLBS'}
    tie_in = b > 0 and rnd.random() < 0.25 and not str(pat[0]).startswith('r') and not str(bars[-1]['T'][-1]['m']) == 'None'
    for i, d in enumerate(pat):
        if isinstance(d, str):
            for p in 'TLBS': bar[p].append({'m': None, 'd': float(d[1:])})
            continue
        if i == 0 and tie_in:
            pick = {p: bars[-1][p][-1]['m'] for p in 'TLBS'}
            for p in 'TLBS': bars[-1][p][-1]['tie'] = True
        else:
            if b == nbars - 1: pick = voice(chord_pcs(0, False), prev)
            else: pick = voice(chord_pcs(*rnd.choice(CHORDS)), prev)
        syl = None if (i == 0 and tie_in) else next_syl()
        swipe = d >= 1 and rnd.random() < 0.2 and not (i == 0 and tie_in)
        for p in 'TLBS':
            ev = {'m': pick[p], 'd': d, 'tie_in': i == 0 and tie_in}
            if p == 'T' and syl: ev['ly'], ev['syl'] = syl
            if p == 'L' and swipe:
                # the lead moves on half way through the chord
                step = rnd.choice([-2, -1, 1, 2])
                m2 = pick[p] + step
                bar[p].append({**ev, 'd': d / 2}); bar[p].append({'m': m2, 'd': d / 2})
            else:
                bar[p].append(ev)
        prev = pick
    bars.append(bar)
# a tie can only join equal pitches: drop ties that a swipe broke
for b in range(1, nbars):
    for p in 'TLBS':
        first = bars[b][p][0]
        last = bars[b - 1][p][-1]
        if first.get('tie_in') and last['m'] != first['m']:
            last.pop('tie', None); first['tie_in'] = False

DIV = 4
TYPES = {4: ('whole', 0), 3: ('half', 1), 2: ('half', 0), 1.5: ('quarter', 1), 1: ('quarter', 0), 0.75: ('eighth', 1), 0.5: ('eighth', 0), 0.25: ('16th', 0)}

def note_xml(ev, voice, stem):
    x = ['<note>']
    if ev['m'] is None: x.append('<rest/>')
    else:
        l, a, o = spell(ev['m'])
        x.append(f'<pitch><step>{l}</step>' + (f'<alter>{a}</alter>' if a else '') + f'<octave>{o}</octave></pitch>')
    x.append(f'<duration>{int(ev["d"] * DIV)}</duration>')
    if ev.get('tie_in'): x.append('<tie type="stop"/>')
    if ev.get('tie'): x.append('<tie type="start"/>')
    t, dot = TYPES[ev['d']]
    x.append(f'<voice>{voice}</voice><type>{t}</type>' + ('<dot/>' if dot else ''))
    if stem and ev['m'] is not None: x.append(f'<stem>{stem}</stem>')
    n = ('<tied type="stop"/>' if ev.get('tie_in') else '') + ('<tied type="start"/>' if ev.get('tie') else '')
    if n: x.append(f'<notations>{n}</notations>')
    if ev.get('ly'): x.append(f'<lyric number="1"><syllabic>{ev["syl"]}</syllabic><text>{ev["ly"]}</text></lyric>')
    x.append('</note>')
    return ''.join(x)

CLEF_G = '<clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>'
CLEF_F = '<clef><sign>F</sign><line>4</line></clef>'

def part_xml(pid, voices, clef):
    x = [f'<part id="{pid}">']
    for i, bar in enumerate(bars):
        x.append(f'<measure number="{i}"' + (' implicit="yes"' if i == 0 else '') + '>')
        if i == 0:
            x.append(f'<attributes><divisions>{DIV}</divisions><key><fifths>{fifths}</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>{clef}</attributes>')
        for k, (p, stem) in enumerate(voices):
            if k: x.append(f'<backup><duration>{int(sum(e["d"] for e in bar[voices[0][0]]) * DIV)}</duration></backup>')
            x.extend(note_xml(e, k + 1, stem) for e in bar[p])
        if i == len(bars) - 1: x.append('<barline location="right"><bar-style>light-heavy</bar-style></barline>')
        x.append('</measure>')
    x.append('</part>')
    return ''.join(x)

def score_xml(parts_xml, part_names):
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n'
            f'<score-partwise version="3.1"><work><work-title>Test Chart {seed}</work-title></work>'
            '<identification><creator type="arranger">Test Arranger</creator></identification><part-list>'
            + ''.join(f'<score-part id="P{i + 1}"><part-name>{n}</part-name></score-part>' for i, n in enumerate(part_names))
            + '</part-list>' + ''.join(parts_xml) + '</score-partwise>\n')

os.makedirs(out, exist_ok=True)
open(f'{out}/{name}.musicxml', 'w').write(score_xml(
    [part_xml('P1', [('T', 'up'), ('L', 'down')], CLEF_G), part_xml('P2', [('B', 'up'), ('S', 'down')], CLEF_F)], ['Tenor Lead', 'Bari Bass']))
open(f'{out}/{name}-4staff.musicxml', 'w').write(score_xml(
    [part_xml(f'P{i + 1}', [(p, None)], CLEF_G if p in 'TL' else CLEF_F) for i, p in enumerate('TLBS')], ['Tenor', 'Lead', 'Baritone', 'Bass']))

# LilyPond
LY_DUR = {4: '1', 3: '2.', 2: '2', 1.5: '4.', 1: '4', 0.75: '8.', 0.5: '8', 0.25: '16'}
def ly_note(ev):
    d = LY_DUR[ev['d']]
    if ev['m'] is None: return 'r' + d
    l, a, o = spell(ev['m'])
    nm = l.lower() + ('es' if a < 0 else 'is' if a > 0 else '')
    marks = o - 3
    return nm + ("'" * marks if marks > 0 else ',' * -marks) + d + ('~' if ev.get('tie') else '')
def ly_voice(p):
    return ' | '.join(' '.join(ly_note(e) for e in bar[p]) for bar in bars)
lyr = []
for bar in bars:
    for e in bar['T']:
        if e['m'] is None or e.get('tie_in'): continue
        if e.get('ly'): lyr.append(e['ly'] + (' --' if e['syl'] in ('begin', 'middle') else ''))
key = {-2: 'bes', -1: 'f', 0: 'c', 1: 'g', 2: 'd', 3: 'a', -3: 'ees', 4: 'e', -4: 'aes'}[fifths]
ly = f'''\\version "2.24.0"
\\header {{ title = "Test Chart {seed}" arranger = "arr. Test Arranger" tagline = ##f }}
global = {{ \\key {key} \\major \\time 4/4 \\partial 4 }}
\\score {{
  <<
    \\new Staff \\with {{ instrumentName = "Tenor Lead" }} <<
      \\clef "treble_8" \\global
      \\new Voice = "tenor" {{ \\voiceOne {ly_voice('T')} \\bar "|." }}
      \\new Voice = "lead" {{ \\voiceTwo {ly_voice('L')} }}
    >>
    \\new Lyrics \\lyricsto "tenor" {{ {' '.join(lyr)} }}
    \\new Staff \\with {{ instrumentName = "Bari Bass" }} <<
      \\clef bass \\global
      \\new Voice = "bari" {{ \\voiceOne {ly_voice('B')} }}
      \\new Voice = "bass" {{ \\voiceTwo {ly_voice('S')} }}
    >>
  >>
  \\layout {{ }}
}}
'''
open(f'{out}/{name}.ly', 'w').write(ly)
print(name, sum(len(b['T']) for b in bars), 'tenor events')
