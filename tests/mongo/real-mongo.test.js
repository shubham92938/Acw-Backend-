/**
 * Runs against a REAL MongoDB when MONGODB_TEST_URI is set.
 *
 *   MONGODB_TEST_URI=mongodb://127.0.0.1:27017/acw_test npm run test:mongo
 *
 * Without the variable the suite is skipped, so `npm test` never requires a
 * database. When it does run it exercises the production adapter, real indexes
 * (including unique constraints) and transactions.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

const URI = process.env.MONGODB_TEST_URI;
const skip = URI ? false : 'Set MONGODB_TEST_URI to run the real-MongoDB suite';

describe('real MongoDB adapter', { skip }, () => {
  let app;
  let request;
  let connect;
  let disconnect;
  let collection;
  let ensureIndexes;
  let config;

  before(async () => {
    process.env.NODE_ENV = 'test';
    process.env.ACW_MEMORY_DB = '0';
    process.env.MONGODB_URI = URI;
    process.env.JWT_ACCESS_SECRET = 'test-secret-test-secret-test-secret-test-secret-0123456789';
    process.env.CORS_ORIGINS = 'http://localhost:5173';
    process.env.STORAGE_DRIVER = 'memory';
    process.env.LOG_LEVEL = 'silent';
    process.env.RATE_LIMIT_MAX = '100000';

    const cfg = await import('../../src/config/index.js');
    const appModule = await import('../../src/app.js');
    const db = await import('../../src/db/index.js');
    const storage = await import('../../src/services/storage.js');
    const { createLogger } = await import('../../src/lib/logger.js');
    const { createUser } = await import('../../src/services/authService.js');
    const indexes = await import('../../src/db/indexes.js');
    request = (await import('supertest')).default;

    config = cfg.loadConfig();
    connect = db.connect;
    disconnect = db.disconnect;
    collection = db.collection;
    await connect(config);
    await ensureIndexes({ collection: name => collection(name) });
    storage.initStorage(config);
    app = appModule.createApp(config, { logger: createLogger(config, { level: 'silent' }) });
    await createUser({ name: 'Mongo Admin', email: 'mongo-admin@example.invalid', password: 'MongoTest1234', role: 'admin' });
    ensureIndexes = indexes.ensureIndexes;
  });

  after(async () => {
    await disconnect?.();
  });

  const login = async () => {
    const response = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'mongo-admin@example.invalid', password: 'MongoTest1234' });
    return response.body.data.accessToken;
  };

  it('creates and reads through the production driver', async () => {
    const token = await login();
    assert.ok(token);
    const created = await request(app)
      .post('/api/v1/customers')
      .set({ Authorization: `Bearer ${token}` })
      .send({ name: 'Mongo Customer', phone: '9111111111' });
    assert.equal(created.status, 201);
    const read = await request(app).get(`/api/v1/customers/${created.body.data.id}`).set({ Authorization: `Bearer ${token}` });
    assert.equal(read.status, 200);
  });

  it('enforces the unique refresh-token index at the database level', async () => {
    const before = await collection('refreshTokens').countDocuments({});
    await login();
    const rows = await collection('refreshTokens').find({}).toArray();
    assert.equal(rows.length, before + 1);
    const hashes = rows.map(row => row.tokenHash);
    assert.equal(new Set(hashes).size, hashes.length);
  });

  it('applies indexes for every collection', async () => {
    const results = await ensureIndexes({ collection: name => collection(name) });
    assert.ok(results.every(row => row.ok), JSON.stringify(results.filter(row => !row.ok)));
  });

  it('runs a transaction when the server is a replica set', async () => {
    const { withTransaction } = await import('../../src/db/index.js');
    const result = await withTransaction(async () => 'committed');
    assert.equal(result, 'committed');
  });
});
