const { z } = require('zod');
const logger = require('../logger');

// Every inbound payload is validated against a strict schema before any
// business logic runs — this is what filters out malformed/XSS/SQLi-style
// junk (sockets bypass the usual body-parser/HTTP validation stack, so
// this has to happen explicitly here).
const schemas = {
  joinRoom: z.object({
    roomId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  }),

  leaveRoom: z.object({
    roomId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  }),

  signal: z.object({
    roomId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
    toUserId: z.string().min(1).max(128),
    type: z.enum(['offer', 'answer', 'ice-candidate']),
    data: z.record(z.any()).refine((d) => JSON.stringify(d).length < 64_000, {
      message: 'signal payload too large',
    }),
  }),

  chatMessage: z.object({
    roomId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
    text: z.string().min(1).max(4000),
  }),

  typing: z.object({
    roomId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/),
    isTyping: z.boolean(),
  }),
};

/**
 * Wraps a socket event handler with schema validation. On failure it
 * emits a structured error back to the client and never calls the handler.
 */
function validated(schemaName, handler) {
  const schema = schemas[schemaName];
  if (!schema) throw new Error(`Unknown schema: ${schemaName}`);

  return (socket, payload, ...rest) => {
    const result = schema.safeParse(payload);
    if (!result.success) {
      logger.warn({ userId: socket.user?.id, schemaName, issues: result.error.issues }, 'payload validation failed');
      socket.emit('error', { code: 'VALIDATION_ERROR', schema: schemaName, issues: result.error.issues });
      return;
    }
    return handler(socket, result.data, ...rest);
  };
}

module.exports = { validated, schemas };
