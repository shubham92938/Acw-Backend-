/**
 * Application error type. Every error the client sees has a stable machine
 * code, a safe human message, and an HTTP status. Internal details are never
 * placed in `message` unless explicitly marked as `details` for developers.
 */
export class AppError extends Error {
  /**
   * @param {number} status HTTP status
   * @param {string} code stable code, e.g. AUTH_REQUIRED
   * @param {string} message safe message for the caller
   * @param {object} [options]
   * @param {Array<{path: string, message: string, code?: string}>} [options.details]
   * @param {string} [options.expose] keep message for clients (default true for 4xx)
   * @param {Error} [options.cause]
   */
  constructor(status, code, message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = options.details;
    this.exposed = options.expose ?? status < 500;
    Error.captureStackTrace?.(this, AppError);
  }

  static badRequest(message, details) {
    return new AppError(400, 'VALIDATION_ERROR', message, { details });
  }
  static unauthorized(message = 'Authentication is required.') {
    return new AppError(401, 'AUTH_REQUIRED', message);
  }
  static invalidCredentials(message = 'Invalid email or password.') {
    return new AppError(401, 'INVALID_CREDENTIALS', message);
  }
  static forbidden(message = 'You do not have access to this resource.') {
    return new AppError(403, 'FORBIDDEN', message);
  }
  static notFound(what = 'Resource') {
    return new AppError(404, 'NOT_FOUND', `${what} not found.`);
  }
  static conflict(message = 'The request conflicts with the current state.', details) {
    return new AppError(409, 'CONFLICT', message, { details });
  }
  static businessRule(code, message, details) {
    return new AppError(422, code, message, { details });
  }
  static payloadTooLarge(message = 'The request payload is too large.') {
    return new AppError(413, 'PAYLOAD_TOO_LARGE', message);
  }
  static unsupportedMedia(message = 'Unsupported file type.') {
    return new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', message);
  }
  static tooManyRequests(message = 'Too many requests. Please try again later.') {
    return new AppError(429, 'RATE_LIMITED', message);
  }
  static internal(options = {}) {
    return new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.', { expose: false, ...options });
  }
}

export class ValidationError extends AppError {
  constructor(details, message = 'Some fields are invalid.') {
    super(400, 'VALIDATION_ERROR', message, { details });
    this.name = 'ValidationError';
  }
}
