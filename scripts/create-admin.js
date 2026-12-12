#!/usr/bin/env node
/**
 * Creates the first administrator. Never invents a password and never writes
 * one to disk: either pass SEED_ADMIN_PASSWORD in the environment or the script
 * prompts on TTY (input hidden).
 *
 *   SEED_ADMIN_EMAIL=you@example.com npm run create-admin
 */
import readline from 'node:readline';
import { loadConfig } from '../src/config/index.js';
import { connect, disconnect } from '../src/db/index.js';
import { createUser, findUserByEmail } from '../src/services/authService.js';
import { MIN_PASSWORD_LENGTH } from '../src/lib/password.js';

function promptHidden(question) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const onData = char => {
      if (['\n', '\r', '\u0004'].includes(char.toString())) {
        process.stdin.removeListener('data', onData);
      } else {
        readline.clearLine(process.stdout, 0);
        readline.cursorTo(process.stdout, 0);
        process.stdout.write(question);
      }
    };
    process.stdin.on('data', onData);
    rl.question(question, answer => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function main() {
  const config = loadConfig();
  await connect(config);
  const email = (process.env.SEED_ADMIN_EMAIL || process.argv[2] || '').trim().toLowerCase();
  if (!email) {
    console.error('Set SEED_ADMIN_EMAIL (or pass it as the first argument).');
    process.exit(1);
  }
  if (await findUserByEmail(email)) {
    console.error('A user with that email already exists. Nothing was changed.');
    process.exit(1);
  }
  const password =
    process.env.SEED_ADMIN_PASSWORD ||
    (process.stdin.isTTY ? await promptHidden(`Password for ${email} (min ${MIN_PASSWORD_LENGTH} chars): `) : '');
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    console.error(`A password of at least ${MIN_PASSWORD_LENGTH} characters is required.`);
    process.exit(1);
  }
  const name = process.env.SEED_ADMIN_NAME || 'Administrator';
  const user = await createUser({ name, email, password, role: 'admin' });
  console.log(`Created admin ${user.email} (${user._id}). Sign in and change the password if it was shared.`);
  await disconnect();
}

main().catch(async error => {
  console.error(error.message);
  await disconnect().catch(() => {});
  process.exit(1);
});
