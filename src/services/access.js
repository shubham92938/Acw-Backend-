/**
 * Resource-level authorization — the security heart of the API.
 *
 * The frontend prototype filters lists in the browser; that is *not* access
 * control. Every project-scoped read/write in this backend calls into this
 * module. Rules (see docs/DECISIONS.md for sign-off items):
 *
 *   admin      -> every project
 *   manager    -> every project (the firm is small; projects are shared)
 *   accountant -> read-only on every project's commercial data
 *   engineer   -> projects where they are an assignee (any assignment role)
 *   supervisor -> projects where they are an assignee
 *   sales      -> read-only on projects whose customer they own/created
 *
 * Writes for engineer/supervisor/sales require an assignment row, validated by
 * `assertProjectAccess(..., 'write')`.
 */
import { collection } from '../db/index.js';
import { AppError } from '../lib/errors.js';
import { ROLE } from '../lib/roles.js';

const FULL_READ = [ROLE.ADMIN, ROLE.MANAGER, ROLE.ACCOUNTANT];

/** Which project ids may the viewer read? `null` means "no restriction". */
export async function readableProjectFilter(auth) {
  if (!auth) throw AppError.unauthorized();
  if (FULL_READ.includes(auth.role)) return null;
  const rows = await collection('projectAssignments')
    .find({ userId: auth.userId, revokedAt: null })
    .project({ projectId: 1 })
    .limit(5000)
    .toArray();
  const assigned = rows.map(row => row.projectId);
  if (auth.role === ROLE.SALES) {
    const owned = await collection('projects')
      .find({ 'ownership.createdBy': auth.userId })
      .project({ _id: 1 })
      .limit(5000)
      .toArray();
    return [...new Set([...assigned, ...owned.map(row => row._id)])];
  }
  return assigned;
}

async function assignmentFor(projectId, userId) {
  return collection('projectAssignments').findOne({ projectId, userId, revokedAt: null });
}

/**
 * Central guard. `mode` is 'read' or 'write'.
 * Throws 404 when the project does not exist, 403 when access is denied.
 * @returns {Promise<object>} the project document
 */
export async function assertProjectAccess(auth, projectId, mode = 'read') {
  if (!auth) throw AppError.unauthorized();
  if (!projectId) throw AppError.badRequest('A project is required.', [{ path: 'projectId', message: 'Required' }]);
  const project = await collection('projects').findOne({ _id: projectId });
  if (!project) throw AppError.notFound('Project');

  if (mode === 'read') {
    if (FULL_READ.includes(auth.role)) return project;
    const assignment = await assignmentFor(projectId, auth.userId);
    if (assignment) return project;
    if (auth.role === ROLE.SALES && String(project.ownership?.createdBy) === String(auth.userId)) return project;
    throw new AppError(403, 'FORBIDDEN', 'You are not assigned to this project.');
  }

  // write
  if ([ROLE.ADMIN, ROLE.MANAGER].includes(auth.role)) return project;
  const assignment = await assignmentFor(projectId, auth.userId);
  if (!assignment) throw new AppError(403, 'FORBIDDEN', 'You are not assigned to this project.');
  return project;
}

/** Ensures a customer exists and returns it (404 otherwise). */
export async function assertCustomerExists(customerId) {
  const customer = await collection('customers').findOne({ _id: customerId });
  if (!customer) throw AppError.notFound('Customer');
  return customer;
}

/**
 * Cross-entity consistency: a record that names both customerId and projectId
 * must reference a project that actually belongs to that customer.
 * Returns { project, customer } or throws a domain error.
 */
export async function assertProjectBelongsToCustomer(projectId, customerId, { required = true } = {}) {
  if (!projectId && !customerId) {
    if (required) throw AppError.badRequest('A project or customer is required.', [{ path: 'projectId', message: 'Required' }]);
    return { project: null, customer: null };
  }
  const project = projectId ? await collection('projects').findOne({ _id: projectId }) : null;
  if (projectId && !project) throw AppError.notFound('Project');
  const customer = customerId
    ? await collection('customers').findOne({ _id: customerId })
    : project
      ? await collection('customers').findOne({ _id: project.customerId })
      : null;
  if (customerId && !customer) throw AppError.notFound('Customer');
  if (project && customerId && String(project.customerId) !== String(customerId)) {
    throw AppError.businessRule(
      'CUSTOMER_PROJECT_MISMATCH',
      'The selected project belongs to a different customer.',
      [{ path: 'customerId', message: 'Does not match the project owner' }]
    );
  }
  return { project, customer };
}

/** Ensures the viewer may see a customer record (their projects included). */
export async function assertCustomerReadable(auth, customerId) {
  const customer = await collection('customers').findOne({ _id: customerId });
  if (!customer) throw AppError.notFound('Customer');
  if (FULL_READ.includes(auth.role)) return customer;
  const readable = await readableProjectFilter(auth);
  const project = await collection('projects').findOne({ customerId, _id: { $in: readable || [] } });
  if (!project) throw new AppError(403, 'FORBIDDEN', 'You do not have access to this customer.');
  return customer;
}

export const isPrivileged = role => [ROLE.ADMIN, ROLE.MANAGER].includes(role);
export const canReadAllProjects = role => FULL_READ.includes(role);
