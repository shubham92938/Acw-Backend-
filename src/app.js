import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import { errorHandler, notFoundHandler } from './middleware/respond.js';
import { requestContext, securityHeaders } from './middleware/context.js';
import { createApiRouter } from './routes/index.js';
import { loadConfig } from './config/index.js';
import { createLogger } from './lib/logger.js';
import { AppError } from './lib/errors.js';
import { ping, databaseName } from './db/index.js';

/**
 * Builds the Express application. Exported separately from the server so tests
 * can mount it with supertest and no listening socket.
 */
export function createApp(config = loadConfig(), options = {}) {
  const logger = options.logger || createLogger(config);
  const app = express();

  app.locals.config = config;
  app.locals.logger = logger;
  app.disable('x-powered-by');
  app.set('trust proxy', config.env.TRUST_PROXY);

  // --- security headers ----------------------------------------------------
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'none'"]
        }
      },
      crossOriginResourcePolicy: { policy: 'same-site' },
      referrerPolicy: { policy: 'no-referrer' },
      hsts: config.isProd ? { maxAge: 15552000, includeSubDomains: true } : false,
      // API responses are JSON/files; no inline scripts are served.
      crossOriginEmbedderPolicy: false
    })
  );
  app.use(securityHeaders);
  app.use(requestContext);

  // --- CORS: exact origins only, credentials for the refresh cookie --------
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true); // same-origin / server-to-server
        return config.corsOrigins.includes(origin)
          ? callback(null, true)
          : callback(new AppError(403, 'CORS_ORIGIN_DENIED', 'This origin is not allowed to call the API.'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
      exposedHeaders: ['X-Request-Id', 'Content-Disposition', 'Content-Range'],
      maxAge: 600
    })
  );

  app.use(compression());
  app.use(express.json({ limit: '100kb', strict: true }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(cookieParser());

  if (!config.isTest) {
    app.use(
      pinoHttp({
        logger,
        redact: ['req.headers.authorization', 'req.headers.cookie'],
        customLogLevel: (req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
        customSuccessMessage: (req, res) => `${req.method} ${req.url} ${res.statusCode}`,
        genReqId: req => req.id,
        autoLogging: { ignore: req => req.url === '/api/v1/health' }
      })
    );
  }

  // --- rate limiting -------------------------------------------------------
  const globalLimiter = rateLimit({
    windowMs: config.env.RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
    limit: config.env.RATE_LIMIT_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' } }
  });
  app.use('/api', globalLimiter);

  // --- health --------------------------------------------------------------
  app.get('/api/v1/health', async (req, res) => {
    try {
      const db = await ping();
      res.json({
        data: { status: 'ok', db: db.mode, database: databaseName(), uptimeSeconds: Math.round(process.uptime()) }
      });
    } catch (error) {
      res.status(503).json({ data: { status: 'unavailable' } });
    }
  });

  app.use('/api/v1', createApiRouter(config, logger));

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
