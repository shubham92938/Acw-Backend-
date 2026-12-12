/**
 * Refresh-token cookie.
 *
 * httpOnly  — JavaScript cannot read it (mitigates XSS token theft)
 * sameSite  — 'strict' by default: the refresh endpoint is only called by the
 *             app itself, never cross-site, so strict is correct and cheapest
 * secure
 * secure    — must be true behind HTTPS (enforced in production config)
 * path      — scoped to the auth endpoints only
 */
export const authCookieName = config => `${config.env.COOKIE_PREFIX}_refresh`;

export function setRefreshCookie(res, config, token, expiresAt) {
  res.cookie(authCookieName(config), token, {
    httpOnly: true,
    secure: config.env.COOKIE_SECURE,
    sameSite: config.env.COOKIE_SAMESITE,
    path: '/api/v1/auth',
    expires: expiresAt,
    signed: false
  });
}

export function clearRefreshCookie(res, config) {
  res.clearCookie(authCookieName(config), {
    httpOnly: true,
    secure: config.env.COOKIE_SECURE,
    sameSite: config.env.COOKIE_SAMESITE,
    path: '/api/v1/auth'
  });
}
