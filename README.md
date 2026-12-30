# Ring Theory

For barbershoppers who want to improve their technique and learn music theory more deeply.

A gamified barbershop trainer with two tracks, plus a song learner:

- **Theory:** 10 units that follow the 12-week plan. Every lesson opens with short intro cards (with sound examples), then questions on reading, numbers, ear training and just-intonation tuning.
- **Voice:** live-microphone exercises in five areas: Tuning & Pitch, Ring & Posts, Breath & Support, Range & Warm-ups, and Vowels & Resonance. Map Your Vowels and Match the Vowel estimate vowel formants (LPC, order 12, on a 12 kHz decimated signal) and place the singer on a personal vowel map with live coaching. Ring Check and Post Coach analyze a held note (tuning, onset, drift and vibrato, volume support, breathiness, upper-overtone ring) and give a coaching report with one focus tip. Pitch detection runs on the device (McLeod pitch method); no audio is recorded or uploaded.

- **Songs:** add a song's sheet music (MusicXML or PDF) and learning tracks, sing along with your part scrolling past as a line of notes, and get a bar-by-bar (or phrase-by-phrase) map of where you were flat, sharp, late or missed, with one-tap loops of the trouble spots.

XP, levels, streaks, combos, stars and achievements are shared across all of it. It runs as an installable web app (PWA) and saves each singer's progress to their own account in Supabase.

## How it fits together

| Piece | What it does |
| --- | --- |
| `public/index.html` | The whole app: lessons and intros, question generators, vocal exercises and pitch detection, audio synth, game layer, sign-in and sync |
| `public/songs.js` | The Songs tab: MusicXML parsing, learning-track analysis, score-to-track alignment, sing-along screen and scoring |
| `public/reader/` | Reads the notes out of exported PDFs, on the device (tests and details in [`reader/`](reader/README.md)) |
| `public/feedback.js` | The owner's feedback button, shared by all their sites. Visitors never load it |
| `supabase/functions/feedback/` | Checks who's sending and stores the notes (deployed with JWT checking off: it does its own) |
| `converter/` | PDF → MusicXML converter: a separate Worker running Audiveris in Cloudflare Containers |
| `public/config.js` | Supabase project URL and publishable key (safe to ship) |
| `public/manifest.webmanifest`, `public/icons/` | Home-screen install: name, colors, icons |
| `public/sw.js` | Service worker: offline play, network-first updates for the page |
| `supabase/migrations/` | The database schema already applied to the project |
| `wrangler.jsonc` | Cloudflare deploy config: serves the `public/` folder |

**Supabase project:** "Ring Theory", region `ca-central-1`, ref `vsvjuwpgdmtcejaelsqc`.

**Data model:** one row per user in `public.progress` (`user_id`, `state` jsonb, `updated_at`). Row-level security lets each signed-in user read and write only their own row; the `anon` role has no access. `delete_my_account()` lets a user delete their own account and, by cascade, their progress.

**Sync rules:**
- Play works without an account; progress is kept on the device.
- Signing in merges guest progress into the account (XP added, best stars kept, achievements combined).
- After that, whichever copy changed last wins. The app pulls when it comes to the foreground and pushes about a second after each lesson.
- Signing out resets the device to a fresh guest profile; the account keeps everything.

## Songs: how it works

Songs and their files are stored on the device in IndexedDB (`ring-theory-songs`), not in Supabase. Run summaries live with the song; XP and achievements sync with the rest of the progress.

- **MusicXML** (`.musicxml`, `.xml`, zipped `.mxl`) is parsed without a library: parts and staves are split into singing lines (two voices or shared-stem chords on a staff become tenor/lead or bari/bass), ties are merged, repeats, 1st/2nd endings, D.S., D.C., To Coda and Fine are played out in performance order, and tempo marks plus fermatas build the timing map.
- **Reading PDFs:** a PDF exported from notation software is read on the device, note for note, by [`public/reader/`](reader/README.md): no server, no sign-in, about a second. The sing-along then scrolls the singer's own page, with the letter of the note they're singing above the staff (bright green dead on, yellow close, red off).
- **Scanned PDFs** are pictures, so they can be turned into MusicXML on Ring Theory's own converter (Audiveris in a Cloudflare Container, see [`converter/`](converter/README.md)). Signed-in singers only. The result goes through the chart check like any other MusicXML.
- **Page and track compared:** where the singer's predominant track clearly holds a different note, a scan's reading is corrected from the track, and an exported chart's spot is listed to choose from. Choices are saved with the song.
- **pdf.js** 6.5.438 (loaded from jsDelivr on first use, then cached) both shows PDFs and feeds the reader.
- **Learning tracks** are decoded at 12 kHz and analyzed once, then saved. The part's line is followed with NSDF period candidates scored by harmonic salience in the spectrum, because a locked barbershop chord also repeats at the root's sub-period and plain autocorrelation would follow that instead. Stereo tracks pick the side where the part is clearest. A 12-bin chroma is stored too.
- **Chart check:** every MusicXML import is checked for the mistakes PDF converters make: staves with different numbers of bars, staves whose rhythms don't line up, overfull bars, parts that can't be identified, and missing bar numbers or tempo. Problems are shown right after import and on the song page, with an option to remove the file. Staves with messy voice numbering are split into upper and lower parts by pitch.
- **Your line:** the part you sing and the line in the chart are separate choices. When the chart doesn't say which line is which, the app lines each candidate up against your predominant track and suggests the best match; you can always pick another and hear each one first.
- **Alignment:** sheet music is lined up with a track by subsequence DTW on pitch plus chroma, then each onset snaps to where the part's predominant track actually arrives on the pitch. A part-missing or full-mix track borrows the timing of the predominant track when the lengths match. Charts that don't match the track (different repeats, tags or arrangement, or a chart that only covers part of the singing) are flagged before singing.
- **Scoring:** the singer's usual delay (audio output, mic and reaction) is estimated from each run and removed. Each note is graded in tune (within 30 cents), flat or sharp, a different note (over 70 cents), late (over 0.25 s) or missed, octave-folded so any octave counts. Bars or phrases roll up into a map, and runs of weak bars become loopable trouble spots.

## Feedback button

A small tab on the right edge that sends a note, the page's address and an optional picture to a private inbox. It only
shows in browsers the owner has turned it on in.

- **Turning it on here:** sign in with an account listed in `feedback.owners`.
- **On another site:** open the button's panel, then **Other sites and devices**, and make a link. It works once, for 15 minutes.
- **Adding a site:** add a row to `feedback.sites` with its addresses, and load the script when the browser has a key or is opening a link:

  ```js
  try {
    if (localStorage.getItem('feedback-key') || location.hash.startsWith('#feedback=')) {
      const s = document.createElement('script');
      s.src = 'https://ring-theory.orrca14.workers.dev/feedback.js';
      document.head.append(s);
    }
  } catch {}
  ```

- **Reading the inbox:** `select * from feedback.inbox`, then `update feedback.notes set shown_at = now() where id in (...)`.
- **Switching a lost device off:** delete its row in `feedback.devices`.

## One-time setup in the Supabase dashboard

These settings aren't reachable from code, so they're done by hand.

1. **Send a code instead of a link.** Authentication → Emails → Templates. In both **Magic Link** and **Confirm signup**, make the body show the code, for example:

   ```html
   <h2>Your Ring Theory code</h2>
   <p>Enter this code in the app: <strong>{{ .Token }}</strong></p>
   ```

   Codes work inside a home-screen app on iPhone; links open Safari instead, which has separate storage, so the sign-in wouldn't reach the installed app.

2. **Set up email sending before inviting anyone.** Supabase's built-in email only delivers to members of your Supabase organization and has a low hourly limit. For the chorus, connect an email provider (for example Resend, Postmark or Amazon SES) under Authentication → Emails → SMTP Settings, then raise the limit under Authentication → Rate Limits.

3. **After deploying, set the Site URL** (Authentication → URL Configuration) to the app's public address.

4. **Before real users rely on it, consider the Pro plan.** Free projects pause after a week with no activity.

## Run it locally

Any static server works, for example:

```sh
cd public && python3 -m http.server 8080
```

Then open http://localhost:8080. The service worker needs `localhost` or HTTPS.

## Deploy

Hosted on Cloudflare Workers (static assets), connected to this repo: every push to `main` deploys automatically. There is no build step; `wrangler.jsonc` points Cloudflare at `public/`. Any static host works too.

## Later: app stores

Wrap the same folder with Capacitor for the App Store and Google Play. That adds a store listing, push notifications for streak reminders, and an audio session that ignores the iPhone silent switch. Apple requires in-app account deletion, which is already built in.
