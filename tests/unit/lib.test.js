import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatMoney, netOf, quantityEquals, quantityGreaterThan, roundQuantity, rupeesInput } from '../../src/lib/money.js';
import { hashPassword, verifyPassword } from '../../src/lib/password.js';
import { sniffMime } from '../../src/services/storage.js';
import { hasCapability, ROLE } from '../../src/lib/roles.js';
import { parseSort, escapeRegex } from '../../src/schemas/common.js';
import { safeFilename } from '../../src/middleware/upload.js';
import { loadConfig } from '../../src/config/index.js';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

describe('money', () => {
  it('stores rupees as integer paise', () => {
    assert.equal(rupeesInput.parse(3857.5), 385750);
    assert.equal(rupeesInput.parse('3857.50'), 385750);
    assert.equal(rupeesInput.parse(0), 0);
  });

  it('rejects negative and non-numeric amounts', () => {
    assert.equal(rupeesInput.safeParse(-1).success, false);
    assert.equal(rupeesInput.safeParse('abc').success, false);
  });

  it('formats paise for display in Indian grouping', () => {
    assert.equal(formatMoney(385750), '3,857.50');
    assert.equal(formatMoney(100000000), '10,00,000.00');
    assert.equal(formatMoney(5), '0.05');
  });

  it('compares quantities with a tolerance for float noise', () => {
    assert.equal(quantityEquals(0.1 + 0.2, 0.3), true);
    assert.equal(roundQuantity(12.3456), 12.346);
    assert.equal(netOf(340, 20), 320);
    assert.equal(quantityGreaterThan(20, 0.0000001), true);
  });
});

describe('password hashing', () => {
  it('round-trips a password and rejects a wrong one', async () => {
    const hash = await hashPassword('CorrectHorse123');
    assert.match(hash, /^scrypt\$/);
    assert.equal((await verifyPassword('CorrectHorse123', hash)).valid, true);
    assert.equal((await verifyPassword('correcthorse123', hash)).valid, false);
  });

  it('produces a different hash each time (random salt)', async () => {
    const a = await hashPassword('SamePassword123');
    const b = await hashPassword('SamePassword123');
    assert.notEqual(a, b);
  });

  it('returns false rather than throwing on a malformed stored hash', async () => {
    assert.equal((await verifyPassword('x', 'not-a-hash')).valid, false);
    assert.equal((await verifyPassword('x', null)).valid, false);
  });
});

describe('file type sniffing', () => {
  it('detects png and pdf from bytes', () => {
    assert.equal(sniffMime(TINY_PNG), 'image/png');
    assert.equal(sniffMime(Buffer.from('%PDF-1.7\n...')), 'application/pdf');
  });

  it('rejects disguised content', () => {
    assert.equal(sniffMime(Buffer.from('<script>alert(1)</script>')), null);
    assert.equal(sniffMime(Buffer.from('GIF89a')), null);
    assert.equal(sniffMime(Buffer.alloc(2)), null);
  });

  it('sanitises file names', () => {
    // Path separators are neutralised; no traversal can survive.
    assert.equal(safeFilename('../../etc/passwd').includes('/'), false);
    assert.equal(safeFilename('../../etc/passwd'), '..-..-etc-passwd');
    assert.equal(safeFilename('C:\\temp\\a.png'), 'C:-temp-a.png');
    assert.equal(safeFilename(''), 'file');
    assert.ok(safeFilename('x'.repeat(500)).length <= 180);
  });
});

describe('roles', () => {
  it('grants admins everything and restricts supervisors', () => {
    assert.equal(hasCapability(ROLE.ADMIN, 'finance:read'), true);
    assert.equal(hasCapability(ROLE.SUPERVISOR, 'finance:write'), false);
    assert.equal(hasCapability(ROLE.SUPERVISOR, 'attendance:write'), true);
    assert.equal(hasCapability(ROLE.SALES, 'project:write'), false);
    assert.equal(hasCapability(ROLE.ACCOUNTANT, 'finance:approve'), true);
  });
});

describe('query helpers', () => {
  it('parses sort strings safely against an allow-list', () => {
    assert.deepEqual(parseSort('-createdAt,name', ['createdAt', 'name'], { _id: 1 }), { createdAt: -1, name: 1 });
    assert.deepEqual(parseSort('password', ['createdAt'], { createdAt: -1 }), { createdAt: -1 });
  });

  it('escapes regex metacharacters from user search input', () => {
    const pattern = new RegExp(escapeRegex('a.*b('), 'i');
    assert.equal(pattern.test('a.*b('), true);
    assert.equal(pattern.test('axxb'), false);
  });
});

describe('configuration validation', () => {
  const base = {
    NODE_ENV: 'test',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/x',
    JWT_ACCESS_SECRET: 'a'.repeat(48),
    CORS_ORIGINS: 'http://localhost:5173'
  };

  it('accepts a valid minimal configuration', () => {
    assert.equal(loadConfig(base).env.PORT, 4000);
  });

  it('refuses a short JWT secret', () => {
    assert.throws(() => loadConfig({ ...base, JWT_ACCESS_SECRET: 'short' }), /at least 32/);
  });

  it('refuses a wildcard CORS origin', () => {
    assert.throws(() => loadConfig({ ...base, CORS_ORIGINS: '*' }), /wildcard/);
  });

  it('refuses local disk storage in production', () => {
    assert.throws(
      () => loadConfig({ ...base, NODE_ENV: 'production', COOKIE_SECURE: 'true', STORAGE_DRIVER: 'local' }),
      /local disk storage/
    );
  });

  it('refuses insecure cookies in production', () => {
    assert.throws(
      () => loadConfig({ ...base, NODE_ENV: 'production', STORAGE_DRIVER: 's3', S3_BUCKET: 'b', COOKIE_SECURE: 'false' }),
      /COOKIE_SECURE/
    );
  });

  it('refuses s3 storage without a bucket', () => {
    assert.throws(() => loadConfig({ ...base, STORAGE_DRIVER: 's3' }), /S3_BUCKET/);
  });

  it('refuses a MongoDB URI with no database name (avoids the silent "test" db)', () => {
    assert.throws(
      () =>
        loadConfig({
          ...base,
          NODE_ENV: 'development',
          MONGODB_URI: 'mongodb+srv://user:pass@cluster0.example.mongodb.net/'
        }),
      /MONGODB_DB_NAME/
    );
  });

  it('accepts the database name from the URI path or from MONGODB_DB_NAME', () => {
    assert.equal(
      loadConfig({
        ...base,
        NODE_ENV: 'development',
        MONGODB_URI: 'mongodb+srv://user:pass@cluster0.example.mongodb.net/acw?retryWrites=true'
      }).env.MONGODB_DB_NAME,
      ''
    );
    assert.equal(
      loadConfig({
        ...base,
        NODE_ENV: 'development',
        MONGODB_URI: 'mongodb+srv://user:pass@cluster0.example.mongodb.net/',
        MONGODB_DB_NAME: 'acw'
      }).env.MONGODB_DB_NAME,
      'acw'
    );
  });
});
