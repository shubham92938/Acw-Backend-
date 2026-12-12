# Test report and coverage

Last run: 2026-12-12 · `npm test` · **67 passing, 0 failing**

```
$ npm test
▶ authentication ....................................... 11/11 ✔
▶ customers and projects (phase 1) ..................... 14/14 ✔
▶ files: upload, access control and authorized download . 15/15 ✔
▶ transport hardening ...................................  8/8  ✔
▶ money .................................................  4/4  ✔
▶ password hashing ......................................  3/3  ✔
▶ file type sniffing ....................................  3/3  ✔
▶ roles .................................................  1/1  ✔
▶ query helpers .........................................  2/2  ✔
▶ configuration validation ..............................  6/6  ✔
ℹ tests 67 · pass 67 · fail 0
```

## How the suites run

`npm test` uses the in-memory database adapter (`ACW_MEMORY_DB=1`), so **no
external services are required** and the suite runs in CI or a sandbox.

The same behaviours are re-verified against a real MongoDB with:

```bash
MONGODB_TEST_URI=mongodb://127.0.0.1:27017/acw_test npm run test:mongo
```

That suite is skipped (not failed) when the variable is absent. **It has not
been run in this environment — no MongoDB server was reachable here.** Run it
before go-live.

## What is covered

### Authentication (`tests/integration/auth.test.js`)

| Behaviour | Test |
| --- | --- |
| Wrong password and unknown email are indistinguishable | ✔ identical status/code/message |
| Access token + httpOnly, path-scoped refresh cookie | ✔ cookie has `HttpOnly`, `Path=/api/v1/auth` |
| No password hash or `scrypt$` prefix in any response | ✔ |
| Unauthenticated and tampered-token requests rejected | ✔ |
| Refresh rotation; replay revokes the whole family | ✔ |
| Logout revokes server-side | ✔ |
| Password change invalidates old refresh + old password | ✔ |
| Account lockout after repeated failures (423) | ✔ |
| Role gate: only admin creates users; weak passwords rejected | ✔ |
| Deactivated user loses access immediately | ✔ |

### Customers & projects (`tests/integration/customers-projects.test.js`)

| Behaviour | Test |
| --- | --- |
| Customer list with scoped `projectCounts` and `meta.total` | ✔ |
| Field-level validation details | ✔ |
| Duplicate email rejected (`code: duplicate`) | ✔ |
| Project→customer linkage; cross-customer detail filtered | ✔ |
| Project pointing at a missing customer rejected | ✔ |
| Date ordering enforced | ✔ |
| Engineer cannot see unassigned project (403); can after assignment | ✔ |
| Engineer cannot self-assign (403) | ✔ |
| List filters cannot reveal another customer's projects | ✔ |
| Changing a project's customer with dependent records → 422 | ✔ |
| Stage completion forces 100%; progress > 100 rejected | ✔ |
| Deleting a customer with projects → 422 | ✔ |
| Malformed id → 400; unknown id → 404 | ✔ |
| Deterministic pagination | ✔ |
| Audit log written and contains no secrets | ✔ |

### Files (`tests/integration/files.test.js`)

| Behaviour | Test |
| --- | --- |
| Upload links project **and** customer; no `storageKey` leak | ✔ |
| Download allowed only with project access; 403/401 otherwise | ✔ |
| No access via a guessed project id | ✔ |
| Bytes that are not the declared type → 400 | ✔ |
| PDF rejected for an image-only category → 415 | ✔ |
| Non-allow-listed type → 415 at the multer layer | ✔ |
| Oversized file → 413 | ✔ |
| Missing project / unknown category → 400 | ✔ |
| Drawing re-upload creates version 2 with `previousVersionId` | ✔ |
| Appears in the project document library | ✔ |
| Category filter + pagination | ✔ |
| Range request → 206 with correct length | ✔ |
| Archive hides from listing and download | ✔ |
| Upload to unassigned project → 403 | ✔ |
| `customerId` that mismatches the project → 422 | ✔ |

### Hardening (`tests/integration/hardening.test.js`)

Security headers, `X-Powered-By` removal, CORS allow/deny, malformed JSON with no
stack trace, `no-store`, unknown-route 404, unknown fields stripped, oversized
JSON → 413, login rate limit → 429.

### Unit (`tests/unit/lib.test.js`)

Paise conversion and formatting (incl. Indian grouping), quantity tolerance,
scrypt round-trip and malformed-hash safety, magic-byte sniffing, filename
sanitisation, role capabilities, sort allow-listing, regex escaping, and
configuration refusal cases (short secret, wildcard CORS, local storage in
production, insecure cookie, S3 without bucket).

## What is **not** covered

- **Real MongoDB in this environment.** The `tests/mongo` suite exists but was
  not executed here (no server reachable; the sandbox blocks binary downloads).
  Unique indexes and transactions are therefore verified by the in-memory shim
  only — run `npm run test:mongo` first.
- **S3 storage driver.** No real bucket was available. Only `memory` and `local`
  behaviour is exercised.
- **Load / concurrency.** The material-return rules (later phase) will need
  concurrent-request tests; none exist yet.
- **Browser end-to-end.** The frontend is unchanged and untested against this API.
- **Email/WhatsApp/payment integrations.** Not implemented, so not tested.
- **Accessibility / device QA.** Frontend scope, untouched.

## Reproducing

```bash
npm ci
npm test                      # 67 tests, no services required
npm run test:unit
npm run test:integration
MONGODB_TEST_URI=… npm run test:mongo
```
