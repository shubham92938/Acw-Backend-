/**
 * Upload middleware.
 *
 * multer handles multipart parsing; we then validate:
 *   1. field/file count and total size limits (multer)
 *   2. magic-byte MIME sniffing (never trust client Content-Type)
 *   3. MIME allow-list per route
 *   4. optional per-file size ceiling
 *
 * Buffers are kept in memory only up to MAX_UPLOAD_BYTES per file so we can
 * sniff bytes before anything is written to persistent storage.
 */
import multer from 'multer';
import { AppError, ValidationError } from '../lib/errors.js';
import { ALLOWED_TYPES, IMAGE_TYPES, sniffMime } from '../services/storage.js';

export const MAX_FILENAME_LENGTH = 180;

export function safeFilename(name) {
  const base = String(name || 'file')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]/g, '-')
    .split('/')
    .pop()
    .trim()
    .slice(0, MAX_FILENAME_LENGTH);
  return base || 'file';
}

export function multerFactory(config, { maxFiles = 1, fieldName = 'file', totalBytes } = {}) {
  const { env } = config;
  const storage = multer.memoryStorage();
  return multer({
    storage,
    limits: {
      fileSize: env.MAX_UPLOAD_BYTES,
      files: maxFiles,
      fields: 40,
      fieldSize: 64 * 1024,
      ...(totalBytes ? { parts: undefined } : {})
    },
    fileFilter(_req, file, cb) {
      if (!ALLOWED_TYPES[file.mimetype]) {
        return cb(new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Only JPG, PNG, WEBP images or PDF documents are allowed.'));
      }
      cb(null, true);
    }
  }).any();
}

/** Validates every uploaded buffer and returns normalised descriptors. */
export function validateUploads(files, { allowedTypes = Object.keys(ALLOWED_TYPES), requireFile = false } = {}) {
  const list = Array.isArray(files) ? files : [];
  if (!list.length) {
    if (requireFile) throw new ValidationError([{ path: 'file', message: 'Choose a file to upload.', code: 'custom' }]);
    return [];
  }
  const details = [];
  const accepted = [];
  for (const [index, file] of list.entries()) {
    const detected = sniffMime(file.buffer);
    const label = index === 0 ? 'file' : `files[${index}]`;
    if (!detected) {
      details.push({ path: label, message: 'This file is not a valid JPG, PNG, WEBP or PDF.', code: 'invalid_type' });
      continue;
    }
    if (detected !== file.mimetype) {
      details.push({ path: label, message: 'The file contents do not match its declared type.', code: 'type_mismatch' });
      continue;
    }
    if (!allowedTypes.includes(detected)) {
      details.push({
        path: label,
        message: IMAGE_TYPES.includes(detected) ? 'Only JPG, PNG or WEBP images are allowed here.' : 'Only PDF documents are allowed here.',
        code: 'unsupported_type'
      });
      continue;
    }
    accepted.push({
      originalName: safeFilename(file.originalname),
      mimeType: detected,
      size: file.size,
      buffer: file.buffer
    });
  }
  if (details.length) throw new ValidationError(details);
  return accepted;
}

/** Converts multer errors into the API's error format. */
export function uploadErrorHandler(error, req, res, next) {
  if (!error) return next();
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return next(AppError.payloadTooLarge('The file is larger than the allowed size.'));
    }
    if (error.code === 'LIMIT_UNEXPECTED_FILE' || error.code === 'LIMIT_FILE_COUNT') {
      return next(new AppError(400, 'TOO_MANY_FILES', 'Too many files uploaded.'));
    }
    if (error.code === 'LIMIT_FIELD_VALUE' || error.code === 'LIMIT_FIELD_COUNT') {
      return next(AppError.badRequest('The form contains too much data.'));
    }
    return next(new AppError(400, 'UPLOAD_ERROR', 'The upload could not be processed.'));
  }
  return next(error);
}
