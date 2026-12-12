import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { boot, app, request, makeUser, loginAs, auth, disconnect, resetData } from '../helpers/harness.js';

describe('authentication', () => {
  before(async () => {
    await boot();
  });
  after(async () => {
    await disconnect({ resetMemory: true });
  });

  it('rejects a wrong password without revealing whether the account exists', async () => {
    const user = await makeUser({ role: 'manager' });
    const wrong = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'WrongPassword123' });
    const missing = await request(app).post('/api/v1/auth/login').send({ email: 'nobody@example.invalid', password: 'WrongPassword123' });
    assert.equal(wrong.status, 401);
    assert.equal(missing.status, 401);
    assert.deepEqual(wrong.body.error.code, missing.body.error.code);
    assert.deepEqual(wrong.body.error.message, missing.body.error.message);
  });

  it('issues an access token and an httpOnly refresh cookie', async () => {
    const user = await makeUser({ role: 'manager' });
    const response = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'TestPassword123' });
    assert.equal(response.status, 200);
    assert.ok(response.body.data.accessToken);
    const cookie = String(response.headers['set-cookie']);
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Path=\/api\/v1\/auth/);
    assert.doesNotMatch(cookie, /TestPassword123/);
  });

  it('never returns the password hash', async () => {
    const user = await makeUser();
    const { token } = await loginAs(user);
    const me = await request(app).get('/api/v1/auth/me').set(auth(token));
    assert.equal(me.status, 200);
    assert.equal(me.body.data.user.passwordHash, undefined);
    assert.equal(JSON.stringify(me.body).includes('scrypt$'), false);
  });

  it('rejects requests without a token', async () => {
    await resetData();
    const response = await request(app).get('/api/v1/customers');
    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'AUTH_REQUIRED');
  });

  it('rejects a tampered token', async () => {
    const user = await makeUser();
    const { token } = await loginAs(user);
    const response = await request(app).get('/api/v1/customers').set(auth(`${token}x`));
    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'INVALID_TOKEN');
  });

  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const user = await makeUser();
    const login = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'TestPassword123' });
    const firstCookie = login.headers['set-cookie'];

    const refreshed = await request(app).post('/api/v1/auth/refresh').set('Cookie', firstCookie);
    assert.equal(refreshed.status, 200);
    assert.ok(refreshed.body.data.accessToken);
    const secondCookie = refreshed.headers['set-cookie'];
    assert.notDeepEqual(firstCookie, secondCookie);

    // Replaying the FIRST (already rotated) token must fail...
    const replay = await request(app).post('/api/v1/auth/refresh').set('Cookie', firstCookie);
    assert.equal(replay.status, 401);
    assert.equal(replay.body.error.code, 'REFRESH_TOKEN_REUSED');

    // ...and must also invalidate the newer token (family revoked).
    const afterReuse = await request(app).post('/api/v1/auth/refresh').set('Cookie', secondCookie);
    assert.equal(afterReuse.status, 401);
  });

  it('logs out server-side so the refresh token stops working', async () => {
    const user = await makeUser();
    const login = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'TestPassword123' });
    const cookie = login.headers['set-cookie'];
    const out = await request(app).post('/api/v1/auth/logout').set('Cookie', cookie);
    assert.equal(out.status, 200);
    const reuse = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
    assert.equal(reuse.status, 401);
  });

  it('revokes sessions immediately after a password change', async () => {
    const user = await makeUser();
    const { token, cookies } = await loginAs(user);
    const change = await request(app)
      .post('/api/v1/auth/change-password')
      .set(auth(token))
      .send({ currentPassword: 'TestPassword123', newPassword: 'BrandNewPass123' });
    assert.equal(change.status, 200);

    const oldRefresh = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookies);
    assert.equal(oldRefresh.status, 401);

    const oldLogin = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'TestPassword123' });
    assert.equal(oldLogin.status, 401);
    const newLogin = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'BrandNewPass123' });
    assert.equal(newLogin.status, 200);
  });

  it('locks an account after repeated failures', async () => {
    const user = await makeUser();
    let last;
    for (let i = 0; i < 9; i += 1) {
      last = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'Nope12345678' });
    }
    assert.equal(last.status, 423);
    const correct = await request(app).post('/api/v1/auth/login').send({ email: user.email, password: 'TestPassword123' });
    assert.equal(correct.status, 423);
  });

  it('refuses weak passwords on user creation and blocks non-admins', async () => {
    const manager = await makeUser({ role: 'manager' });
    const { token } = await loginAs(manager);
    const forbidden = await request(app).post('/api/v1/auth/users').set(auth(token)).send({
      name: 'New Person',
      email: 'new@example.invalid',
      password: 'StrongPass12345',
      role: 'engineer'
    });
    assert.equal(forbidden.status, 403);

    const admin = await makeUser({ role: 'admin' });
    const { token: adminToken } = await loginAs(admin);
    const weak = await request(app).post('/api/v1/auth/users').set(auth(adminToken)).send({
      name: 'New Person',
      email: 'new@example.invalid',
      password: 'short',
      role: 'engineer'
    });
    assert.equal(weak.status, 400);
    assert.equal(weak.body.error.code, 'VALIDATION_ERROR');

    const good = await request(app).post('/api/v1/auth/users').set(auth(adminToken)).send({
      name: 'New Person',
      email: 'new@example.invalid',
      password: 'StrongPass12345',
      role: 'engineer'
    });
    assert.equal(good.status, 201);
    assert.equal(good.body.data.role, 'engineer');
  });

  it('deactivated accounts lose access immediately', async () => {
    const admin = await makeUser({ role: 'admin' });
    const { token: adminToken } = await loginAs(admin);
    const victim = await makeUser({ role: 'manager' });
    const { token } = await loginAs(victim);
    assert.equal((await request(app).get('/api/v1/customers').set(auth(token))).status, 200);

    const deactivate = await request(app)
      .patch(`/api/v1/auth/users/${victim._id}`)
      .set(auth(adminToken))
      .send({ status: 'inactive' });
    assert.equal(deactivate.status, 200);

    const after = await request(app).get('/api/v1/customers').set(auth(token));
    assert.equal(after.status, 403);
    assert.equal(after.body.error.code, 'ACCOUNT_INACTIVE');
  });
});
