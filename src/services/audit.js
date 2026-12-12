import { randomUUID } from 'node:crypto';
import { collection } from '../db/index.js';

/**
 * Append-only audit trail. Deliberately stores no request bodies or file
 * contents — only who did what, to which record, and when.
 */
export async function audit(req, { action, entityType, entityId, projectId = null, customerId = null, meta = {} }) {
  try {
    await collection('auditLogs').insertOne({
      _id: randomUUID(),
      at: new Date(),
      actorId: req?.auth?.userId || null,
      actorRole: req?.auth?.role || null,
      action,
      entityType,
      entityId: entityId ? String(entityId) : null,
      projectId: projectId || null,
      customerId: customerId || null,
      ip: req?.ip || null,
      requestId: req?.id || null,
      meta
    });
  } catch (error) {
    // Auditing must never break the request path.
    req?.log?.warn?.({ err: error }, 'audit write failed');
  }
}

export async function listAudit({ page = 1, limit = 50, entityType, entityId, actorId } = {}) {
  const filter = {};
  if (entityType) filter.entityType = entityType;
  if (entityId) filter.entityId = String(entityId);
  if (actorId) filter.actorId = actorId;
  const [rows, total] = await Promise.all([
    collection('auditLogs').find(filter).sort({ at: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
    collection('auditLogs').countDocuments(filter)
  ]);
  return { rows, total };
}
