#!/usr/bin/env node
/**
 * MongoDB connectivity preflight.
 *
 *   npm run db:check
 *
 * Distinguishes the three failure modes that are otherwise hard to tell apart:
 *   1. wrong/incomplete connection URI (including a missing database name)
 *   2. DNS/network blocked before TLS (firewall, VPN, egress allow-list)
 *   3. Atlas authentication / IP allow-list rejection
 *
 * Prints no secrets.
 */
import { loadConfig } from '../src/config/index.js';
import { connect, disconnect, ping, databaseName, collection } from '../src/db/index.js';
import { ensureIndexes } from '../src/db/indexes.js';

const mask = uri => uri.replace(/\/\/([^@/]+)@/, '//***:***@');
const hostOf = uri => (/^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/.exec(uri)?.[1] || 'unknown');

function explain(error) {
  const message = `${error.message || ''}`;
  if (/ENOTFOUND|EAI_AGAIN/.test(message)) {
    return 'DNS failed — the cluster hostname could not be resolved from this machine.';
  }
  if (/ECONNREFUSED/.test(message)) {
    return 'Connection refused — a firewall, VPN or IP allow-list is blocking port 27017.';
  }
  if (/ECONNRESET|socket disconnected before secure TLS|SSL|tls/i.test(message)) {
    return 'TLS connection was reset — egress to MongoDB is blocked (proxy/firewall), or the IP is not allow-listed in Atlas.';
  }
  if (/Authentication failed|bad auth/i.test(message)) {
    return 'Authentication failed — check the database user and password (and URL-encode special characters).';
  }
  if (/not allowed to access|IP.*not.*whitelist|allowlist/i.test(message)) {
    return 'This IP address is not allow-listed in Atlas → Network Access.';
  }
  if (/No MongoDB database name/.test(message)) {
    return 'No database name. Add it to MONGODB_URI (…/acw?…) or set MONGODB_DB_NAME.';
  }
  if (/server selection timed out/i.test(message)) {
    return 'Server selection timed out — usually a blocked port 27017 or an incomplete SRV allow-list.';
  }
  return 'See the message below.';
}

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    console.error('✖ Configuration is invalid:\n' + error.message);
    process.exit(1);
  }

  const { env } = config;
  console.log('ACW · MongoDB preflight');
  console.log('  uri      :', mask(env.MONGODB_URI));
  console.log('  host     :', hostOf(env.MONGODB_URI));
  console.log('  database :', env.MONGODB_DB_NAME || '(from URI path)');
  console.log('  transport: TLS (mongodb+srv)' );
  console.log();

  try {
    await connect(config);
  } catch (error) {
    console.error('✖ Could not connect.\n');
    console.error('  reason :', explain(error));
    console.error('  detail :', (error.message || '').split('\n')[0]);
    console.error('\n  Fixes to try:');
    console.error('   - Atlas → Network Access → add this machine\'s public IP (or 0.0.0.0/0 for a quick test only)');
    console.error('   - confirm outbound TCP 27017 is allowed by your firewall/VPN');
    console.error('   - confirm the database user has readWrite on the database');
    await disconnect().catch(() => {});
    process.exit(1);
  }

  try {
    const result = await ping();
    console.log('✔ Connected ·', result.mode, '· database:', databaseName());
    const results = await ensureIndexes({ collection: name => collection(name) });
    const failures = results.filter(row => !row.ok);
    if (failures.length) {
      console.log('⚠ Some indexes could not be created:');
      for (const failure of failures) console.log('   -', failure.collection, ':', failure.error);
    } else {
      console.log('✔ Indexes applied to', results.length, 'collections');
    }
    const users = await collection('users').countDocuments({});
    console.log('✔ users collection reachable · documents:', users);
    if (users === 0) {
      console.log('\nNo staff accounts yet. Create the first administrator with:');
      console.log('  SEED_ADMIN_EMAIL=you@example.com npm run create-admin');
    }
    console.log('\nConnection verified.');
  } catch (error) {
    console.error('✖ Connected but a check failed.\n  reason :', explain(error));
    console.error('  detail :', (error.message || '').split('\n')[0]);
    process.exitCode = 1;
  } finally {
    await disconnect().catch(() => {});
  }
}

main();
