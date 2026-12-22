# Deployment Guide

## 2.0 preview

For the tested local path see [operations](OPERATIONS_RUNBOOK.md). Use a replica-set MongoDB connection for transactional checkout. Configure exact browser origins and separate JWT secrets. Keep both Razorpay fields empty for simulation. Test gateway callbacks require RAZORPAY_WEBHOOK_SECRET and the public HTTPS path /api/v1/payments/webhook. Keep METRICS_TOKEN on the backend. Configure Redis privately with REDIS_URL. Run the optional worker from server with npm run worker against the same database and Redis instance. Health checks can use /api/v1/health/ready. Preserve streaming responses for order events and disable proxy buffering. Verify expiry, cookies and payment retries in staging before any cutover.

The original hosting notes below describe options. Service plans and remote deployments have not been verified for this preview.


**Author:** Sai Pavan ([github.com/Saipavanavsp](https://github.com/Saipavanavsp))

OrderIt is three deployables: the **API** (`server/`), the **customer storefront** (`client/`) and the **admin dashboard** (`admin/`), plus a **MongoDB** database. All URLs, ports and secrets come from environment variables; nothing is hard-coded.

Recommended free/low-cost stack: **MongoDB Atlas** (database) + **Render** or **Railway** (API) + **Vercel** or **Netlify** (client and admin).

---

## 1. Database and deployment profiles

Use a separate MongoDB replica set database per environment. Grant readWrite only on that database and allow only backend egress addresses over TLS. Set MONGO_URI in the server secret manager. Never run the destructive seed command on existing data. For a local demo, point MONGO_URI at a new disposable empty database, set NODE_ENV=development and run npm run seed from the repository root. Keep fixture users off public installations.

- Lightweight demo uses two static builds and one API with the local payment simulator, rule-based assistant, in-process search, MongoDB deadlines and no Redis. Clearly label simulated payments. Confirm the host supports persistent connections and background timers before relying on them.
- Full local setup uses the Compose overlays in OPERATIONS_RUNBOOK.md.
- Full hosting adds private Redis with TLS, a no-eviction policy and a dedicated database. Configure REDIS_URL on both API and worker. Deploy server with npm ci --omit=dev and node worker.js as a separate persistent process using the same MongoDB, SMTP and test gateway settings. The catalog vector index runs inside each API process. No hosted vector database is required for this catalog size. Keep METRICS_TOKEN private. Verify hosting quotas and costs before provisioning.

## 2. API on Render (or Railway)

**Render:** New → *Web Service* → connect the repository.

| Setting | Value |
|---|---|
| Root directory | `server` |
| Runtime | Node 24 |
| Build command | `npm ci --omit=dev` |
| Start command | `node server.js` |
| Health check path | `/api/v1/health/ready` |

Environment variables (Render → Environment):

| Variable | Production value |
|---|---|
| `NODE_ENV` | `production` |
| `PORT` | Render injects this; leave unset or `5001` |
| `MONGO_URI` | Atlas URI from step 1 |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | two different 64+ character random strings: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `CLIENT_URL` | `https://orderit.vercel.app` (your storefront URL) |
| `ADMIN_URL` | `https://orderit-admin.vercel.app` |
| `CORS_ORIGINS` | `https://orderit.vercel.app,https://orderit-admin.vercel.app` |
| `COOKIE_SECURE` | `true` |
| `COOKIE_SAMESITE` | `none` (front-ends and API are on different sites) |
| `PAYMENT_SIMULATION_SECRET` | random string |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Razorpay **test** keys (optional) |
| `ANTHROPIC_API_KEY` | optional; enables the Claude-powered assistant |
| `CLOUDINARY_*` | recommended in production (Render's disk is ephemeral) |
| `SMTP_*`, `MAIL_FROM` | optional; e-mails are logged to the console otherwise |
| `IMAGE_SOURCE` | `licensed` before public launch (see docs/DATASETS.md) |
| `LOG_FORMAT` | `combined` |

**Railway:** New project → *Deploy from repo* → set *Root directory* `server`, start command `node server.js`, add the same variables. Railway sets `PORT` automatically.

> The API sets `trust proxy` in production so rate limiting and secure cookies work behind the platform's proxy.

## 3. Storefront and admin on Vercel (or Netlify)

Create **two** projects from the same repository.

| Setting | Storefront | Admin |
|---|---|---|
| Root directory | `client` | `admin` |
| Framework preset | Vite | Vite |
| Build command | `npm run build` | `npm run build` |
| Output directory | `dist` | `dist` |
| Env `VITE_API_URL` | `https://<your-api>.onrender.com/api/v1` | same |

Single-page-app routing is already configured, so deep links such as `/product/<slug>` work:

- **Vercel**: `client/vercel.json` and `admin/vercel.json` rewrite every path to `index.html`.
- **Netlify**: `client/public/_redirects` and `admin/public/_redirects` contain `/*  /index.html  200`.

## 4. Production cookies and CORS

- Cookies are `HttpOnly`, and in production must be `Secure` with `SameSite=None` because the front-ends (vercel.app) and API (onrender.com) are different sites. Set `COOKIE_SECURE=true` and `COOKIE_SAMESITE=none`.
- With a shared parent domain (e.g. `shop.example.com`, `admin.example.com`, `api.example.com`) you can use `COOKIE_SAMESITE=lax` and optionally `COOKIE_DOMAIN=.example.com`.
- `CORS_ORIGINS` must list the exact front-end origins (scheme + host, no trailing slash). Requests from other origins receive no CORS headers and are blocked by the browser.
- Stack traces are never returned when `NODE_ENV=production`.

## 5. Docker (optional, any VPS)

```powershell
Copy-Item .env.example .env      # edit secrets first
docker compose up --build -d
docker compose ps
```

Services: `mongo` (27017), `api` (5001), `client` (5173 → nginx), `admin` (5174 → nginx). Put a TLS-terminating reverse proxy (Caddy, Nginx, Traefik) in front for real deployments.

## 6. Pre-deploy checklist

- [ ] `npm run lint` → 0 errors; `npm test` → all suites pass; `npm run build` succeeds.
- [ ] New JWT secrets (not the `.env.example` values), different for access and refresh.
- [ ] `NODE_ENV=production`, `COOKIE_SECURE=true`, `COOKIE_SAMESITE=none` (or `lax` on a shared domain).
- [ ] `CORS_ORIGINS`, `CLIENT_URL`, `ADMIN_URL` set to the real HTTPS URLs.
- [ ] Atlas network access restricted; database user has least privilege.
- [ ] Admin password changed from the documented demo password (`admin@shopverse.com`).
- [ ] Cloudinary configured (uploads survive restarts).
- [ ] `IMAGE_SOURCE=licensed` with approved images, or dataset images removed, before **public** launch.
- [ ] Only Razorpay test credentials or simulation. Keep RAZORPAY_WEBHOOK_SECRET on the server.
- [ ] SMTP configured so order and password-reset e-mails are delivered.
- [ ] Health check `/api/v1/health/ready` returns `"database": "connected"`.
- [ ] Demo seed data replaced or clearly labelled.

## 7. Staging acceptance and rollback

1. Record the currently deployed commit and image digests. Preserve the current configuration in the host secret manager. Run the Verify OrderIt workflow against the candidate revision. Require successful tests and image scans before rollout.
2. Quiesce writes and workers for a consistent backup or use a coordinated managed snapshot. For a self-managed isolated database, use MongoDB Database Tools with a protected configuration file containing the database URI. Run mongodump --config=backup.yml --archive=orderit.archive --gzip on a secure host. Encrypt and restrict the archive. Resume writes after the snapshot. Test recovery using mongorestore --config=restore.yml --archive=orderit.archive --gzip --nsFrom="orderit.*" --nsTo="orderit_restore.*" against an empty isolated target. Replace orderit with the source database name. Keep workers and outbound delivery disabled during restore testing. Compare counts, indexes, order totals, payment states and stock reservations.
3. Deploy API first, verify GET /api/v1/health/ready and check exact allowed origins. Start a single worker revision, verify six schedules in admin, then release both frontends. Check registration, cart, checkout, cancellation and order tracking with staging fixtures. For test gateway verification, subscribe the staging webhook to capture and refund events and verify repeated deliveries produce one state change.
4. On failure, pause traffic and workers, revert both static releases and the backend to recorded images and configuration. Check scheduler compatibility before starting the previous worker. Confirm readiness and repeat a smoke checkout. Reconcile pending gateway and delivery records before reopening. Restore data only after separately approving recovery and accounting for writes since backup.

## 8. Verified local recovery exercise

Run from the repository root in a new PowerShell process with two trusted local API images, mongo:7 and redis:7-alpine already installed. Substitute your candidate and previous image tags.

~~~powershell
powershell.exe -NoProfile -File scripts/rehearse.ps1 -Candidate orderit-local-acceptance:server -Previous orderit-local-acceptance:api
~~~

The drill used candidate 485da7390058 and previous image 59bf34cbfbec. It started the API and worker on isolated volumes, wrote one synthetic record, stopped writers, dumped the database and restored into a different namespace. The restored stock value was seven. The previous API image started with the original record intact. Both readiness requests returned 200. The unique project and its volumes were removed. This exercise excludes hosted infrastructure, worker downgrade, active payments and frontend rollback.

## Updated six-service rehearsal

Run docker build -t orderit-local-acceptance:payment-history server first and use the following command with the previously built server tag available locally.

~~~powershell
powershell.exe -NoProfile -File scripts/rehearse.ps1 -Candidate orderit-local-acceptance:payment-history -Previous orderit-local-acceptance:server
~~~

This version of scripts/rehearse.ps1 builds both frontends and validates HTTP 200 and the SPA root element on 15573 and 15574 before stopping writers. Both frontend checks, the two readiness checks, namespace restore and API rollback passed. The script removed its isolated volumes. The three application images had zero fixable high or critical findings under the documented cached Trivy scan. Do not use the example tags unless they identify your trusted local builds.
