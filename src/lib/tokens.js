/**
 * Access tokens (short-lived JWT, sent in the Authorization header) and refresh
 * tokens (opaque random strings, stored only as SHA-256 hashes).
 *
 * Refresh tokens rotate on every use; reuse of an old token revokes the whole
 * family (see services/authService.js).
 */
import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { AppError } from './errors.js';

export const ACCESS_TOKEN_AUDIENCE = 'acw-api';
export const ACCESS_TOKEN_ISSUER = 'acw-backend';

export function signAccessToken(user, config) {
  const { env } = config;
  return jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
      name: user.name,
      email: user.email,
      tv: user.tokenVersion || 0
    },
    env.JWT_ACCESS_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: env.ACCESS_TOKEN_TTL,
      issuer: ACCESS_TOKEN_ISSUER,
      audience: ACCESS_TOKEN_AUDIENCE
    }
  );
}

export function verifyAccessToken(token, config) {
  try {
    return jwt.verify(token, config.env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: ACCESS_TOKEN_ISSUER,
      audience: ACCESS_TOKEN_AUDIENCE
    });
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      throw new AppError(401, 'TOKEN_EXPIRED', 'Access token expired. Refresh and retry.');
    }
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid access token.');
  }
}

export function createRefreshToken() {
  const token = randomBytes(48).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}

export const hashToken = token => createHash('sha256').update(String(token)).digest('hex');

export function accessTokenExpirySeconds(config) {
  const match = /^(\d+)([smhd])$/.exec(config.env.ACCESS_TOKEN_TTL);
  if (!match) return 900;
  const [, amount, unit] = match;
  const multiplier = { s: 1, m: 60, h: 3600, d: 86400 }[unit];
  return Number(amount) * multiplier;
}
