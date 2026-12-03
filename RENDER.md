# Deploy the backend on Render

Render can run the Docker backend and give it a public HTTPS URL. Netlify remains the frontend.

This repository includes a Render Blueprint at `render.yaml` and an all-in-one container start script at `docker/render-start.sh`. The script starts the web API first, waits for health, then starts the OCR/queue/WhatsApp worker in the same Render instance.

## Recommended Render plan

Use **`1c-2g`** (1 CPU, 2 GB RAM) with a **5 GB persistent disk**.

Do not use Render’s free web-service tier for this app:

- Free web services spin down and are not suitable for a live ingestion worker.
- Free services do not provide the persistent disk needed for SQLite, uploaded media, and the WhatsApp session.
- PaddleOCR’s Python process peaked around 900 MB RSS in local testing; the 512 MB plans are too small.

Approximate paid cost: a 1c-2g web service plus a 5 GB disk is roughly **$25–30/month** depending on current Render pricing. Check Render’s pricing page before applying.

## Steps

1. Open Render Dashboard → **New** → **Blueprint**.
2. Connect the GitHub repository:
   `Php-Shell/b777-fo-swap-shop`
3. Render reads `render.yaml`.
4. When prompted, enter:
   - `INITIAL_ADMIN_USERNAME` — your admin username
   - `INITIAL_ADMIN_PASSWORD` — a strong admin password
5. Apply the Blueprint. Keep the recommended `1c-2g` plan and let it create the 5 GB disk.
6. Wait for the first Docker build. It is large because it installs PaddleOCR/OpenCV, fetches pinned OCR models, and optionally installs Chromium.
7. Verify:
   ```sh
   curl https://YOUR-SERVICE.onrender.com/api/health
   ```
8. Give me the Render HTTPS URL, or set it yourself in Netlify:
   ```text
   BACKEND_URL=https://YOUR-SERVICE.onrender.com
   ```
   Set it for all contexts and scope `runtime`.
9. Trigger a Netlify deploy after changing the variable.
10. Sign in at <https://b777-fo-swap-shop.netlify.app> with the admin credentials you entered.
11. Change the admin password under **My roster → My account**.
12. Create invitation codes under **Review & connection → Crew accounts & invitations**.

## Auto deploys

`autoDeployTrigger: commit` is set in `render.yaml`. Pushes to `main` will redeploy both:

- Netlify frontend via its GitHub integration
- Render backend via its GitHub integration

The persistent disk survives backend redeploys.

## Backend environment in the Blueprint

The Blueprint configures:

- `NODE_ENV=production`
- `DEMO_MODE=false` — no demo crew account; only the admin is seeded
- `DATA_DIR=/data`
- generated `SESSION_SECRET`
- auto-publishing off
- WhatsApp off by default
- one OCR/queue worker

Do not enable WhatsApp until the operator has authorization and member notice. The Render disk is used for the linked-device profile.

## Local validation

The Render start script can be syntax-checked locally:

```sh
sh -n docker/render-start.sh
```

The full build must be tested on Render or another Linux Docker host.
