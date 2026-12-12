# Architecture

## 1. Shape of the system

```
Browser (React/Vite frontend, unchanged)
        │  HTTPS, JSON, Bearer access token + httpOnly refresh cookie
        ▼
┌──────────────────────────────────────────────────────────────┐
│ Express app (src/app.js)                                     │
│  helmet → security headers → request id → CORS → body parse   │
│  → rate limit → /api/v1 routers → 404 → error handler         │
└──────────────────────────────────────────────────────────────┘
        │
        ▼
┌──────────────────────────────────────────────────────────────┐
│ Routes        thin: validate → call service → shape response  │
│ Services      business rules, authorization, audit            │
│ Schemas       zod: the single source of truth for input       │
│ DB facade     collection() / withTransaction()                │
└──────────────────────────────────────────────────────────────┘
        │
        ▼
   MongoDB (Atlas replica set)          Object storage (S3-compatible)
```

### Layering rule

- **Routes** never touch the database directly (except trivial admin queries).
  They parse a zod schema and call a service.
- **Services** own every business rule and every authorization decision. They
  receive `req` (for the authenticated actor + audit) and plain inputs.
- **Schemas** reject or strip anything unexpected before a service sees it.
- **Middleware** handles cross-cutting concerns only.

This is why an endpoint cannot "accidentally" skip an authorization check: the
check lives in the service the route must call.

## 2. Why Express (the framework choice)

Candidates considered: Express, Fastify, NestJS, Koa, Hono.

**Chosen: Express 4.**

- **Auditability.** This service stores customer, project and (later) financial
  data. Express has the smallest conceptual surface: five moving parts
  (middleware, router, request, response, error). There is no dependency
  injection container or decorator metadata to reason about during a security
  review.
- **Team fit.** The developer's other Node repositories (`Vinayak-Backend`) use
  Express + Mongoose, so operational knowledge already exists.
- **Hosting.** Runs anywhere Node runs, behind any proxy, with predictable
  behaviour.
- **Ecosystem.** `helmet`, `express-rate-limit`, `multer` are mature and
  well-understood.

Fastify would give ~2× throughput and a schema compiler; performance is not the
bottleneck for a firm with tens of projects, and the schema compiler would
duplicate the zod schemas. NestJS would add decorators, DI and build output for
no benefit at this size.

> Note: the code targets Express 4 deliberately. Express 5 changes `req.query`
> to a getter and alters router semantics; the migration can happen later behind
> the same tests.

## 3. Why the raw MongoDB driver instead of Mongoose

Mongoose is the conventional choice and would be defensible. The reasons for the
driver here:

1. **One validation layer.** With Mongoose you get two competing schemas (zod for
   requests, Mongoose for documents) which drift. Here zod is authoritative and
   the database stores exactly what the service wrote.
2. **Transactions and atomic guards.** Several rules must be race-safe, e.g.
   "a return cannot exceed net supplied". That is expressed as a conditional
   update (`findOneAndUpdate` with `$expr`) or a transaction, both of which are
   first-class with the driver.
3. **No hidden middleware.** Mongoose hooks (`pre('save')`) hide behaviour from
   code review — undesirable in an app with authorization rules.
4. **Explicit projections.** Every response is shaped by a `publicX()` function,
   so nothing leaks by forgetting a `select`.

The cost: no `.populate()`. Instead, lists that need related names do one extra
`$in` query (`customerName` on project lists, `projectCounts` on customer
lists) — two queries total, not N+1.

## 4. Database access facade

`src/db/index.js` exposes a small interface used everywhere:

```js
collection('projects').findOne({ _id })
collection('projects').find({ status: 'in_progress' }).sort({ createdAt: -1 }).limit(20).toArray()
collection('projects').countDocuments(filter)
collection('projects').insertOne(doc)
collection('projects').findOneAndUpdate(filter, update, { returnDocument: 'after' })
withTransaction(async session => { … })
```

There are two adapters behind it:

| Adapter | When | Purpose |
| --- | --- | --- |
| MongoDB | always, except tests | production + integration against a real DB |
| In-memory | `ACW_MEMORY_DB=1` / `NODE_ENV=test` | CI and sandboxes without a database |

The in-memory adapter implements only the operators this API uses and is
**explicitly documented as not a database** (no durability, no transactions,
single process). `npm run test:mongo` runs the identical suite against a real
MongoDB so the shim cannot hide a production bug.

## 5. Authorization model

Two independent layers, both server-side:

1. **Capability check** (`requireCapability`) — coarse role gate per route,
   e.g. `finance:write`.
2. **Resource scope** (`src/services/access.js`) — which *specific* customer or
   project the actor may touch:
   - `assertProjectAccess(auth, projectId, 'read'|'write')` returns the project
     or throws 403/404
   - `assertProjectBelongsToCustomer(projectId, customerId)` blocks
     cross-customer links
   - `readableProjectFilter(auth)` returns the id set used to scope lists

Every project-scoped service function calls one of these. List endpoints filter
by the readable set rather than trusting query parameters.

The frontend's own filtering is treated as pure UI convenience and is never
trusted.

## 6. Request lifecycle (canonical example)

`POST /api/v1/files` (upload a drawing):

```
helmet/headers → request id → CORS (exact origin) → rate limit
  → authenticate            verify JWT, re-read user, check status+tokenVersion
  → requireCapability       file:write
  → multer                  multipart, size/fount limits, MIME allow-list
  → validateUploads         sniff magic bytes, compare to declared type
  → zod (uploadFileSchema)  fields, category enum, project id format
  → createFiles()           assertProjectAccess(write)
                            assertProjectBelongsToCustomer
                            category↔MIME rules, version numbering
                            storage.put()  → projectFiles row → audit
  → 201 {data: [file]}
```

## 7. Error handling

One `AppError` type carries `status`, stable `code`, safe `message` and optional
`details[]`. The error middleware:

- maps driver errors (`11000` duplicate key, BSON cast, body-parse) to safe codes
- logs 5xx with the stack; **returned bodies never include it**
- always includes `requestId`, which matches the log line

## 8. Configuration

`src/config/index.js` validates the entire environment with zod at boot:

- refuses short JWT secrets, wildcard CORS, insecure cookies in production
- refuses **local disk storage in production** (ephemeral disk)
- refuses `s3` without bucket/region
- `.env.example` contains only placeholders and is safe to commit

## 9. Logging

pino with redaction of `authorization`, `cookie`, `set-cookie`, `password*`,
`tokenHash`, `refreshToken`. Request logs include method, path, status, request
id — never bodies or headers.

## 10. Module map (target vs built)

| Module | State |
| --- | --- |
| Auth, roles, server-side authorization | ✅ built |
| Customers, projects, assignments, stages | ✅ built |
| Files / drawings / document library | ✅ built |
| Public enquiries | ⛔ awaiting rules |
| Materials catalogue, plans, deliveries, returns | ⛔ awaiting rules |
| Site reports, visits, issues, delays, change requests | ⛔ not started |
| Workers, attendance | ⛔ not started |
| Estimates, quotations, expenses, invoices, payments | ⛔ awaiting finance rules |
| Progress reports, communications | ⛔ not started |
| Dashboard/report aggregates | ⛔ not started |

Each future module reuses the same layering: zod schema → route → service with
`assertProjectAccess` → `publicX()` shaper → audit entry.
