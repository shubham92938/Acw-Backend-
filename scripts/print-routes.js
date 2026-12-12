#!/usr/bin/env node
/**
 * Prints the mounted API surface by walking the Express router stack.
 * Used to keep docs/API.md honest:
 *
 *   npm run openapi    # then compare with docs/API.md
 */
process.env.ACW_MEMORY_DB = '1';
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/acw_routes';
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'route-print-secret-route-print-secret-0123456789';
process.env.LOG_LEVEL = 'silent';

const { loadConfig } = await import('../src/config/index.js');
const { createApp } = await import('../src/app.js');
const { createLogger } = await import('../src/lib/logger.js');

const config = loadConfig();
const app = createApp(config, { logger: createLogger(config, { level: 'silent' }) });

const routes = [];
const walk = (stack, prefix = '') => {
  for (const layer of stack) {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods).map(method => method.toUpperCase());
      routes.push(`${methods.join('|').padEnd(18)} ${prefix}${layer.route.path}`);
    } else if (layer.name === 'router' && layer.handle?.stack) {
      const match = /^\/\^\\\/(.*?)\\\/\?\(\?=\\\/\|\$\)/.exec(layer.regexp?.toString() || '');
      const segment = match ? `/${match[1].replace(/\\\//g, '/')}` : '';
      walk(layer.handle.stack, prefix + segment);
    }
  }
};

walk(app._router.stack);
routes.sort();
console.log(`ACW API · ${routes.length} routes\n`);
console.log(routes.join('\n'));
