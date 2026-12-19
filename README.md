# Signaling Server (Node.js)

A horizontally scalable, secure real-time signaling server built on
Socket.IO. Every design point from the architecture notes maps to a
specific file below.

## Install & run

```bash
npm install
cp .env.example .env   # fill in JWT_SECRET, REDIS_HOST, DATABASE_URL, etc.
npm run dev             # local dev, or: npm start
```

Requires a running Redis instance (adapter, presence, rate limiting) and
optionally Postgres for the write-behind persistence worker.

## How the notes map to the code

| Note item | Implementation |
|---|---|
| Horizontal scaling / clustering | Stateless `src/server.js` — run N copies behind a load balancer; no per-process state. |
| Redis Pub/Sub adapter | `@socket.io/redis-adapter` wired in `server.js` via `src/redisClient.js`. |
| Load balancer & sticky sessions | Infra-level (Nginx/Traefik/HAProxy config, not app code) — only the HTTP upgrade needs stickiness. |
| Stateless server design | Presence/rooms live in Redis (`src/services/presence.js`), never in process memory. |
| STUN/TURN (Coturn) | Out of scope for the signaling app itself — issue short-lived TURN credentials from your auth service and hand them to clients at `room:join`. |
| WSS & TLS/mTLS | `TLS_ENABLED` + cert paths in `.env`; `server.js` picks `https` when enabled. Put mTLS at the load balancer/ingress for simplicity. |
| Handshake JWT auth | `src/middleware/auth.js`, applied via `io.use(handshakeAuth)`. |
| Fine-grained RBAC | `src/sockets/rbac.js` (`canJoinRoom`, `canSendAdminSignal`, `authorize()` guard). |
| Input validation (Zod) | `src/middleware/validation.js`, schemas per event. |
| VPC isolation | Infra-level: put Redis/Postgres in a private subnet; only this app talks to them. |
| Rate limiting / token bucket | `src/middleware/rateLimiter.js` — atomic Lua-scripted bucket in Redis, shared across nodes. |
| Heartbeat / ping-pong | `PING_INTERVAL_MS` / `PING_TIMEOUT_MS` passed to the Socket.IO engine in `server.js`. |
| Backpressure / buffer limits | `maxHttpBufferSize` in `server.js`. |
| Circuit breaker | `src/services/circuitBreaker.js` (Opossum), applied to presence calls; apply the same pattern to any DB call. |
| Async write-behind persistence | `src/services/queue.js` (BullMQ) — `message:send` delivers over the socket immediately, DB write happens in a worker. |
| Presence system | `src/services/presence.js` — Redis hashes/sets for online status, room membership, typing indicators. |
| Metrics (Prometheus/Grafana) | `src/metrics.js`, scraped at `GET /metrics`. |
| Structured logging | `src/logger.js` (Pino, JSON output) — ship to ELK / Grafana Loki. |
| Distributed tracing | Not wired by default — add `@opentelemetry/api` + auto-instrumentation for `express`/`ioredis`/`pg` if you need end-to-end traces. |
| Graceful shutdown & draining | `gracefulShutdown()` in `server.js` — stops new connections, emits `server:draining`, waits for the socket count to hit zero. |
| Blue-green / rolling updates, IaC | Deployment/infra concern — this app just needs to behave well under `SIGTERM`, which it does. |
| Geo-DNS, cross-region sync, failover | Infra/DNS + multi-region Redis (e.g. Active-Active) — outside a single app instance's code. |
| Load & chaos testing | `loadtest/socket-load.yml` (Artillery) as a starting point; pair with Chaos Mesh/Litmus in a staging cluster. |
| E2EE signaling payload | The server only relays opaque `data` in the `signal` event (see `handlers.js`) — it never needs to parse WebRTC payload contents. Keys are generated/exchanged client-side. |
| TTL / metadata retention (GDPR/KVKK) | Presence keys already carry a Redis `EXPIRE` (`PRESENCE_TTL_SECONDS`); apply the same TTL discipline to any other ephemeral key you add. |

## Key event contract

- `room:join` `{ roomId }`
- `room:leave` `{ roomId }`
- `signal` `{ roomId, toUserId, type: 'offer'|'answer'|'ice-candidate', data }`
- `message:send` `{ roomId, text }`
- `typing` `{ roomId, isTyping }`
- `admin:broadcast` `{ roomId, text }` (requires `admin` role)

Server → client: `room:joined`, `presence:joined`, `presence:left`,
`signal`, `message:new`, `typing`, `error`, `server:draining`.

## Notes on what's stubbed vs. production-ready

- **Production-ready as written:** auth, validation, rate limiting, presence,
  graceful shutdown, metrics, logging, circuit breaker wiring.
- **Stubbed / needs wiring for your stack:** `rbac.js`'s `roomAclStub` (swap
  for a real DB/cache lookup), the Postgres write in `queue.js`'s
  `startWorker(persistFn)` (pass your actual insert function), TURN
  credential issuance, and OpenTelemetry tracing.
