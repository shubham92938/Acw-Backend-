import { loadConfig } from './config/index.js';
import { createApp } from './app.js';
import { connect, disconnect } from './db/index.js';
import { createLogger } from './lib/logger.js';
import { initStorage } from './services/storage.js';
import { assertSafeRuntime } from './lib/guards.js';

async function main() {
  const config = loadConfig();
  const logger = createLogger(config);
  assertSafeRuntime(config, logger);

  await connect(config);
  initStorage(config);
  const { ensureIndexes } = await import('./db/indexes.js');
  const { collection, isMemoryMode } = await import('./db/index.js');
  if (!isMemoryMode()) {
    // Indexes are idempotent; safe to apply on every boot.
    const results = await ensureIndexes({ collection: name => collection(name) });
    const failures = results.filter(row => !row.ok);
    if (failures.length) logger.warn({ failures }, 'some indexes failed to apply');
    else logger.info({ collections: results.length }, 'indexes ensured');
  }

  const app = createApp(config, { logger });
  const server = app.listen(config.env.PORT, config.env.HOST, () => {
    logger.info({ port: config.env.PORT, host: config.env.HOST, env: config.env.NODE_ENV }, 'ACW API listening');
  });

  // Graceful shutdown: stop accepting, then close the DB.
  const shutdown = async signal => {
    logger.info({ signal }, 'shutting down');
    server.close(async () => {
      await disconnect().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', reason => {
    logger.error({ err: reason }, 'unhandled rejection');
  });
  process.on('uncaughtException', error => {
    logger.fatal({ err: error }, 'uncaught exception');
    process.exit(1);
  });
}

main().catch(error => {
  // Config errors must be readable and must never print secrets.
  const message = error?.name === 'ConfigError' ? error.message : 'Failed to start the API.';
  // eslint-disable-next-line no-console
  console.error(`[acw-api] ${message}`);
  if (error?.name !== 'ConfigError') console.error(error?.stack);
  process.exit(1);
});
