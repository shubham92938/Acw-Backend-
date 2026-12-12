/**
 * Authentication + authorization middleware.
 *
 * - `authenticate` verifies the Bearer access token AND re-reads the user, so
 *   deactivated accounts lose access immediately (not at token expiry).
 * - `requireCapability` is coarse-grained role checking.
 * - Resource scoping (which project/customer) is enforced in services/access.js.
 */
import { AppError } from '../lib/errors.js';
import { CAPABILITY, hasCapability } from '../lib/roles.js';
import { verifyAccessToken } from '../lib/tokens.js';
import { findUserById } from '../services/authService.js';

const bearer = header => {
  if (typeof header !== 'string') return null;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : null;
};

export function authenticate(config, log) {
  return async (req, _res, next) => {
    try {
      const token = bearer(req.headers.authorization);
      if (!token) throw AppError.unauthorized();
      const payload = verifyAccessToken(token, config);
      const user = await findUserById(payload.sub);
      if (!user) throw new AppError(401, 'INVALID_TOKEN', 'This account is no longer available.');
      if (user.status !== 'active') throw new AppError(403, 'ACCOUNT_INACTIVE', 'This account has been deactivated.');
      if ((user.tokenVersion || 0) !== (payload.tv || 0)) {
        throw new AppError(401, 'TOKEN_REVOKED', 'Sessions were reset. Please sign in again.');
      }
      req.auth = {
        userId: String(user._id),
        user,
        role: user.role,
        capabilities: user.role === 'admin' ? ['*'] : undefined
      };
      next();
    } catch (error) {
      if (error instanceof AppError && error.status === 401) {
        log?.info?.({ code: error.code, path: req.originalUrl }, 'unauthenticated request');
      }
      next(error);
    }
  };
}

export const requireCapability = (...capabilities) => (req, _res, next) => {
  if (!req.auth) return next(AppError.unauthorized());
  const allowed =
    req.auth.role === 'admin' || capabilities.some(capability => hasCapability(req.auth.role, capability));
  if (!allowed) {
    return next(new AppError(403, 'FORBIDDEN', 'Your role does not permit this action.'));
  }
  next();
};

export const requireRole = (...roles) => (req, _res, next) => {
  if (!req.auth) return next(AppError.unauthorized());
  if (!roles.includes(req.auth.role)) return next(new AppError(403, 'FORBIDDEN', 'Your role does not permit this action.'));
  next();
};

export { CAPABILITY };
