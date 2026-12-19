const CircuitBreaker = require('opossum');
const logger = require('../logger');

/**
 * Wraps a fragile downstream call (Redis, Postgres) so that when it starts
 * failing, we stop hammering it and fail fast instead of blocking the
 * event loop / socket handlers. Callers should provide a cheap fallback
 * (e.g. push to an in-memory/queue buffer) so real-time delivery over the
 * socket is never blocked by a struggling database.
 */
function wrapWithBreaker(fn, { name, timeout = 1500, errorThresholdPercentage = 50, resetTimeout = 10000, fallback }) {
  const breaker = new CircuitBreaker(fn, {
    name,
    timeout,
    errorThresholdPercentage,
    resetTimeout,
  });

  if (fallback) breaker.fallback(fallback);

  breaker.on('open', () => logger.warn({ breaker: name }, 'circuit breaker OPEN — downstream calls short-circuited'));
  breaker.on('halfOpen', () => logger.info({ breaker: name }, 'circuit breaker HALF-OPEN — probing downstream'));
  breaker.on('close', () => logger.info({ breaker: name }, 'circuit breaker CLOSED — downstream healthy'));

  return breaker;
}

module.exports = { wrapWithBreaker };
