/**
 * File upload / listing / authorized download.
 *
 * Downloads never expose the storage driver's URL: the API authenticates the
 * caller, checks project access, then streams the bytes. This means revoked
 * access takes effect immediately and no bucket is ever public.
 */
import { Router } from 'express';
import { z } from 'zod';
import { CAPABILITY } from '../lib/roles.js';
import { asyncHandler, created, noContent, ok } from '../middleware/respond.js';
import { authenticate, requireCapability } from '../middleware/auth.js';
import { validateBody, validateParams, validateQuery } from '../lib/validation.js';
import { objectIdString } from '../schemas/common.js';
import { listFilesForProjectQuery, listFilesQuery, updateFileSchema, uploadFileSchema } from '../schemas/file.js';
import { createFiles, deleteFile, listFiles, prepareDownload, publicFile, updateFileMetadata } from '../services/fileService.js';
import { multerFactory, uploadErrorHandler, validateUploads } from '../middleware/upload.js';
import { toObjectId } from '../lib/objectId.js';
import { parse } from '../lib/validation.js';
import { AppError } from '../lib/errors.js';

const idParam = z.object({ id: objectIdString });
const projectParams = z.object({ id: objectIdString });

export function createFileRouter(config, logger) {
  const router = Router();
  const uploader = multerFactory(config, { maxFiles: config.env.MAX_UPLOAD_FILES });

  router.use(authenticate(config, logger));

  router.get(
    '/',
    requireCapability(CAPABILITY.FILE_READ),
    validateQuery(listFilesQuery),
    asyncHandler(async (req, res) => {
      const { page, limit, projectId, customerId, category, search, sort } = req.valid.query;
      const sortSpec = sort === 'title' ? { title: 1 } : sort === '-title' ? { title: -1 } : sort === 'createdAt' ? { createdAt: 1 } : { createdAt: -1 };
      const { rows, total } = await listFiles(req.auth, {
        projectId: projectId ? toObjectId(projectId, 'Project') : undefined,
        customerId: customerId ? toObjectId(customerId, 'Customer') : undefined,
        category,
        search,
        page,
        limit,
        sort: sortSpec
      });
      return ok(res, rows, { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) });
    })
  );

  /** Project-scoped alias keeps the customer/project view simple for clients. */
  router.get(
    '/projects/:id',
    requireCapability(CAPABILITY.FILE_READ),
    validateParams(projectParams),
    validateQuery(listFilesForProjectQuery),
    asyncHandler(async (req, res) => {
      const { page, limit, category, search, sort } = req.valid.query;
      const sortSpec = sort === 'title' ? { title: 1 } : sort === '-title' ? { title: -1 } : { createdAt: -1 };
      const { rows, total } = await listFiles(req.auth, {
        projectId: toObjectId(req.valid.params.id, 'Project'),
        category,
        search,
        page,
        limit,
        sort: sortSpec
      });
      return ok(res, rows, { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) });
    })
  );

  router.post(
    '/',
    requireCapability(CAPABILITY.FILE_WRITE),
    uploader,
    uploadErrorHandler,
    (req, res, next) => {
      // multer ran; now validate text fields and file bytes together.
      try {
        req.valid = { body: parse(uploadFileSchema, req.body, 'body') };
        req.valid.files = validateUploads(req.files, { requireFile: true });
        next();
      } catch (error) {
        next(error);
      }
    },
    asyncHandler(async (req, res) => {
      const { projectId, customerId, category, title, description, tags, drawingId } = req.valid.body;
      const files = await createFiles(
        req,
        {
          projectId: toObjectId(projectId, 'Project'),
          customerId: customerId ? toObjectId(customerId, 'Customer') : null,
          category,
          title,
          description,
          tags,
          drawingId: drawingId ? toObjectId(drawingId, 'Drawing') : null
        },
        req.valid.files
      );
      return created(res, files);
    })
  );

  router.get(
    '/:id',
    requireCapability(CAPABILITY.FILE_READ),
    validateParams(idParam),
    asyncHandler(async (req, res) => {
      const file = await import('../services/fileService.js').then(m => m.getFile(req.auth, toObjectId(req.valid.params.id, 'File')));
      return ok(res, publicFile(file));
    })
  );

  router.patch(
    '/:id',
    requireCapability(CAPABILITY.FILE_WRITE),
    validateParams(idParam),
    validateBody(updateFileSchema),
    asyncHandler(async (req, res) => ok(res, await updateFileMetadata(req, toObjectId(req.valid.params.id, 'File'), req.valid.body)))
  );

  router.delete(
    '/:id',
    requireCapability(CAPABILITY.FILE_DELETE),
    validateParams(idParam),
    asyncHandler(async (req, res) => {
      await deleteFile(req, toObjectId(req.valid.params.id, 'File'));
      return noContent(res);
    })
  );

  router.get(
    '/:id/download',
    requireCapability(CAPABILITY.FILE_READ),
    validateParams(idParam),
    asyncHandler(async (req, res) => {
      const { file, object, partial, start, end, total, responseLength } = await prepareDownload(
        req.auth,
        toObjectId(req.valid.params.id, 'File'),
        { range: req.headers.range }
      );
      if (!object.size && !partial) throw AppError.notFound('File');

      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${file.originalName.replace(/"/g, '')}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Accept-Ranges', 'bytes');
      if (partial) {
        if (start >= total) {
          res.setHeader('Content-Range', `bytes */${total}`);
          return res.status(416).end();
        }
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end ?? total - 1}/${total}`);
        res.setHeader('Content-Length', String(responseLength));
      } else {
        res.setHeader('Content-Length', String(responseLength));
      }
      object.stream.on('error', next => logger.error({ err: next }, 'file stream error'));
      object.stream.pipe(res);
    })
  );

  return router;
}
