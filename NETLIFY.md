# Netlify + GitHub deployment

## Current Netlify/GitHub connection

- GitHub repository: `https://github.com/Php-Shell/b777-fo-swap-shop` (private)
- Netlify project: `https://app.netlify.com/projects/b777-fo-swap-shop`
- Netlify site: `https://crewsouk.app` (Netlify name: `b777-fo-swap-shop`; fallback `https://b777-fo-swap-shop.netlify.app`)
- GitHub webhook and Netlify deploy key are configured for automatic deploys from `main`.

The site is deployed. `/api/*` currently returns `backend_not_configured` until the Netlify environment variable `BACKEND_URL` is set to a reachable Docker backend. Account creation, invitation redemption, password resets, OCR, and the market all require that backend/SQLite database; the Netlify-only preview cannot create accounts.

## Important architecture limit

Netlify can host the **static frontend only**. It cannot run this project's:

- Node/Express API with SQLite persistence
- persistent SQLite job queue and SSE updates
- CPU PaddleOCR + OpenCV Python worker
- optional always-on WhatsApp connector
- local media storage and retention cleanup

Those require an always-on Docker host with a persistent volume. Putting them on serverless Netlify Functions would break the original requirements (local OCR worker, persistent queue, live WhatsApp).

The Netlify setup in this repository therefore does this:

```
GitHub push
   |
   +--> Netlify: auto-deploys public/ static frontend
   |
   +--> separate Docker host: runs app + worker (configure separately)

Browser -> Netlify edge function /api/* -> HTTPS Docker backend
```

The edge function preserves the same origin, cookies, CSRF, uploads, JSON, and SSE traffic. It reads `BACKEND_URL` from the Netlify site environment.

## Required values

1. **Docker backend URL** — public HTTPS origin, for example:
   `https://api-swap.example.com`
2. **GitHub repository** — owner/repo and visibility.
3. **Netlify project name** — for example `b777-fo-swap-shop`, and the intended custom domain (optional).

## Steps

### 1. Run the backend

Deploy the existing `docker compose` stack on an always-on Docker host with a persistent volume for `/data`. The worker must remain running.

Use production settings:

```dotenv
NODE_ENV=production
DEMO_MODE=false
SESSION_SECRET=<long random secret>
INITIAL_ADMIN_PASSWORD=<strong password>
INITIAL_CREW_PASSWORD=<strong password>
WHATSAPP_ENABLED=false
AUTO_PUBLISH=false
```

Expose it over HTTPS and verify:

```sh
curl https://api-swap.example.com/api/health
```

### 2. Set Netlify environment

In Netlify: **Site configuration → Environment variables**:

```text
BACKEND_URL=https://api-swap.example.com
```

Set it for all deploy contexts, and use scope `runtime`.

Without it the frontend deploys, but `/api/*` returns:

```json
{ "error": "backend_not_configured" }
```

### 3. Connect GitHub

Import the GitHub repository into Netlify with:

- Production branch: `main`
- Build command: as defined in `netlify.toml`
- Publish directory: `public`

Netlify will then auto-deploy the frontend on every push to `main`. Deploy previews work for pull requests, provided `BACKEND_URL` is available to those contexts (or set a staging backend URL).

### 4. Backend auto-deploy

Netlify does **not** deploy the Docker backend. The repository includes an Oracle Always Free Docker/Caddy setup ([ORACLE.md](ORACLE.md)) and a Render Blueprint ([RENDER.md](RENDER.md)). A VPS with Docker is supported; the Oracle path gives you a public HTTPS backend on a free VM. If you do not have a backend host, the Netlify site will only host the UI.

## Netlify limits to know

- Large screenshot uploads may hit Netlify Edge Function/proxy limits. Keep images reasonably small; the backend still enforces its own limits.
- Long-lived SSE may be closed by an intermediary. The UI polls every 15 seconds as a fallback, so updates still appear.
- The Netlify site must use HTTPS. `BACKEND_URL` must also be HTTPS (except localhost in local dev).
- No secrets are stored in the frontend.

## Local Netlify emulation

```sh
npm install -g netlify-cli
netlify dev
```

Set `BACKEND_URL` locally to a running backend origin.
