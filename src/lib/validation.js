/**
 * Request parsing + validation helpers built on zod.
 *
 * Conventions:
 *  - every route declares a schema for its body / query / params
 *  - unknown fields are stripped (never forwarded to Mongo)
 *  - parsed values are attached to `req.valid` and are the ONLY trusted input
 */
import { ValidationError } from './errors.js';

const formatIssues = (issues, prefix = '') =>
  issues.map(issue => ({
    path: [prefix, ...issue.path].filter(Boolean).join('.') || '(root)',
    message: issue.message,
    code: issue.code
  }));

export function parse(schema, value, prefix = '') {
  const result = schema.safeParse(value ?? {});
  if (!result.success) throw new ValidationError(formatIssues(result.error.issues, prefix));
  return result.data;
}

/** Express middleware for `application/json` bodies. */
export const validateBody = schema => (req, _res, next) => {
  try {
    req.valid = { ...(req.valid || {}), body: parse(schema, req.body, 'body') };
    next();
  } catch (error) {
    next(error);
  }
};

/** Express middleware for query strings (raw `req.query` is read-only in Express 5). */
export const validateQuery = schema => (req, _res, next) => {
  try {
    req.valid = { ...(req.valid || {}), query: parse(schema, req.query, 'query') };
    next();
  } catch (error) {
    next(error);
  }
};

export const validateParams = schema => (req, _res, next) => {
  try {
    req.valid = { ...(req.valid || {}), params: parse(schema, req.params, 'params') };
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Normalises one-off validation errors raised inside services (e.g. after a
 * database lookup) so callers get the same error shape everywhere.
 */
export function fieldError(path, message, code = 'custom') {
  return { path, message, code };
}

export function assertField(condition, path, message, code) {
  if (!condition) throw new ValidationError([fieldError(path, message, code)]);
}
