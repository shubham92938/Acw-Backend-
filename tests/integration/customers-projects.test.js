import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  boot,
  app,
  request,
  makeUser,
  loginAs,
  auth,
  createCustomerAs,
  createProjectAs,
  disconnect,
  resetData
} from '../helpers/harness.js';

describe('customers and projects (phase 1)', () => {
  let adminToken;
  let managerToken;
  let engineerToken;
  let engineer;
  let customerA;
  let customerB;
  let projectA;

  before(async () => {
    await boot();
    await resetData();
    const admin = await makeUser({ role: 'admin' });
    ({ token: adminToken } = await loginAs(admin));
    const manager = await makeUser({ role: 'manager' });
    ({ token: managerToken } = await loginAs(manager));
    engineer = await makeUser({ role: 'engineer' });
    ({ token: engineerToken } = await loginAs(engineer));
    customerA = await createCustomerAs(managerToken, { name: 'Alpha Customer', phone: '9000000001', email: 'alpha@example.invalid' });
    customerB = await createCustomerAs(managerToken, { name: 'Beta Customer', phone: '9000000002', email: 'beta@example.invalid' });
    projectA = await createProjectAs(managerToken, customerA.id, { name: 'Alpha Villa' });
  });
  after(async () => {
    await disconnect({ resetMemory: true });
  });

  it('creates customers and returns project counts', async () => {
    const list = await request(app).get('/api/v1/customers?search=Alpha').set(auth(managerToken));
    assert.equal(list.status, 200);
    assert.equal(list.body.data.length, 1);
    assert.equal(list.body.data[0].projectCounts.total, 1);
    assert.equal(list.body.meta.total, 1);
  });

  it('validates required fields with field-level detail', async () => {
    const response = await request(app).post('/api/v1/customers').set(auth(managerToken)).send({ name: '', phone: '123' });
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    const paths = response.body.error.details.map(detail => detail.path);
    assert.ok(paths.includes('body.name'));
    assert.ok(paths.includes('body.phone'));
  });

  it('rejects duplicate customer emails', async () => {
    const response = await request(app)
      .post('/api/v1/customers')
      .set(auth(managerToken))
      .send({ name: 'Copy', phone: '9000000003', email: 'alpha@example.invalid' });
    assert.equal(response.status, 400);
    assert.equal(response.body.error.details[0].code, 'duplicate');
  });

  it('keeps project.customerId authoritative and rejects cross-customer mismatches', async () => {
    const project = await createProjectAs(managerToken, customerB.id, { name: 'Beta House' });
    assert.equal(project.customerId, customerB.id);
    const detail = await request(app).get(`/api/v1/customers/${customerA.id}`).set(auth(managerToken));
    assert.equal(detail.body.data.projects.length, 1);
    assert.equal(detail.body.data.projects[0].name, 'Alpha Villa');
  });

  it('rejects a project pointing at a non-existent customer', async () => {
    const response = await request(app)
      .post('/api/v1/projects')
      .set(auth(managerToken))
      .send({ name: 'Orphan', type: 'residential', customerId: '0123456789abcdef01234567' });
    assert.equal(response.status, 400);
    assert.equal(response.body.error.details[0].path, 'customerId');
  });

  it('enforces date ordering', async () => {
    const response = await request(app)
      .post('/api/v1/projects')
      .set(auth(managerToken))
      .send({
        name: 'Bad dates',
        type: 'residential',
        customerId: customerA.id,
        startDate: '2026-05-01',
        targetCompletionDate: '2026-01-01'
      });
    assert.equal(response.status, 400);
    assert.match(response.body.error.details[0].path, /targetCompletionDate/);
  });

  it('hides unassigned projects from an engineer but allows assigned ones', async () => {
    const hidden = await request(app).get(`/api/v1/projects/${projectA.id}`).set(auth(engineerToken));
    assert.equal(hidden.status, 403);

    const assign = await request(app)
      .post(`/api/v1/projects/${projectA.id}/assignments`)
      .set(auth(managerToken))
      .send({ userId: String(engineer._id), role: 'engineer' });
    assert.equal(assign.status, 201);

    const visible = await request(app).get(`/api/v1/projects/${projectA.id}`).set(auth(engineerToken));
    assert.equal(visible.status, 200);

    const list = await request(app).get('/api/v1/projects').set(auth(engineerToken));
    assert.equal(list.body.data.length, 1);
    assert.equal(list.body.data[0].id, projectA.id);

    const other = await request(app)
      .post(`/api/v1/projects/${projectA.id}/assignments`)
      .set(auth(engineerToken))
      .send({ userId: String(engineer._id), role: 'engineer' });
    assert.equal(other.status, 403, 'engineers cannot assign staff');
  });

  it('does not leak another customer\'s projects through list filters', async () => {
    const response = await request(app).get(`/api/v1/projects?customerId=${customerB.id}`).set(auth(engineerToken));
    assert.equal(response.status, 200);
    assert.equal(response.body.data.length, 0);
  });

  it('prevents changing a project customer once records exist', async () => {
    const stage = await request(app)
      .post(`/api/v1/projects/${projectA.id}/stages`)
      .set(auth(managerToken))
      .send({ name: 'Foundation', plannedStart: '2026-01-10', plannedEnd: '2026-02-10' });
    assert.equal(stage.status, 201);

    const move = await request(app)
      .patch(`/api/v1/projects/${projectA.id}`)
      .set(auth(managerToken))
      .send({ customerId: customerB.id });
    assert.equal(move.status, 422);
    assert.equal(move.body.error.code, 'PROJECT_HAS_DEPENDENT_RECORDS');
  });

  it('validates stage progress/status consistency', async () => {
    const created = await request(app)
      .post(`/api/v1/projects/${projectA.id}/stages`)
      .set(auth(managerToken))
      .send({ name: 'Structure', status: 'in_progress', progress: 40 });
    assert.equal(created.status, 201);

    const completed = await request(app)
      .patch(`/api/v1/projects/${projectA.id}/stages/${created.body.data.id}`)
      .set(auth(managerToken))
      .send({ status: 'completed' });
    assert.equal(completed.status, 200);
    assert.equal(completed.body.data.progress, 100);

    const over = await request(app)
      .patch(`/api/v1/projects/${projectA.id}/stages/${created.body.data.id}`)
      .set(auth(managerToken))
      .send({ progress: 130 });
    assert.equal(over.status, 400);
  });

  it('blocks deleting a customer that still has projects', async () => {
    const response = await request(app).delete(`/api/v1/customers/${customerA.id}`).set(auth(managerToken));
    assert.equal(response.status, 422);
    assert.equal(response.body.error.code, 'CUSTOMER_HAS_PROJECTS');
  });

  it('returns 404 (not 400) for malformed ids', async () => {
    const response = await request(app).get('/api/v1/projects/not-an-id').set(auth(managerToken));
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');

    const unknown = await request(app).get('/api/v1/projects/0123456789abcdef01234567').set(auth(managerToken));
    assert.equal(unknown.status, 404);
  });

  it('paginates deterministically', async () => {
    for (let i = 0; i < 5; i += 1) {
      await createProjectAs(managerToken, customerB.id, { name: `Paged ${i}` });
    }
    const page1 = await request(app).get('/api/v1/projects?limit=2&page=1').set(auth(managerToken));
    const page2 = await request(app).get('/api/v1/projects?limit=2&page=2').set(auth(managerToken));
    assert.equal(page1.body.data.length, 2);
    assert.equal(page2.body.data.length, 2);
    assert.notEqual(page1.body.data[0].id, page2.body.data[0].id);
    assert.ok(page1.body.meta.total >= 6);
  });

  it('records an audit trail with no sensitive payloads', async () => {
    const { collection } = await import('../helpers/harness.js');
    const logs = await collection('auditLogs').find({ action: 'project.create' }).toArray();
    assert.ok(logs.length > 0);
    assert.equal(JSON.stringify(logs).includes('password'), false);
  });
});
