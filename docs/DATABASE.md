# Data models

MongoDB (database name comes from `MONGODB_URI`). All documents carry
`_id` (ObjectId), `createdAt`, `updatedAt`. Reference fields are real ObjectIds
**plus** a denormalised `customerId` wherever a document can be reached from a
customer, so cross-customer reads are impossible to construct accidentally.

Money is integer **paise** (`*Paise`). Dates that represent a business day are
strings `YYYY-MM-DD`; system timestamps are `Date`.

Status: ✅ = collection in use now · ⛔ = designed, not yet written.

---

## Built in Phase 1

### `users` ✅

| Field | Type | Notes |
| --- | --- | --- |
| `name` | string | 1–120 |
| `email` | string | unique (index), stored lower-case |
| `passwordHash` | string | `scrypt$N$r$p$salt$hash`, never returned |
| `role` | enum | `admin`, `manager`, `engineer`, `supervisor`, `accountant`, `sales` |
| `status` | enum | `active`, `inactive` |
| `phone` | string \| null | |
| `tokenVersion` | number | bumped to invalidate all access tokens |
| `failedLoginAttempts` | number | reset on success |
| `lockedUntil` | Date \| null | |
| `lastLoginAt` | Date \| null | |
| `mustChangePassword` | boolean | set by admin reset |
| `audit.createdBy` | string | |

Index: `{ email: 1 }` unique; `{ status: 1 }`.

### `refreshTokens` ✅

`sessionId`, `tokenHash` (unique), `userId`, `issuedAt`, `expiresAt`,
`revokedAt`, `replacedByHash`, `rotatedAt`, `userAgent`, `ip`.

Indexes: `{ tokenHash: 1 }` unique; `{ userId: 1, revokedAt: 1 }`;
`TTL { expiresAt: 0 }` (MongoDB removes expired rows automatically).

Reuse of a `revokedAt != null` token revokes every live token for that user.

### `customers` ✅

`name`, `phone`, `alternatePhone`, `email` (unique if present), `city`,
`address`, `status` (`prospect|active|inactive|closed`),
`source` (`website|referral|walk_in|call|whatsapp|other`), `notes`,
`enquiryId` (nullable), `createdBy`, `updatedBy`.

Indexes: `{ status: 1, createdAt: -1 }`, `{ name: 1 }`, `{ phone: 1 }`.

Deletion is blocked while projects reference the customer.

### `projects` ✅

`code` (unique when present — partial index), `name`, `customerId`,
`type`, `status`, `location`, `description`, `plotAreaSqft`,
`builtUpAreaSqft`, `floors`, `startDate`, `targetCompletionDate`,
`actualCompletionDate`, `contractValuePaise`,
`ownership: { createdBy, customerId }` (used by role scoping), `archivedAt`.

Indexes: `{ customerId: 1, createdAt: -1 }`, `{ status: 1 }`,
`{ 'assignments.userId': 1 }`, `{ name: 1 }`,
`{ code: 1 }` unique (partial: only when `code` is a string).

### `projectAssignments` ✅

`projectId`, `userId`, `userName`, `role`, `assignedAt`, `assignedBy`,
`revokedAt`, `revokedBy`. Soft-deleted, never hard-deleted, so history survives.

Index: `{ projectId: 1, userId: 1 }` unique; `{ userId: 1 }`.

### `projectStages` ✅

`projectId`, `name`, `order`, `status`, `progress` (0–100),
`assigneeUserId`, `assigneeName`, `plannedStart`, `plannedEnd`,
`actualStart`, `actualEnd`, `notes`.

Index: `{ projectId: 1, order: 1 }`, `{ projectId: 1, status: 1 }`.

### `projectFiles` ✅ (also serves the ERP document library)

| Field | Notes |
| --- | --- |
| `projectId`, `customerId` | both required — validated to match |
| `category` | enum (see API doc) |
| `title`, `description`, `tags` | |
| `originalName`, `mimeType`, `size` | `mimeType` from **sniffed bytes** |
| `storageKey` | opaque; never exposed; unique index |
| `storageDriver` | `local` / `s3` / `memory` |
| `version`, `previousVersionId` | re-using a drawing/quotation title creates a new version |
| `relatedDrawingId` | optional link to a drawing |
| `status` | `active` / `archived` |
| `uploadedBy`, `uploadedAt` | |

Indexes: `{ projectId: 1, category: 1, createdAt: -1 }`, `{ customerId: 1 }`,
`{ storageKey: 1 }` unique, `{ relatedDrawingId: 1 }`.

### `auditLogs` ✅

`at`, `actorId`, `actorRole`, `action`, `entityType`, `entityId`, `projectId`,
`customerId`, `ip`, `requestId`, `meta` (non-sensitive only).

Indexes: `{ at: -1 }`, `{ actorId: 1, at: -1 }`, `{ entityType: 1, entityId: 1 }`.

No request bodies, no file contents, no credentials are ever written here.

---

## Designed for later phases (not yet written)

These follow the rules confirmed in `docs/DECISIONS.md` before implementation.

### `enquiries` ⛔

`name`, `phone`, `email`, `city`, `service`, `projectType`, `plotDimensions`,
`plotAreaSqft`, `builtUpAreaSqft`, `floors`, `rooms`, `budgetBand`, `timeline`,
`materialPreferences`, `materialBudgetPaise`, `message`, `preferredContact`,
`consent: { given, textVersion, at }`, `source`, `status`
(`new|contacted|qualified|closed`), `assignedTo`.

Indexes: `{ status: 1, createdAt: -1 }`, `{ phone: 1 }`, `{ createdAt: -1 }`.

### `drawings` ⛔

`projectId`, `familyId`, `name`, `floor`, `category`, `version`, `status`
(`draft|under_review|revision_requested|approved|rejected|archived`),
`fileId`, `reviewedBy`, `reviewedAt`, `revisionNotes`, plus a
`designApprovals` history collection.

Unique index `{ projectId: 1, familyId: 1, version: 1 }`; approved drawings are
immutable (revision creates a new version, never edits an approved one).

### `materials` ⛔

`name`, `category`, `brand`, `unit`, `indicativeRatePaise`, `status`,
`imageFileId`, `specification`, `notes`. **Catalogue only — no stock.**

### `materialPlans` ⛔

`projectId`, `materialId`, `plannedQuantity`, `projectRatePaise`, `notes`.
Unique `{ projectId: 1, materialId: 1 }`.

### `materialSupplies` ⛔

`projectId`, `materialId`, `materialPlanId`, `kind` (`delivery|return`),
`quantity`, `date`, `supplier`, `ratePaise`, `notes`, `recordedBy`.

Rules enforced server-side inside a transaction:
`net = Σdelivery − Σreturn ≥ 0`, and a return may not exceed net supplied.

### `dailySiteReports` ⛔

`projectId`, `date`, `time`, `category`, `workDone`, `supervisor`,
`labourCount`, `workHours`, `labourCostPaise`, `materialsUsed`, `deliveries`,
`observations`, `nextPlan`, `notes`, `photoFileIds[]` (max 3).

### `visitors`, `issues`, `delays`, `changeRequests` ⛔

All `projectId`-scoped. `changeRequests` explicitly cannot become a financial
obligation without a recorded customer approval.

### `workers` ⛔ / `attendance` ⛔

`workers`: `name`, `category`, `contractor`, `phone`, `status`.
`attendance`: `projectId`, `workerId`, `date`, `status`
(`present|absent|half_day|leave|holiday`), `overtimeHours`,
`recordedBy`. Unique `{ projectId: 1, workerId: 1, date: 1 }`.

### `estimates` ⛔ / `invoices` ⛔ / `expenses` ⛔ / `payments` ⛔

Blocked on the finance rules in `docs/DECISIONS.md` §4. Shape agreed so far:
header (`customerId`, `projectId`, `number`, `date`, `validUntil|dueDate`,
`status`, `notes`) + `items[]` (`description`, `unit`, `quantity`,
`ratePaise`, `discountPercent`, `taxPercent`), all monetary values in paise.

### `progressReports` ⛔ / `communications` ⛔

`progressReports`: `projectId`, `sections[]`, `body`, `preparedBy`,
`deliveryStatus: 'not_sent' | 'manually_sent'`, `sentAt`, `sentChannel`.
The API records what staff state happened; it never claims a send.

---

## Transactions

Several rules require a replica set:

- material delivery/return vs plan totals
- invoice numbering (if a sequence is implemented)
- payment allocation (if implemented)

`withTransaction()` is already wired in `src/db/index.js`. On a standalone
`mongod` these operations degrade to non-transactional execution and the code
must still be correct via conditional updates. **Atlas provides a replica set;
self-hosted standalone `mongod` does not.**
