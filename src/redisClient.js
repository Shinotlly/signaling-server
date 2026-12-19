const Redis = require('ioredis');
const config = require('./config');
const logger = require('./logger');

function createClient(name) {
  const client = new Redis({
    host: config.redis.host,
    port: config.redis.port,
    password: config.redis.password,
    tls: config.redis.tls,
    // Fail fast rather than queueing forever if Redis is down —
    // the circuit breaker relies on quick, visible errors.
    maxRetriesPerRequest: 3,
    retryStrategy: (times) => Math.min(times * 200, 3000),
    lazyConnect: false,
  });

  client.on('error', (err) => logger.error({ err, client: name }, 'redis client error'));
  client.on('connect', () => logger.info({ client: name }, 'redis connected'));
  client.on('reconnecting', () => logger.warn({ client: name }, 'redis reconnecting'));

  return client;
}

// Servers are stateless: presence, rooms, and rate-limit counters all
// live here, not in process memory, so any node can serve any user.
const pubClient = createClient('pub');
const subClient = pubClient.duplicate();
const dataClient = createClient('data'); // presence + rate limiting + generic KV

module.exports = { pubClient, subClient, dataClient };
