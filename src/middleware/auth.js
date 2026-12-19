const jwt = require('jsonwebtoken');
const config = require('../config');
const logger = require('../logger');

/**
 * Socket.IO middleware: verifies the JWT during the handshake itself.
 * Invalid/expired/missing tokens are rejected before the connection
 * is ever accepted — no half-open sockets for bad actors.
 */
function handshakeAuth(socket, next) {
  const token =
    socket.handshake.auth?.token ||
    socket.handshake.headers?.authorization?.replace(/^Bearer\s+/i, '');

  if (!token) {
    return next(new Error('AUTH_REQUIRED'));
  }

  try {
    const decoded = jwt.verify(token, config.jwt.secret, { issuer: config.jwt.issuer });
    socket.user = {
      id: decoded.sub,
      roles: decoded.roles || [],
      // Whatever claims your auth service issues (org id, tenant, plan, etc.)
      ...decoded,
    };
    return next();
  } catch (err) {
    logger.warn({ err: err.message }, 'handshake rejected: invalid token');
    return next(new Error('AUTH_INVALID'));
  }
}

module.exports = { handshakeAuth };
