/**
 * Mongo ObjectId helpers. Invalid ids become 404s rather than cast errors,
 * so endpoints never leak whether a malformed id "looked" like a record.
 */
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { AppError } from './errors.js';

export const isObjectId = value => typeof value === 'string' && /^[0-9a-fA-F]{24}$/.test(value);

export function toObjectId(value, what = 'Resource') {
  if (!isObjectId(value)) throw AppError.notFound(what);
  return new ObjectId(String(value));
}

/** zod schema for a path parameter holding a Mongo id. */
export const objectIdParam = z.string().refine(isObjectId, 'Invalid id');

export const objectIdString = z
  .string()
  .refine(isObjectId, 'Must be a valid id');

/** Optional reference that may be null/blank. */
export const optionalObjectId = z
  .union([objectIdString, z.literal(''), z.null()])
  .optional()
  .transform(value => (value === '' || value == null ? null : value));
