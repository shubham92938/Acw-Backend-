import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { boot, app, request, makeUser, loginAs, auth, disconnect, resetData } from '../helpers/harness.js';

describe('transport hardening', () => {
  before(async () => {
    await boot();
    await resetData();
  });
  after(async () => {
    await disconnect({ resetMemory: true });
  });

  it('sets security headers and hides the framework', async () => {
    const response = await request(app).get('/api/v1/health');
    assert.equal(response.status, 200);
    assert.equal(response.headers['x-powered-by'], undefined);
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.equal(response.headers['x-frame-options'], 'DENY');
    assert.equal(response.headers['referrer-policy'], 'no-referrer');
    assert.match(response.headers['content-security-policy'], /default-src 'none'/);
    assert.ok(response.headers['x-request-id']);
  });

  it('allows only configured CORS origins', async () => {
    const allowed = await request(app).get('/api/v1/health').set('Origin', 'http://localhost:5173');
    assert.equal(allowed.headers['access-control-allow-origin'], 'http://localhost:5173');
    assert.equal(allowed.headers['access-control-allow-credentials'], 'true');

    const denied = await request(app).get('/api/v1/health').set('Origin', 'https://evil.example');
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error.code, 'CORS_ORIGIN_DENIED');
  });

  it('rejects malformed JSON without a stack trace', async () => {
    const response = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": ');
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    assert.equal(JSON.stringify(response.body).includes('at '), false);
  });

  it('marks API responses as non-cacheable', async () => {
    const user = await makeUser();
    const { token } = await loginAs(user);
    const response = await request(app).get('/api/v1/customers').set(auth(token));
    assert.equal(response.headers['cache-control'], 'no-store');
  });

  it('does not leak internal details on unknown routes', async () => {
    const response = await request(app).get('/api/v1/does-not-exist');
    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'ROUTE_NOT_FOUND');
    assert.equal(JSON.stringify(response.body).includes('node_modules'), false);
  });

  it('strips unknown fields instead of persisting them', async () => {
    const manager = await makeUser({ role: 'manager' });
    const { token } = await loginAs(manager);
    const response = await request(app)
      .post('/api/v1/customers')
      .set(auth(token))
      .send({ name: 'Trimmed', phone: '9800000000', role: 'admin', isAdmin: true, balance: 999999 });
    assert.equal(response.status, 201);
    assert.equal(response.body.data.role, undefined);
    assert.equal(response.body.data.isAdmin, undefined);
  });

  it('rejects requests larger than the JSON limit', async () => {
    const manager = await makeUser({ role: 'manager' });
    const { token } = await loginAs(manager);
    const response = await request(app)
      .post('/api/v1/customers')
      .set(auth(token))
      .send({ name: 'x'.repeat(200_000), phone: '9800000000' });
    assert.equal(response.status, 413);
  });

  it('limits repeated failed logins by IP', async () => {
    // A dedicated app instance with a tiny auth limit.
    const { loadConfig } = await import('../../src/config/index.js');
    const { createApp } = await import('../../src/app.js');
    const config = loadConfig({ ...process.env, AUTH_RATE_LIMIT_MAX: '3', RATE_LIMIT_MAX: '1000' });
    const limited = createApp(config, { logger: { info() {}, warn() {}, error() {}, fatal() {}, debug() {}, trace() {}, child() { return this; } } });
    const statuses = [];
    for (let i = 0; i < 6; i += 1) {
      const response = await request(limited)
        .post('/api/v1/auth/login')
        .send({ email: `nobody${i}@example.invalid`, password: 'WrongPassword1' });
      statuses.push(response.status);
    }
    assert.ok(statuses.includes(429), `expected a 429, saw ${statuses.join(',')}`);
  });
});
