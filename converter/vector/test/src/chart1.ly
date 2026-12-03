\version "2.24.0"
\header { title = "Test Chart 1" arranger = "arr. Test Arranger" tagline = ##f }
global = { \key bes \major \time 4/4 \partial 4 }
\score {
  <<
    \new Staff \with { instrumentName = "Tenor Lead" } <<
      \clef "treble_8" \global
      \new Voice = "tenor" { \voiceOne ees'4 | d'2 d'4 e'4 | r8 f'8 ges'4 f'2 | r8 f'8 f'4 f'2 | e'2. f'4 | r8 ges'8 f'4 f'2 | ees'2 ees'4 d'4 | r8 e'8 ees'4 ees'2~ | ees'4 d'4 d'2 | ees'2. r4 | r8 d'8 d'4 d'2~ | d'2. ees'4 | ees'2. r4 | d'4 c'4 d'4 ees'4 | ees'2 ees'4. d'8 | c'4. ees'8 f'2~ | f'2. r4 | ges'4 g'8 ges'8 ees'2 | f'4 f'8 g'8 g'2 | g'2 ges'2~ | ges'2 f'2~ | f'2 ges'4. ges'8 | g'2 aes'4. bes'8 | a'1 | aes'2. r4 | a'4 a'4 g'2 | r8 g'8 ges'4 g'2 | g'2. ges'4 | g'4 aes'4 bes'2 | g'8. bes'16 bes'4 a'2 | a'1 | bes'1 \bar "|." }
      \new Voice = "lead" { \voiceTwo c'4 | ces'4 bes4 c'4 c'8 ces'8 | r8 d'8 d'4 d'4 e'4 | r8 d'8 d'4 d'2 | c'2. d'8 c'8 | r8 ees'8 ees'4 d'2 | ees'2 c'4 c'4 | r8 c'8 c'4 c'2~ | c'4 ces'8 c'8 ces'2 | c'4. des'4. r4 | r8 c'8 bes4 c'2~ | c'2. c'4 | c'2. r4 | bes8 c'8 bes4 bes4 aes8 g8 | aes4 ges4 a4. g8 | g4. g8 g2~ | g2. r4 | aes4 bes8 aes8 g2 | aes4 bes8 c'8 ees'2 | c'2 c'2~ | c'2 ces'4 des'4~ | des'2 c'4. c'8 | ees'2 ges'4. g'8 | ges'1 | ges'2. r4 | ges'8 e'8 ges'4 ees'4 e'4 | r8 ees'8 c'4 ees'2 | c'2. c'4 | ees'4 ges'8 e'8 g'4 aes'4 | f'8. f'16 g'4 ges'2 | f'2 g'2 | f'1 }
    >>
    \new Lyrics \lyricsto "tenor" { moon -- light home night mel -- o -- dy lull -- a -- by chord to -- geth -- er har -- mo -- ny chord home the ring home sweet sweet mel -- o -- dy moon -- light home night sing lull -- a -- by sing lull -- a -- by and har -- mo -- ny lull -- a -- by we moon -- light my ev -- er -- y ev -- er -- y and and sweet night ev -- er -- y old night home ev -- er -- y sweet lull -- a -- by home }
    \new Staff \with { instrumentName = "Bari Bass" } <<
      \clef bass \global
      \new Voice = "bari" { \voiceOne f4 | f2 ges4 g4 | r8 g8 a4 bes2 | r8 aes8 bes4 bes2 | g2. aes4 | r8 aes8 a4 g2 | g2 f4 ges4 | r8 g8 ges4 ges2~ | ges4 f4 f2 | ges2. r4 | r8 ges8 f4 ges2~ | ges2. f4 | f2. r4 | f4 e4 f4 ges4 | ges2 f4. f8 | e4. ees8 d2~ | d2. r4 | ees4 e8 ees8 ees2 | d4 d8 e8 ees2 | e2 ees2~ | ees2 d2~ | d2 d4. ees8 | ees2 ees4. e8 | d1 | ees2. r4 | d4 d4 ees2 | r8 ees8 d4 ees2 | e2. ees4 | ees4 ees4 e2 | d8. d16 e4 d2 | ees1 | d1 }
      \new Voice = "bass" { \voiceTwo a,4 | g,2 a,4 bes,4 | r8 ces8 c4 bes,2 | r8 bes,8 bes,4 bes,2 | bes,2. bes,4 | r8 c8 c4 ces2 | bes,2 a,4 a,4 | r8 bes,8 aes,4 aes,2~ | aes,4 g,4 g,2 | aes,2. r4 | r8 a,8 aes,4 a,2~ | a,2. a,4 | a,2. r4 | aes,4 g,4 bes,4 c4 | c2 c4. ces8 | bes,4. bes,8 ces2~ | ces2. r4 | c4 c8 c8 bes,2 | bes,4 bes,8 bes,8 bes,2 | bes,2 aes,2~ | aes,2 g,2~ | g,2 a,4. aes,8 | bes,2 c4. c8 | c1 | c2. r4 | c4 c4 bes,2 | r8 bes,8 a,4 bes,2 | bes,2. aes,4 | bes,4 c4 c2 | ces8. bes,16 c4 c2 | c1 | bes,1 }
    >>
  >>
  \layout { }
}
