import { z } from 'zod';
import { objectIdString, optionalObjectId } from '../lib/objectId.js';

export { objectIdString, optionalObjectId };

/** Trimmed, non-empty string with a max length. */
export const text = (max = 200, min = 1) =>
  z
    .string()
    .trim()
    .min(min, min === 1 ? 'Cannot be blank' : `Must be at least ${min} characters`)
    .max(max, `Must be ${max} characters or fewer`);

export const longText = (max = 5000) =>
  z
    .string()
    .trim()
    .max(max, `Must be ${max} characters or fewer`)
    .optional()
    .default('');

export const optionalText = (max = 200) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform(value => (value === '' ? undefined : value));

/** Calendar date stored as an ISO `YYYY-MM-DD` string; avoids timezone drift. */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine(value => {
    const parsed = Date.parse(`${value}T00:00:00Z`);
    return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
  }, 'Not a real calendar date');

export const optionalIsoDate = z
  .union([isoDate, z.literal(''), z.null()])
  .optional()
  .transform(value => (value === '' || value == null ? null : value));

export const optionalEmail = z
  .union([z.string().trim().toLowerCase().email('Enter a valid email address'), z.literal(''), z.null()])
  .optional()
  .transform(value => (value == null || value === '' ? null : value));

/** Indian mobile-friendly phone validation without inventing a strict format. */
export const phone = z
  .string()
  .trim()
  .min(6, 'Phone number is too short')
  .max(20, 'Phone number is too long')
  .regex(/^[0-9+()\-\s]+$/, 'Phone number may only contain digits, spaces and + ( ) -');

export const optionalPhone = z
  .union([phone, z.literal(''), z.null()])
  .optional()
  .transform(value => (value == null || value === '' ? null : value));

export const percentage = z.coerce.number().min(0).max(100);

export const sortOrder = z.enum(['asc', 'desc']).default('desc');

export const pagination = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
};

export const searchTerm = z
  .string()
  .trim()
  .max(120)
  .optional()
  .transform(value => (value ? value : undefined));

/** `?sort=-createdAt,name` style sort list parsing. */
export function parseSort(raw, allowed, fallback) {
  if (!raw) return fallback;
  const spec = {};
  for (const part of String(raw).split(',')) {
    const desc = part.startsWith('-');
    const field = desc ? part.slice(1) : part;
    if (allowed.includes(field)) spec[field] = desc ? -1 : 1;
  }
  return Object.keys(spec).length ? spec : fallback;
}

export const sortQuery = z
  .string()
  .trim()
  .max(120)
  .optional();

/** Escapes user input before it becomes a case-insensitive regex. */
export const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const bulkIds = z
  .array(objectIdString)
  .min(1, 'Provide at least one id')
  .max(200, 'At most 200 ids at once');
