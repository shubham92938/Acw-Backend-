import { z } from 'zod';
import { PROJECT_STATUSES, PROJECT_TYPES, STAGE_STATUSES } from '../services/projectService.js';
import { rupeesInput } from '../lib/money.js';
import { objectIdString, optionalIsoDate, optionalText, pagination, sortQuery, text } from './common.js';

const area = z.union([z.number(), z.string()]).transform((value, ctx) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    ctx.addIssue({ code: 'custom', message: 'Enter a positive area in sq ft' });
    return z.NEVER;
  }
  if (number > 1_000_000) {
    ctx.addIssue({ code: 'custom', message: 'Area is out of the supported range' });
    return z.NEVER;
  }
  return Math.round(number * 100) / 100;
});

const projectBase = {
  name: text(160),
  code: optionalText(40),
  type: z.enum(PROJECT_TYPES),
  status: z.enum(PROJECT_STATUSES).optional(),
  location: optionalText(200),
  description: z.string().trim().max(5000).optional(),
  plotAreaSqft: area.optional(),
  builtUpAreaSqft: area.optional(),
  floors: z.coerce.number().int().min(0).max(60).optional(),
  startDate: optionalIsoDate,
  targetCompletionDate: optionalIsoDate,
  contractValuePaise: rupeesInput.optional()
};

export const createProjectSchema = z
  .object({ customerId: objectIdString, ...projectBase })
  .refine(value => !value.startDate || !value.targetCompletionDate || value.startDate <= value.targetCompletionDate, {
    message: 'The expected completion date must be on or after the start date',
    path: ['targetCompletionDate']
  })
  .refine(value => !value.plotAreaSqft || !value.builtUpAreaSqft || value.builtUpAreaSqft <= value.plotAreaSqft * 6, {
    message: 'Built-up area looks implausible for the plot; check both values',
    path: ['builtUpAreaSqft']
  });

export const updateProjectSchema = z
  .object({ ...projectBase, customerId: objectIdString.optional() })
  .partial()
  .refine(value => Object.keys(value).length > 0, 'Provide at least one field to update')
  .refine(value => !value.startDate || !value.targetCompletionDate || value.startDate <= value.targetCompletionDate, {
    message: 'The expected completion date must be on or after the start date',
    path: ['targetCompletionDate']
  });

export const listProjectsQuery = z.object({
  ...pagination,
  status: z.enum(PROJECT_STATUSES).optional(),
  type: z.enum(PROJECT_TYPES).optional(),
  customerId: objectIdString.optional(),
  search: optionalText(120),
  sort: sortQuery
});

export const assignSchema = z.object({
  userId: objectIdString,
  role: z.enum(['project_manager', 'engineer', 'supervisor', 'accountant', 'viewer']).default('engineer')
});

export const stageBase = {
  name: text(120),
  order: z.coerce.number().int().min(0).max(999).optional(),
  status: z.enum(STAGE_STATUSES).optional(),
  progress: z.coerce.number().min(0).max(100).optional(),
  assigneeUserId: objectIdString.optional(),
  assigneeName: optionalText(120),
  plannedStart: optionalIsoDate,
  plannedEnd: optionalIsoDate,
  notes: z.string().trim().max(2000).optional()
};

export const createStageSchema = z
  .object(stageBase)
  .refine(value => !value.plannedStart || !value.plannedEnd || value.plannedStart <= value.plannedEnd, {
    message: 'The planned end must be on or after the planned start',
    path: ['plannedEnd']
  });

export const updateStageSchema = z
  .object(stageBase)
  .partial()
  .refine(value => Object.keys(value).length > 0, 'Provide at least one field to update')
  .refine(value => !value.plannedStart || !value.plannedEnd || value.plannedStart <= value.plannedEnd, {
    message: 'The planned end must be on or after the planned start',
    path: ['plannedEnd']
  });
