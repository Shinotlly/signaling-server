const logger = require('../logger');

/**
 * Fine-grained authorization — separate from authentication. A valid
 * token proves *who* the user is; these checks decide *what* they may do
 * (join a specific room, send an admin signal, etc.).
 *
 * Replace `fetchRoomAcl` with a real lookup (DB/cache) keyed by roomId.
 * Kept here as an in-memory stub so the file is runnable standalone.
 */
const roomAclStub = new Map(); // roomId -> { ownerId, allowedUserIds: Set, isPrivate }

function registerRoomAcl(roomId, acl) {
  roomAclStub.set(roomId, acl);
}

async function canJoinRoom(user, roomId) {
  const acl = roomAclStub.get(roomId);
  if (!acl) return true; // open/public room by default
  if (!acl.isPrivate) return true;
  if (acl.ownerId === user.id) return true;
  return acl.allowedUserIds?.has(user.id) ?? false;
}

async function canSendAdminSignal(user) {
  return Array.isArray(user.roles) && user.roles.includes('admin');
}

/**
 * Guard helper: runs a permission check, emits a structured denial and
 * short-circuits if it fails.
 */
function authorize(checkFn) {
  return (handler) => async (socket, payload, ...rest) => {
    const allowed = await checkFn(socket.user, payload);
    if (!allowed) {
      logger.warn({ userId: socket.user?.id, payload }, 'authorization denied');
      socket.emit('error', { code: 'FORBIDDEN' });
      return;
    }
    return handler(socket, payload, ...rest);
  };
}

module.exports = { canJoinRoom, canSendAdminSignal, authorize, registerRoomAcl };
