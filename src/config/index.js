/**
 * Central configuration. Everything the process needs comes from here, and the
 * process refuses to start with an invalid/unsafe configuration.
 */
import 'dotenv/config';
import { z } from 'zod';

const isProd = value => value === 'production';
const csv = value =>
  String(value ?? '')
    .split(',')
    .map(part => part.trim())
    .filter(Boolean);

const booleanish = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform(value => value === true || value === 'true' || value === '1');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    HOST: z.string().min(1).default('0.0.0.0'),
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),

    MONGODB_URI: z
      .string()
      .min(1)
      .refine(v => /^mongodb(\+srv)?:\/\//.test(v), 'must start with mongodb:// or mongodb+srv://'),
    MONGODB_SERVER_SELECTION_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10000),
    /**
     * Database name. Required in non-test environments: MongoDB silently falls
     * back to a database called "test" when the URI has no path, which is an
     * easy way to write production data into the wrong place.
     */
    MONGODB_DB_NAME: z.string().default(''),

    JWT_ACCESS_SECRET: z
      .string()
      .min(32, 'must be at least 32 characters (use: openssl rand -hex 48)')
      .refine(v => v !== 'replace-me-with-a-random-64-character-hex-string-000000' || !isProd(process.env.NODE_ENV), 'the example secret cannot be used in production'),
    ACCESS_TOKEN_TTL: z.string().regex(/^\d+[smhd]$/, 'use a value like 15m').default('15m'),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
    COOKIE_SECURE: booleanish.default(false),
    COOKIE_SAMESITE: z.enum(['strict', 'lax', 'none']).default('strict'),
    COOKIE_PREFIX: z.string().regex(/^[a-z0-9_-]+$/i).default('acw'),

    CORS_ORIGINS: z.string().default('http://localhost:5173'),

    RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
    RATE_LIMIT_MAX: z.coerce.number().int().min(10).default(600),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(3).default(10),
    PUBLIC_ENQUIRY_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(5),

    STORAGE_DRIVER: z.enum(['local', 'memory', 's3']).default('local'),
    LOCAL_UPLOAD_DIR: z.string().min(1).default('.local-uploads'),
    MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).max(25 * 1024 * 1024).default(5 * 1024 * 1024),
    MAX_UPLOAD_FILES: z.coerce.number().int().min(1).max(10).default(3),
    S3_BUCKET: z.string().default(''),
    S3_REGION: z.string().default('ap-south-1'),
    S3_PREFIX: z.string().default(''),
    S3_ENDPOINT: z.string().default(''),

    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    LOG_PRETTY: booleanish.default(false),

    SEED_ADMIN_EMAIL: z.string().default(''),
    SEED_ADMIN_PASSWORD: z.string().default(''),
    FICTIONAL_SEED_FORCE: booleanish.default(false)
  })
  .superRefine((env, ctx) => {
    if (isProd(env.NODE_ENV)) {
      if (!env.COOKIE_SECURE) {
        ctx.addIssue({ code: 'custom', path: ['COOKIE_SECURE'], message: 'must be true in production' });
      }
      if (env.COOKIE_SAMESITE === 'none' && !env.COOKIE_SECURE) {
        ctx.addIssue({ code: 'custom', path: ['COOKIE_SAMESITE'], message: 'none requires secure cookies' });
      }
      if (env.STORAGE_DRIVER === 'local') {
        ctx.addIssue({
          code: 'custom',
          path: ['STORAGE_DRIVER'],
          message: 'local disk storage is not allowed in production; use s3'
        });
      }
      if (env.STORAGE_DRIVER === 'memory') {
        ctx.addIssue({ code: 'custom', path: ['STORAGE_DRIVER'], message: 'memory storage is test-only' });
      }
    }
    if (env.STORAGE_DRIVER === 's3' && (!env.S3_BUCKET || !env.S3_REGION)) {
      ctx.addIssue({ code: 'custom', path: ['S3_BUCKET'], message: 'S3_BUCKET and S3_REGION are required when STORAGE_DRIVER=s3' });
    }
    if (env.NODE_ENV !== 'test' && !env.MONGODB_DB_NAME.trim() && !/^mongodb(\+srv):\/\/[^/]+\/([A-Za-z0-9_-]+)(\?|$)/.test(env.MONGODB_URI)) {
      ctx.addIssue({
        code: 'custom',
        path: ['MONGODB_DB_NAME'],
        message: 'is required (or put the database name in MONGODB_URI, e.g. .../acw?retryWrites=true)'
      });
    }
    const origins = csv(env.CORS_ORIGINS);
    if (origins.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['CORS_ORIGINS'], message: 'at least one origin is required' });
    }
    for (const origin of origins) {
      if (origin === '*') {
        ctx.addIssue({ code: 'custom', path: ['CORS_ORIGINS'], message: 'wildcard origins are not allowed' });
      } else if (!/^https?:\/\/[^/]+$/.test(origin)) {
        ctx.addIssue({ code: 'custom', path: ['CORS_ORIGINS'], message: `invalid origin "${origin}" (expected https://host[:port])` });
      }
    }
  });

/**
 * @param {NodeJS.ProcessEnv} [source]
 * @returns {{env: object, corsOrigins: string[]}}
 */
export function loadConfig(source = process.env) {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map(issue => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`);
    const error = new Error(`Invalid configuration:\n${lines.join('\n')}`);
    error.name = 'ConfigError';
    error.issues = parsed.error.issues;
    throw error;
  }
  const env = parsed.data;
  return {
    env,
    corsOrigins: csv(env.CORS_ORIGINS),
    isProd: isProd(env.NODE_ENV),
    isTest: env.NODE_ENV === 'test'
  };
}

let cached = null;

/** Loads configuration once per process. */
export function getConfig() {
  if (!cached) cached = loadConfig();
  return cached;
}

/** True when running with in-memory schemas/connection (unit & integration tests). */
export const usingMemoryDb = () => process.env.ACW_MEMORY_DB === '1';
