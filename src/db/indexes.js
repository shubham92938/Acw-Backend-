/**
 * Index definitions. Applied on startup (`ensureIndexes`) and documented in
 * docs/DATABASE.md. Every unique index here is a *safety net*; services still
 * validate first so callers get a friendly error instead of a duplicate-key
 * exception.
 *
 * Created with `createIndexes` (idempotent).
 */
export const INDEX_SPECS = {
  users: [
    { key: { email: 1 }, unique: true, name: 'uniq_email' },
    { key: { status: 1 }, name: 'status' }
  ],
  refreshTokens: [
    { key: { tokenHash: 1 }, unique: true, name: 'uniq_tokenHash' },
    { key: { userId: 1, revokedAt: 1 }, name: 'user_active' },
    { key: { expiresAt: 1 }, expireAfterSeconds: 0, name: 'ttl_expiry' }
  ],
  enquiries: [
    { key: { status: 1, createdAt: -1 }, name: 'status_created' },
    { key: { phone: 1 }, name: 'phone' },
    { key: { email: 1 }, name: 'email' },
    { key: { createdAt: -1 }, name: 'created' }
  ],
  customers: [
    { key: { status: 1, createdAt: -1 }, name: 'status_created' },
    { key: { name: 1 }, name: 'name' },
    { key: { phone: 1 }, name: 'phone' }
  ],
  projects: [
    { key: { customerId: 1, createdAt: -1 }, name: 'customer_created' },
    { key: { status: 1 }, name: 'status' },
    { key: { code: 1 }, unique: true, name: 'uniq_code', partialFilterExpression: { code: { $type: 'string' } } },
    { key: { 'assignments.userId': 1 }, name: 'assignee' },
    { key: { name: 1 }, name: 'name' }
  ],
  projectStages: [
    { key: { projectId: 1, order: 1 }, name: 'project_order' },
    { key: { projectId: 1, status: 1 }, name: 'project_status' }
  ],
  projectAssignments: [
    { key: { projectId: 1, userId: 1 }, unique: true, name: 'uniq_project_user' },
    { key: { userId: 1 }, name: 'user' }
  ],
  projectFiles: [
    { key: { projectId: 1, category: 1, createdAt: -1 }, name: 'project_category' },
    { key: { customerId: 1 }, name: 'customer' },
    { key: { storageKey: 1 }, unique: true, name: 'uniq_storageKey' },
    { key: { relatedDrawingId: 1 }, name: 'drawing' }
  ],
  drawings: [
    { key: { projectId: 1, familyId: 1, version: 1 }, unique: true, name: 'uniq_project_family_version' },
    { key: { projectId: 1, status: 1 }, name: 'project_status' }
  ],
  materials: [
    { key: { category: 1, name: 1 }, name: 'category_name' },
    { key: { status: 1 }, name: 'status' }
  ],
  materialPlans: [
    { key: { projectId: 1, materialId: 1 }, unique: true, name: 'uniq_project_material' },
    { key: { projectId: 1 }, name: 'project' }
  ],
  materialSupplies: [
    { key: { projectId: 1, materialId: 1, date: -1 }, name: 'project_material_date' },
    { key: { materialPlanId: 1 }, name: 'plan' }
  ],
  dailySiteReports: [
    { key: { projectId: 1, date: -1 }, name: 'project_date' }
  ],
  visitors: [
    { key: { projectId: 1, date: -1 }, name: 'project_date' }
  ],
  issues: [
    { key: { projectId: 1, status: 1 }, name: 'project_status' }
  ],
  delays: [{ key: { projectId: 1, reportedAt: -1 }, name: 'project_date' }],
  changeRequests: [
    { key: { projectId: 1, status: 1 }, name: 'project_status' }
  ],
  workers: [
    { key: { status: 1, name: 1 }, name: 'status_name' },
    { key: { contractor: 1 }, name: 'contractor' }
  ],
  attendance: [
    { key: { projectId: 1, workerId: 1, date: 1 }, unique: true, name: 'uniq_project_worker_date' },
    { key: { workerId: 1, date: 1 }, name: 'worker_date' }
  ],
  estimates: [
    { key: { projectId: 1, status: 1 }, name: 'project_status' },
    { key: { customerId: 1 }, name: 'customer' }
  ],
  expenses: [
    { key: { projectId: 1, date: -1 }, name: 'project_date' },
    { key: { status: 1 }, name: 'status' }
  ],
  invoices: [
    { key: { projectId: 1, status: 1 }, name: 'project_status' },
    { key: { invoiceNumber: 1 }, unique: true, name: 'uniq_number', partialFilterExpression: { invoiceNumber: { $type: 'string' } } }
  ],
  payments: [
    { key: { projectId: 1, date: -1 }, name: 'project_date' },
    { key: { invoiceId: 1 }, name: 'invoice' }
  ],
  progressReports: [
    { key: { projectId: 1, createdAt: -1 }, name: 'project_created' }
  ],
  communications: [
    { key: { customerId: 1, occurredAt: -1 }, name: 'customer_date' },
    { key: { projectId: 1, occurredAt: -1 }, name: 'project_date' }
  ],
  auditLogs: [
    { key: { at: -1 }, name: 'at' },
    { key: { actorId: 1, at: -1 }, name: 'actor' },
    { key: { entityType: 1, entityId: 1 }, name: 'entity' }
  ]
};

export async function ensureIndexes(db) {
  const results = [];
  for (const [name, specs] of Object.entries(INDEX_SPECS)) {
    const collection = db.collection(name);
    try {
      await collection.createIndexes(specs.map(spec => ({ ...spec })));
      results.push({ collection: name, ok: true, count: specs.length });
    } catch (error) {
      results.push({ collection: name, ok: false, error: error.message });
    }
  }
  return results;
}
