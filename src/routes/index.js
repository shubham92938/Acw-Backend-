import { Router } from 'express';
import { createAuthRouter } from './authRoutes.js';
import { createCustomerRouter } from './customerRoutes.js';
import { createProjectRouter } from './projectRoutes.js';
import { createFileRouter } from './fileRoutes.js';

/** Mounts every module router under /api/v1. Phase 1 modules only. */
export function createApiRouter(config, logger) {
  const api = Router();
  api.use('/auth', createAuthRouter(config, logger));
  api.use('/customers', createCustomerRouter(config, logger));
  api.use('/projects', createProjectRouter(config, logger));
  api.use('/files', createFileRouter(config, logger));
  return api;
}
