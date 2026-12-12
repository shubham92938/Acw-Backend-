import { z } from 'zod';
import { CUSTOMER_SOURCES, CUSTOMER_STATUSES } from '../services/customerService.js';
import { objectIdString, optionalEmail, optionalIsoDate, optionalPhone, optionalText, pagination, sortQuery, text } from './common.js';

export const createCustomerSchema = z.object({
  name: text(120),
  phone: z.string().trim().min(6, 'Phone number is too short').max(20, 'Phone number is too long').regex(/^[0-9+()\-\s]+$/, 'Phone cannot contain letters'),
  alternatePhone: optionalPhone,
  email: optionalEmail,
  city: optionalText(80),
  address: optionalText(400),
  status: z.enum(CUSTOMER_STATUSES).optional(),
  source: z.enum(CUSTOMER_SOURCES).optional(),
  notes: z.string().trim().max(3000).optional(),
  enquiryId: objectIdString.optional()
});

/** Update can never move a customer to another id/email silently. */
export const updateCustomerSchema = createCustomerSchema
  .partial()
  .refine(value => Object.keys(value).length > 0, 'Provide at least one field to update')
  .refine(value => value.enquiryId === undefined, 'The linked enquiry cannot be changed');

export const listCustomersQuery = z.object({
  ...pagination,
  status: z.enum(CUSTOMER_STATUSES).optional(),
  city: optionalText(80),
  search: optionalText(120),
  sort: sortQuery
});

export const customerProjectsQuery = z.object({
  ...pagination,
  status: optionalText(40)
});

export { optionalIsoDate };
