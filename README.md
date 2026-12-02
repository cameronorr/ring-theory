# Ring Theory

For barbershoppers who want to improve their technique and learn music theory more deeply.

A gamified barbershop trainer with two tracks:

- **Theory:** 10 units that follow the 12-week plan. Every lesson opens with short intro cards (with sound examples), then questions on reading, numbers, ear training and just-intonation tuning.
- **Voice:** live-microphone exercises in five areas: Tuning & Pitch, Ring & Posts, Breath & Support, Range & Warm-ups, and Vowels & Resonance. Map Your Vowels and Match the Vowel estimate vowel formants (LPC, order 12, on a 12 kHz decimated signal) and place the singer on a personal vowel map with live coaching. Ring Check and Post Coach analyze a held note (tuning, onset, drift and vibrato, volume support, breathiness, upper-overtone ring) and give a coaching report with one focus tip. Pitch detection runs on the device (McLeod pitch method); no audio is recorded or uploaded.

XP, levels, streaks, combos, stars and achievements are shared across both tracks. It runs as an installable web app (PWA) and saves each singer's progress to their own account in Supabase.

## How it fits together

| Piece | What it does |
| --- | --- |
| `public/index.html` | The whole app: lessons and intros, question generators, vocal exercises and pitch detection, audio synth, game layer, sign-in and sync |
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
