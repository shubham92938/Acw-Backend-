import { Router } from 'express';
import { z } from 'zod';
import { CAPABILITY } from '../lib/roles.js';
import { asyncHandler, created, noContent, ok } from '../middleware/respond.js';
import { authenticate, requireCapability } from '../middleware/auth.js';
import { validateBody, validateParams, validateQuery } from '../lib/validation.js';
import { objectIdString, parseSort, pagination } from '../schemas/common.js';
import { assignSchema, createProjectSchema, createStageSchema, listProjectsQuery, updateProjectSchema, updateStageSchema } from '../schemas/project.js';
import {
  archiveProject,
  assignUser,
  createProject,
  createStage,
  deleteStage,
  getProject,
  listAssignments,
  listProjects,
  listStages,
  updateProject,
  updateStage,
  unassignUser
} from '../services/projectService.js';
import { toObjectId } from '../lib/objectId.js';

const idParam = z.object({ id: objectIdString });
const stageParams = z.object({ id: objectIdString, stageId: objectIdString });
const assignmentParams = z.object({ id: objectIdString, assignmentId: objectIdString });
const PROJECT_SORT_FIELDS = ['createdAt', 'updatedAt', 'name', 'status', 'startDate', 'targetCompletionDate'];

export function createProjectRouter(config, logger) {
  const router = Router();
  router.use(authenticate(config, logger));

  router.get(
    '/',
    requireCapability(CAPABILITY.PROJECT_READ),
    validateQuery(listProjectsQuery),
    asyncHandler(async (req, res) => {
      const query = req.valid.query;
      const sort = parseSort(query.sort, PROJECT_SORT_FIELDS, { createdAt: -1 });
      const { rows, total } = await listProjects(req.auth, { ...query, sort });
      return ok(res, rows, { page: query.page, limit: query.limit, total, pages: Math.max(1, Math.ceil(total / query.limit)) });
    })
  );

  router.get(
    '/:id',
    requireCapability(CAPABILITY.PROJECT_READ),
    validateParams(idParam),
    asyncHandler(async (req, res) => ok(res, await getProject(req.auth, toObjectId(req.valid.params.id, 'Project'))))
  );

  router.post(
    '/',
    requireCapability(CAPABILITY.PROJECT_WRITE),
    validateBody(createProjectSchema),
    asyncHandler(async (req, res) => created(res, await createProject(req, req.valid.body)))
  );

  router.patch(
    '/:id',
    requireCapability(CAPABILITY.PROJECT_WRITE),
    validateParams(idParam),
    validateBody(updateProjectSchema),
    asyncHandler(async (req, res) => ok(res, await updateProject(req, toObjectId(req.valid.params.id, 'Project'), req.valid.body)))
  );

  router.delete(
    '/:id',
    requireCapability(CAPABILITY.PROJECT_WRITE),
    validateParams(idParam),
    asyncHandler(async (req, res) => {
      await archiveProject(req, toObjectId(req.valid.params.id, 'Project'));
      return noContent(res);
    })
  );

  // --- assignments ---------------------------------------------------------
  router.get(
    '/:id/assignments',
    requireCapability(CAPABILITY.PROJECT_READ),
    validateParams(idParam),
    asyncHandler(async (req, res) => ok(res, await listAssignments(req.auth, toObjectId(req.valid.params.id, 'Project'))))
  );

  router.post(
    '/:id/assignments',
    requireCapability(CAPABILITY.PROJECT_WRITE),
    validateParams(idParam),
    validateBody(assignSchema),
    asyncHandler(async (req, res) =>
      created(res, await assignUser(req, toObjectId(req.valid.params.id, 'Project'), {
        userId: toObjectId(req.valid.body.userId, 'User'),
        role: req.valid.body.role
      }))
    )
  );

  router.delete(
    '/:id/assignments/:assignmentId',
    requireCapability(CAPABILITY.PROJECT_WRITE),
    validateParams(assignmentParams),
    asyncHandler(async (req, res) => {
      await unassignUser(req, toObjectId(req.valid.params.id, 'Project'), toObjectId(req.valid.params.assignmentId, 'Assignment'));
      return noContent(res);
    })
  );

  // --- stages --------------------------------------------------------------
  router.get(
    '/:id/stages',
    requireCapability(CAPABILITY.PROJECT_READ),
    validateParams(idParam),
    asyncHandler(async (req, res) => ok(res, await listStages(req.auth, toObjectId(req.valid.params.id, 'Project'))))
  );

  router.post(
    '/:id/stages',
    requireCapability(CAPABILITY.STAGE_WRITE),
    validateParams(idParam),
    validateBody(createStageSchema),
    asyncHandler(async (req, res) =>
      created(res, await createStage(req, toObjectId(req.valid.params.id, 'Project'), req.valid.body))
    )
  );

  router.patch(
    '/:id/stages/:stageId',
    requireCapability(CAPABILITY.STAGE_WRITE),
    validateParams(stageParams),
    validateBody(updateStageSchema),
    asyncHandler(async (req, res) =>
      ok(res, await updateStage(req, toObjectId(req.valid.params.id, 'Project'), toObjectId(req.valid.params.stageId, 'Stage'), req.valid.body))
    )
  );

  router.delete(
    '/:id/stages/:stageId',
    requireCapability(CAPABILITY.STAGE_WRITE),
    validateParams(stageParams),
    asyncHandler(async (req, res) => {
      await deleteStage(req, toObjectId(req.valid.params.id, 'Project'), toObjectId(req.valid.params.stageId, 'Stage'));
      return noContent(res);
    })
  );

  return router;
}
