/**
 * Password hashing with scrypt (Node's built-in, memory-hard KDF).
 *
 * Format: scrypt$N$r$p$salt(base64)$hash(base64)
 *  - N=2^15, r=8, p=1 => ~32 MB per hash, ~50-100 ms on modest hardware.
 *  - Parameters are stored per-hash, so they can be raised later and old
 *    hashes are transparently upgraded on next successful login.
 *
 * bcrypt/argon2 were avoided to keep the runtime dependency-free in sandboxes
 * that cannot compile native modules. scrypt is FIPS-appropriate for this use
 * case and ships with Node.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);

export const SCRYPT_PARAMS = Object.freeze({ N: 2 ** 15, r: 8, p: 1, keylen: 64 });
export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;

const encode = buffer => buffer.toString('base64url');

export async function hashPassword(password, params = SCRYPT_PARAMS) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error('Password is too short to hash');
  }
  const salt = randomBytes(16);
  const derived = await scrypt(password.normalize('NFKC'), salt, params.keylen, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: 256 * 1024 * 1024
  });
  return `scrypt$${params.N}$${params.r}$${params.p}$${encode(salt)}$${encode(derived)}`;
}

/** Returns {valid, needsRehash}. Never throws on malformed stored hashes. */
export async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return { valid: false, needsRehash: false };
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return { valid: false, needsRehash: false };
  const [, N, r, p, saltB64, hashB64] = parts;
  const params = { N: Number(N), r: Number(r), p: Number(p), keylen: Buffer.from(hashB64, 'base64url').length };
  if (!Number.isInteger(params.N) || !Number.isInteger(params.r) || !Number.isInteger(params.p)) {
    return { valid: false, needsRehash: false };
  }
  const salt = Buffer.from(saltB64, 'base64url');
  const expected = Buffer.from(hashB64, 'base64url');
  const derived = await scrypt(password.normalize('NFKC'), salt, params.keylen, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: 256 * 1024 * 1024
  });
  const valid = derived.length === expected.length && timingSafeEqual(derived, expected);
  const needsRehash = valid && (params.N < SCRYPT_PARAMS.N || params.p < SCRYPT_PARAMS.p);
  return { valid, needsRehash };
}

/**
 * Sign-in flow uses this when the email does not exist, so response timing does
 * not reveal which emails are registered.
 */
export const DUMMY_HASH =
  'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$' +
  'Y2FsaWJyYXRpb24tb25seS1kdW1teS1oYXNoLWRvLW5vdC11c2UtaW4tcHJvZHVjdGlvbg';
