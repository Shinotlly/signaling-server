const { dataClient } = require('../redisClient');
const { wrapWithBreaker } = require('./circuitBreaker');
const logger = require('../logger');

const PRESENCE_TTL_SECONDS = 60; // ephemeral — auto-expires if a node dies without cleanup

const setOnlineRaw = async (userId, instanceId) => {
  const key = `presence:${userId}`;
  await dataClient.hset(key, { instanceId, lastSeen: Date.now() });
  await dataClient.expire(key, PRESENCE_TTL_SECONDS);
};

const setOffline = async (userId) => {
  await dataClient.del(`presence:${userId}`);
};

const joinRoomRaw = async (roomId, userId) => {
  await dataClient.sadd(`room:${roomId}:members`, userId);
};

const leaveRoomRaw = async (roomId, userId) => {
  await dataClient.srem(`room:${roomId}:members`, userId);
};

const roomSizeRaw = async (roomId) => dataClient.scard(`room:${roomId}:members`);

const setTypingRaw = async (roomId, userId, isTyping) => {
  const key = `room:${roomId}:typing`;
  if (isTyping) {
    await dataClient.sadd(key, userId);
    await dataClient.expire(key, 10);
  } else {
    await dataClient.srem(key, userId);
  }
};

// Wrap the Redis-dependent calls with breakers so a Redis blip degrades
// presence gracefully instead of freezing socket handlers.
const setOnline = wrapWithBreaker(setOnlineRaw, {
  name: 'presence.setOnline',
  fallback: (userId) => logger.warn({ userId }, 'presence.setOnline fallback (redis unavailable)'),
});
const joinRoom = wrapWithBreaker(joinRoomRaw, { name: 'presence.joinRoom', fallback: () => {} });
const leaveRoom = wrapWithBreaker(leaveRoomRaw, { name: 'presence.leaveRoom', fallback: () => {} });
const roomSize = wrapWithBreaker(roomSizeRaw, { name: 'presence.roomSize', fallback: () => 0 });
const setTyping = wrapWithBreaker(setTypingRaw, { name: 'presence.setTyping', fallback: () => {} });

module.exports = {
  setOnline: (...a) => setOnline.fire(...a),
  setOffline,
  joinRoom: (...a) => joinRoom.fire(...a),
  leaveRoom: (...a) => leaveRoom.fire(...a),
  roomSize: (...a) => roomSize.fire(...a),
  setTyping: (...a) => setTyping.fire(...a),
};
