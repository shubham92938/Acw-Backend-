# API contract · v1

Base URL: `{host}/api/v1` · All bodies JSON unless noted · All dates `YYYY-MM-DD`
(calendar dates) or ISO-8601 timestamps for server-generated values.

## Conventions

### Success envelope

```json
{ "data": { … } }
```

List endpoints add pagination metadata:

```json
{
  "data": [ … ],
  "meta": { "page": 1, "limit": 20, "total": 42, "pages": 3 }
}
```

### Error envelope

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Some fields are invalid.",
    "details": [{ "path": "body.name", "message": "Cannot be blank", "code": "too_small" }],
    "requestId": "3f0c…"
  }
}
```

`RequestId` is also returned in the `X-Request-Id` header — quote it in support
requests and it will match a server log line.

Stable error codes:

| Code | HTTP | Meaning |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | Body/query failed validation (see `details`) |
| `AUTH_REQUIRED` | 401 | No bearer token |
| `INVALID_TOKEN` / `TOKEN_EXPIRED` / `TOKEN_REVOKED` | 401 | Access token unusable |
| `INVALID_CREDENTIALS` | 401 | Wrong email or password |
| `REFRESH_TOKEN_REUSED` | 401 | A rotated refresh token was replayed |
| `ACCOUNT_INACTIVE` | 403 | Staff account deactivated |
| `ACCOUNT_LOCKED` | 423 | Too many failed logins |
| `FORBIDDEN` | 403 | Role or project scope does not permit this |
| `CORS_ORIGIN_DENIED` | 403 | Origin not in `CORS_ORIGINS` |
| `NOT_FOUND` | 404 | Unknown id (or no access to it) |
| `ROUTE_NOT_FOUND` | 404 | No such endpoint |
| `DUPLICATE` | 409 | Unique constraint |
| `CONFLICT` | 409 | State conflict |
| `CUSTOMER_PROJECT_MISMATCH` | 422 | projectId does not belong to customerId |
| `CUSTOMER_HAS_PROJECTS` | 422 | Cannot delete a customer with projects |
| `PROJECT_HAS_DEPENDENT_RECORDS` | 422 | Cannot move a project with children |
| `STAGE_STATUS_CONFLICT` | 422 | Progress/status combination is invalid |
| `PAYLOAD_TOO_LARGE` | 413 | Body or file too large |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | File type not allowed |
| `RATE_LIMITED` | 429 | Slow down |
| `INTERNAL_ERROR` | 500 | Unexpected; details are in the log, not the response |

### Pagination, filtering, sorting

- `?page=1&limit=20` — `limit` maximum 100
- `?sort=-createdAt,name` — descending `createdAt`, then ascending `name`;
  only allow-listed fields are honoured
- `?search=…` — case-insensitive, regex special characters are escaped

### Authentication

1. `POST /auth/login` → `{ accessToken }` + `Set-Cookie: acw_refresh=…`
   (`HttpOnly`, `SameSite=Strict`, `Path=/api/v1/auth`)
2. Send `Authorization: Bearer <accessToken>` on every request
3. On `401 TOKEN_EXPIRED`, call `POST /auth/refresh` (cookie is sent
   automatically) to get a new access token
4. `POST /auth/logout` revokes the refresh token server-side

Access tokens are short-lived (`ACCESS_TOKEN_TTL`, default 15 min). Refresh
tokens rotate on every use; replaying an old one revokes every session for that
user.

---

## Auth

### `POST /auth/login`

```json
{ "email": "manager@example.invalid", "password": "FictionalDemo123" }
```

```json
{
  "data": {
    "accessToken": "eyJhbGciOi…",
    "tokenType": "Bearer",
    "expiresIn": 900,
    "user": { "id": "…", "name": "…", "email": "…", "role": "manager", "status": "active" }
  }
}
```

Rate limited (`AUTH_RATE_LIMIT_MAX` failures per window, then `429`; 8 failures
on one account locks it for 15 minutes).

### `GET /auth/me`

```json
{
  "data": {
    "user": { "id": "…", "name": "…", "role": "engineer", "status": "active", "lastLoginAt": "…" },
    "capabilities": ["project:read", "drawing:write", "…"],
    "roles": [{ "value": "admin", "label": "Administrator" }, …]
  }
}
```

### `POST /auth/change-password`

`{ "currentPassword": "…", "newPassword": "…" }` → `{ "data": { "changed": true } }`.
All sessions are revoked, including the current one.

### Staff administration (admin only)

| Method | Path | Body |
| --- | --- | --- |
| `GET` | `/auth/users?role=&status=&search=` | — |
| `POST` | `/auth/users` | `{ name, email, password, role, phone? }` |
| `PATCH` | `/auth/users/:id` | `{ name?, role?, status?, phone? }` |
| `POST` | `/auth/users/:id/reset-password` | `{ newPassword }` |

Passwords: at least 10 characters, must contain a letter and a number.

---

## Customers

Scoped by role: a supervisor or engineer only sees customers that have at least
one project they are assigned to; sales only customers they created.

### `GET /customers`

Query: `page`, `limit`, `status` (`prospect|active|inactive|closed`), `city`,
`search`, `sort`.

```json
{
  "data": [
    {
      "id": "65f…",
      "name": "Fictional Customer A",
      "phone": "0000000000",
      "alternatePhone": null,
      "email": "customer-a@example.invalid",
      "city": "Example City",
      "address": null,
      "status": "active",
      "source": "website",
      "notes": "…",
      "enquiryId": null,
      "createdAt": "2026-12-12T10:25:27.002Z",
      "updatedAt": "2026-12-12T10:25:27.002Z",
      "projectCounts": { "total": 1, "active": 1 }
    }
  ],
  "meta": { "page": 1, "limit": 20, "total": 1, "pages": 1 }
}
```

### `POST /customers`

```json
{
  "name": "Fictional Customer A",
  "phone": "0000000000",
  "email": "customer-a@example.invalid",
  "city": "Example City",
  "status": "prospect",
  "source": "website",
  "notes": "optional"
}
```

`201` with the customer. Duplicate email → `400` with
`details[0].code = "duplicate"`.

### `GET /customers/:id`

```json
{
  "data": {
    "customer": { … },
    "projects": [
      { "id": "…", "name": "Fictional Courtyard Home", "code": "DEMO-001",
        "status": "in_progress", "type": "residential", "location": "Example City",
        "startDate": "2026-08-14", "targetCompletionDate": "2027-08-09" }
    ]
  }
}
```

### `PATCH /customers/:id` · `DELETE /customers/:id`

`PATCH` accepts a subset of the create fields (the linked enquiry cannot be
changed). `DELETE` returns `204`, or `422 CUSTOMER_HAS_PROJECTS`.

---

## Projects

### `GET /projects`

Query: `page`, `limit`, `status`, `type`, `customerId`, `search`, `sort`.
Returns only projects the caller may read.

Statuses: `enquiry`, `planning`, `design`, `quotation`, `approved`,
`in_progress`, `on_hold`, `completed`, `handed_over`, `cancelled`.
Types: `residential`, `commercial`, `renovation`, `extension`,
`material_supply`, `other`.

### `POST /projects`

```json
{
  "customerId": "65f…",
  "name": "Fictional Courtyard Home",
  "code": "DEMO-001",
  "type": "residential",
  "status": "planning",
  "location": "Example City",
  "plotAreaSqft": 2400,
  "builtUpAreaSqft": 3200,
  "floors": 2,
  "startDate": "2026-08-14",
  "targetCompletionDate": "2027-08-09",
  "contractValuePaise": 850000000,
  "description": "optional"
}
```

`201`. Rules: the customer must exist; `targetCompletionDate ≥ startDate`;
built-up area must be plausible for the plot.

### `GET /projects/:id`

```json
{
  "data": {
    "project": { "id": "…", "name": "…", "customerId": "…", "customerName": "…", "status": "in_progress", "…": "…" },
    "assignments": [
      { "id": "…", "userId": "…", "userName": "Fictional Engineer", "role": "engineer", "assignedAt": "…", "revokedAt": null }
    ],
    "stages": [
      { "id": "…", "name": "Fictional Foundation", "order": 1, "status": "completed",
        "progress": 100, "plannedStart": "2026-08-24", "plannedEnd": "2026-10-13",
        "actualStart": null, "actualEnd": null }
    ]
  }
}
```

### `PATCH /projects/:id`

Any subset of the create fields plus `customerId`. Changing the customer
requires `admin`/`manager` **and** an empty project (`422
PROJECT_HAS_DEPENDENT_RECORDS` otherwise).

### `DELETE /projects/:id`

Archives: sets `status = cancelled` and `archivedAt`. No data is destroyed. `204`.

### Assignments

| Method | Path | Body | Notes |
| --- | --- | --- | --- |
| `GET` | `/projects/:id/assignments` | — | any reader |
| `POST` | `/projects/:id/assignments` | `{ "userId": "…", "role": "engineer\|supervisor\|project_manager\|accountant\|viewer" }` | admin/manager only; re-assigning a revoked user restores the row |
| `DELETE` | `/projects/:id/assignments/:assignmentId` | — | soft-revoke (`revokedAt`) |

### Stages

| Method | Path | Body |
| --- | --- | --- |
| `GET` | `/projects/:id/stages` | — |
| `POST` | `/projects/:id/stages` | `{ name, status?, progress?, plannedStart?, plannedEnd?, order?, assigneeUserId?, assigneeName?, notes? }` |
| `PATCH` | `/projects/:id/stages/:stageId` | any subset |
| `DELETE` | `/projects/:id/stages/:stageId` | admin/manager |

`status = completed` forces `progress = 100`; a stage with progress > 0 cannot
be `not_started` (`422 STAGE_STATUS_CONFLICT`).

---

## Files (project/customer documents + ERP document library)

A single collection backs both "the files attached to this project/customer" and
"the ERP document library", so a file cannot exist in one view and be forbidden
in the other.

Categories: `house_image`, `drawing`, `structural_drawing`, `quotation`,
`invoice`, `receipt`, `agreement`, `site_photo`, `report`, `other`.

Allowed MIME per category (all files are additionally magic-byte sniffed):

| Category | Types |
| --- | --- |
| `house_image`, `site_photo` | JPG, PNG, WEBP |
| `drawing`, `structural_drawing` | JPG, PNG, PDF |
| `quotation`, `invoice`, `agreement`, `report` | PDF |
| `receipt` | PDF, JPG, PNG |
| `other` | JPG, PNG, WEBP, PDF |

### `POST /files` — `multipart/form-data`

| Field | Required | Notes |
| --- | --- | --- |
| `file` | yes | repeat the field for multiple files (max `MAX_UPLOAD_FILES`) |
| `projectId` | yes | actor must have write access |
| `customerId` | no | if sent, must equal the project's customer |
| `category` | yes | see above |
| `title` | yes | reuse a title in `drawing`/`quotation` to create a new **version** |
| `description`, `tags` (comma-separated) | no | |

```bash
curl -X POST https://host/api/v1/files \
  -H "Authorization: Bearer $TOKEN" \
  -F projectId=65f… -F category=house_image -F title="Front elevation" \
  -F file=@elevation.jpg
```

```json
{
  "data": [
    {
      "id": "…", "projectId": "…", "customerId": "…",
      "category": "house_image", "title": "Front elevation",
      "originalName": "elevation.jpg", "mimeType": "image/jpeg", "size": 84213,
      "version": 1, "previousVersionId": null, "status": "active",
      "tags": [], "uploadedBy": "…", "uploadedAt": "…",
      "downloadUrl": "/api/v1/files/…/download"
    }
  ]
}
```

`storageKey` and bucket paths are never returned.

### `GET /files` · `GET /files/projects/:id`

Query: `projectId`, `customerId`, `category`, `search`, `page`, `limit`, `sort`
(`createdAt|-createdAt|title|-title`). Scoped to readable projects.

### `GET /files/:id/download`

Authorized stream. `Content-Type` from the stored MIME, `Content-Disposition:
inline`, `Cache-Control: private, no-store`, `Accept-Ranges: bytes`.
`Range: bytes=0-1023` → `206` with `Content-Range`. Unauthorized → `403`;
archived → `404`.

### `PATCH /files/:id` · `DELETE /files/:id`

`PATCH`: `{ title?, description?, tags? }`. `DELETE`: archives the row and
deletes the blob; `204`.

---

## Health

### `GET /health`

```json
{ "data": { "status": "ok", "db": "mongo", "uptimeSeconds": 1234 } }
```

`503` when the database is unreachable.
