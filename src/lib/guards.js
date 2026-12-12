/**
 * Runtime safety checks that are not pure configuration validation: things that
 * would be dangerous but are technically valid config.
 */
const EXAMPLE_SECRET = 'replace-me-with-a-random-64-character-hex-string-000000';

export function assertSafeRuntime(config, logger) {
  const issues = [];
  if (config.isProd) {
    if (config.env.JWT_ACCESS_SECRET === EXAMPLE_SECRET) issues.push('JWT_ACCESS_SECRET is still the example value');
    if (config.env.JWT_ACCESS_SECRET.length < 48) issues.push('JWT_ACCESS_SECRET should be at least 48 characters in production');
    if (config.env.CORS_ORIGINS.includes('localhost')) issues.push('CORS_ORIGINS still contains localhost in production');
    if ([0, 1].includes(config.env.TRUST_PROXY)) {
      logger?.warn?.(
        { trustProxy: config.env.TRUST_PROXY },
        'TRUST_PROXY is not set for a production proxy; rate limiting and client IPs may be wrong'
      );
    }
  }
  if (issues.length) {
    const error = new Error(`Unsafe production configuration:\n${issues.map(i => `  - ${i}`).join('\n')}`);
    error.name = 'ConfigError';
    throw error;
  }
}
