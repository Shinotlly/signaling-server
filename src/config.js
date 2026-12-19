require('dotenv').config();

function bool(v, fallback = false) {
  if (v === undefined) return fallback;
  return String(v).toLowerCase() === 'true';
}

module.exports = {
  port: Number(process.env.PORT || 4000),
  env: process.env.NODE_ENV || 'development',
  instanceId: process.env.INSTANCE_ID || `signal-${process.pid}`,

  tls: {
    enabled: bool(process.env.TLS_ENABLED, false),
    keyPath: process.env.TLS_KEY_PATH,
    certPath: process.env.TLS_CERT_PATH,
  },

  jwt: {
    secret: process.env.JWT_SECRET || 'dev-secret-change-me',
    issuer: process.env.JWT_ISSUER || 'your-auth-service',
  },

  redis: {
    host: process.env.REDIS_HOST || '127.0.0.1',
    port: Number(process.env.REDIS_PORT || 6379),
    password: process.env.REDIS_PASSWORD || undefined,
    tls: bool(process.env.REDIS_TLS, false) ? {} : undefined,
  },

  databaseUrl: process.env.DATABASE_URL,

  rateLimit: {
    points: Number(process.env.RATE_LIMIT_POINTS || 10), // max events
    durationMs: Number(process.env.RATE_LIMIT_DURATION_MS || 1000), // per window
  },

  engine: {
    pingInterval: Number(process.env.PING_INTERVAL_MS || 25000),
    pingTimeout: Number(process.env.PING_TIMEOUT_MS || 20000),
    maxHttpBufferSize: Number(process.env.MAX_BUFFER_BYTES || 1_000_000),
  },

  shutdown: {
    drainTimeoutMs: Number(process.env.SHUTDOWN_DRAIN_TIMEOUT_MS || 30000),
  },
};
