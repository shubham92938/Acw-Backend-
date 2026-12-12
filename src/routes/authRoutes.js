import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { AppError } from '../lib/errors.js';
import { ROLES, ROLE_LABELS, capabilitiesFor } from '../lib/roles.js';
import { asyncHandler, ok } from '../middleware/respond.js';
import { authenticate, requireCapability } from '../middleware/auth.js';
import { CAPABILITY } from '../lib/roles.js';
import { validateBody, validateQuery } from '../lib/validation.js';
import { changePasswordSchema, createUserSchema, listUsersQuery, loginSchema, resetPasswordSchema, updateUserSchema } from '../schemas/auth.js';
import {
  changePassword,
  createUser,
  issueSession,
  login,
  publicUser,
  refreshSession,
  revokeAllForUser,
  revokeRefreshToken,
  findUserById
} from '../services/authService.js';
import { collection } from '../db/index.js';
import { authCookieName, clearRefreshCookie, setRefreshCookie } from '../lib/cookies.js';
import { audit } from '../services/audit.js';
import { validateParams } from '../lib/validation.js';
import { z } from 'zod';
import { objectIdString, pagination } from '../schemas/common.js';
import { escapeRegex } from '../schemas/common.js';

export function createAuthRouter(config, logger) {
  const router = Router();

  const loginLimiter = rateLimit({
    windowMs: config.env.RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
    limit: config.env.AUTH_RATE_LIMIT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many sign-in attempts. Please wait and try again.' } },
    // Count only failures so legitimate logins are never locked out.
    skipSuccessfulRequests: true
  });

  const refreshLimiter = rateLimit({
    windowMs: config.env.RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-7',
    legacyHeaders: false
  });

  router.post(
    '/login',
    loginLimiter,
    validateBody(loginSchema),
    asyncHandler(async (req, res) => {
      const result = await login(req.valid.body, config, logger, { ip: req.ip, userAgent: req.headers['user-agent'] });
      setRefreshCookie(res, config, result.refreshToken, result.refreshExpiresAt);
      return ok(res, {
        accessToken: result.accessToken,
        expiresIn: 900,
        tokenType: 'Bearer',
        user: result.user
      });
    })
  );

  router.post(
    '/refresh',
    refreshLimiter,
    asyncHandler(async (req, res) => {
      const raw = req.cookies?.[authCookieName(config)];
      const result = await refreshSession(raw, config, { ip: req.ip, userAgent: req.headers['user-agent'] });
      setRefreshCookie(res, config, result.refreshToken, result.refreshExpiresAt);
      return ok(res, { accessToken: result.accessToken, tokenType: 'Bearer', user: result.user });
    })
  );

  router.post(
    '/logout',
    asyncHandler(async (req, res) => {
      const raw = req.cookies?.[authCookieName(config)];
      await revokeRefreshToken(raw);
      clearRefreshCookie(res, config);
      return ok(res, { loggedOut: true });
    })
  );

  router.get(
    '/me',
    authenticate(config, logger),
    asyncHandler(async (req, res) =>
      ok(res, {
        user: publicUser(req.auth.user),
        capabilities: capabilitiesFor(req.auth.role),
        roles: ROLES.map(value => ({ value, label: ROLE_LABELS[value] }))
      })
    )
  );

  router.post(
    '/change-password',
    authenticate(config, logger),
    validateBody(changePasswordSchema),
    asyncHandler(async (req, res) => {
      await changePassword(req.auth, req.valid.body, logger);
      clearRefreshCookie(res, config);
      return ok(res, { changed: true, message: 'Password changed. Sign in again on every device.' });
    })
  );

  // ---- user administration (admin only) ----------------------------------
  const adminOnly = [authenticate(config, logger), requireCapability(CAPABILITY.USER_MANAGE)];

  router.get(
    '/users',
    ...adminOnly,
    validateQuery(listUsersQuery),
    asyncHandler(async (req, res) => {
      const { page, limit, role, status, search } = req.valid.query;
      const filter = {};
      if (role) filter.role = role;
      if (status) filter.status = status;
      if (search) filter.$or = [{ name: new RegExp(escapeRegex(search), 'i') }, { email: new RegExp(escapeRegex(search), 'i') }];
      const [rows, total] = await Promise.all([
        collection('users').find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
        collection('users').countDocuments(filter)
      ]);
      return ok(res, rows.map(publicUser), { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) });
    })
  );

  router.post(
    '/users',
    ...adminOnly,
    validateBody(createUserSchema),
    asyncHandler(async (req, res) => {
      const user = await createUser(req.valid.body, req.auth);
      await audit(req, { action: 'user.create', entityType: 'user', entityId: user._id, meta: { role: user.role } });
      res.status(201).json({ data: publicUser(user) });
    })
  );

  router.patch(
    '/users/:id',
    ...adminOnly,
    validateParams(z.object({ id: objectIdString })),
    validateBody(updateUserSchema),
    asyncHandler(async (req, res) => {
      if (req.valid.params.id === req.auth.userId && req.valid.body.status === 'inactive') {
        throw AppError.businessRule('SELF_DEACTIVATION', 'You cannot deactivate your own account.');
      }
      const updated = await collection('users').findOneAndUpdate(
        { _id: req.valid.params.id },
        { $set: { ...req.valid.body, updatedAt: new Date() } },
        { returnDocument: 'after' }
      );
      if (!updated) throw AppError.notFound('User');
      if (req.valid.body.status === 'inactive') await revokeAllForUser(updated._id, 'deactivated');
      await audit(req, { action: 'user.update', entityType: 'user', entityId: updated._id });
      return ok(res, publicUser(updated));
    })
  );

  router.post(
    '/users/:id/reset-password',
    ...adminOnly,
    validateParams(z.object({ id: objectIdString })),
    validateBody(resetPasswordSchema),
    asyncHandler(async (req, res) => {
      const user = await findUserById(req.valid.params.id);
      if (!user) throw AppError.notFound('User');
      const { hashPassword } = await import('../lib/password.js');
      await collection('users').updateOne(
        { _id: user._id },
        {
          $set: {
            passwordHash: await hashPassword(req.valid.body.newPassword),
            tokenVersion: (user.tokenVersion || 0) + 1,
            mustChangePassword: true,
            updatedAt: new Date()
          }
        }
      );
      await revokeAllForUser(user._id, 'admin_reset');
      await audit(req, { action: 'user.reset_password', entityType: 'user', entityId: user._id });
      return ok(res, { reset: true });
    })
  );

  return router;
}
