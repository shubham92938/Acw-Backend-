import { z } from 'zod';
import { FILE_CATEGORIES } from '../services/fileService.js';
import { objectIdString, optionalText, pagination, text } from './common.js';

export const uploadFileSchema = z.object({
  projectId: objectIdString,
  customerId: objectIdString.optional(),
  category: z.enum(FILE_CATEGORIES),
  title: text(160),
  description: z.string().trim().max(1000).optional(),
  tags: z
    .union([z.array(z.string().trim().max(30)), z.string()])
    .optional()
    .transform(value => {
      if (value === undefined) return undefined;
      const list = Array.isArray(value) ? value : value.split(',');
      return list.map(item => item.trim()).filter(Boolean).slice(0, 10);
    }),
  drawingId: objectIdString.optional()
});

export const updateFileSchema = z
  .object({
    title: text(160).optional(),
    description: z.string().trim().max(1000).optional(),
    tags: z.array(z.string().trim().max(30)).max(10).optional()
  })
  .refine(value => Object.keys(value).length > 0, 'Provide at least one field to update');

export const listFilesQuery = z.object({
  ...pagination,
  projectId: objectIdString.optional(),
  customerId: objectIdString.optional(),
  category: z.enum(FILE_CATEGORIES).optional(),
  search: optionalText(120),
  sort: z.enum(['createdAt', '-createdAt', 'title', '-title']).optional().default('-createdAt')
});

export const listFilesForProjectQuery = listFilesQuery.omit({ projectId: true });
