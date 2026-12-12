/**
 * Project/customer files.
 *
 * One record type serves both "the file attached to a project/customer" and
 * "the ERP document library" — the library is simply a filtered query
 * (`GET /api/v1/files`) over the same collection. That guarantees a file can
 * never be visible in one place and invisible (or unauthorized) in another.
 *
 * Every file row carries both `projectId` and `customerId` denormalised, so:
 *   - cross-customer leaks are impossible to construct (validated on write)
 *   - listing by customer needs no join
 */
import { oid } from '../lib/ids.js';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { collection, timestamps } from '../db/index.js';
import { AppError } from '../lib/errors.js';
import { escapeRegex } from '../schemas/common.js';
import { assertProjectAccess, assertProjectBelongsToCustomer } from './access.js';
import { audit } from './audit.js';
import { ALLOWED_TYPES, getStorage, makeStorageKey } from './storage.js';

export const FILE_CATEGORIES = Object.freeze([
  'house_image',
  'drawing',
  'structural_drawing',
  'quotation',
  'invoice',
  'receipt',
  'agreement',
  'site_photo',
  'report',
  'other'
]);

export const CATEGORY_MIME = {
  house_image: ['image/jpeg', 'image/png', 'image/webp'],
  site_photo: ['image/jpeg', 'image/png', 'image/webp'],
  drawing: ['image/jpeg', 'image/png', 'application/pdf'],
  structural_drawing: ['image/jpeg', 'image/png', 'application/pdf'],
  quotation: ['application/pdf'],
  invoice: ['application/pdf'],
  receipt: ['application/pdf', 'image/jpeg', 'image/png'],
  agreement: ['application/pdf'],
  report: ['application/pdf'],
  other: Object.keys(ALLOWED_TYPES)
};

export const MAX_FILES_PER_REQUEST = 10;

/** Public projection: no storage keys, no internal paths. */
export const publicFile = file => ({
  id: String(file._id),
  projectId: file.projectId ? String(file.projectId) : null,
  customerId: file.customerId ? String(file.customerId) : null,
  category: file.category,
  title: file.title,
  description: file.description || '',
  originalName: file.originalName,
  mimeType: file.mimeType,
  size: file.size,
  version: file.version,
  previousVersionId: file.previousVersionId ? String(file.previousVersionId) : null,
  status: file.status,
  tags: file.tags || [],
  uploadedBy: file.uploadedBy ? String(file.uploadedBy) : null,
  uploadedAt: file.uploadedAt,
  downloadUrl: `/api/v1/files/${file._id}/download`,
  createdAt: file.createdAt,
  updatedAt: file.updatedAt
});

async function nextVersion(projectId, category, title) {
  const latest = await collection('projectFiles')
    .find({ projectId, category, title })
    .sort({ version: -1 })
    .limit(1)
    .toArray();
  if (!latest.length) return { version: 1, previousVersionId: null };
  return { version: (latest[0].version || 1) + 1, previousVersionId: latest[0]._id };
}

/**
 * Stores validated buffers and inserts metadata rows.
 * @param {object} req authenticated request (for audit)
 * @param {{projectId: string, customerId?: string|null, category: string, title: string, description?: string, tags?: string[], drawingId?: string|null}} meta
 * @param {Array<{originalName: string, mimeType: string, size: number, buffer: Buffer}>} files
 */
export async function createFiles(req, meta, files) {
  const { auth } = req;
  if (!files.length) throw AppError.badRequest('No files supplied.');
  if (files.length > MAX_FILES_PER_REQUEST) throw AppError.badRequest(`At most ${MAX_FILES_PER_REQUEST} files per request.`);

  const project = await assertProjectAccess(auth, meta.projectId, 'write');
  const customerId = meta.customerId ? meta.customerId : project.customerId;
  await assertProjectBelongsToCustomer(project._id, customerId);

  if (!FILE_CATEGORIES.includes(meta.category)) {
    throw AppError.badRequest('Unknown file category.', [{ path: 'category', message: 'Not a known category' }]);
  }

  const allowed = CATEGORY_MIME[meta.category] || Object.keys(ALLOWED_TYPES);
  const storage = getStorage();
  const now = new Date();
  const inserted = [];

  for (const file of files) {
    if (!allowed.includes(file.mimeType)) {
      throw AppError.unsupportedMedia(`This category only accepts: ${allowed.map(type => type.split('/')[1]).join(', ')}.`);
    }
    // Versioning applies when the caller reuses a title within the same category.
    const versionInfo =
      meta.category === 'drawing' || meta.category === 'quotation'
        ? await nextVersion(project._id, meta.category, meta.title)
        : { version: 1, previousVersionId: null };

    const key = makeStorageKey(`projects/${String(project._id)}/${meta.category}`, file.mimeType);
    await storage.put(key, file.buffer, file.mimeType);

    const doc = {
      _id: new ObjectId(),
      projectId: project._id,
      customerId: oid(customerId),
      category: meta.category,
      title: meta.title,
      description: meta.description || '',
      originalName: file.originalName,
      mimeType: file.mimeType,
      size: file.size,
      storageKey: key,
      storageDriver: req.app.locals.config.env.STORAGE_DRIVER,
      checksum: null,
      version: versionInfo.version,
      previousVersionId: versionInfo.previousVersionId,
      relatedDrawingId: meta.drawingId ? oid(meta.drawingId) : null,
      status: 'active',
      tags: Array.isArray(meta.tags) ? meta.tags.slice(0, 10) : [],
      uploadedBy: oid(auth.userId),
      uploadedAt: now,
      ...timestamps(now)
    };
    await collection('projectFiles').insertOne(doc);
    inserted.push(doc);
  }

  await audit(req, {
    action: 'file.upload',
    entityType: 'projectFile',
    entityId: inserted.map(doc => doc._id).join(','),
    projectId: project._id,
    customerId,
    meta: { category: meta.category, count: inserted.length }
  });

  return inserted.map(publicFile);
}

export async function listFiles(auth, { projectId, customerId, category, search, page = 1, limit = 20, sort = { createdAt: -1 } }) {
  const filter = { status: 'active' };
  if (category) filter.category = category;
  if (search) filter.title = { $regex: escapeRegex(search), $options: 'i' };

  if (projectId) {
    await assertProjectAccess(auth, projectId, 'read');
    filter.projectId = oid(projectId);
  } else if (customerId) {
    // Caller must be able to see at least one project of the customer.
    const { assertCustomerReadable } = await import('./access.js');
    const customer = await assertCustomerReadable(auth, customerId);
    filter.customerId = customer._id;
  } else {
    const { readableProjectFilter } = await import('./access.js');
    // `readable` is null for roles that see every project; otherwise it is an
    // explicit, possibly empty, allow-list (an empty list must return nothing).
    const readable = await readableProjectFilter(auth);
    if (readable) filter.projectId = { $in: readable };
  }

  const [rows, total] = await Promise.all([
    collection('projectFiles').find(filter).sort(sort).skip((page - 1) * limit).limit(limit).toArray(),
    collection('projectFiles').countDocuments(filter)
  ]);
  return { rows: rows.map(publicFile), total };
}

export async function getFile(auth, fileId) {
  const file = await collection('projectFiles').findOne({ _id: fileId, status: 'active' });
  if (!file) throw AppError.notFound('File');
  await assertProjectAccess(auth, file.projectId, 'read');
  return file;
}

export async function updateFileMetadata(req, fileId, patch) {
  const file = await getFile(req.auth, fileId);
  await assertProjectAccess(req.auth, file.projectId, 'write');
  const update = { updatedAt: new Date() };
  if (patch.title !== undefined) update.title = patch.title;
  if (patch.description !== undefined) update.description = patch.description;
  if (patch.tags !== undefined) update.tags = patch.tags.slice(0, 10);
  const updated = await collection('projectFiles').findOneAndUpdate(
    { _id: oid(fileId) },
    { $set: update },
    { returnDocument: 'after' }
  );
  await audit(req, { action: 'file.update', entityType: 'projectFile', entityId: fileId, projectId: file.projectId, customerId: file.customerId });
  return publicFile(updated);
}

/** Soft delete (status=archived) keeps the audit trail; the blob is removed. */
export async function deleteFile(req, fileId) {
  const file = await getFile(req.auth, fileId);
  await assertProjectAccess(req.auth, file.projectId, 'write');
  const now = new Date();
  await collection('projectFiles').findOneAndUpdate(
    { _id: oid(fileId) },
    { $set: { status: 'archived', archivedAt: now, archivedBy: oid(req.auth.userId), updatedAt: now } },
    { returnDocument: 'after' }
  );
  await getStorage().delete(file.storageKey).catch(() => {});
  await audit(req, {
    action: 'file.archive',
    entityType: 'projectFile',
    entityId: fileId,
    projectId: file.projectId,
    customerId: file.customerId
  });
  return true;
}

/**
 * Streams an authorized download. Supports HTTP Range for PDFs/images.
 * Returns metadata the route needs for headers.
 */
export async function prepareDownload(auth, fileId, { range } = {}) {
  const file = await getFile(auth, fileId);
  const storage = getStorage();
  let start = 0;
  let end;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      start = match[1] ? Number(match[1]) : 0;
      end = match[2] ? Number(match[2]) : undefined;
    }
  }
  if (end !== undefined && end < start) {
    throw AppError.badRequest('Invalid byte range.', [{ path: 'Range', message: 'end before start' }]);
  }
  const object = await storage.stream(file.storageKey, { start, end });
  // Treat any well-formed Range header as a partial response so Content-Length
  // always matches the bytes actually streamed.
  const partial = Boolean(range) && /^bytes=\d*-\d*$/.test(String(range));
  const total = object.totalSize ?? object.size;
  const responseLength = partial ? (end !== undefined ? end - start + 1 : total - start) : total;
  return { file, object, partial, start, end, total, responseLength };
}

export { ALLOWED_TYPES };
