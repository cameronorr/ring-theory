# Ring Theory converter

Turns PDF sheet music into MusicXML for the Songs tab, using [Audiveris](https://github.com/Audiveris/audiveris)
(open-source optical music recognition) in a Cloudflare Container.

```
app (Songs tab) ──POST PDF──▶ Worker (sign-in check, daily limit, CORS) ──▶ container: job server + Audiveris
                ◀─progress / .mxl──
```

- **Who can use it:** only people signed in to Ring Theory. The Worker checks the Supabase session token,
  allows 15 conversions per person per day (`DAILY_LIMIT`), and refuses other websites (`ALLOWED_ORIGINS`).
- **Cost control:** at most two container instances ever run (`POOL` in `src/index.js`), each converting one chart
  at a time. While a chart is converting, the Durable Object in front checks in once a minute, which keeps the
  container awake even if the singer locks their phone. Once nothing is left to do, it sleeps three minutes later.
  Status checks never wake a sleeping container.
- **Results survive sleep:** each check-in copies finished jobs (status and `.mxl`) into the Durable Object's
  storage for a day, so a singer who comes back later still gets their MusicXML.
- **Isolation:** containers run with internet access off. Each job is tied to the person who started it.
  In the container, PDFs and results are deleted after an hour or when it sleeps; saved results in the Durable
  Object after a day. A conversion is stopped after 30 minutes.
- **What's inside:** Ubuntu 24.04, Audiveris 5.11.0 and English OCR data for lyrics, downloaded from the official
  GitHub sources and checked against pinned SHA-256 hashes in the `Dockerfile`.
- **Speed:** on the `standard-2` instance (1 vCPU, 6 GiB), about 20 seconds a page: a 14-page 300-dpi scan took
  just under 5 minutes, plus about 10 seconds to start a sleeping container. A scanned chart peaks at about 1.7 GB
  of memory.

## Deploy (one time)

1. In the Cloudflare dashboard, switch to the **Workers Paid** plan ($5/month). Containers aren't available on the
   free plan. It includes a monthly allowance of container time, enough for many conversions.
2. **Workers & Pages → Create → Import a repository**, pick this repository, and set:
   - Project name: `ring-theory-converter`
   - Root directory: `converter`
   - Deploy command: `npx wrangler deploy`
3. Deploy. The first build downloads Audiveris and builds the image, which takes a few minutes.

The app already points at `https://ring-theory-converter.orrca14.workers.dev` (`converterUrl` in
`public/config.js`). Pushes to `main` redeploy it, and the image is only rebuilt when the container changes.

## Files

| Path | What it does |
| --- | --- |
| `src/index.js` | Worker: sign-in check, daily limit, CORS, routes jobs to the two container instances |
| `container/server.py` | Job server in the container: queues PDFs, runs Audiveris, reports page progress, returns `.mxl` |
| `Dockerfile` | The container image |
| `wrangler.jsonc` | Worker, container and Durable Object configuration |
| `vector/` | Reads born-digital PDFs in plain JS (no container); used by the app's tag browser (`worker/tags.js` at the repo root), not by this Worker. See `vector/README.md` |

## API

| Request | Answer |
| --- | --- |
| `POST /jobs` with the PDF as the body | `202` with `{ id, state }` |
| `GET /jobs/:id` | `{ state: queued \| running \| done \| error, page, pages, step, progress }` |
| `GET /jobs/:id/result` | the MusicXML (`.mxl`) |
| `GET /health` | `{ ok: true }`, no sign-in needed |

All but `/health` need `Authorization: Bearer <Supabase access token>`.
