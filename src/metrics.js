const client = require('prom-client');

client.collectDefaultMetrics(); // process CPU/RAM/event-loop lag, etc.

const activeConnections = new client.Gauge({
  name: 'signaling_active_connections',
  help: 'Current number of connected sockets on this instance',
});

const messagesTotal = new client.Counter({
  name: 'signaling_messages_total',
  help: 'Total signaling/chat events processed',
  labelNames: ['event'],
});

const rejectedConnections = new client.Counter({
  name: 'signaling_rejected_connections_total',
  help: 'Connections rejected at handshake (auth failures, etc.)',
  labelNames: ['reason'],
});

module.exports = { register: client.register, activeConnections, messagesTotal, rejectedConnections };
