import { z } from 'zod';
import { ROLES } from '../lib/roles.js';
import { MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH } from '../lib/password.js';
import { optionalPhone, optionalText, text } from './common.js';

const password = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`)
  .max(MAX_PASSWORD_LENGTH, `Use at most ${MAX_PASSWORD_LENGTH} characters`)
  .refine(value => /[a-zA-Z]/.test(value) && /[0-9]/.test(value), 'Use letters and numbers');

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required').max(MAX_PASSWORD_LENGTH)
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required').max(MAX_PASSWORD_LENGTH),
  newPassword: password
});

export const createUserSchema = z.object({
  name: text(120),
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
  password,
  role: z.enum(ROLES),
  phone: optionalPhone
});

export const updateUserSchema = z
  .object({
    name: text(120).optional(),
    role: z.enum(ROLES).optional(),
    status: z.enum(['active', 'inactive']).optional(),
    phone: optionalPhone
  })
  .refine(value => Object.keys(value).length > 0, 'Provide at least one field to update');

export const resetPasswordSchema = z.object({
  newPassword: password
});

export const listUsersQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  role: z.enum(ROLES).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  search: optionalText(120)
});
