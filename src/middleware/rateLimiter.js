const { dataClient } = require('../redisClient');
const config = require('../config');
const logger = require('../logger');

// Lua script keeps the check-and-decrement atomic across concurrent
// requests hitting different server nodes (all sharing this Redis).
// Implements a token bucket: refills `points` tokens every `durationMs`.
const TOKEN_BUCKET_SCRIPT = `
local key = KEYS[1]
local points = tonumber(ARGV[1])
local duration = tonumber(ARGV[2])
local now = tonumber(ARGV[3])

local bucket = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(bucket[1])
local ts = tonumber(bucket[2])

if tokens == nil then
  tokens = points
  ts = now
end

local elapsed = math.max(0, now - ts)
local refill = (elapsed / duration) * points
tokens = math.min(points, tokens + refill)

local allowed = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
end

redis.call('HMSET', key, 'tokens', tokens, 'ts', now)
redis.call('PEXPIRE', key, duration * 10)

return allowed
`;

/**
 * Per-user (or per-IP for unauthenticated handshakes) rate limiting,
 * shared across every server node via Redis — so a client can't dodge
 * limits by reconnecting to a different node behind the load balancer.
 */
async function isAllowed(identifier, { points = config.rateLimit.points, durationMs = config.rateLimit.durationMs } = {}) {
  try {
    const allowed = await dataClient.eval(
      TOKEN_BUCKET_SCRIPT,
      1,
      `ratelimit:${identifier}`,
      points,
      durationMs,
      Date.now()
    );
    return allowed === 1;
  } catch (err) {
    // Fail open on Redis errors rather than blocking all traffic — the
    // circuit breaker / alerting elsewhere will surface the outage.
    logger.error({ err, identifier }, 'rate limiter check failed, failing open');
    return true;
  }
}

/**
 * Wraps a socket event handler so it is dropped (with a warning emitted
 * back to the client) once the sender exceeds their bucket.
 */
function rateLimited(eventName, handler, opts) {
  return async (socket, payload, ...rest) => {
    const allowed = await isAllowed(`${socket.user?.id || socket.id}:${eventName}`, opts);
    if (!allowed) {
      socket.emit('error', { code: 'RATE_LIMITED', event: eventName });
      return;
    }
    return handler(socket, payload, ...rest);
  };
}

module.exports = { isAllowed, rateLimited };
