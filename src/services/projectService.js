/**
 * Projects, assignments and construction stages.
 *
 * Business rules enforced here (see docs/DECISIONS.md):
 *  - a project always belongs to exactly one customer
 *  - changing a project's customer is blocked once dependent records exist,
 *    because those records carry the old customer id
 *  - only admin/manager may assign staff or change a project's customer
 *  - stage progress must be 0..100; a completed stage is 100
 */
import { ObjectId, oid } from '../lib/ids.js';
import { collection, timestamps } from '../db/index.js';
import { AppError } from '../lib/errors.js';
import { escapeRegex } from '../schemas/common.js';
import { audit } from './audit.js';
import { assertProjectAccess, readableProjectFilter } from './access.js';
import { ROLE } from '../lib/roles.js';

export const PROJECT_STATUSES = [
  'enquiry',
  'planning',
  'design',
  'quotation',
  'approved',
  'in_progress',
  'on_hold',
  'completed',
  'handed_over',
  'cancelled'
];
export const PROJECT_TYPES = ['residential', 'commercial', 'renovation', 'extension', 'material_supply', 'other'];
export const STAGE_STATUSES = ['not_started', 'in_progress', 'pending_approval', 'completed'];

/** Records that make a project's customer immutable. */
const DEPENDENT_COLLECTIONS = [
  'projectFiles',
  'drawings',
  'materialPlans',
  'materialSupplies',
  'dailySiteReports',
  'visitors',
  'issues',
  'delays',
  'changeRequests',
  'attendance',
  'estimates',
  'invoices',
  'payments',
  'expenses',
  'progressReports',
  'projectStages',
  'projectAssignments'
];

export const publicProject = project => ({
  id: String(project._id),
  code: project.code || null,
  name: project.name,
  customerId: String(project.customerId),
  type: project.type,
  status: project.status,
  location: project.location || null,
  description: project.description || '',
  plotAreaSqft: project.plotAreaSqft ?? null,
  builtUpAreaSqft: project.builtUpAreaSqft ?? null,
  floors: project.floors ?? null,
  startDate: project.startDate || null,
  targetCompletionDate: project.targetCompletionDate || null,
  actualCompletionDate: project.actualCompletionDate || null,
  contractValuePaise: project.contractValuePaise ?? null,
  createdBy: project.createdBy ? String(project.createdBy) : null,
  createdAt: project.createdAt,
  updatedAt: project.updatedAt
});

const publicAssignment = row => ({
  id: String(row._id),
  projectId: String(row.projectId),
  userId: String(row.userId),
  userName: row.userName || null,
  role: row.role,
  assignedAt: row.assignedAt,
  revokedAt: row.revokedAt || null
});

export const publicStage = stage => ({
  id: String(stage._id),
  projectId: String(stage.projectId),
  name: stage.name,
  order: stage.order,
  status: stage.status,
  progress: stage.progress,
  assigneeUserId: stage.assigneeUserId ? String(stage.assigneeUserId) : null,
  assigneeName: stage.assigneeName || null,
  plannedStart: stage.plannedStart || null,
  plannedEnd: stage.plannedEnd || null,
  actualStart: stage.actualStart || null,
  actualEnd: stage.actualEnd || null,
  notes: stage.notes || '',
  createdAt: stage.createdAt,
  updatedAt: stage.updatedAt
});

export async function listProjects(auth, { page, limit, status, customerId, type, search, sort }) {
  const filter = {};
  if (status) filter.status = status;
  if (type) filter.type = type;
  if (customerId) filter.customerId = oid(customerId);
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: pattern }, { location: pattern }, { code: pattern }];
  }
  const readable = await readableProjectFilter(auth);
  if (readable) filter._id = { $in: readable };

  const [rows, total] = await Promise.all([
    collection('projects').find(filter).sort(sort).skip((page - 1) * limit).limit(limit).toArray(),
    collection('projects').countDocuments(filter)
  ]);

  const customerIds = [...new Set(rows.map(row => String(row.customerId)))].map(id => oid(id));
  const customers = customerIds.length
    ? await collection('customers').find({ _id: { $in: customerIds } }).project({ name: 1 }).toArray()
    : [];
  const names = new Map(customers.map(row => [String(row._id), row.name]));

  return {
    rows: rows.map(project => ({ ...publicProject(project), customerName: names.get(String(project.customerId)) || null })),
    total
  };
}

export async function getProject(auth, projectId) {
  const project = await assertProjectAccess(auth, projectId, 'read');
  const customer = await collection('customers').findOne({ _id: project.customerId });
  const [assignments, stages] = await Promise.all([
    collection('projectAssignments').find({ projectId: project._id, revokedAt: null }).toArray(),
    collection('projectStages').find({ projectId: project._id }).sort({ order: 1 }).toArray()
  ]);
  return {
    project: { ...publicProject(project), customerName: customer?.name || null },
    assignments: assignments.map(publicAssignment),
    stages: stages.map(publicStage)
  };
}

export async function createProject(req, input) {
  const customer = await collection('customers').findOne({ _id: input.customerId });
  if (!customer) {
    throw AppError.badRequest('Choose an existing customer.', [{ path: 'customerId', message: 'Customer not found' }]);
  }
  if (input.code) {
    const clash = await collection('projects').findOne({ code: input.code });
    if (clash) throw AppError.badRequest('This project code is already used.', [{ path: 'code', message: 'Duplicate', code: 'duplicate' }]);
  }
  const now = new Date();
  const project = {
    _id: new ObjectId(),
    code: input.code || null,
    name: input.name,
    customerId: customer._id,
    type: input.type,
    status: input.status || 'planning',
    location: input.location || null,
    description: input.description || '',
    plotAreaSqft: input.plotAreaSqft ?? null,
    builtUpAreaSqft: input.builtUpAreaSqft ?? null,
    floors: input.floors ?? null,
    startDate: input.startDate || null,
    targetCompletionDate: input.targetCompletionDate || null,
    actualCompletionDate: null,
    contractValuePaise: input.contractValuePaise ?? null,
    ownership: {
      createdBy: oid(req.auth.userId),
      customerId: customer._id
    },
    ...timestamps(now)
  };
  await collection('projects').insertOne(project);
  await audit(req, { action: 'project.create', entityType: 'project', entityId: project._id, projectId: project._id, customerId: customer._id });
  return publicProject(project);
}

export async function updateProject(req, projectId, input) {
  const project = await assertProjectAccess(req.auth, projectId, 'write');
  const update = { ...input, updatedAt: new Date() };
  delete update.id;
  delete update.customerId; // handled separately below

  if (input.customerId && String(input.customerId) !== String(project.customerId)) {
    if (![ROLE.ADMIN, ROLE.MANAGER].includes(req.auth.role)) {
      throw new AppError(403, 'FORBIDDEN', 'Only a manager can move a project to another customer.');
    }
    const customer = await collection('customers').findOne({ _id: input.customerId });
    if (!customer) throw AppError.notFound('Customer');
    for (const name of DEPENDENT_COLLECTIONS) {
      const count = await collection(name).countDocuments({ projectId: oid(projectId) });
      if (count > 0) {
        throw AppError.businessRule(
          'PROJECT_HAS_DEPENDENT_RECORDS',
          'This project already has linked records. Keep the same customer or create a new project.'
        );
      }
    }
    update.customerId = customer._id;
    update.ownership = { ...(project.ownership || {}), customerId: customer._id };
  }

  if (input.code && input.code !== project.code) {
    const clash = await collection('projects').findOne({ code: input.code, _id: { $ne: project._id } });
    if (clash) throw AppError.badRequest('This project code is already used.', [{ path: 'code', message: 'Duplicate', code: 'duplicate' }]);
  }

  const updated = await collection('projects').findOneAndUpdate(
    { _id: oid(projectId) },
    { $set: update },
    { returnDocument: 'after' }
  );
  await audit(req, { action: 'project.update', entityType: 'project', entityId: projectId, projectId, customerId: project.customerId });
  return publicProject(updated);
}

export async function archiveProject(req, projectId) {
  const project = await assertProjectAccess(req.auth, projectId, 'write');
  if (![ROLE.ADMIN, ROLE.MANAGER].includes(req.auth.role)) {
    throw new AppError(403, 'FORBIDDEN', 'Only a manager can archive a project.');
  }
  const updated = await collection('projects').findOneAndUpdate(
    { _id: project._id },
    { $set: { status: 'cancelled', archivedAt: new Date(), updatedAt: new Date() } },
    { returnDocument: 'after' }
  );
  await audit(req, { action: 'project.archive', entityType: 'project', entityId: projectId, projectId, customerId: project.customerId });
  return publicProject(updated);
}

// --- assignments -----------------------------------------------------------

export async function listAssignments(auth, projectId) {
  await assertProjectAccess(auth, projectId, 'read');
  const rows = await collection('projectAssignments').find({ projectId: oid(projectId), revokedAt: null }).toArray();
  return rows.map(publicAssignment);
}

export async function assignUser(req, projectId, { userId, role }) {
  const project = await assertProjectAccess(req.auth, projectId, 'write');
  if (![ROLE.ADMIN, ROLE.MANAGER].includes(req.auth.role)) {
    throw new AppError(403, 'FORBIDDEN', 'Only a manager can assign staff to a project.');
  }
  const user = await collection('users').findOne({ _id: userId });
  if (!user) throw AppError.badRequest('Choose an existing staff member.', [{ path: 'userId', message: 'User not found' }]);
  if (user.status !== 'active') throw AppError.badRequest('This staff account is inactive.', [{ path: 'userId', message: 'Inactive user' }]);

  const existing = await collection('projectAssignments').findOne({ projectId: oid(projectId), userId: oid(userId) });
  if (existing) {
    if (!existing.revokedAt) throw AppError.conflict('This person is already assigned to the project.');
    const restored = await collection('projectAssignments').findOneAndUpdate(
      { _id: existing._id },
      { $set: { revokedAt: null, revokedBy: null, role, assignedAt: new Date(), assignedBy: oid(req.auth.userId) } },
      { returnDocument: 'after' }
    );
    await audit(req, { action: 'project.assign.restore', entityType: 'projectAssignment', entityId: existing._id, projectId, customerId: project.customerId });
    return publicAssignment(restored);
  }

  const now = new Date();
  const row = {
    _id: new ObjectId(),
    projectId: oid(projectId),
    userId: oid(userId),
    userName: user.name,
    role,
    assignedAt: now,
    assignedBy: oid(req.auth.userId),
    revokedAt: null,
    revokedBy: null,
    ...timestamps(now)
  };
  await collection('projectAssignments').insertOne(row);
  await audit(req, { action: 'project.assign', entityType: 'projectAssignment', entityId: row._id, projectId, customerId: project.customerId, meta: { userId: String(userId), role } });
  return publicAssignment(row);
}

export async function unassignUser(req, projectId, assignmentId) {
  const project = await assertProjectAccess(req.auth, projectId, 'write');
  if (![ROLE.ADMIN, ROLE.MANAGER].includes(req.auth.role)) {
    throw new AppError(403, 'FORBIDDEN', 'Only a manager can change project assignments.');
  }
  const row = await collection('projectAssignments').findOne({ _id: oid(assignmentId), projectId: oid(projectId) });
  if (!row) throw AppError.notFound('Assignment');
  const updated = await collection('projectAssignments').findOneAndUpdate(
    { _id: row._id },
    { $set: { revokedAt: new Date(), revokedBy: oid(req.auth.userId) } },
    { returnDocument: 'after' }
  );
  await audit(req, { action: 'project.unassign', entityType: 'projectAssignment', entityId: row._id, projectId, customerId: project.customerId });
  return publicAssignment(updated);
}

// --- stages ----------------------------------------------------------------

export async function listStages(auth, projectId) {
  await assertProjectAccess(auth, projectId, 'read');
  const rows = await collection('projectStages').find({ projectId: oid(projectId) }).sort({ order: 1 }).toArray();
  return rows.map(publicStage);
}

export async function createStage(req, projectId, input) {
  const project = await assertProjectAccess(req.auth, projectId, 'write');
  const last = await collection('projectStages').find({ projectId: oid(projectId) }).sort({ order: -1 }).limit(1).toArray();
  const now = new Date();
  const stage = {
    _id: new ObjectId(),
    projectId: oid(projectId),
    name: input.name,
    order: input.order ?? (last[0]?.order ?? 0) + 1,
    status: input.status || 'not_started',
    progress: input.progress ?? 0,
    assigneeUserId: input.assigneeUserId ? oid(input.assigneeUserId) : null,
    assigneeName: input.assigneeName || null,
    plannedStart: input.plannedStart || null,
    plannedEnd: input.plannedEnd || null,
    actualStart: null,
    actualEnd: null,
    notes: input.notes || '',
    ...timestamps(now)
  };
  if (stage.status === 'completed' && stage.progress !== 100) stage.progress = 100;
  await collection('projectStages').insertOne(stage);
  await audit(req, { action: 'stage.create', entityType: 'projectStage', entityId: stage._id, projectId, customerId: project.customerId });
  return publicStage(stage);
}

export async function updateStage(req, projectId, stageId, input) {
  const project = await assertProjectAccess(req.auth, projectId, 'write');
  const stage = await collection('projectStages').findOne({ _id: oid(stageId), projectId: oid(projectId) });
  if (!stage) throw AppError.notFound('Stage');

  const update = { ...input, updatedAt: new Date() };
  delete update.id;
  if (update.assigneeUserId) update.assigneeUserId = oid(update.assigneeUserId);

  // Keep progress/status consistent.
  const nextStatus = update.status ?? stage.status;
  const nextProgress = update.progress ?? stage.progress;
  if (nextStatus === 'completed') update.progress = 100;
  if (nextStatus === 'not_started' && update.progress === undefined) update.progress = 0;
  if (nextProgress > 0 && nextStatus === 'not_started') {
    throw AppError.businessRule('STAGE_STATUS_CONFLICT', 'A stage with progress must have a started status.');
  }
  if (nextStatus === 'completed' && stage.status !== 'completed') update.actualEnd = update.actualEnd || new Date().toISOString().slice(0, 10);
  if (nextStatus === 'in_progress' && stage.status === 'not_started') update.actualStart = update.actualStart || new Date().toISOString().slice(0, 10);

  const updated = await collection('projectStages').findOneAndUpdate(
    { _id: stage._id },
    { $set: update },
    { returnDocument: 'after' }
  );
  await audit(req, { action: 'stage.update', entityType: 'projectStage', entityId: stageId, projectId, customerId: project.customerId });
  return publicStage(updated);
}

export async function deleteStage(req, projectId, stageId) {
  const project = await assertProjectAccess(req.auth, projectId, 'write');
  if (![ROLE.ADMIN, ROLE.MANAGER].includes(req.auth.role)) {
    throw new AppError(403, 'FORBIDDEN', 'Only a manager can delete a construction stage.');
  }
  const result = await collection('projectStages').deleteOne({ _id: oid(stageId), projectId: oid(projectId) });
  if (!result.deletedCount) throw AppError.notFound('Stage');
  await audit(req, { action: 'stage.delete', entityType: 'projectStage', entityId: stageId, projectId, customerId: project.customerId });
  return true;
}

export { publicAssignment };
