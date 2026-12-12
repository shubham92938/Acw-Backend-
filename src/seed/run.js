#!/usr/bin/env node
/**
 * Fictional seed runner.
 *
 * Refuses to run in production. Refuses to touch a database that already holds
 * non-fictional data unless FICTIONAL_SEED_FORCE=true is set explicitly, so it
 * can never overwrite real records.
 */
import { loadConfig } from '../config/index.js';
import { connect, disconnect, collection, timestamps } from '../db/index.js';
import { buildFictionalSeed, FICTIONAL_MARKER } from './fictional.js';
import { hashPassword } from '../lib/password.js';

const DEMO_PASSWORD = 'FictionalDemo123';

async function main() {
  const config = loadConfig();
  if (config.isProd) {
    console.error('Refusing to seed: NODE_ENV=production. Fictional data is never written to production.');
    process.exit(1);
  }
  await connect(config);

  const existingUsers = await collection('users').countDocuments({});
  if (existingUsers > 0 && !config.env.FICTIONAL_SEED_FORCE) {
    console.error(
      `Refusing to seed: the database already has ${existingUsers} user account(s).\n` +
        'This prevents overwriting real data. Re-run with FICTIONAL_SEED_FORCE=true only if this is a\n' +
        'throwaway demo database.'
    );
    process.exit(1);
  }

  const seed = buildFictionalSeed();
  const now = new Date();

  const passwordHash = await hashPassword(DEMO_PASSWORD);
  for (const user of seed.users) {
    await collection('users').insertOne({
      ...user,
      passwordHash,
      status: 'active',
      tokenVersion: 0,
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: null,
      mustChangePassword: true,
      seedMarker: FICTIONAL_MARKER,
      audit: { createdBy: 'fictional-seed' },
      ...timestamps(now)
    });
  }
  for (const customer of seed.customers) {
    await collection('customers').insertOne({ ...customer, createdBy: seed.users[0]._id, seedMarker: FICTIONAL_MARKER, ...timestamps(now) });
  }
  for (const project of seed.projects) {
    await collection('projects').insertOne({
      ...project,
      actualCompletionDate: null,
      ownership: { createdBy: seed.users[0]._id, customerId: project.customerId },
      seedMarker: FICTIONAL_MARKER,
      ...timestamps(now)
    });
  }
  for (const assignment of seed.assignments) {
    await collection('projectAssignments').insertOne({
      ...assignment,
      assignedAt: now,
      assignedBy: seed.users[0]._id,
      revokedAt: null,
      seedMarker: FICTIONAL_MARKER,
      ...timestamps(now)
    });
  }
  for (const stage of seed.stages) {
    await collection('projectStages').insertOne({
      ...stage,
      assigneeUserId: null,
      assigneeName: null,
      actualStart: null,
      actualEnd: null,
      notes: 'Fictional stage for demonstration.',
      seedMarker: FICTIONAL_MARKER,
      ...timestamps(now)
    });
  }
  for (const material of seed.materials) {
    await collection('materials').insertOne({ ...material, imageFileId: null, seedMarker: FICTIONAL_MARKER, ...timestamps(now) });
  }
  for (const plan of seed.materialPlans) {
    await collection('materialPlans').insertOne({ ...plan, notes: 'Fictional plan.', seedMarker: FICTIONAL_MARKER, ...timestamps(now) });
  }
  for (const supply of seed.materialSupplies) {
    await collection('materialSupplies').insertOne({ ...supply, notes: 'Fictional supply record.', seedMarker: FICTIONAL_MARKER, ...timestamps(now) });
  }
  for (const worker of seed.workers) {
    await collection('workers').insertOne({ ...worker, seedMarker: FICTIONAL_MARKER, ...timestamps(now) });
  }
  for (const row of seed.attendance) {
    await collection('attendance').insertOne({ ...row, seedMarker: FICTIONAL_MARKER, ...timestamps(now) });
  }

  console.log('Fictional seed inserted. All records are labelled FICTIONAL-SEED.');
  console.log(`Demo accounts (password for all: ${DEMO_PASSWORD}):`);
  for (const user of seed.users) console.log(`  - ${user.email} (${user.role})`);
  console.log('These accounts must not be used outside a demo environment.');
  await disconnect();
}

main().catch(async error => {
  console.error(error.message);
  await disconnect().catch(() => {});
  process.exit(1);
});
