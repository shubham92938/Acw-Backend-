# Deployment requirements

> Nothing here has been executed against real infrastructure. These are the
> requirements the code expects, plus the limits it has.

## 1. Runtime

- Node.js **20.11+** (22 LTS recommended)
- `npm ci --omit=dev` for production installs (the config fails clearly if a
  needed optional module is absent — e.g. logs fall back from pretty to JSON)

Environment variables: see `.env.example`. Production **must** set:

| Variable | Requirement |
| --- | --- |
| `NODE_ENV` | `production` |
| `MONGODB_URI` | Atlas or self-hosted **replica set** |
| `JWT_ACCESS_SECRET` | ≥ 48 random chars (`openssl rand -hex 48`) |
| `COOKIE_SECURE` | `true` (HTTPS only) |
| `CORS_ORIGINS` | exact frontend origin(s), no wildcards, no `localhost` |
| `STORAGE_DRIVER` | `s3` (local disk is rejected in production) |
| `TRUST_PROXY` | number of proxies in front of the app (1 behind a single load balancer) |

The process **refuses to start** if any of these are unsafe.

## 2. MongoDB

### Requirements

- **Replica set** (Atlas free/shared tiers qualify). Standalone `mongod` has no
  transactions — acceptable for local development only.
- MongoDB **5.0+** (uses `$expr` guards, partial unique indexes).
- Connection pool default (100). At this scale it is never the bottleneck.

### Atlas setup (recommended)

1. Create an M10+ (or a free M0 for staging) cluster in **ap-south-1 (Mumbai)** —
   data residency and latency for Indian users.
2. Database user with `readWrite` on the ACW database only.
3. Network access: allow-list the deployment's egress IPs (do **not** use
   `0.0.0.0/0` in production).
4. Enable **continuous backups / point-in-time recovery**.
5. Connection string with `retryWrites=true&w=majority`.

### Indexes

Applied on startup from `src/db/indexes.js` (idempotent, `createIndexes`).
They can also be applied manually in CI or via a migration job. Unique indexes
are a safety net; services validate first and return friendly errors.

### Self-hosted caveat

If you self-host, run a 3-member replica set, enable auth, bind to the private
network only, and configure regular `mongodump` (or Atlas-style PITR) backups.
Single-node `mongod` deployments are **not** suitable for production here.

## 3. File storage

Production files must **not** live on ephemeral container disk — config
validation enforces this. Options:

| Provider | Notes |
| --- | --- |
| AWS S3 (ap-south-1) | `STORAGE_DRIVER=s3`, `S3_BUCKET`, `S3_REGION` |
| Cloudflare R2 | S3-compatible: set `S3_ENDPOINT` + `forcePathStyle` (already enabled when `S3_ENDPOINT` is set) |
| DigitalOcean Spaces | same as R2 |

Requirements for whichever you choose:

- bucket **private** (no public read); downloads always go through the API
- server-side encryption at rest
- lifecycle rule for `archived` blobs if you want automatic cleanup
- the `@aws-sdk/client-s3` package must be installed (`npm i @aws-sdk/client-s3`)

The S3 driver is written but **has not been exercised against a real bucket** —
verify it before relying on it.

## 4. HTTP layer

- Terminate TLS at a load balancer or reverse proxy (nginx, Caddy, ALB).
- Forward `X-Forwarded-For`; set `TRUST_PROXY` to match the hop count, otherwise
  rate limiting keys on the proxy IP.
- HSTS is sent in production (`maxAge` 180 days, `includeSubDomains`).
- The API sends `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy:
  no-referrer`, `Cross-Origin-Resource-Policy: same-site`,
  `Cache-Control: no-store` on API responses, and a restrictive CSP.

## 5. Process supervision

- Run `npm start` under systemd, PM2, Docker, or a platform runner.
- `/api/v1/health` returns `503` if MongoDB is unreachable — point readiness
  probes at it.
- Graceful shutdown on `SIGTERM`: stops accepting connections and closes the DB
  (10 s grace window).
- Run **one** instance that applies indexes on boot, or run index creation as a
  one-off job.

## 6. Secrets

- Never commit `.env` (git-ignored) or any secret to the repository.
- Use the host's secret manager (AWS Secrets Manager, Doppler, Fly secrets…).
- Rotate `JWT_ACCESS_SECRET` by rolling out a new value: existing access tokens
  become invalid (15 min) and users sign in again.
- The `create-admin` script never writes the password anywhere.

## 7. CORS and the frontend

The frontend is served from its own origin (e.g. `https://acw.example`). Add
that exact origin to `CORS_ORIGINS`. Credentials are enabled for the refresh
cookie; `SameSite=Strict` requires the frontend and API to be same-site
(subdomain is fine). If the frontend must be cross-site, set
`COOKIE_SAMESITE=none` **and** `COOKIE_SECURE=true`, and re-review CSRF.

## 8. Backups and disaster recovery

- MongoDB: PITR enabled; test a restore quarterly.
- Object storage: versioning enabled on the bucket (protects against accidental
  delete).
- Backups contain customer data — encrypt at rest and restrict access.

## 9. CI (not yet committed)

Suggested pipeline:

1. `npm ci`
2. `npm test` (in-memory adapter)
3. spin up a MongoDB service container → `MONGODB_TEST_URI=… npm run test:mongo`
4. `npm audit --omit=dev`
5. build a container image, scan it, deploy

## 10. Known deployment gaps

- [ ] S3 driver verified against a real bucket
- [ ] Atlas cluster provisioned + backups confirmed
- [ ] HTTPS/HSTS verified on the real domain
- [ ] CI pipeline committed
- [ ] Log shipping and alerting configured
- [ ] Load testing (rate limits tuned for real traffic)
- [ ] Penetration test before real customer data is stored
