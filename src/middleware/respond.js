/**
 * Response + error middleware. Guarantees a single, documented error format:
 *
 *  {
 *    "error": {
 *      "code": "VALIDATION_ERROR",
 *      "message": "Some fields are invalid.",
 *      "details": [{ "path": "body.name", "message": "Cannot be blank" }],
 *      "requestId": "…"
 *    }
 *  }
 *
 * 5xx errors never expose `error.message`, driver messages or stack traces.
 */
import { AppError, ValidationError } from '../lib/errors.js';
import { toObjectId } from '../lib/objectId.js';

export const notFoundHandler = (req, _res, next) => {
  next(new AppError(404, 'ROUTE_NOT_FOUND', `No API route matches ${req.method} ${req.baseUrl || req.path}`));
};

const isDuplicateKey = error => error && (error.code === 11000 || error.code === 'DUPLICATE_KEY');
const isMongoValidation = error => error && (error.name === 'MongoServerError' || error.name === 'BSONError' || error.name === 'MongoInvalidArgumentError');

/** Maps low-level failures to safe AppErrors. */
function normalise(error) {
  if (error instanceof AppError) return error;
  if (isDuplicateKey(error)) {
    const field = Object.keys(error.keyPattern || {})[0] || 'field';
    return new AppError(409, 'DUPLICATE', `A record with this ${field} already exists.`);
  }
  if (error?.type === 'entity.too.large') return AppError.payloadTooLarge();
  if (error?.type === 'entity.parse.failed') return AppError.badRequest('Request body is not valid JSON.');
  if (error?.name === 'BSONError' || /Cast to ObjectId failed/i.test(error?.message || '')) {
    return AppError.notFound('Resource');
  }
  if (isMongoValidation(error)) return AppError.internal({ cause: error });
  return AppError.internal({ cause: error });
}

export function errorHandler(logger) {
  // eslint-disable-next-line no-unused-vars
  return (error, req, res, _next) => {
    const appError = normalise(error);
    const requestId = req.id || req.headers['x-request-id'];
    const log = req.log || logger;

    if (appError.status >= 500) {
      log.error({ err: error, code: appError.code, requestId }, 'request failed');
    } else if (appError.status === 401 || appError.status === 403) {
      log.warn({ code: appError.code, path: req.originalUrl, requestId }, 'access denied');
    } else {
      log.info({ code: appError.code, path: req.originalUrl, requestId }, 'request rejected');
    }

    const body = {
      error: {
        code: appError.code,
        message: appError.exposed ? appError.message : 'An unexpected error occurred.',
        ...(appError.details ? { details: appError.details } : {}),
        ...(requestId ? { requestId } : {})
      }
    };

    if (res.headersSent) return;
    res.status(appError.status).json(body);
  };
}

/** Wraps async route handlers so rejected promises reach the error handler. */
export const asyncHandler = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

/** Standard success envelope helper (see docs/API.md for rationale). */
export const ok = (res, data, meta) => {
  const body = { data };
  if (meta) body.meta = meta;
  return res.json(body);
};

export const created = (res, data) => res.status(201).json({ data });

export const noContent = res => res.status(204).end();

export { AppError, ValidationError, toObjectId };
