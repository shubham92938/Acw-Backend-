# Decisions needing your approval

Everything below is either **implemented with a default assumption** (so I could
build Phase 1) or **deliberately not built** because it would require inventing
a business rule. Each item states the assumption made, and what happens if you
choose differently.

Status legend: ✅ implemented · ⚠️ assumption made, change is cheap · ⛔ blocked
until you decide.

---

## 1. Roles and who can see which project

**Implemented (⚠️ assumption).**

| Role | Scope |
| --- | --- |
| `admin` | Everything, including staff management |
| `manager` | All projects and customers, assignments, finance (edit) |
| `engineer` | Only projects they are **assigned** to |
| `supervisor` | Only projects they are assigned to |
| `accountant` | Read access to all projects' commercial data, writes finance only |
| `sales` | Enquiries + customers they created; read-only on those projects |

**Question:** Is "engineers and supervisors see only their assigned projects"
correct for ACW? If everyone in a small firm should see every project, say so
and I will simplify `src/services/access.js` (one line per role).

**Also needed:** the real list of job titles you use. The six above were derived
from the ERP screens in the frontend prototype (`Team & Permissions`), not from
anything ACW has told me.

---

## 2. Can a project move to a different customer?

**Implemented (⚠️ assumption):** No — once a project has any linked record
(stage, drawing, file, material plan, payment…), changing its customer is
rejected with `PROJECT_HAS_DEPENDENT_RECORDS`.

**Why:** every child record stores both `customerId` and `projectId` so the API
can denormalise safely. Re-parenting would require a migration of all children.

**Question:** Is "create a new project instead" acceptable, or do you need a
supported transfer workflow?

---

## 3. Money representation

**Implemented (✅):** all amounts stored as **integer paise** (`…Paise` fields),
formatted to rupees in responses. No floats anywhere in financial data.

**Question:** confirm the company operates in **INR only**. Multi-currency would
change the schema (a currency code per document).

---

## 4. Quotation / invoice calculations — ⛔ not built

Nothing in Phase 1 calculates money. Before building estimates, invoices and
payments I need your rules for:

1. **Line totals** — is a line total `quantity × rate − discount% + tax%`? Are
   discounts per line or per document?
2. **Tax** — GST required? Which rate(s), inclusive or exclusive, and is it
   applied per line, per document, or not at all for a small contractor?
3. **Rounding** — round half-up at the document total? Nearest rupee?
4. **Approval** — who may mark a quotation as *issued*, and who may approve it?
   Is a second person required?
5. **Invoice numbering** — a single sequence, per financial year, or per project?
   (Numbering is a legal/accounting decision — I will not invent it.)
6. **Payments** — can a payment be recorded against an invoice, a project, or
   both? Are partial payments allowed? Is "received" a manual confirmation only
   (no payment gateway)?
7. **Retention / advance** — does ACW hold retention or take advances?

Until these are answered, the finance module stays out. The frontend's draft
screens already say "unverified" and I will keep that honest.

---

## 5. Materials: plans vs deliveries vs returns — ⛔ not built

The frontend establishes the intended model, which I will follow:
`remaining = planned − (deliveries − returns)`, with a return rejected if it
exceeds net supplied.

**Questions:**
- Is a delivery always recorded against a **project material plan** first (the
  frontend requires this), or can a delivery exist without a plan?
- Who may record a return — site supervisor only, or any assigned staff?
- Are material **rates** agreed per project (a project rate) or taken from the
  catalogue at delivery time? The frontend allows both; I need the rule.

Confirm there is **no warehouse inventory** to track (the frontend states this
and I will not build stock).

---

## 6. Public enquiry intake — ⛔ not built

The public form (plot/built-up area, floors, rooms, budget band, timeline,
material preferences) needs server rules:

- **Spam protection** — is a CAPTCHA acceptable, or IP rate limiting + a
  honeypot only?
- **Consent** — the form has a "may contact me" checkbox. Do we need to store
  consent text/version and a timestamp? (Recommended for Indian DPDP Act
  compliance.)
- **File uploads on enquiry** — the form allows reference files. Public
  anonymous uploads are a real abuse vector. Options: (a) no files on public
  enquiry, (b) files accepted but held until staff review, (c) files disabled
  until we have object storage + scanning.
- **Duplicate detection** — merge enquiries with the same phone number, or keep
  every submission?

---

## 7. Notifications and integrations — ⛔ not built

**No** WhatsApp, email, SMS or payment integration exists. The frontend
deliberately prepares a manual WhatsApp message and states nothing is sent.
I will keep that truthful: a "communication record" will mean *a note staff
recorded*, never "a message the system sent", unless you approve a provider
(Meta WhatsApp Cloud API, Resend/SES, Razorpay, etc.) and supply credentials.

---

## 8. File storage in production

**Implemented (✅):** a storage abstraction with `local`, `memory` (tests) and
`s3` drivers. Local disk is **refused in production** by config validation.

**Question:** which object store do you want — AWS S3 (ap-south-1), Cloudflare
R2, or DigitalOcean Spaces? The S3 driver works with any S3-compatible endpoint
(`S3_ENDPOINT`). Nothing is verified against a real bucket yet.

---

## 9. Data retention and deletion

**Not decided.** Deleting a customer is blocked while projects exist; files are
soft-archived. Questions: how long must financial records and project files be
kept, and what does "delete my data" mean for a customer under DPDP?

---

## 10. Hosting

**Not decided.** See `docs/DEPLOYMENT.md` for the requirements. Key decision:
MongoDB must be a **replica set** (Atlas provides this; a standalone `mongod`
does not) for transactions — several business rules rely on them.
