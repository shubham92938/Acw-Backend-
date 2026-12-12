import { Router } from 'express';
import { z } from 'zod';
import { CAPABILITY } from '../lib/roles.js';
import { asyncHandler, created, noContent, ok } from '../middleware/respond.js';
import { authenticate, requireCapability } from '../middleware/auth.js';
import { validateBody, validateParams, validateQuery } from '../lib/validation.js';
import { objectIdString } from '../schemas/common.js';
import { createCustomerSchema, listCustomersQuery, updateCustomerSchema } from '../schemas/customer.js';
import { createCustomer, deleteCustomer, getCustomer, listCustomers, updateCustomer } from '../services/customerService.js';
import { parseSort } from '../schemas/common.js';
import { toObjectId } from '../lib/objectId.js';

const idParam = z.object({ id: objectIdString });
const CUSTOMER_SORT_FIELDS = ['createdAt', 'updatedAt', 'name', 'city', 'status'];

export function createCustomerRouter(config, logger) {
  const router = Router();
  router.use(authenticate(config, logger));

  router.get(
    '/',
    requireCapability(CAPABILITY.CUSTOMER_READ),
    validateQuery(listCustomersQuery),
    asyncHandler(async (req, res) => {
      const query = req.valid.query;
      const sort = parseSort(query.sort, CUSTOMER_SORT_FIELDS, { createdAt: -1 });
      const { rows, total } = await listCustomers(req.auth, { ...query, sort });
      return ok(res, rows, { page: query.page, limit: query.limit, total, pages: Math.max(1, Math.ceil(total / query.limit)) });
    })
  );

  router.get(
    '/:id',
    requireCapability(CAPABILITY.CUSTOMER_READ),
    validateParams(idParam),
    asyncHandler(async (req, res) => {
      const result = await getCustomer(req.auth, toObjectId(req.valid.params.id, 'Customer'));
      return ok(res, result);
    })
  );

  router.post(
    '/',
    requireCapability(CAPABILITY.CUSTOMER_WRITE),
    validateBody(createCustomerSchema),
    asyncHandler(async (req, res) => created(res, await createCustomer(req, req.valid.body)))
  );

  router.patch(
    '/:id',
    requireCapability(CAPABILITY.CUSTOMER_WRITE),
    validateParams(idParam),
    validateBody(updateCustomerSchema),
    asyncHandler(async (req, res) =>
      ok(res, await updateCustomer(req, toObjectId(req.valid.params.id, 'Customer'), req.valid.body))
    )
  );

  router.delete(
    '/:id',
    requireCapability(CAPABILITY.CUSTOMER_WRITE),
    validateParams(idParam),
    asyncHandler(async (req, res) => {
      await deleteCustomer(req, toObjectId(req.valid.params.id, 'Customer'));
      return noContent(res);
    })
  );

  return router;
}
