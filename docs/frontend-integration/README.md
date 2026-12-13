# Connecting the ACW frontend to this API

The React/Vite frontend (`shubham92938/acw-frontend`) can talk to this backend in
**opt-in** mode. When `VITE_API_URL` is unset, the frontend behaves exactly as it
did before — a self-contained fictional preview. Nothing in this document changes
that default.

The exact frontend diff is saved next to this file as
[`acw-frontend-api.patch`](./acw-frontend-api.patch) (888 lines, 10 files) so it
can be reviewed and applied in the frontend repo:

```bash
git clone https://github.com/shubham92938/acw-frontend
cd acw-frontend
git am /path/to/acw-frontend-api.patch   # or: git apply --check first
npm install && npm test                  # expect 42 pass / 0 fail
```

---

## 1. Run the backend first

Follow the root [`README.md`](../../README.md). The short version:

```bash
cp .env.example .env          # then edit .env — never commit it
npm ci
npm run db:check              # verifies the MongoDB connection before you start
npm run create-admin          # first staff account, prompted
npm run dev                   # http://localhost:4000
```

`npm run db:check` is the honest preflight. If it fails it tells you which class
of failure you have (bad URI, blocked network, TLS reset, bad credentials, IP not
allow-listed) and prints no secrets. **Do not skip it** — a server that boots is
not proof that the database is reachable.

### Local `.env` shape

```dotenv
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/acw?retryWrites=true&w=majority
MONGODB_DB_NAME=acw
CORS_ORIGINS=http://localhost:5173
COOKIE_PREFIX=acw
```

The database name must be present, either in the URI path (`/acw`) or via
`MONGODB_DB_NAME`. The server refuses to start otherwise — it will not silently
use MongoDB's `test` database.

## 2. Run the frontend against it

```bash
cp .env.example .env.local
echo 'VITE_API_URL=/api/v1' >> .env.local
npm run dev
```

`/api/v1` is a **relative** path on purpose. `vite.config.js` proxies `/api` to
`ACW_API_ORIGIN` (default `http://127.0.0.1:4000`), so:

- the browser never needs CORS for the API,
- the refresh cookie stays first-party,
- the same build works behind a reverse proxy in production.

Point it at a different backend with `ACW_API_ORIGIN`:

```bash
ACW_API_ORIGIN=https://api.example.com npm run dev
```

## 3. What actually goes live

| Workspace module | Source with `VITE_API_URL` set |
| --- | --- |
| Customers, Projects, Stages, Documents | Live API data, filtered by your role |
| Everything else (materials, labour, estimates, expenses, billing, …) | Unchanged fictional preview data |

The banner states which of the two you are looking at, in four distinct states:

- **Loading** — records you are allowed to see are being fetched.
- **Error** — an explicit error plus a Retry button. It never silently shows an
  empty workspace or pretends preview data is real.
- **Live** — customers, projects, stages and documents come from the database and
  are filtered by your role; modules still marked preview are **not** connected.
- **Preview** — the original fictional-samples wording, plus the preview controls.

Because only some modules are wired, the UI is deliberately explicit about it
rather than implying the whole workspace is live.

## 4. Authentication behaviour

- Sign-in is staff-only. Accounts are **not** self-service; an admin creates them
  (`npm run create-admin`, or `POST /api/v1/auth/users` as an admin).
- The access token is held **in memory only** — never `localStorage`, so XSS
  cannot read a stored token.
- The refresh token is an `httpOnly` cookie scoped to `/api/v1/auth`. The client
  retries a request **once** after a 401 by calling `POST /auth/refresh`.
- Any 401 that survives the retry clears the session and returns you to sign-in.
- `RequireStaff` is a **UX gate, not access control**. Every request is authorized
  server-side; the frontend cannot grant itself anything. Hiding a button is a
  convenience, not a permission.

## 5. Files

Uploads go through `POST /api/v1/files` as multipart form data and downloads go
through `GET /api/v1/files/:id/download` with the bearer token. The client
fetches an authorized blob rather than linking to storage, so there are no public
object URLs and no unauthenticated file access.

## 6. Honest limits

- The frontend suite is **42 pass / 0 fail** in both modes, but those are
  jsdom/unit tests. No real browser was driven against a live API.
- No live MongoDB was reached while building this — verification must happen on
  your machine via `npm run db:check`.
- Only five modules are wired. Estimates, billing, payments, labour and the rest
  are still preview-only, and their server modules are separate future phases.
- No S3/object-storage backend is configured; production file storage is still an
  open decision (see [`../DEPLOYMENT.md`](../DEPLOYMENT.md)).
