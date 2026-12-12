/**
 * File storage abstraction.
 *
 * Drivers:
 *   local  — development only; writes under LOCAL_UPLOAD_DIR. Refused in prod.
 *   memory — tests only.
 *   s3     — production; requires `npm i @aws-sdk/client-s3`.
 *
 * The database never stores file bytes, only metadata + an opaque storage key.
 * Downloads always go through an authorized API route (never a public bucket
 * URL), so revoking access is immediate.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';

const memoryBlobs = new Map();

/** Map of allowed MIME types -> extensions. Anything else is rejected. */
export const ALLOWED_TYPES = Object.freeze({
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf'
});

export const IMAGE_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);
export const DOCUMENT_TYPES = Object.freeze(Object.keys(ALLOWED_TYPES));

/**
 * Content sniffing — never trust the client-supplied Content-Type.
 * Returns the detected MIME type or null.
 */
export function sniffMime(buffer) {
  if (!buffer || buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  // WEBP: "RIFF" .... "WEBP"
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  // PDF: "%PDF-"
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  return null;
}

export function makeStorageKey(prefix, mimeType) {
  const ext = ALLOWED_TYPES[mimeType] || '';
  const date = new Date().toISOString().slice(0, 7); // YYYY-MM
  return `${prefix.replace(/^\/+|\/+$/g, '')}/${date}/${randomUUID()}${ext}`;
}

class LocalDriver {
  constructor({ dir }) {
    this.dir = path.resolve(process.cwd(), dir);
  }
  resolve(key) {
    const full = path.resolve(this.dir, key);
    if (!full.startsWith(this.dir + path.sep)) throw new Error('Invalid storage key');
    return full;
  }
  async put(key, buffer) {
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, buffer, { mode: 0o600 });
    return { key, size: buffer.length };
  }
  async stream(key, { start = 0, end } = {}) {
    const full = this.resolve(key);
    const info = await stat(full);
    return { stream: createReadStream(full, { start, end }), size: info.size, totalSize: info.size };
  }
  async delete(key) {
    await unlink(this.resolve(key)).catch(() => {});
  }
  async exists(key) {
    return stat(this.resolve(key)).then(() => true).catch(() => false);
  }
  /** Streaming write (used with multer disk storage replacement if needed). */
  async putStream(key, readable) {
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true });
    await new Promise((resolve, reject) => {
      const out = createWriteStream(full, { mode: 0o600 });
      readable.pipe(out);
      out.on('finish', resolve);
      out.on('error', reject);
      readable.on('error', reject);
    });
    const info = await stat(full);
    return { key, size: info.size };
  }
}

class MemoryDriver {
  async put(key, buffer) {
    memoryBlobs.set(key, Buffer.from(buffer));
    return { key, size: buffer.length };
  }
  async stream(key, { start = 0, end } = {}) {
    const data = memoryBlobs.get(key);
    if (!data) throw new Error('Blob not found');
    const slice = data.subarray(start, end == null ? data.length : end + 1);
    return { stream: Readable.from(slice), size: slice.length, totalSize: data.length };
  }
  async delete(key) {
    memoryBlobs.delete(key);
  }
  async exists(key) {
    return memoryBlobs.has(key);
  }
}

class S3Driver {
  constructor(env) {
    this.env = env;
    this.client = null;
    this.prefix = env.S3_PREFIX || '';
  }
  async sdk() {
    if (this.client) return this.client;
    let mod;
    try {
      mod = await import('@aws-sdk/client-s3');
    } catch {
      throw Object.assign(new Error('STORAGE_DRIVER=s3 requires the @aws-sdk/client-s3 package'), { status: 500 });
    }
    this.client = {
      mod,
      client: new mod.S3Client({
        region: this.env.S3_REGION,
        ...(this.env.S3_ENDPOINT ? { endpoint: this.env.S3_ENDPOINT, forcePathStyle: true } : {})
      })
    };
    return this.client;
  }
  key(key) {
    return `${this.prefix}${key}`;
  }
  async put(key, buffer, mimeType) {
    const { mod, client } = await this.sdk();
    await client.send(
      new mod.PutObjectCommand({
        Bucket: this.env.S3_BUCKET,
        Key: this.key(key),
        Body: buffer,
        ContentType: mimeType,
        ServerSideEncryption: 'AES256'
      })
    );
    return { key, size: buffer.length };
  }
  async stream(key, { start = 0, end } = {}) {
    const { mod, client } = await this.sdk();
    const response = await client.send(
      new mod.GetObjectCommand({
        Bucket: this.env.S3_BUCKET,
        Key: this.key(key),
        ...(start || end != null ? { Range: `bytes=${start}-${end ?? ''}` } : {})
      })
    );
    // S3 returns the range length in ContentLength and the object size in ContentRange.
    const rangeTotal = /\/(\d+)$/.exec(response.ContentRange || '');
    return {
      stream: response.Body,
      size: response.ContentLength ?? 0,
      totalSize: rangeTotal ? Number(rangeTotal[1]) : response.ContentLength ?? 0
    };
  }
  async delete(key) {
    const { mod, client } = await this.sdk();
    await client.send(new mod.DeleteObjectCommand({ Bucket: this.env.S3_BUCKET, Key: this.key(key) }));
  }
  async exists(key) {
    const { mod, client } = await this.sdk();
    try {
      await client.send(new mod.HeadObjectCommand({ Bucket: this.env.S3_BUCKET, Key: this.key(key) }));
      return true;
    } catch {
      return false;
    }
  }
}

let driver = null;

export function initStorage(config) {
  const { env } = config;
  if (env.STORAGE_DRIVER === 's3') driver = new S3Driver(env);
  else if (env.STORAGE_DRIVER === 'local') driver = new LocalDriver({ dir: env.LOCAL_UPLOAD_DIR });
  else driver = new MemoryDriver();
  return driver;
}

export function getStorage() {
  if (!driver) throw new Error('Storage not initialised');
  return driver;
}

/** Test helper. */
export function resetMemoryStorage() {
  memoryBlobs.clear();
}
