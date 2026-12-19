import type http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { isSessionActive, verifyJwt } from './auth';
import {
  canAccessRequest,
  db,
  getAuthContextByUserId,
  hasUnrestrictedAccess,
  type AuthContext,
} from './db';
import { evaluateMeetingAvailability } from '../src/lib/meetingSchedule';
import type { TeamActivityItem } from '../src/types/crm';

interface ClientSocketState {
  ws: WebSocket;
  auth: AuthContext | null;
  sessionId: string | null;
  requestRooms: Set<string>;
  meetingRoom: string | null;
  peerId: string;
}

const clients = new Set<ClientSocketState>();
const lastSeenByUserId = new Map<string, string>();
let wssInstance: WebSocketServer | null = null;

function safeSend(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function canJoinRequestRoom(auth: AuthContext, requestId: string): boolean {
  const row = db
    .prepare(`SELECT client_id, department_id, assignee_id, created_by FROM requests WHERE id = ?`)
    .get(requestId) as
    | { client_id: string; department_id: string; assignee_id: string | null; created_by: string }
    | undefined;
  if (!row) return false;
  return canAccessRequest(auth, row);
}

function canJoinMeetingRoom(
  auth: AuthContext,
  roomCode: string,
): { allowed: boolean; reason?: string } {
  const row = db
    .prepare(
      `SELECT client_id, department_id, assignee_id, created_by,
              meeting_starts_at, meeting_duration_min
       FROM requests WHERE meeting_room_code = ?`,
    )
    .get(roomCode) as
    | {
        client_id: string;
        department_id: string;
        assignee_id: string | null;
        created_by: string;
        meeting_starts_at: string | null;
        meeting_duration_min: number | null;
      }
    | undefined;
  if (!row || !canAccessRequest(auth, row)) {
    return { allowed: false, reason: 'Sala de reunião inexistente ou sem permissão.' };
  }
  const availability = evaluateMeetingAvailability({
    starts_at: String(row.meeting_starts_at || ''),
    duration_min: Number(row.meeting_duration_min || 45),
  });
  if (!availability.isActive) {
    return {
      allowed: false,
      reason: 'A sala de reunião por vídeo fica disponível apenas no horário agendado.',
    };
  }
  return { allowed: true };
}

function getOnlineOfficeUserIds(): string[] {
  const ids = new Set<string>();
  for (const c of clients) {
    if (c.auth && c.auth.role !== 'client_user' && c.ws.readyState === WebSocket.OPEN) {
      ids.add(c.auth.user_id);
    }
  }
  return Array.from(ids);
}

export function getOnlineOfficePresence(): {
  online_user_ids: string[];
  last_seen: Record<string, string>;
} {
  const onlineIds = getOnlineOfficeUserIds();
  const onlineSet = new Set(onlineIds);
  const lastSeen: Record<string, string> = {};
  for (const [userId, ts] of lastSeenByUserId.entries()) {
    if (!onlineSet.has(userId)) {
      lastSeen[userId] = ts;
    }
  }
  return {
    online_user_ids: onlineIds,
    last_seen: lastSeen,
  };
}

function buildScopedTeamPresencePayload(viewer: AuthContext): Record<string, unknown> | null {
  // Never expose office team online/offline status to client portal accounts
  if (viewer.role === 'client_user') return null;

  const snapshot = getOnlineOfficePresence();
  if (hasUnrestrictedAccess(viewer)) {
    return {
      type: 'team:presence',
      online_user_ids: snapshot.online_user_ids,
      last_seen: snapshot.last_seen,
      updated_at: new Date().toISOString(),
    };
  }

  // Scoped employees only receive their own presence state
  const selfOnline = snapshot.online_user_ids.includes(viewer.user_id);
  const selfLastSeen: Record<string, string> = {};
  if (!selfOnline && snapshot.last_seen[viewer.user_id]) {
    selfLastSeen[viewer.user_id] = snapshot.last_seen[viewer.user_id];
  }
  return {
    type: 'team:presence',
    online_user_ids: selfOnline ? [viewer.user_id] : [],
    last_seen: selfLastSeen,
    updated_at: new Date().toISOString(),
  };
}

function broadcastTeamPresence(changedUserId?: string): void {
  for (const c of clients) {
    if (!c.auth || c.auth.role === 'client_user') continue;
    // Do not notify scoped employees about other staff members' connection changes
    if (!hasUnrestrictedAccess(c.auth) && changedUserId && c.auth.user_id !== changedUserId) {
      continue;
    }
    const payload = buildScopedTeamPresencePayload(c.auth);
    if (payload) {
      safeSend(c.ws, payload);
    }
  }
}

function broadcastRequestPresence(requestId: string) {
  const participants: { user_id: string; name: string; role: string }[] = [];
  const seen = new Set<string>();
  for (const c of clients) {
    if (c.auth && c.requestRooms.has(requestId) && !seen.has(c.auth.user_id)) {
      seen.add(c.auth.user_id);
      participants.push({ user_id: c.auth.user_id, name: c.auth.name, role: c.auth.role });
    }
  }
  for (const c of clients) {
    if (c.auth && c.requestRooms.has(requestId)) {
      safeSend(c.ws, {
        type: 'request:presence',
        request_id: requestId,
        participants,
      });
    }
  }
}

function getMeetingPeers(roomCode: string) {
  const peers: { peer_id: string; user_id: string; name: string; role: string }[] = [];
  for (const c of clients) {
    if (c.auth && c.meetingRoom === roomCode) {
      peers.push({
        peer_id: c.peerId,
        user_id: c.auth.user_id,
        name: c.auth.name,
        role: c.auth.role,
      });
    }
  }
  return peers;
}

function leaveMeetingRoom(state: ClientSocketState) {
  const room = state.meetingRoom;
  if (!room) return;
  state.meetingRoom = null;
  const peers = getMeetingPeers(room);
  for (const c of clients) {
    if (c.auth && c.meetingRoom === room) {
      safeSend(c.ws, {
        type: 'meeting:peer_left',
        room_code: room,
        peer_id: state.peerId,
        peers,
      });
    }
  }
}

export function attachRealtimeServer(httpServer: http.Server): void {
  if (wssInstance) return;
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  wssInstance = wss;

  httpServer.on('close', () => {
    for (const c of clients) {
      try {
        c.ws.terminate();
      } catch {
        // ignore
      }
    }
    clients.clear();
    lastSeenByUserId.clear();
    if (wssInstance === wss) {
      wss.close();
      wssInstance = null;
    }
  });

  wss.on('connection', (ws) => {
    const state: ClientSocketState = {
      ws,
      auth: null,
      sessionId: null,
      requestRooms: new Set<string>(),
      meetingRoom: null,
      peerId: `peer_${Math.random().toString(36).slice(2, 10)}`,
    };
    clients.add(state);

    // Require authentication within 10s
    const authTimer = setTimeout(() => {
      if (!state.auth && ws.readyState === WebSocket.OPEN) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 10_000);

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }

      const type = String(msg.type || '');

      if (type === 'auth') {
        const token = String(msg.token || '');
        const payload = verifyJwt(token, 'access');
        if (!payload) {
          safeSend(ws, { type: 'auth:error', detail: 'Token inválido ou expirado.' });
          ws.close(4003, 'Unauthorized');
          return;
        }
        if (payload.sid) {
          const sessionCheck = isSessionActive(payload.sid, payload.sub);
          if (!sessionCheck.active) {
            safeSend(ws, {
              type: 'auth:error',
              detail: 'Sessão revogada ou expirada. Faça login novamente.',
            });
            ws.close(4003, 'Session revoked');
            return;
          }
        }
        const ctx = getAuthContextByUserId(payload.sub);
        if (!ctx) {
          safeSend(ws, { type: 'auth:error', detail: 'Usuário inativo.' });
          ws.close(4003, 'Unauthorized');
          return;
        }
        const prevAuth = state.auth;
        state.auth = ctx;
        state.sessionId = payload.sid ?? null;
        clearTimeout(authTimer);
        if (ctx.role !== 'client_user') {
          lastSeenByUserId.delete(ctx.user_id);
        }
        safeSend(ws, {
          type: 'auth:ok',
          peer_id: state.peerId,
          user_id: ctx.user_id,
          name: ctx.name,
        });
        if (prevAuth && prevAuth.role !== 'client_user' && prevAuth.user_id !== ctx.user_id) {
          const prevStillOnline = getOnlineOfficeUserIds().includes(prevAuth.user_id);
          if (!prevStillOnline) {
            lastSeenByUserId.set(prevAuth.user_id, new Date().toISOString());
          }
          broadcastTeamPresence(prevAuth.user_id);
        }
        if (ctx.role !== 'client_user') {
          broadcastTeamPresence(ctx.user_id);
        }
        return;
      }

      if (!state.auth) {
        safeSend(ws, { type: 'error', detail: 'Autenticação necessária.' });
        return;
      }

      if (type === 'ping') {
        safeSend(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      if (type === 'presence:sync') {
        const payload = buildScopedTeamPresencePayload(state.auth);
        if (payload) {
          safeSend(ws, payload);
        }
        return;
      }

      if (type === 'request:join') {
        const requestId = String(msg.request_id || '');
        if (requestId && canJoinRequestRoom(state.auth, requestId)) {
          state.requestRooms.add(requestId);
          broadcastRequestPresence(requestId);
        }
        return;
      }

      if (type === 'request:leave') {
        const requestId = String(msg.request_id || '');
        if (requestId && state.requestRooms.delete(requestId)) {
          broadcastRequestPresence(requestId);
        }
        return;
      }

      if (type === 'request:typing') {
        const requestId = String(msg.request_id || '');
        const isTyping = Boolean(msg.is_typing);
        if (requestId && state.requestRooms.has(requestId)) {
          for (const c of clients) {
            if (c !== state && c.auth && c.requestRooms.has(requestId)) {
              safeSend(c.ws, {
                type: 'request:typing',
                request_id: requestId,
                user_id: state.auth.user_id,
                name: state.auth.name,
                role: state.auth.role,
                is_typing: isTyping,
              });
            }
          }
        }
        return;
      }

      if (type === 'meeting:join') {
        const roomCode = String(msg.room_code || msg.room_id || '').trim();
        const joinCheck = roomCode
          ? canJoinMeetingRoom(state.auth, roomCode)
          : { allowed: false, reason: 'Sala de reunião inexistente ou sem permissão.' };
        if (!joinCheck.allowed) {
          safeSend(ws, {
            type: 'meeting:error',
            detail: joinCheck.reason || 'Sala de reunião inexistente ou sem permissão.',
          });
          return;
        }
        if (state.meetingRoom && state.meetingRoom !== roomCode) {
          leaveMeetingRoom(state);
        }
        state.meetingRoom = roomCode;
        const peers = getMeetingPeers(roomCode);
        safeSend(ws, {
          type: 'meeting:joined',
          room_code: roomCode,
          self_peer_id: state.peerId,
          peers,
        });
        for (const c of clients) {
          if (c !== state && c.auth && c.meetingRoom === roomCode) {
            safeSend(c.ws, {
              type: 'meeting:peer_joined',
              room_code: roomCode,
              peer: {
                peer_id: state.peerId,
                user_id: state.auth.user_id,
                name: state.auth.name,
                role: state.auth.role,
              },
              peers,
            });
          }
        }
        return;
      }

      if (type === 'meeting:leave') {
        leaveMeetingRoom(state);
        return;
      }

      if (type === 'meeting:signal') {
        const targetPeerId = String(msg.target_peer_id || '');
        const signal = msg.signal;
        if (!state.meetingRoom || !targetPeerId || !signal) return;
        for (const c of clients) {
          if (c.peerId === targetPeerId && c.meetingRoom === state.meetingRoom && c.auth) {
            safeSend(c.ws, {
              type: 'meeting:signal',
              room_code: state.meetingRoom,
              from_peer_id: state.peerId,
              from_name: state.auth.name,
              signal,
            });
            break;
          }
        }
        return;
      }

      if (type === 'meeting:chat') {
        const text = String(msg.text || '').trim().slice(0, 1000);
        if (!state.meetingRoom || !text) return;
        const payload = {
          type: 'meeting:chat',
          room_code: state.meetingRoom,
          from_peer_id: state.peerId,
          from_name: state.auth.name,
          text,
          sent_at: new Date().toISOString(),
        };
        for (const c of clients) {
          if (c.auth && c.meetingRoom === state.meetingRoom) {
            safeSend(c.ws, payload);
          }
        }
      }
    });

    let cleanedUp = false;
    const cleanupSocket = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      clearTimeout(authTimer);
      const prevAuth = state.auth;
      const prevRooms = [...state.requestRooms];
      leaveMeetingRoom(state);
      clients.delete(state);
      for (const reqId of prevRooms) {
        broadcastRequestPresence(reqId);
      }
      if (prevAuth && prevAuth.role !== 'client_user') {
        const stillOnline = getOnlineOfficeUserIds().includes(prevAuth.user_id);
        if (!stillOnline) {
          lastSeenByUserId.set(prevAuth.user_id, new Date().toISOString());
          broadcastTeamPresence(prevAuth.user_id);
        }
      }
    };

    ws.on('close', cleanupSocket);
    ws.on('error', cleanupSocket);
  });
}

export function broadcastRequestMessage(requestId: string, message: Record<string, unknown>): void {
  const isInternal = Boolean(message.is_internal);
  for (const c of clients) {
    if (!c.auth || !c.requestRooms.has(requestId)) continue;
    // Never leak internal office notes to client_user sockets
    if (isInternal && c.auth.role === 'client_user') continue;
    safeSend(c.ws, {
      type: 'message:created',
      request_id: requestId,
      message,
    });
  }
}

export function broadcastRequestUpdated(requestId: string, summary: Record<string, unknown>): void {
  for (const c of clients) {
    if (!c.auth || !c.requestRooms.has(requestId)) continue;
    safeSend(c.ws, {
      type: 'request:updated',
      request_id: requestId,
      request: summary,
    });
  }
}

export function broadcastNotification(userId: string, notification: Record<string, unknown>): void {
  for (const c of clients) {
    if (c.auth && c.auth.user_id === userId) {
      safeSend(c.ws, {
        type: 'notification:created',
        notification,
      });
    }
  }
}

export function broadcastTeamActivity(activity: TeamActivityItem): void {
  for (const c of clients) {
    if (!c.auth) continue;
    // Never leak internal team actions to client portal sockets
    if (c.auth.role === 'client_user') continue;
    // Scoped employees only receive live events from their own department
    if (!hasUnrestrictedAccess(c.auth) && c.auth.department_id !== activity.department_id) {
      continue;
    }
    safeSend(c.ws, {
      type: 'activity:created',
      activity,
    });
  }
}

export function disconnectUserSessions(
  userId: string,
  options?: { sessionId?: string; exceptSessionId?: string },
): number {
  let closed = 0;
  for (const c of [...clients]) {
    if (!c.auth || c.auth.user_id !== userId) continue;
    if (options?.sessionId && c.sessionId !== options.sessionId) continue;
    if (options?.exceptSessionId && c.sessionId === options.exceptSessionId) continue;
    safeSend(c.ws, {
      type: 'auth:error',
      detail: 'Sessão encerrada remotamente.',
    });
    try {
      c.ws.close(4003, 'Session revoked');
    } catch {
      // ignore close race
    }
    closed += 1;
  }
  return closed;
}

export function getRealtimeStats(): {
  active_connections: number;
  authenticated_users: number;
  active_request_rooms: number;
  active_meeting_rooms: number;
  ws_ready: boolean;
} {
  const authedUsers = new Set<string>();
  const reqRooms = new Set<string>();
  const meetRooms = new Set<string>();
  for (const c of clients) {
    if (c.auth) {
      authedUsers.add(c.auth.user_id);
      for (const r of c.requestRooms) reqRooms.add(r);
      if (c.meetingRoom) meetRooms.add(c.meetingRoom);
    }
  }
  return {
    active_connections: clients.size,
    authenticated_users: authedUsers.size,
    active_request_rooms: reqRooms.size,
    active_meeting_rooms: meetRooms.size,
    ws_ready: Boolean(wssInstance),
  };
}
