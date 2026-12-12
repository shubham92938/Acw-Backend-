import pino from 'pino';

/** Never logged, even if they appear in an object passed to the logger. */
const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  'password',
  '*.password',
  'passwordHash',
  '*.passwordHash',
  'tokenHash',
  '*.tokenHash',
  'refreshToken',
  '*.refreshToken',
  'accessToken',
  '*.accessToken',
  'JWT_ACCESS_SECRET',
  'body.password',
  'body.currentPassword',
  'body.newPassword',
  'body.token',
  'body.refreshToken'
];

/**
 * Pretty logs need the optional `pino-pretty` dev dependency. If it is missing
 * (e.g. a production install with --omit=dev) we silently fall back to JSON
 * rather than crashing the process.
 */
function shouldPrettyPrint(config) {
  if (!config.env.LOG_PRETTY || config.isTest) return false;
  try {
    import.meta.resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

export function createLogger(config, options = {}) {
  const { env } = config;
  return pino({
    level: options.level || env.LOG_LEVEL,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    base: { service: 'acw-api', env: env.NODE_ENV },
    timestamp: pino.stdTimeFunctions.isoTime,
    ...(shouldPrettyPrint(config)
      ? {
          transport: {
            target: 'pino-pretty',
            options: { colorize: true, translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname,service,env' }
          }
        }
      : {})
  });
}
