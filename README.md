# Beatvault

Beatvault is a free beat storefront and licence delivery app for independent producers. There is no signup, and no payment processing is built in.

- Live app: https://beatvault-54w.pages.dev
- Live API health check: https://beatvault-api.smokemixlab.workers.dev/api/health
- Live state and checks: see [SHARED_STATE.md](SHARED_STATE.md)

The Cloudflare Pages project is named `beatvault`. The plain `beatvault.pages.dev` address was not free, so Cloudflare assigned `beatvault-54w.pages.dev`.

## What it does

1. A producer makes a store with a name, tagline and colour accent. Beatvault returns a public store link and a private producer key. There is no account and no password.
2. The producer adds beats with title, BPM, key, tags and one preview audio file. Each beat has 1 to 4 licence tiers (for example MP3 lease, WAV lease, Exclusive) with a price, terms text and an optional paid file. If a tier has no paid file, the preview file is delivered for that tier.
3. The public store page lists the beats. Buyers play the preview, pick a tier and press Buy. This sends an order request (status `requested`). The page says plainly that no payment is taken there.
4. The producer inbox lists order requests with status `requested`, `paid` or `delivered`. The producer gets paid their own way, then marks the order paid and presses Issue delivery.
5. After delivery, the buyer order page shows two private links: a licence PDF and the paid file. Both links expire (default 7 days, 1 to 30 days on issue). Issuing a new link stops all older links for that order.
6. Beat triage is a private producer tool at `#/triage/<slug>`, opened from the dashboard. It loads two beats from the store library each round and plays each side for up to 15 seconds. The producer taps the beat that hits, or presses neither hits or skip this pair. A session runs to 30 taps, and the producer can stop early after 10 taps. At the end, the Worker ranks every beat in the library by wins and losses from the taps only. Tapped beats are ordered by wins minus losses; beats with no taps go last and say so. The top 10 are marked as the release order. The ranking and the full tap history are saved in KV (`triage:<slug>`) and shown again when the mode opens, with a run again button. Triage needs at least two beats in the store.

The licence PDF is generated on the backend, in the Cloudflare Worker. It contains the buyer name, email (if given), beat title, BPM and key, tier, price, producer name, licence date, licence number, the producer terms and clear notes that Beatvault does not process payments.

## How it works

| Part | Where | Notes |
| --- | --- | --- |
| Front end | Cloudflare Pages project `beatvault` at https://beatvault-54w.pages.dev | Static HTML, CSS and four script files (`app.js`, `views.js`, `triage.js`, `manage.js`). No build step at runtime. |
| Backend | Cloudflare Worker `beatvault-api` at https://beatvault-api.smokemixlab.workers.dev | `worker/src/index.js`, no dependencies. Handles stores, beats, files, orders, delivery links, triage and licence PDFs. |
| Storage | Workers KV namespace `beatvault-kv`, binding `KV` | Store records, beat records, order records, files (up to 20 MB each), delivery records and the last triage session. |

R2 is not enabled on the Cloudflare account used for this deploy, and D1 was at the account database limit, so all data and files live in one KV namespace. This is a real Cloudflare backend, not a mock.

Front end and API are on two origins. The Worker sends CORS headers for the app and requires `Authorization: Bearer <manage key>` on every producer action, including triage.

### KV keys

- `store:<slug>` store record, including `manageKey`
- `beatsidx:<slug>` ordered list of beat ids for the store
- `beat:<slug>:<beatId>` beat record with tiers
- `ordersidx:<slug>` list of order ids for the store
- `order:<id>` order record (also mirrored at `orders:<slug>:<iso>:<id>`)
- `delivery:<token>` delivery record pointing at an order
- `file:<slug>:<fileId>` binary file with metadata (content type, file name, size)
- `triage:<slug>` last saved triage session: saved time, tap history, counts, and the ranked snapshot of every beat with wins, losses and release order flags

Beat and order listings read the per-store index key and also merge the older prefix listing. KV prefix listing can lag after a write, and the index keys keep new beats and orders visible right away.

## Repo layout

- `public/` front end source (`index.html`, `styles.css`, `app.js`, `views.js`, `triage.js`, `manage.js`, `config.js`)
- `worker/src/index.js` Cloudflare Worker API, triage ranking and licence PDF builder
- `worker/wrangler.toml` Worker name, KV binding and `APP_URL` var
- `scripts/test-local.mjs` local API test with an in-memory KV mock
- `scripts/build-pages.mjs` copies `public/` to `dist-pages/`, writes `config.js` with the API origin, and prints the BLAKE3 asset hashes needed for Pages Direct Upload
- `test-assets/tone.wav` small audio file used by the local test and live checks (the local test makes its own tone if this file is missing)

## Run locally

```sh
npm install
npm test             # runs the Worker locally against an in-memory KV (56 checks)
npm run build:pages  # builds dist-pages/ and tmp/pages-manifest.json
```

`npm test` does not talk to Cloudflare. It checks store creation, auth, beat upload and validation, preview streaming, orders, mark paid, mark delivered, delivery issue, licence PDF bytes, delivered file bytes, expiry (410), replaced links (410), beat delete, CORS, and triage: 12 seeded beats, a 30 tap session, win and loss counts against the taps, untapped beat ranked last, top 10 release order flags, KV save and reload.

## Deploy notes

Cloudflare account used: `Jutvvcbut@mozmail.com's Account`, account id `0ffd02ee02c783d91df54ea6b703b74c`, workers.dev subdomain `smokemixlab`.

- Worker `beatvault-api`: script `worker/src/index.js`, compatibility date 2027-01-01, KV binding `KV` to `beatvault-kv` (`3c062eea4ac4474b822332021009e09d`), plain text var `APP_URL=https://beatvault-54w.pages.dev`, workers.dev enabled.
- Pages project `beatvault`: Direct Upload of the files from `dist-pages/`. Run `npm run build:pages` to get the manifest hashes, upload the assets, then create a deployment with that manifest. `public/config.js` and `dist-pages/config.js` hold `window.BEATVAULT_API`, which must match the Worker origin. Asset uploads use the short lived Pages upload token with the `/pages/assets/upload` endpoint, and deployment creation uses the Cloudflare API token.
- The Cloudflare token available for this deploy has no zone scope, so no custom domain was attached. The app uses the pages.dev and workers.dev hostnames.

## API overview

All routes are under `/api`. JSON in, JSON out, except file and PDF routes.

- `GET /health`
- `POST /stores` body `{name, tagline, accent}` returns `{store, manageKey}`
- `GET /stores/:slug` public store and beats
- `POST /stores/:slug/beats` multipart: `payload` JSON `{title, bpm, keySig, tags, tiers:[{name, price, terms}]}`, `preview` file, optional `tier_0`, `tier_1`, ... files. Producer key required.
- `DELETE /stores/:slug/beats/:beatId` producer key required
- `GET /stores/:slug/beats/:beatId/preview` streams the preview audio
- `POST /stores/:slug/orders` body `{beatId, tierId, buyerName, buyerEmail, note}` returns `{order}`
- `GET /stores/:slug/orders` producer key required
- `GET /orders/:orderId` buyer view of the order
- `POST /orders/:orderId/paid` and `/delivered` producer key required
- `POST /orders/:orderId/deliver` body `{days}` (1 to 30, default 7) producer key required
- `GET /delivery/:token` delivery info
- `GET /delivery/:token/licence.pdf` licence PDF (attachment)
- `GET /delivery/:token/file` paid file (attachment; 410 when expired or replaced)
- `GET /stores/:slug/triage` producer key required; returns the last saved triage session or `null`
- `POST /stores/:slug/triage` producer key required; body `{taps:[{beatA, beatB, choice}]}` with 10 to 30 taps and `choice` of `a`, `b`, `neither` or `skip`. The Worker checks the beats belong to the store, counts wins and losses, makes the ranking, saves `triage:<slug>` and returns `{triage}`.

## Limits and notes

- No payment processing. The app says this on the store page, the order page, the dashboard and the PDF.
- Files are stored in KV values, so each file must be 20 MB or less.
- There is no store settings edit and no store delete. A producer can delete a beat, which also removes its stored files. Existing orders keep their details and delivered files.
- The producer key is the only way to manage a store. Keep it private. Beatvault cannot recover it.
- There are no reviews, sales counts, buyer lists or testimonials anywhere in the app.
- Triage is private to the producer (producer key required). In a tap, `a` or `b` gives that side a win and the other side a loss; `neither` gives both sides a loss; `skip` counts as a tap but changes no rating. The ranking is stored as a snapshot, so later beat edits or deletes do not change the last saved ranking until a new session runs.
- Triage audio stops each side at 15 seconds. A round starts playing side a, then side b when side a ends or reaches 15 seconds. Browsers that block audio without a tap still show the play side a and play side b buttons.

Footer line in the app: "Built by Smoke Mix Lab. smokemixlab.org".
