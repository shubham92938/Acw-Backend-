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
  resetData,
  TINY_PNG,
  TINY_PDF
} from '../helpers/harness.js';

describe('files: upload, access control and authorized download', () => {
  let managerToken;
  let engineer;
  let engineerToken;
  let outsiderEngineerToken;
  let customerA;
  let customerB;
  let projectA;
  let projectB;

  before(async () => {
    await boot();
    await resetData();
    const manager = await makeUser({ role: 'manager' });
    ({ token: managerToken } = await loginAs(manager));
    const other = await makeUser({ role: 'engineer' });
    ({ token: outsiderEngineerToken } = await loginAs(other));
    engineer = await makeUser({ role: 'engineer' });
    ({ token: engineerToken } = await loginAs(engineer));

    customerA = await createCustomerAs(managerToken, { name: 'File Customer A' });
    customerB = await createCustomerAs(managerToken, { name: 'File Customer B' });
    projectA = await createProjectAs(managerToken, customerA.id, { name: 'File Project A' });
    projectB = await createProjectAs(managerToken, customerB.id, { name: 'File Project B' });

    await request(app)
      .post(`/api/v1/projects/${projectA.id}/assignments`)
      .set(auth(managerToken))
      .send({ userId: String(engineer._id), role: 'engineer' });
  });
  after(async () => {
    await disconnect({ resetMemory: true });
  });

  const upload = (token, fields, buffer = TINY_PNG, filename = 'photo.png', contentType = 'image/png') => {
    const req = request(app).post('/api/v1/files').set(auth(token));
    for (const [key, value] of Object.entries(fields)) req.field(key, String(value));
    return req.attach('file', buffer, { filename, contentType });
  };

  it('uploads a house image and links it to the project and customer', async () => {
    const response = await upload(managerToken, {
      projectId: projectA.id,
      category: 'house_image',
      title: 'Front elevation concept'
    });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const file = response.body.data[0];
    assert.equal(file.projectId, projectA.id);
    assert.equal(file.customerId, customerA.id);
    assert.equal(file.mimeType, 'image/png');
    assert.match(file.downloadUrl, /^\/api\/v1\/files\/.+\/download$/);
    assert.equal(file.storageKey, undefined, 'storage keys must never be exposed');
  });

  it('serves the file only to users with project access', async () => {
    const created = await upload(managerToken, { projectId: projectA.id, category: 'site_photo', title: 'Site photo' });
    const id = created.body.data[0].id;

    const allowed = await request(app).get(`/api/v1/files/${id}/download`).set(auth(engineerToken)).buffer(true);
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers['content-type'], 'image/png');
    assert.match(String(allowed.headers['cache-control']), /no-store/);

    const denied = await request(app).get(`/api/v1/files/${id}/download`).set(auth(outsiderEngineerToken));
    assert.equal(denied.status, 403);

    const anonymous = await request(app).get(`/api/v1/files/${id}/download`);
    assert.equal(anonymous.status, 401);
  });

  it('never exposes files through a guessed project id', async () => {
    const created = await upload(managerToken, { projectId: projectA.id, category: 'drawing', title: 'Plan', }, TINY_PDF, 'plan.pdf', 'application/pdf');
    const id = created.body.data[0].id;
    const list = await request(app).get(`/api/v1/files?projectId=${projectB.id}`).set(auth(outsiderEngineerToken));
    assert.equal(list.status, 403);
    const direct = await request(app).get(`/api/v1/files/${id}`).set(auth(outsiderEngineerToken));
    assert.equal(direct.status, 403);
  });

  it('rejects a file whose bytes are not the declared type', async () => {
    const response = await upload(managerToken, { projectId: projectA.id, category: 'house_image', title: 'Fake' }, Buffer.from('<html>not an image</html>'), 'evil.png', 'image/png');
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  });

  it('rejects a PDF for a house image category', async () => {
    const response = await upload(managerToken, { projectId: projectA.id, category: 'house_image', title: 'Wrong type' }, TINY_PDF, 'doc.pdf', 'application/pdf');
    assert.equal(response.status, 415);
  });

  it('rejects unsupported file types at the multer layer', async () => {
    const response = await upload(managerToken, { projectId: projectA.id, category: 'other', title: 'Script' }, Buffer.from('#!/bin/sh\nrm -rf /'), 'x.sh', 'application/x-sh');
    assert.equal(response.status, 415);
    assert.equal(response.body.error.code, 'UNSUPPORTED_MEDIA_TYPE');
  });

  it('rejects oversized files', async () => {
    const big = Buffer.concat([TINY_PNG, Buffer.alloc(5 * 1024 * 1024 + 10)]);
    const response = await upload(managerToken, { projectId: projectA.id, category: 'house_image', title: 'Huge' }, big, 'huge.png', 'image/png');
    assert.equal(response.status, 413);
  });

  it('requires a project and a known category', async () => {
    const missing = await upload(managerToken, { category: 'house_image', title: 'No project' });
    assert.equal(missing.status, 400);
    const badCategory = await upload(managerToken, { projectId: projectA.id, category: 'warehouse_stock', title: 'Nope' });
    assert.equal(badCategory.status, 400);
  });

  it('versions repeat drawings and keeps both files', async () => {
    const v1 = await upload(managerToken, { projectId: projectA.id, category: 'drawing', title: 'Ground floor' }, TINY_PDF, 'g1.pdf', 'application/pdf');
    const v2 = await upload(managerToken, { projectId: projectA.id, category: 'drawing', title: 'Ground floor' }, TINY_PDF, 'g2.pdf', 'application/pdf');
    assert.equal(v1.body.data[0].version, 1);
    assert.equal(v2.body.data[0].version, 2);
    assert.equal(v2.body.data[0].previousVersionId, v1.body.data[0].id);
  });

  it('appears in the document library listing for the same project', async () => {
    const list = await request(app).get(`/api/v1/files/projects/${projectA.id}`).set(auth(engineerToken));
    assert.equal(list.status, 200);
    assert.ok(list.body.data.length >= 3);
    assert.ok(list.body.data.every(file => file.projectId === projectA.id));
  });

  it('filters the library by category and paginates', async () => {
    const drawings = await request(app).get(`/api/v1/files?projectId=${projectA.id}&category=drawing&limit=1`).set(auth(managerToken));
    assert.equal(drawings.status, 200);
    assert.equal(drawings.body.data.length, 1);
    assert.equal(drawings.body.data[0].category, 'drawing');
    assert.ok(drawings.body.meta.total >= 2);
  });

  it('supports authorized range requests for large files', async () => {
    const created = await upload(managerToken, { projectId: projectA.id, category: 'other', title: 'Range test' }, TINY_PNG);
    const id = created.body.data[0].id;
    const response = await request(app)
      .get(`/api/v1/files/${id}/download`)
      .set(auth(managerToken))
      .set('Range', 'bytes=0-3')
      .buffer(true);
    assert.equal(response.status, 206);
    assert.equal(response.body.length, 4);
  });

  it('archiving removes the file from listings and downloads', async () => {
    const created = await upload(managerToken, { projectId: projectA.id, category: 'other', title: 'Delete me' });
    const id = created.body.data[0].id;
    const deleted = await request(app).delete(`/api/v1/files/${id}`).set(auth(managerToken));
    assert.equal(deleted.status, 204);
    const after = await request(app).get(`/api/v1/files/${id}/download`).set(auth(managerToken));
    assert.equal(after.status, 404);
    const list = await request(app).get(`/api/v1/files?projectId=${projectA.id}`).set(auth(managerToken));
    assert.equal(list.body.data.some(file => file.id === id), false);
  });

  it('blocks uploads to a project the user is not assigned to', async () => {
    const response = await upload(outsiderEngineerToken, { projectId: projectA.id, category: 'house_image', title: 'Sneaky' });
    assert.equal(response.status, 403);
  });

  it('blocks cross-project customer spoofing', async () => {
    const response = await upload(managerToken, {
      projectId: projectA.id,
      customerId: customerB.id,
      category: 'house_image',
      title: 'Mismatch'
    });
    assert.equal(response.status, 422);
    assert.equal(response.body.error.code, 'CUSTOMER_PROJECT_MISMATCH');
  });
});
