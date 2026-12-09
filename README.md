# CrewSouk

A private, local-first duty-swap market for one airline crew group. It ingests roster screenshots through a local OCR pipeline, keeps uncertain extractions in human review, explains matches, and never approves a swap.

> **Safety posture:** a missed offer is preferable to publishing the wrong person, date, or duty. Automatic publishing is **off** by default. Offers stay out of the market until an operator reviews and approves them.

## What Docker is for

Docker packages and runs the **backend** on your Mac or a server: the Node API, SQLite database, persistent job queue, Python OCR worker, media storage, and optional WhatsApp connector. It is not the website host and it is not Netlify.

- Local testing: install Docker Desktop, then run `docker compose up --build`, open <http://localhost:3000>.
- Sharing: the same container stack must run on an always-on HTTPS machine with a persistent volume for `/data`. Netlify cannot reach `localhost`, so the Netlify preview stays UI-only until a public backend URL is connected.
- Netlify hosts the static frontend at <https://crewsouk.app> (fallback: <https://b777-fo-swap-shop.netlify.app>) and proxies `/api/*` to `BACKEND_URL`.

## Accounts, invitations, and password resets

Accounts are stored only in the backend SQLite database (`users` table); passwords are scrypt hashes. There is no Firebase dependency and no public signup.

- The first backend boot seeds the admin account from `INITIAL_ADMIN_*`. A demo crew account is additionally seeded only when `DEMO_MODE=true`; production should use `DEMO_MODE=false` and invitation-only crew accounts.
- The admin can change their password under **My roster → My account**.
- New crew accounts are **invitation-only**. An admin creates a referral-labelled code under **Review & connection → Crew accounts & invitations**. Codes are shown once, stored as SHA-256 hashes with only the last four characters retained for identification, expire after 1–90 days, and have a bounded number of uses (1–20).
- A user registers from the sign-in screen with the invitation code, username, display name, and an 8+ character password with at least one letter and one number. Redemptions are tracked against the invite label.
- Email invitations link to `/invite/<code>` (for example `https://crewsouk.app/invite/CS-ABCD-EFGH?staff=123456`). The app opens the registration form directly, fills in the code and, when known, the staff number, then continues through biometric sign-up and into the market.
- Passkeys are bound to the configured web address. Set `APP_PUBLIC_URL=https://crewsouk.app` and `WEBAUTHN_RP_ID=crewsouk.app` on the backend, then use `https://crewsouk.app` for registration and sign-in. Credentials created on a preview hostname (including the `netlify.app` fallback) will not be offered on the new domain, so add the passkey again after switching. `WEBAUTHN_ORIGINS` accepts comma-separated extra origins that share the same RP ID.
- Admins can generate a one-time password reset code for any account. The user redeems it from the sign-in screen; the code expires in 30 minutes and all existing sessions for that account are invalidated.

Invitation and reset codes are never written to logs. The admin UI can create/revoke invites and issue reset codes; the Netlify-only preview cannot create accounts because it has no backend database.

### Keeping invitation email out of spam

Gmail-to-Gmail testing works, but a Gmail sender has no reputation for `crewsouk.app` and can land in spam. For production invitations:

1. Send through an SMTP provider that authenticates `crewsouk.app` (Resend, Postmark, Amazon SES, Mailgun, or Google Workspace), and set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `MAIL_FROM` to that provider. Never put an unauthenticated `@crewsouk.app` address in `MAIL_FROM`.
2. Add the provider’s **SPF** and **DKIM** DNS records in the Netlify DNS zone for `crewsouk.app`, then add a DMARC record that starts in monitor mode, for example `v=DMARC1; p=none; rua=mailto:dmarc@crewsouk.app`.
3. Keep `APP_PUBLIC_URL=https://crewsouk.app` so the link host matches the authenticated domain. The invitation remains a plain transactional message with one clear button, a text fallback, no attachments, and no tracking pixels.
4. Send the first few invitations slowly, ask recipients to mark them **Not spam** and add the sender to contacts, and avoid changing the sending domain again after it builds reputation.
5. Optionally set `MAIL_REPLY_TO` to a monitored mailbox so replies reach a human.

The email is sent as multipart text and HTML with a personalised subject, a stable `Message-ID`, and auto-reply suppression headers.

## Cost expectations

Approximate, and subject to current provider pricing:

| Piece | Typical cost |
| --- | --- |
| Netlify static frontend | Free tier is enough for this one-page preview |
| Docker Desktop on your Mac | Free for personal/small-business use under Docker's current terms; check licensing for larger organizations |
| Backend on an always-on host | $0 on Oracle Cloud Always Free if eligible and capacity is available; ~$5–20/month for a small VPS; ~$25–30/month on Render’s 1c-2g plan plus disk |
| Domain | Optional; only if you do not use the `netlify.app` URL |
| Firebase/remote OCR | $0 — not used |

Free backend tiers that sleep or lack persistent disks are not suitable: the OCR/queue worker must stay alive and SQLite needs durable storage. Running the backend on your own Mac is free but only works while the Mac is online and cannot be reached from Netlify without a tunnel. Oracle Cloud Always Free is the $0 hosted path; see [ORACLE.md](ORACLE.md). Render works well if you accept the paid 1c-2g plan; see [RENDER.md](RENDER.md).

## Netlify deployment

Netlify can host the **frontend only**. The Docker backend — Node/Express, SQLite queue, CPU PaddleOCR/OpenCV worker, media retention, and optional WhatsApp connector — must run on an always-on HTTPS host with a persistent volume. Netlify Edge Functions proxy `/api/*` to that backend.

The repository includes `netlify.toml` and `netlify/edge-functions/api-proxy.js`. After connecting the GitHub repository in Netlify, set the Netlify environment variable:

```text
BACKEND_URL=https://your-docker-backend.example.com
```

Current Netlify site: <https://crewsouk.app> (Netlify name: `b777-fo-swap-shop`). GitHub: <https://github.com/Php-Shell/b777-fo-swap-shop> (private).

Every push to `main` then auto-deploys the static frontend to Netlify. The backend can run on Oracle Always Free with the files in `deploy/oracle/` ([ORACLE.md](ORACLE.md)) or auto-deploy on Render via [`render.yaml`](render.yaml) ([RENDER.md](RENDER.md)). See [NETLIFY.md](NETLIFY.md) for the full setup and limits.

Netlify build minutes are billed at the team level, so the `ignore` rule in `netlify.toml` skips a Netlify build when a push only changes backend, deploy, test, or documentation files. Only changes under `public/`, `netlify.toml`, or `netlify/` trigger a frontend build.

## Quick start

```sh
docker compose up --build
```

Open <http://localhost:3000>.

The first build is large because it installs CPU PaddleOCR 3/OpenCV, Chromium for the optional WhatsApp connector, and prefetches pinned OCR models. No `.env` is required for the localhost demo.

Local demo logins:

| Role | Username | Password |
| --- | --- | --- |
| Admin / operator | `admin` | `local-admin-change-me` |
| Crew member | `crew` | `local-crew-change-me` |

Change every password and `SESSION_SECRET` before any shared deployment. Once the backend is running, sign in as admin and change the seeded password under **My roster → My account**. The demo `crew` account is only seeded when `DEMO_MODE=true`; set `DEMO_MODE=false` for a real referral-only deployment.

### Five-minute demo

1. Sign in as `admin` with the seeded demo password and change it under **My roster → My account**.
2. Under **Review & connection → Crew accounts & invitations**, create an invitation code. Open a private/incognito window, choose **Have an invitation code?**, and register a normal crew account.
3. In the admin window, click **Replay synthetic demo events**.
4. Wait for the worker to finish local OCR. Review cards and a parsed private roster appear.
5. Check the crop, dates, route, and staff ID on the **210 GIG–EZE–GIG / 19 Dec** offer, then click **Approve to market**.
6. In the crew window, open **My roster**, review the parsed timeline, and mark the 19 Dec MNL duty as **willing to exchange**.
7. Return to **Market**. The matching offer should show **Fits known dates and stated request** with a short reason.
8. Close every browser tab. The separate `worker` container continues consuming the persisted queue and ingesting allowed events.

Demo/manual ingestion genuinely uses the same queue, OCR, parsing, attribution, review, and market path as live ingestion. It does not require a phone.

## Architecture

```
Browser (semantic HTML + CSS + vanilla ES modules)
        |  authenticated JSON + SSE
        v
Node app container  ---- SQLite WAL volume ----  Node worker container
  Express, auth, roles,                            persistent queue, retention,
  ownership checks, SSE, one page                  CPU OCR, parser, ingestion
                                                        |
                                                        +-- PaddleOCR + OpenCV
                                                        +-- optional whatsapp-web.js
```

- **One deployable folder, one page.** No React, frontend build, CDN, analytics, remote OCR, or hosted LLM.
- **SQLite with migrations** in `src/migrations/`.
- **Persistent job queue** in `jobs`/`queue_jobs`; jobs survive restarts and have bounded attempts/backoff.
- **Server-sent events** (`GET /api/events`) notify both containers' clients through an `app_events` outbox.
- **Local CPU OCR worker** (`worker/ocr_worker.py`) returns tokens, boxes, confidence, colour marks, orientation/deskew metadata, and CPU seconds.
- **Optional WhatsApp connector** is off by default and runs in the worker, not a browser tab. It never sends messages, reactions, or swap requests.

### Directory map

```
.
├── Dockerfile, docker-compose.yml, netlify.toml, render.yaml, .env.example
├── ORACLE.md, RENDER.md, NETLIFY.md
├── deploy/oracle/ (Docker Compose, Caddy, update script)
├── netlify/edge-functions/api-proxy.js
├── src/
│   ├── server.js, worker.js, migrate.js, db.js, queue.js, sse.js
│   ├── auth.js, accounts.js, media.js, ingest.js, overrides.js
│   ├── adapters/demo.js, adapters/whatsapp/connector.js
│   ├── migrations/001_init.sql … 004_accounts.sql
│   └── pipeline/
│       ├── process.js, layout.js, dates.js, routes.js, staffIds.js
│       ├── intent.js, attribution.js, dedupe.js, matching.js
├── worker/
│   ├── ocr_worker.py, download_models.py, requirements.txt
├── public/
│   ├── index.html, styles.css, favicon.ico
│   ├── brand/crewsouk-logo-transparent.png
│   ├── icons/{favicon-16,favicon-32,favicon-64,icon-180,icon-192,icon-512,icon-maskable-512}.png
│   └── js/{app,api,ui,market,roster,review,connection}.js
├── fixtures/demo/   synthetic demo images + events.json
├── fixtures/eval/   synthetic labelled evaluation sample
├── scripts/         generate-fixtures.js, evaluate.js
├── tests/           parser.test.js, pipeline.test.js
└── data/            local runtime data (gitignored)
```

## Ingestion adapters

All three adapters share `createSource()` → SQLite queue → OCR → parser → review/market.

1. **Demo replay** — `POST /api/admin/demo/replay`; idempotent synthetic events from `fixtures/demo/events.json`.
2. **Manual upload** — admin market uploads and private crew roster uploads (`POST /api/uploads`).
3. **Optional live WhatsApp** — disabled unless `WHATSAPP_ENABLED=true`; see below.

### WhatsApp operator setup (optional, off by default)

The connector is unofficial and may conflict with WhatsApp terms. Do not enable it without airline/group authorization and clear member notice.

1. Read the warning in **Review & connection → WhatsApp ingestion**.
2. Set `WHATSAPP_ENABLED=true` (and rebuild/restart containers).
3. As admin, tick both acknowledgements — airline/group authorization and member notice — and save.
4. Click **Start / show QR**, scan the short-lived QR with the operator's linked device.
5. The connector lists only groups whose names match `B777 FO swap shop` case-insensitively. Confirm the correct group. The stable group ID is saved, not just its display name.
6. Only the confirmed group ID is accepted by the message handler. Other chats are discarded before text logging, storage, or media download.
7. Catch-up is bounded. On startup the connector re-reads the previous 24 hours (`WHATSAPP_DAILY_LOOKBACK_HOURS`) using a bounded message limit. While connected, a daily backfill repeats this sweep. Message IDs are checked before media download or OCR, so already-seen messages do not repeat work. The dashboard can show `connected`, `disconnected since …`, `catching up`, `possible gap`, and `media unavailable`. It never claims gap-free coverage.
8. The session profile is under `/data/whatsapp-session` (outside the web root, mode `0700`). QR data is written to a mode-`0600` short-lived file and is never logged.

The connector captures both other members' messages and the linked operator's own messages. Deduplication is by WhatsApp message ID before OCR. Revokes/edits are recorded when the library exposes them. No outbound calls are made.

For continuous monitoring, use a dedicated spare phone as the primary WhatsApp device, kept charging and on Wi-Fi. A personal phone that goes offline at work can still leave the linked server session active for a while, but it is less reliable and WhatsApp ultimately expects the primary phone to check in. Use a number/account you can afford to lose; the unofficial connector carries account-risk.

By default, new offers still require the admin to approve them before they reach the user-facing Market. Set `AUTO_PUBLISH=true` only if you accept the measured risk; the parser remains conservative and uncertain items still go to review.

## Parsing rules

The parser is deliberately conservative. It works from OCR **layout**, not a text dump.

- Layout classification uses date/weekday rows, aligned duty text, weekday headers, seven-column geometry, date sequences, and route-like labels. A six-digit number or airport code alone is not roster evidence.
- **LIST:** groups rows/cards, binds date/range, duty code, route, times. Accepts a single clipped card. Duty codes remain strings (`"045"`, never `45`). Routes preserve ordered repeats (`GIG–EZE–GIG`). Inclusive ranges stay inclusive.
- **CALENDAR:** finds weekday headers and grid positions, anchors to day 1 when defensible, maps adjacent-month cells and week wrapping, and scans only inside the grid to avoid phone/status/news text. Coloured marks are connected components; same-colour marks are not joined.
- Calendar crops without a defensible month/year retain partial day evidence and cannot produce a confirmed dated offer.
- Missing years are inferred only from explicit document context, weekday-checked, shown as inferred, and still require review. The server's current year is never a silent default.
- Staff IDs are exactly six contiguous standalone digits, stored as strings with leading zeroes. Fragments, longer numbers, and alphanumeric substrings are rejected. Conflicting candidates go to review.
- All important fields retain source message, box or text span, raw value, normalized value, confidence, and uncertainty reasons.

An unlabeled coloured dot is `unknown`, not `off`. Training and off days are context unless explicitly offered. A whole-month screenshot is never treated as an offer for every trip.

## Offers, deduplication, and attribution

- Intent is classified as offered, wanted, withdrawn/taken, discussion, or unclear. "Looking for FRA" is wanted, not offered. Requested dates/routes and free-text conditions stay separate from offered duties.
- Captionless single-duty crops are **not** implied offers unless `IMPLICIT_SINGLE_CROP_OFFER=true` is explicitly validated and enabled.
- Staff attribution cascade: explicit quote/reply → same-message caption/overlay → same group + sender + exactly one compatible pending post in the short window (`ATTRIBUTION_WINDOW_MINUTES`, default 5). Intervening messages from other senders do not break a valid same-sender association. Two pending posts from that sender produce review, not a guess.
- A follow-up staff ID is never taken from another sender's bare number.
- Message IDs prevent replay. SHA-256 caches OCR by content hash + parser/model version. Perceptual hashes only suggest duplicates.
- A repost auto-merges only when poster identity, offered dates, duty code/ordered route, and conditions agree. Different senders never auto-merge. Changed terms become a revision, preserving both records and source links. Alternative duties from one post share an offer group but are not treated as a package.
- "Taken/swapped/withdrawn" only closes an offer when the reference is unambiguous. Ambiguous withdrawals remain in review.

Offer lifecycle: `pending`, `needs_review`, `active`, `withdrawn`, `expired` (plus `rejected`/`merged` in the schema). The default `AUTO_PUBLISH=false` means even clean offers wait for approval.

## Matching

Each user uploads one or several private roster images, reviews the parsed timeline, corrects fields, and selects one or more outgoing duties.

When evaluating an exchange, the engine **temporarily removes the selected outgoing duty** and then checks the incoming duty against the remaining roster. This lets a same-date reciprocal swap evaluate correctly instead of clashing with the very duty being traded away.

The poster's stated wants are evaluated independently against the outgoing duty. Results use exactly three levels:

- **Fits known dates and stated request**
- **Possible — missing information**
- **Conflict**

A short reason distinguishes date fit from reciprocal fit. Unknown or unpictured days are **not** free days. The tool never claims legality, rest compliance, qualification, or airline approval.

## Privacy and security

- Default deployment is localhost/demo, but auth is still enforced.
- Server-side sessions use `HttpOnly`, `SameSite=Strict`, CSRF tokens, roles, and ownership checks.
- Staff IDs are masked in market responses by default. There is no public staff-number search.
- Source images live outside the web root and are served only to the admin for market sources, or to the owner of a private roster. Admins cannot inspect another user's private roster.
- Personal upload review/correction is owner-only.
- File signatures, decodable pixels, dimensions, and configured limits are validated before storing media.
- Message text is rendered with `textContent`, never HTML.
- Logs redact chat/body/QR/session/media fields and never include raw captions or QR data.
- Source images are removed after `SOURCE_RETENTION_DAYS`; posts and private rosters can be removed explicitly. Event/cache disk use is pruned.
- No CDN, analytics, remote OCR, hosted LLM, or per-image API fee.

### Before a shared deployment

1. Change `SESSION_SECRET`, both initial passwords, and any defaults.
2. Put the app behind HTTPS (production mode sets Secure cookies/HSTS). Compose binds to `127.0.0.1` by default; do not expose port 3000 publicly.
3. Set `NODE_ENV=production` and `DEMO_MODE=false` (so no demo crew account is seeded), review trusted proxy/network configuration, and use an approved crew authentication/access policy.
4. Approve a retention policy and set `SOURCE_RETENTION_DAYS`.
5. Decide whether `AUTO_PUBLISH` remains off. It should stay off until the evaluation command shows acceptable precision for the operator.
6. If enabling WhatsApp, obtain airline/group authorization and give members clear notice.

## Configuration

Copy `.env.example` to `.env` only if you want overrides; `docker compose up --build` works without it.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Web port |
| `NODE_ENV` | compose local `development` | Production enables Secure cookies/HSTS |
| `DEMO_MODE` | `true` in compose | Seeds the demo crew account; set `false` for referral-only deployment |
| `DATA_DIR` | `/data` in Docker | SQLite, media, sessions, WhatsApp profile |
| `SESSION_SECRET` | local demo value | Session/CSRF and WhatsApp pseudonymization secret |
| `INITIAL_ADMIN_*` / `INITIAL_CREW_*` | local demo values | First-run accounts only |
| `AUTO_PUBLISH` | `false` | Keep off until measured precision is acceptable |
| `IMPLICIT_SINGLE_CROP_OFFER` | `false` | Captionless single-crop implied-offer convention |
| `ATTRIBUTION_WINDOW_MINUTES` | `5` | Late staff-ID correlation window |
| `SOURCE_RETENTION_DAYS` | `7` | Source image deletion window |
| `OFFER_EXPIRY_DAYS` | `30` | Active offer expiry |
| `MAX_UPLOAD_BYTES` | `15728640` | Upload cap |
| `MAX_IMAGE_PIXELS` | `20000000` | Decoded pixel cap |
| `MAX_MEDIA_BYTES` | `20971520` | WhatsApp media cap |
| `WORKER_CONCURRENCY` | `1` | Bounded CPU OCR concurrency |
| `JOB_MAX_ATTEMPTS` | `3` | Bounded OCR retries |
| `WHATSAPP_ENABLED` | `false` | Off-by-default unofficial connector |
| `WHATSAPP_CATCHUP_LIMIT` | `50` | Bounded reconnect catch-up history |
| `WHATSAPP_DAILY_CATCHUP` | `true` | Re-read the previous day while connected |
| `WHATSAPP_DAILY_LOOKBACK_HOURS` | `24` | Daily backfill window |
| `WHATSAPP_DAILY_CATCHUP_LIMIT` | `300` | Daily backfill message cap; sets possible-gap if hit |
| `WHATSAPP_GROUP_NAME` | `B777 FO swap shop` | Case-insensitive exact group filter |

## Local development without Docker

Node 22+ and a local Python with the pinned worker requirements are needed for OCR:

```sh
npm install
npm run migrate
/opt/venv/bin/pip install -r worker/requirements.txt

# One-time pinned model prefetch (Docker does this automatically at build time)
PADDLE_PDX_LOCAL_FONT_FILE_PATH=/path/to/any-local.ttf \
OCR_MODEL_ROOT=./data/models/ocr \
PYTHON_BIN=/opt/venv/bin/python \
/opt/venv/bin/python worker/download_models.py

# Terminal 1
DATA_DIR=./data NODE_ENV=development node src/server.js
# Terminal 2
DATA_DIR=./data \
PADDLE_PDX_LOCAL_FONT_FILE_PATH=/path/to/any-local.ttf \
OCR_MODEL_ROOT=./data/models/ocr \
PYTHON_BIN=/opt/venv/bin/python \
node src/worker.js
```

If `PADDLE_PDX_LOCAL_FONT_FILE_PATH` is unset, the worker tries common system font paths before PaddleX would attempt a font download. Parser and pipeline tests do not need PaddleOCR. The full upload → OCR path does.

## Automated tests

```sh
npm test
```

Coverage includes:

- dark/light lists, standalone `045 - FRA`, photographed/deskewed screens
- repeated airports (`GIG–EZE–GIG` final GIG preserved), training, blank coloured icon
- tiny/full-month calendars, headerless calendar crops
- unrelated six-digit receipts, staff-ID overlays, fragments/conflicts
- missing-year inference and weekday checking
- delayed staff ID with another sender intervening; two ambiguous posts from one sender
- repost with changed conditions; withdrawal; replay/message-ID dedupe
- identical images from different posters
- same-date reciprocal swap, unknown day not confirmed as free
- captionless crop policy, whole-month no per-trip offers, wanted-vs-offered

Acceptance examples are directly covered:

- `"045"` remains a string.
- `GIG–EZE–GIG` keeps the final `GIG`.
- A headerless calendar produces no confirmed dated offer.
- Identical image bytes from different posters do not auto-merge.
- An unknown day never produces a confirmed fit.
- Browser tabs are irrelevant: ingestion lives in the separate worker container.

## Evaluation command

The evaluation command runs the real local OCR + pipeline over a supplied labelled sample and reports measured results. Use a held-out, consented, labelled sample; do not put real staff data in this repository.

```sh
# In Docker (PaddleOCR is available in the worker image)
docker compose exec worker npm run evaluate -- \
  --dir fixtures/eval \
  --labels fixtures/eval/labels.json \
  --out /data/eval-report.json
docker compose cp worker:/data/eval-report.json ./eval-report.json
```

Locally, the same command needs `PYTHON_BIN` pointing at an environment with `worker/requirements.txt`.

The report includes offer precision/recall, exact date-range accuracy, exact ordered-route accuracy, staff-ID attribution errors/misses, false merges, review rate, unconfirmed review-candidate count, and CPU seconds per image broken down by list/calendar/photo. Offer precision/recall count only **confirmed dated offers**; unconfirmed review candidates are reported separately and contribute to the review rate. Metrics with no measurable labelled evidence are reported as `"unmeasured"` rather than invented. CPU time comes from the worker process, not a random or placeholder confidence.

The checked-in `fixtures/eval` sample is synthetic and is an example of the format, not a substitute for the operator's held-out consented sample. Synthetic fixtures are generated by `npm run generate-fixtures`; no real staff data is committed.

Label shape:

```json
{
  "samples": [
    {
      "file": "sample.png",
      "kind": "photo",
      "layout": "list",
      "caption": "Offering 045 FRA 17 Dec 2026.",
      "senderKey": "eval:member-1",
      "staffId": "123456",
      "offers": [
        {
          "startDate": "2026-12-17",
          "endDate": "2026-12-17",
          "dutyCode": "045",
          "route": "FRA",
          "category": "flight"
        }
      ],
      "ambiguous": false
    }
  ]
}
```

## Known limits

- Layout parsing is deterministic and conservative, not a general-purpose roster reader. Unknown layouts deliberately go to review.
- Calendar bar-span inference is heuristic; cell labels and explicit day anchors are preferred.
- The WhatsApp connector is unofficial, optional, and depends on an external library/browser. Catch-up can miss history; the UI says so.
- Manual uploads are operator-attributed and therefore provisional by design.
- Match status is informational. It is not an airline approval, legality check, rest assessment, or qualification check.

## Dependency pinning

Node dependencies are pinned in `package.json`/`package-lock.json`. Python direct dependencies are pinned in `worker/requirements.txt`; PaddleOCR 3 models (PP-OCRv4 mobile detection + English recognition) are prefetched during the Docker build from official Hugging Face artifacts pinned by commit SHA and verified with SHA-256 file checksums under `/models/ocr`. Override `OCR_PARSER_VERSION` and `OCR_MODEL_VERSION` when changing parser/model behavior so OCR cache keys remain conservative.
