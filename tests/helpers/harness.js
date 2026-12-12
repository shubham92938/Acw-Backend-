/**
 * Test harness.
 *
 * Runs the real Express app against the in-memory DB adapter (see
 * src/db/memoryStore.js). `tests/mongo/*` runs the same suite against a real
 * MongoDB when `MONGODB_TEST_URI` is configured — see docs/TESTING.md.
 */
process.env.NODE_ENV = 'test';
process.env.ACW_MEMORY_DB = '1';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/acw_test_unused';
process.env.JWT_ACCESS_SECRET = 'test-secret-test-secret-test-secret-test-secret-0123456789';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.STORAGE_DRIVER = 'memory';
process.env.LOG_LEVEL = 'silent';
process.env.RATE_LIMIT_MAX = '100000';
process.env.AUTH_RATE_LIMIT_MAX = '1000';
process.env.COOKIE_SECURE = 'false';
process.env.COOKIE_SAMESITE = 'lax';

import request from 'supertest';
import { loadConfig } from '../../src/config/index.js';
import { createApp } from '../../src/app.js';
import { connect, disconnect, collection } from '../../src/db/index.js';
import { initStorage, resetMemoryStorage } from '../../src/services/storage.js';
import { createUser } from '../../src/services/authService.js';
import { clearMemoryStore } from '../../src/db/memoryStore.js';
import { createLogger } from '../../src/lib/logger.js';

export let config;
export let app;
export let logger;

export async function boot() {
  config = loadConfig();
  logger = createLogger(config, { level: 'silent' });
  await disconnect({ resetMemory: true });
  await connect(config);
  clearMemoryStore();
  resetMemoryStorage();
  initStorage(config);
  app = createApp(config, { logger });
  return app;
}

export async function resetData() {
  clearMemoryStore();
  resetMemoryStorage();
}

export async function makeUser(overrides = {}) {
  const suffix = Math.random().toString(36).slice(2, 8);
  return createUser({
    name: overrides.name || `Test ${overrides.role || 'user'}`,
    email: overrides.email || `${overrides.role || 'user'}-${suffix}@example.invalid`,
    password: overrides.password || 'TestPassword123',
    role: overrides.role || 'manager',
    phone: null
  });
}

export async function loginAs(user, password = 'TestPassword123') {
  const response = await request(app).post('/api/v1/auth/login').send({ email: user.email, password });
  if (response.status !== 200) throw new Error(`login failed: ${response.status} ${JSON.stringify(response.body)}`);
  return { token: response.body.data.accessToken, user: response.body.data.user, cookies: response.headers['set-cookie'] };
}

export const auth = token => ({ Authorization: `Bearer ${token}` });

export async function createCustomerAs(token, overrides = {}) {
  const response = await request(app)
    .post('/api/v1/customers')
    .set(auth(token))
    .send({ name: 'Customer Example', phone: '9999999999', ...overrides });
  if (response.status !== 201) throw new Error(`create customer failed: ${JSON.stringify(response.body)}`);
  return response.body.data;
}

export async function createProjectAs(token, customerId, overrides = {}) {
  const response = await request(app)
    .post('/api/v1/projects')
    .set(auth(token))
    .send({ name: 'Project Example', type: 'residential', customerId, ...overrides });
  if (response.status !== 201) throw new Error(`create project failed: ${JSON.stringify(response.body)}`);
  return response.body.data;
}

/** Minimal valid PNG (1x1) for upload tests. */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

/** Minimal valid PDF. */
export const TINY_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'ascii');

export { request, collection, disconnect };
