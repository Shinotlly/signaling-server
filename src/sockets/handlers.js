const logger = require('../logger');
const presence = require('../services/presence');
const { enqueuePersist } = require('../services/queue');
const { validated } = require('../middleware/validation');
const { rateLimited } = require('../middleware/rateLimiter');
const { canJoinRoom, canSendAdminSignal, authorize } = require('./rbac');

function registerSocketHandlers(io, socket) {
  const userId = socket.user.id;

  // --- lifecycle -----------------------------------------------------
  presence.setOnline(userId, socket.data.instanceId).catch(() => {});

  socket.on('disconnect', async (reason) => {
    logger.info({ userId, reason }, 'socket disconnected');
    for (const roomId of socket.data.rooms || []) {
      await presence.leaveRoom(roomId, userId).catch(() => {});
      io.to(roomId).emit('presence:left', { userId, roomId });
    }
    await presence.setOffline(userId).catch(() => {});
  });

  // --- room membership -------------------------------------------------
  socket.on(
    'room:join',
    rateLimited(
      'room:join',
      validated(
        'joinRoom',
        authorize(({ id }, { roomId }) => canJoinRoom(socket.user, roomId))(async (socket, { roomId }) => {
          socket.join(roomId);
          socket.data.rooms = socket.data.rooms || new Set();
          socket.data.rooms.add(roomId);

          await presence.joinRoom(roomId, userId);
          const size = await presence.roomSize(roomId);

          io.to(roomId).emit('presence:joined', { userId, roomId, roomSize: size });
          socket.emit('room:joined', { roomId, roomSize: size });
        })
      )
    )
  );

  socket.on(
    'room:leave',
    validated('leaveRoom', async (socket, { roomId }) => {
      socket.leave(roomId);
      socket.data.rooms?.delete(roomId);
      await presence.leaveRoom(roomId, userId);
      io.to(roomId).emit('presence:left', { userId, roomId });
    })
  );

  // --- WebRTC signaling relay -----------------------------------------
  // The server relays opaque offer/answer/ICE payloads only — with E2EE,
  // it never inspects or needs to understand their contents.
  socket.on(
    'signal',
    rateLimited(
      'signal',
      validated('signal', async (socket, { roomId, toUserId, type, data }) => {
        io.to(roomId).emit('signal', {
          fromUserId: userId,
          toUserId,
          type,
          data,
        });
      })
    )
  );

  // --- chat / data messages --------------------------------------------
  socket.on(
    'message:send',
    rateLimited(
      'message:send',
      validated('chatMessage', async (socket, { roomId, text }) => {
        const message = {
          id: `${Date.now()}-${userId}`,
          roomId,
          fromUserId: userId,
          text,
          ts: Date.now(),
        };

        // Deliver first, persist asynchronously (write-behind) — DB
        // latency never sits on the real-time delivery path.
        io.to(roomId).emit('message:new', message);
        enqueuePersist({ kind: 'chat_message', ...message }).catch((err) =>
          logger.error({ err, message }, 'failed to enqueue message persistence')
        );
      })
    )
  );

  socket.on(
    'typing',
    validated('typing', async (socket, { roomId, isTyping }) => {
      await presence.setTyping(roomId, userId, isTyping);
      socket.to(roomId).emit('typing', { userId, roomId, isTyping });
    })
  );

  // --- admin-only example of RBAC on a privileged action ---------------
  socket.on(
    'admin:broadcast',
    authorize((user) => canSendAdminSignal(user))(async (socket, { roomId, text }) => {
      io.to(roomId).emit('admin:broadcast', { text, fromUserId: userId });
    })
  );
}

module.exports = { registerSocketHandlers };
