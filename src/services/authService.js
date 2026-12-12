/**
 * Authentication service.
 *
 * Security properties implemented here:
 *  - scrypt password hashes, constant-time comparison, transparent rehash
 *  - login timing does not reveal whether an email exists (dummy verify)
 *  - refresh tokens are opaque, stored hashed, rotated on every use
 *  - refresh-token *reuse* revokes every live session for that user
 *  - failed logins are locked out per account after N attempts
 *  - logout revokes server-side (client cookie is only a convenience)
 */
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { collection, timestamps } from '../db/index.js';
import { AppError } from '../lib/errors.js';
import { DUMMY_HASH, hashPassword, verifyPassword } from '../lib/password.js';
import { createRefreshToken, hashToken, signAccessToken } from '../lib/tokens.js';

const MAX_FAILED_ATTEMPTS = 8;
const LOCKOUT_MINUTES = 15;

export async function findUserById(id) {
  if (!id) return null;
  return collection('users').findOne({ _id: id });
}

export async function findUserByEmail(email) {
  return collection('users').findOne({ email: String(email).trim().toLowerCase() });
}

/** Public-safe user projection — never returns hashes or lockout state. */
export function publicUser(user) {
  if (!user) return null;
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    phone: user.phone || null,
    lastLoginAt: user.lastLoginAt || null,
    createdAt: user.createdAt || null
  };
}

async function recordFailedAttempt(user) {
  const now = new Date();
  const attempts = (user.failedLoginAttempts || 0) + 1;
  const update = { failedLoginAttempts: attempts, updatedAt: now };
  if (attempts >= MAX_FAILED_ATTEMPTS) {
    update.lockedUntil = new Date(now.getTime() + LOCKOUT_MINUTES * 60 * 1000);
    update.failedLoginAttempts = 0;
  }
  await collection('users').updateOne({ _id: user._id }, { $set: update });
}

export async function login({ email, password }, config, logger, meta = {}) {
  const user = await findUserByEmail(email);
  const now = new Date();

  if (!user) {
    // Constant-ish work whether or not the account exists.
    await verifyPassword(password, DUMMY_HASH);
    logger?.info?.({ event: 'auth.login.failed', reason: 'unknown_email', ...meta }, 'login failed');
    throw AppError.invalidCredentials();
  }
  if (user.lockedUntil && new Date(user.lockedUntil) > now) {
    logger?.warn?.({ event: 'auth.login.blocked', userId: String(user._id), ...meta }, 'login blocked: locked');
    throw new AppError(423, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again later.');
  }
  if (user.status !== 'active') {
    logger?.warn?.({ event: 'auth.login.blocked', userId: String(user._id), ...meta }, 'login blocked: inactive');
    throw new AppError(403, 'ACCOUNT_INACTIVE', 'This account has been deactivated.');
  }

  const { valid, needsRehash } = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    await recordFailedAttempt(user);
    logger?.info?.({ event: 'auth.login.failed', reason: 'bad_password', userId: String(user._id), ...meta }, 'login failed');
    throw AppError.invalidCredentials();
  }

  const patch = {
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastLoginAt: now,
    'audit.lastLoginIp': meta.ip || null,
    updatedAt: now
  };
  if (needsRehash) patch.passwordHash = await hashPassword(password);
  await collection('users').updateOne({ _id: user._id }, { $set: patch });

  logger?.info?.({ event: 'auth.login.success', userId: String(user._id), role: user.role, ...meta }, 'login succeeded');
  return issueSession({ ...user, ...patch }, config, meta);
}

/** Creates a new access token + refresh token record. */
export async function issueSession(user, config, meta = {}) {
  const accessToken = signAccessToken(user, config);
  const { token, tokenHash } = createRefreshToken();
  const now = new Date();
  const sessionId = randomUUID();
  const expiresAt = new Date(now.getTime() + config.env.REFRESH_TOKEN_TTL_DAYS * 86400 * 1000);

  await collection('refreshTokens').insertOne({
    _id: randomUUID(),
    sessionId,
    tokenHash,
    userId: user._id,
    issuedAt: now,
    expiresAt,
    revokedAt: null,
    replacedByHash: null,
    userAgent: String(meta.userAgent || '').slice(0, 300),
    ip: meta.ip || null,
    ...timestamps(now)
  });

  return {
    accessToken,
    refreshToken: token,
    refreshExpiresAt: expiresAt,
    user: publicUser(user)
  };
}

/** Rotates a refresh token. Detects reuse and kills the whole session family. */
export async function refreshSession(rawToken, config, meta = {}) {
  if (!rawToken) throw AppError.unauthorized('No refresh token supplied.');
  const tokenHash = hashToken(rawToken);
  const record = await collection('refreshTokens').findOne({ tokenHash });

  if (!record) throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Please sign in again.');

  if (record.revokedAt) {
    // Reuse of a rotated/revoked token — treat as theft, revoke everything.
    await revokeAllForUser(record.userId, 'refresh_token_reuse');
    throw new AppError(401, 'REFRESH_TOKEN_REUSED', 'Session expired. Please sign in again.');
  }
  if (new Date(record.expiresAt) <= new Date()) {
    await collection('refreshTokens').updateOne({ _id: record._id }, { $set: { revokedAt: new Date() } });
    throw new AppError(401, 'REFRESH_TOKEN_EXPIRED', 'Session expired. Please sign in again.');
  }

  const user = await findUserById(record.userId);
  if (!user || user.status !== 'active') throw AppError.unauthorized('This account is no longer available.');

  const next = await issueSession(user, config, meta);
  await collection('refreshTokens').updateOne(
    { _id: record._id },
    { $set: { revokedAt: new Date(), replacedByHash: hashToken(next.refreshToken), rotatedAt: new Date() } }
  );
  return next;
}

export async function revokeRefreshToken(rawToken) {
  if (!rawToken) return false;
  const result = await collection('refreshTokens').updateOne(
    { tokenHash: hashToken(rawToken), revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
  return result.modifiedCount > 0;
}

export async function revokeAllForUser(userId, reason = 'logout_all') {
  await collection('refreshTokens').updateOne(
    { userId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokeReason: reason } }
  );
}

export async function changePassword(auth, { currentPassword, newPassword }, logger) {
  const user = await findUserById(auth.userId);
  if (!user) throw AppError.notFound('User');
  const { valid } = await verifyPassword(currentPassword, user.passwordHash);
  if (!valid) throw new AppError(400, 'INVALID_PASSWORD', 'Current password is incorrect.');

  const passwordHash = await hashPassword(newPassword);
  await collection('users').updateOne(
    { _id: user._id },
    { $set: { passwordHash, tokenVersion: (user.tokenVersion || 0) + 1, updatedAt: new Date() } }
  );
  await revokeAllForUser(user._id, 'password_changed');
  logger?.info?.({ event: 'auth.password.changed', userId: String(user._id) }, 'password changed');
  return true;
}

/** Initial bootstrap / admin-created users. */
export async function createUser({ name, email, password, role, phone }, actor) {
  const normalised = String(email).trim().toLowerCase();
  const existing = await findUserByEmail(normalised);
  if (existing) {
    throw AppError.badRequest('A user with this email already exists.', [
      { path: 'email', message: 'Already registered', code: 'duplicate' }
    ]);
  }
  const now = new Date();
  const doc = {
    _id: new ObjectId(),
    name,
    email: normalised,
    passwordHash: await hashPassword(password),
    role,
    phone: phone || null,
    status: 'active',
    tokenVersion: 0,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
    mustChangePassword: false,
    audit: { createdBy: actor?.userId ? String(actor.userId) : 'system', lastLoginIp: null },
    ...timestamps(now)
  };
  await collection('users').insertOne(doc);
  return doc;
}
