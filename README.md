# ACW — Ajay Construction Works · Backend API

REST API for the ACW public website (enquiries) and the staff ERP workspace
(customers, projects, files, materials, site records, labour, finance and
reporting).

> **Status: Phase 1 complete — not production-ready.**
> Authentication, staff roles, customers, projects, assignments, construction
> stages and the project/customer file library are implemented and tested.
> Later modules are designed and documented but **not built yet**. See
> [Outstanding work](#outstanding-work) — please do not treat this as a finished
> or production-hardened system.

- Node.js 20+ · JavaScript (ES modules, no TypeScript) · MongoDB · Express 5-era Express 4 + zod
- Full design rationale: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- API contract: [`docs/API.md`](docs/API.md)
- Decisions needing your sign-off: [`docs/DECISIONS.md`](docs/DECISIONS.md)
- Data models: [`docs/DATABASE.md`](docs/DATABASE.md)
- Deployment & hosting: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)
- Frontend wiring guide: [`docs/FRONTEND_INTEGRATION.md`](docs/FRONTEND_INTEGRATION.md)
- Test report: [`docs/TESTING.md`](docs/TESTING.md)

---

## Why this stack

| Choice | Reason |
| --- | --- |
| **Express** | Smallest possible surface for a REST API, ubiquitous hosting support, and the team's other Node projects already use it. No framework magic to audit for an app holding customer financial data. Details in `docs/ARCHITECTURE.md`. |
| **Raw MongoDB driver** (`mongodb` v6) | One validation source of truth (**zod**) instead of two (zod + Mongoose schemas), real multi-document transactions, and `$expr` guards for atomic, race-safe business rules. |
| **zod** | Every request body/query is parsed and *stripped* of unknown fields before it reaches the database. |
| **scrypt** (Node built-in) | Memory-hard password hashing with no native build step; parameters are stored per-hash so they can be raised later. |

## Quick start

```bash
# 1. Install
npm install

# 2. Configure — never commit .env
cp .env.example .env
#    edit .env: set MONGODB_URI and a real JWT_ACCESS_SECRET
#    generate a secret with:  openssl rand -hex 48

# 3. You need a MongoDB instance (local or Atlas)
#    local: mongod --dbpath /path/to/data
#    Atlas: use an SRV connection string in MONGODB_URI

# 4. Create the first administrator (prompts for the password)
SEED_ADMIN_EMAIL=you@example.com npm run create-admin

# 5. Run
npm run dev        # http://localhost:4000
npm start          # production entry
```

Optional **fictional** demo data (never real records):

```bash
npm run seed       # refuses in production and on a non-empty database
```

The seed prints the demo accounts and a single shared demo password. Every
seeded record carries `seedMarker: "FICTIONAL-SEED"`.

## Testing

```bash
npm test               # unit + integration (in-memory DB adapter, no services needed)
npm run test:unit
npm run test:integration
MONGODB_TEST_URI=mongodb://127.0.0.1:27017/acw_test npm run test:mongo   # same suite, real MongoDB
```

Current result: **67 passing, 0 failing** across unit and integration suites
(see `docs/TESTING.md` for the breakdown and for what is *not* covered).

The in-memory adapter exists so the suite runs in CI without a database. It
implements only the query subset this API uses and is never used in production.

## API at a glance

Base path `/api/v1`. All responses are `{ "data": … }` with optional `meta`
(pagination) or `{ "error": { code, message, details?, requestId } }`.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/auth/login` | Email + password → access token + httpOnly refresh cookie |
| `POST` | `/auth/refresh` | Rotate the refresh token |
| `POST` | `/auth/logout` | Revoke the session server-side |
| `GET` | `/auth/me` | Current staff profile + capabilities |
| `POST` | `/auth/change-password` | Change own password (revokes all sessions) |
| `GET`/`POST` | `/auth/users` | List / create staff (admin only) |
| `PATCH` | `/auth/users/:id` | Change role or deactivate (admin only) |
| `POST` | `/auth/users/:id/reset-password` | Admin password reset (admin only) |
| `GET`/`POST` | `/customers` | List / create customers |
| `GET`/`PATCH`/`DELETE` | `/customers/:id` | Customer detail (with linked projects) / update / delete |
| `GET`/`POST` | `/projects` | List / create projects |
| `GET`/`PATCH`/`DELETE` | `/projects/:id` | Project detail / update / archive |
| `GET`/`POST` | `/projects/:id/assignments` | Staff assignment |
| `DELETE` | `/projects/:id/assignments/:assignmentId` | Revoke assignment |
| `GET`/`POST` | `/projects/:id/stages` | Construction stages |
| `PATCH`/`DELETE` | `/projects/:id/stages/:stageId` | Update / remove a stage |
| `POST` | `/files` | Upload (multipart) to a project/customer + ERP library |
| `GET` | `/files` · `/files/projects/:id` | Document library, project-scoped |
| `GET`/`PATCH`/`DELETE` | `/files/:id` | Read / update metadata / archive |
| `GET` | `/files/:id/download` | **Authorized** stream (supports Range) |
| `GET` | `/health` | Liveness + database check |

`npm run openapi` prints the live router table so this document can be checked
against reality (currently 34 routes).

Full request/response examples: `docs/API.md`.

## Security posture (implemented)

- scrypt password hashing, constant-time comparison, rehash-on-login
- login does not reveal whether an email exists; per-account lockout
- short-lived JWT access tokens + opaque, rotating, hashed refresh tokens
- refresh-token reuse revokes the whole session family
- server-enforced project-level authorization on **every** project-scoped read/write
- file uploads: size limit, **magic-byte** type sniffing, category allow-lists
- downloads are authorized and streamed — no public bucket, no storage keys exposed
- helmet security headers, exact-origin CORS, rate limiting, `no-store` on API responses
- zod strips unknown input fields; errors never include stack traces or driver text
- audit log of who changed what (no request bodies, no file contents)
- configuration is validated at boot and refuses unsafe production settings

Known gaps are listed under [Outstanding work](#outstanding-work).

## Outstanding work

**Security**
- CSRF review for cookie-based refresh once the frontend is wired (currently
  `SameSite=strict` mitigates this; revisit if the frontend is on another domain)
- 2FA for administrators (not implemented)
- IP allow-listing for admin actions (optional)
- Dependency and container scanning in CI
- Penetration test before any real customer data is stored

**Deployment**
- S3 driver is written but **unverified** against a real bucket
- MongoDB Atlas cluster + backups + point-in-time recovery to be provisioned
- HTTPS termination, HSTS confirmation, and log shipping to be configured
- No CI pipeline committed yet

**Testing**
- Integration suite runs on the in-memory adapter here; run it against a real
  MongoDB replica set before go-live (`npm run test:mongo`)
- No load/performance testing
- No browser-level end-to-end tests (the frontend is unchanged)

**Not built yet (by design, pending your approval)**
- Public enquiry intake endpoint (needs the business rules in `docs/DECISIONS.md`)
- Materials catalogue, project material plans, deliveries and returns
- Site reports, visits, issues, delays, change requests
- Workers and attendance
- Estimates, quotations, expenses, invoices, payments (totals/tax/approval rules pending)
- Customer progress reports and communication records
- WhatsApp / email / payment integrations (explicitly **not** added)
