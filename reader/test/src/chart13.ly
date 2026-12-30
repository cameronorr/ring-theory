\version "2.24.0"
\header { title = "Test Chart 13" arranger = "arr. Test Arranger" tagline = ##f }
global = { \key a \major \time 4/4 \partial 4 }
\score {
  <<
    \new Staff \with { instrumentName = "Tenor Lead" } <<
      \clef "treble_8" \global
      \new Voice = "tenor" { \voiceOne e'4 | r8 dis'8 d'4 d'2 | d'4 cis'4 cis'2~ | cis'2. r4 | cis'4 cis'4 cis'2 | d'2 d'4. d'8~ | d'2. r4 | r8 b8 cis'4 dis'2 | e'4 e'4 dis'4 e'4 | e'2. r4 | r8 fis'8 fis'4 g'2~ | g'8. a'16 a'4 gis'2 | g'2. r4 | fis'4 gis'8 gis'8 a'2 | a'2 ais'4. a'8 | gis'2 gis'4 a'4 | ais'4 ais'8 ais'8 ais'2 | a'2. g'4 | a'2. gis'4~ | gis'4 a'4 a'2 | gis'8. gis'16 a'4 a'2 | a'1 | g'4 fis'8 fis'8 g'2~ | g'1~ | g'2 a'2 | a'2 ais'4. g'8 | a'2. r4 | a'4. a'8 a'2 | a'4 gis'8 e'8 e'2~ | e'1 \bar "|." }
      \new Voice = "lead" { \voiceTwo cis'4 | r8 b8 b4 b4 cis'4 | a4 a4 ais4 b4~ | b2. r4 | a4 a4 ais2 | b2 b4. a8~ | a2. r4 | r8 a8 b8 cis'8 b2 | cis'8 c'8 cis'4 b8 c'8 cis'4 | d'2. r4 | r8 dis'8 d'8 e'8 e'2~ | e'8. e'16 fis'4 eis'2 | eis'4. g'4. r4 | e'4 eis'8 e'8 fis'4 g'4 | fis'4 e'4 fis'4. g'8 | eis'2 e'4 fis'4 | fis'8 gis'8 fis'8 fis'8 fis'2 | fis'2. eis'4 | e'2. eis'4~ | eis'4 fis'4 e'2 | eis'8. eis'16 fis'4 g'2 | cis'2 c'2 | d'4 a8 a8 a4 ais4~ | ais1~ | ais2 a2 | fis2 fis4. eis8 | fis2. r4 | a8. ais8. a8 a4 gis4 | fis4 eis8 g8 a2~ | a1 }
    >>
    \new Lyrics \lyricsto "tenor" { moon -- light song friend the night my my the the the home ring my sing the lov -- ing friend friend song you night sweet the the har -- mo -- ny old ev -- er -- y heart mel -- o -- dy friend heart har -- mo -- ny sing and sweet we old sweet ring the lov -- ing ring mel -- o -- dy friend friend chord sweet and to -- geth -- er to -- geth -- er friend heart }
    \new Staff \with { instrumentName = "Bari Bass" } <<
      \clef bass \global
      \new Voice = "bari" { \voiceOne fis4 | r8 fis8 eis4 e2 | d4 e4 e2~ | e2. r4 | e4 e4 e2 | e2 eis4. d8~ | d2. r4 | r8 dis8 eis4 fis2 | g4 a4 a4 a4 | b2. r4 | r8 b8 d'4 cis'2~ | cis'8. cis'16 dis'4 cis'2 | d'2. r4 | cis'4 cis'8 d'8 dis'2 | d'2 cis'4. cis'8 | b2 b4 b4 | cis'4 cis'8 cis'8 cis'2 | b2. b4 | a2. b4~ | b4 d'4 a2 | b8. b16 d'4 cis'2 | a1 | b4 b8 b8 cis'2~ | cis'1~ | cis'2 cis'2 | d'2 cis'4. b8 | b2. r4 | cis'4. cis'8 cis'2 | d'4 b8 a8 a2~ | a1 }
      \new Voice = "bass" { \voiceTwo ais,4 | r8 a,8 g,4 gis,2 | fis,4 g,4 fis,2~ | fis,2. r4 | a,4 a,4 fis,2 | gis,2 g,4. fis,8~ | fis,2. r4 | r8 fis,8 gis,4 a,2 | a,4 a,4 fis,4 g,4 | gis,2. r4 | r8 a,8 a,4 a,2~ | a,8. a,16 b,4 b,2 | b,2. r4 | ais,4 b,8 b,8 b,2 | d2 e4. e8 | cis2 d4 dis4 | e4 e8 e8 e2 | dis2. d4 | cis2. cis4~ | cis4 d4 cis2 | cis8. cis16 d4 e2 | e1 | eis4 dis8 dis8 e2~ | e1~ | e2 e2 | d2 e4. d8 | dis2. r4 | e4. e8 e2 | d4 cis8 cis8 cis2~ | cis1 }
    >>
  >>
  \layout { }
}
