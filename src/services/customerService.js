import { oid } from '../lib/ids.js';
import { ObjectId } from 'mongodb';
import { collection, timestamps } from '../db/index.js';
import { AppError } from '../lib/errors.js';
import { escapeRegex } from '../schemas/common.js';
import { audit } from './audit.js';
import { readableProjectFilter } from './access.js';

export const CUSTOMER_STATUSES = ['prospect', 'active', 'inactive', 'closed'];
export const CUSTOMER_SOURCES = ['website', 'referral', 'walk_in', 'call', 'whatsapp', 'other'];

export const publicCustomer = customer => ({
  id: String(customer._id),
  name: customer.name,
  phone: customer.phone || null,
  alternatePhone: customer.alternatePhone || null,
  email: customer.email || null,
  city: customer.city || null,
  address: customer.address || null,
  status: customer.status,
  source: customer.source || 'other',
  notes: customer.notes || '',
  enquiryId: customer.enquiryId ? String(customer.enquiryId) : null,
  createdBy: customer.createdBy ? String(customer.createdBy) : null,
  createdAt: customer.createdAt,
  updatedAt: customer.updatedAt
});

export async function listCustomers(auth, { page, limit, status, search, city, sort }) {
  const filter = {};
  if (status) filter.status = status;
  if (city) filter.city = city;
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: pattern }, { phone: pattern }, { email: pattern }, { city: pattern }];
  }

  // Non-privileged users only see customers that have at least one project
  // they can access.
  const readable = await readableProjectFilter(auth);
  if (readable) {
    const projectRows = await collection('projects')
      .find({ _id: { $in: readable } })
      .project({ customerId: 1 })
      .limit(5000)
      .toArray();
    const customerIds = [...new Set(projectRows.map(row => String(row.customerId)))].map(id => new ObjectId(id));
    filter._id = { $in: customerIds };
  }

  const [rows, total] = await Promise.all([
    collection('customers').find(filter).sort(sort).skip((page - 1) * limit).limit(limit).toArray(),
    collection('customers').countDocuments(filter)
  ]);

  // Project counts in one round-trip rather than N queries.
  const ids = rows.map(row => row._id);
  const projects = ids.length
    ? await collection('projects').find({ customerId: { $in: ids } }).project({ customerId: 1, status: 1 }).toArray()
    : [];
  const counts = new Map();
  for (const project of projects) {
    const key = String(project.customerId);
    const entry = counts.get(key) || { total: 0, active: 0 };
    entry.total += 1;
    if (['in_progress', 'approved', 'planning', 'design'].includes(project.status)) entry.active += 1;
    counts.set(key, entry);
  }

  return {
    rows: rows.map(customer => ({ ...publicCustomer(customer), projectCounts: counts.get(String(customer._id)) || { total: 0, active: 0 } })),
    total
  };
}

export async function getCustomer(auth, customerId) {
  const customer = await collection('customers').findOne({ _id: customerId });
  if (!customer) throw AppError.notFound('Customer');

  const readable = await readableProjectFilter(auth);
  const projectFilter = { customerId: customer._id };
  if (readable) projectFilter._id = { $in: readable };
  const projects = await collection('projects').find(projectFilter).sort({ createdAt: -1 }).toArray();
  if (readable && projects.length === 0) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have access to this customer.');
  }
  return { customer: publicCustomer(customer), projects: projects.map(project => ({
    id: String(project._id),
    name: project.name,
    code: project.code || null,
    status: project.status,
    type: project.type,
    location: project.location || null,
    startDate: project.startDate || null,
    targetCompletionDate: project.targetCompletionDate || null
  })) };
}

export async function createCustomer(req, input) {
  const now = new Date();
  const customer = {
    _id: new ObjectId(),
    name: input.name,
    phone: input.phone,
    alternatePhone: input.alternatePhone || null,
    email: input.email || null,
    city: input.city || null,
    address: input.address || null,
    status: input.status || 'prospect',
    source: input.source || 'other',
    notes: input.notes || '',
    enquiryId: input.enquiryId ? oid(input.enquiryId) : null,
    createdBy: oid(req.auth.userId),
    updatedBy: oid(req.auth.userId),
    ...timestamps(now)
  };

  if (customer.enquiryId) {
    const enquiry = await collection('enquiries').findOne({ _id: customer.enquiryId });
    if (!enquiry) throw AppError.notFound('Enquiry');
  }
  if (customer.email) {
    const clash = await collection('customers').findOne({ email: customer.email });
    if (clash) {
      throw AppError.badRequest('A customer with this email already exists.', [
        { path: 'email', message: 'Already registered', code: 'duplicate' }
      ]);
    }
  }

  await collection('customers').insertOne(customer);
  await audit(req, { action: 'customer.create', entityType: 'customer', entityId: customer._id, customerId: customer._id });
  return publicCustomer(customer);
}

export async function updateCustomer(req, customerId, input) {
  const existing = await collection('customers').findOne({ _id: customerId });
  if (!existing) throw AppError.notFound('Customer');
  if (input.email) {
    const clash = await collection('customers').findOne({ email: input.email, _id: { $ne: customerId } });
    if (clash) {
      throw AppError.badRequest('A customer with this email already exists.', [
        { path: 'email', message: 'Already registered', code: 'duplicate' }
      ]);
    }
  }
  const update = { ...input, updatedBy: oid(req.auth.userId), updatedAt: new Date() };
  delete update.id;
  const updated = await collection('customers').findOneAndUpdate(
    { _id: oid(customerId) },
    { $set: update },
    { returnDocument: 'after' }
  );
  await audit(req, { action: 'customer.update', entityType: 'customer', entityId: customerId, customerId });
  return publicCustomer(updated);
}

/** Customer deletion is blocked while projects exist (no orphaned records). */
export async function deleteCustomer(req, customerId) {
  const projects = await collection('projects').countDocuments({ customerId: oid(customerId) });
  if (projects > 0) {
    throw AppError.businessRule('CUSTOMER_HAS_PROJECTS', 'Archive or reassign this customer\'s projects before deleting the customer.');
  }
  const result = await collection('customers').deleteOne({ _id: oid(customerId) });
  if (!result.deletedCount) throw AppError.notFound('Customer');
  await audit(req, { action: 'customer.delete', entityType: 'customer', entityId: customerId, customerId });
  return true;
}
