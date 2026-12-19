const fs = require('fs');
const http = require('http');
const https = require('https');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const pinoHttp = require('pino-http');
const { Server } = require('socket.io');
const { createAdapter } = require('@socket.io/redis-adapter');

const config = require('./config');
const logger = require('./logger');
const metrics = require('./metrics');
const { pubClient, subClient, dataClient } = require('./redisClient');
const { handshakeAuth } = require('./middleware/auth');
const { registerSocketHandlers } = require('./sockets/handlers');

// ---------------------------------------------------------------------
// HTTP app: health checks + metrics endpoint (used by the load balancer
// and Prometheus — kept separate from the socket traffic itself).
// ---------------------------------------------------------------------
const app = express();
app.use(helmet());
app.use(cors());
app.use(pinoHttp({ logger }));

let ready = false; // flips false again during graceful shutdown drain

app.get('/healthz', (req, res) => res.status(200).json({ status: 'ok', instance: config.instanceId }));
app.get('/readyz', (req, res) => (ready ? res.status(200).json({ ready: true }) : res.status(503).json({ ready: false })));
app.get('/metrics', async (req, res) => {
  res.set('Content-Type', metrics.register.contentType);
  res.end(await metrics.register.metrics());
});

const httpServer = config.tls.enabled
  ? https.createServer(
      { key: fs.readFileSync(config.tls.keyPath), cert: fs.readFileSync(config.tls.certPath) },
      app
    )
  : http.createServer(app);

// ---------------------------------------------------------------------
// Socket.IO: stateless server design. Any node can serve any client —
// the Redis adapter fans events out across the whole cluster, and the
// load balancer's sticky sessions only matter during the HTTP handshake
// upgrade, not for cross-node delivery.
// ---------------------------------------------------------------------
const io = new Server(httpServer, {
  cors: { origin: process.env.ALLOWED_ORIGINS?.split(',') || '*' },
  pingInterval: config.engine.pingInterval,
  pingTimeout: config.engine.pingTimeout,
  maxHttpBufferSize: config.engine.maxHttpBufferSize, // backpressure guard
  adapter: createAdapter(pubClient, subClient),
  transports: ['websocket', 'polling'],
});

io.use(handshakeAuth);

io.use((socket, next) => {
  socket.data.instanceId = config.instanceId;
  next();
});

io.on('connection', (socket) => {
  metrics.activeConnections.inc();
  logger.info({ userId: socket.user.id, socketId: socket.id }, 'socket connected');

  const wrapCount = (eventName) => {
    const listeners = socket.listeners(eventName);
    // no-op placeholder kept simple; real metric increments happen inline below
  };

  registerSocketHandlers(io, socket);

  // Lightweight metrics tap without altering handler signatures.
  const originalOnevent = socket.onevent.bind(socket);
  socket.onevent = (packet) => {
    const [eventName] = packet.data || [];
    if (eventName) metrics.messagesTotal.inc({ event: eventName });
    return originalOnevent(packet);
  };

  socket.on('disconnect', () => metrics.activeConnections.dec());
});

io.engine.on('connection_error', (err) => {
  metrics.rejectedConnections.inc({ reason: err.code || 'unknown' });
  logger.warn({ err: err.message, code: err.code }, 'connection rejected at engine level');
});

// ---------------------------------------------------------------------
// Graceful shutdown & connection draining.
// WebSockets are long-lived, so a deploy can't just stop the process —
// we stop accepting new connections, tell existing clients to reconnect
// elsewhere, and wait for the socket count to reach zero (bounded by a
// timeout) before exiting. Pair this with rolling/blue-green deploys.
// ---------------------------------------------------------------------
async function gracefulShutdown(signal) {
  logger.info({ signal }, 'shutdown initiated: draining connections');
  ready = false; // load balancer readiness probe now fails -> stops routing new traffic here

  io.engine.on('connection', (socket) => socket.close()); // refuse any further upgrades

  // Ask every connected client to reconnect to a healthy node.
  io.sockets.sockets.forEach((socket) => {
    socket.emit('server:draining', { message: 'Reconnect to another node' });
  });

  const start = Date.now();
  await new Promise((resolve) => {
    const interval = setInterval(async () => {
      const count = (await io.fetchSockets()).length;
      const timedOut = Date.now() - start > config.shutdown.drainTimeoutMs;
      if (count === 0 || timedOut) {
        clearInterval(interval);
        if (timedOut) logger.warn({ remaining: count }, 'drain timeout reached, forcing shutdown');
        resolve();
      }
    }, 500);
  });

  await Promise.allSettled([pubClient.quit(), subClient.quit(), dataClient.quit()]);

  httpServer.close(() => {
    logger.info('http server closed, exiting');
    process.exit(0);
  });

  // Hard exit safety net if something hangs.
  setTimeout(() => process.exit(1), config.shutdown.drainTimeoutMs + 5000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

httpServer.listen(config.port, () => {
  ready = true;
  logger.info({ port: config.port, instance: config.instanceId, tls: config.tls.enabled }, 'signaling server listening');
});

module.exports = { app, httpServer, io };
