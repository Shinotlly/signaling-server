const pino = require('pino');
const config = require('./config');

// Structured JSON logs (queryable via ELK / Grafana Loki), not plain text.
const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  base: { instanceId: config.instanceId, pid: process.pid },
  timestamp: pino.stdTimeFunctions.isoTime,
});

module.exports = logger;
