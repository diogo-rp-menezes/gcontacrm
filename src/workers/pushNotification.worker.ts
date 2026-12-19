/// <reference lib="webworker" />

interface StartMessage {
  type: 'START';
  token: string;
  apiBase: string;
  pollIntervalMs: number;
  seenIds?: string[];
  lastSince?: string | null;
}

interface UpdateConfigMessage {
  type: 'UPDATE_CONFIG';
  token?: string;
  pollIntervalMs?: number;
  seenIds?: string[];
}

interface MarkSeenMessage {
  type: 'MARK_SEEN';
  ids: string[];
}

interface CheckNowMessage {
  type: 'CHECK_NOW';
}

interface StopMessage {
  type: 'STOP';
}

type WorkerInboundMessage =
  | StartMessage
  | UpdateConfigMessage
  | MarkSeenMessage
  | CheckNowMessage
  | StopMessage;

interface RawNotification {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string;
  entity_type: string;
  entity_id: string;
  read_at: string | null;
  created_at: string;
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;

let authToken: string | null = null;
let apiBaseUrl = '/api/v1';
let intervalMs = 15_000;
let timerId: ReturnType<typeof setInterval> | null = null;
let lastCursor: string | null = null;
let inFlight = false;
const seenIds = new Set<string>();

function clearPollTimer(): void {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
}

async function pollNotifications(initialSeedOnly = false): Promise<void> {
  if (!authToken || inFlight) return;
  inFlight = true;
  try {
    const params = new URLSearchParams();
    params.set('unread_only', '1');
    if (lastCursor && !initialSeedOnly) {
      params.set('since', lastCursor);
    }

    const res = await fetch(`${apiBaseUrl}/notifications?${params.toString()}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${authToken}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
    });

    if (res.status === 401 || res.status === 403) {
      clearPollTimer();
      authToken = null;
      ctx.postMessage({ type: 'AUTH_EXPIRED' });
      return;
    }

    if (!res.ok) {
      ctx.postMessage({
        type: 'ERROR',
        message: `Falha ao verificar notificações (${res.status})`,
      });
      return;
    }

    const json = (await res.json()) as { data?: RawNotification[]; unread_count?: number };
    const rows = Array.isArray(json.data) ? json.data : [];

    // Advance cursor to newest created_at seen from the server
    for (const row of rows) {
      if (row.created_at && (!lastCursor || row.created_at > lastCursor)) {
        lastCursor = row.created_at;
      }
    }

    if (initialSeedOnly) {
      for (const row of rows) {
        seenIds.add(row.id);
      }
      ctx.postMessage({
        type: 'READY',
        checkedAt: new Date().toISOString(),
        unreadCount: typeof json.unread_count === 'number' ? json.unread_count : rows.length,
      });
      return;
    }

    const fresh = rows.filter((row) => !row.read_at && !seenIds.has(row.id));
    for (const row of fresh) {
      seenIds.add(row.id);
    }

    if (fresh.length > 0) {
      // Deliver oldest-first so notifications arrive chronologically
      const chronological = [...fresh].sort((a, b) =>
        String(a.created_at).localeCompare(String(b.created_at)),
      );
      ctx.postMessage({
        type: 'NEW_NOTIFICATIONS',
        notifications: chronological,
        unreadCount: typeof json.unread_count === 'number' ? json.unread_count : undefined,
        checkedAt: new Date().toISOString(),
      });
    } else {
      ctx.postMessage({
        type: 'HEARTBEAT',
        checkedAt: new Date().toISOString(),
        unreadCount: typeof json.unread_count === 'number' ? json.unread_count : undefined,
      });
    }
  } catch (err) {
    ctx.postMessage({
      type: 'ERROR',
      message: err instanceof Error ? err.message : 'Erro de rede no Web Worker',
    });
  } finally {
    inFlight = false;
  }
}

function schedulePolling(): void {
  clearPollTimer();
  if (!authToken) return;
  const safeInterval = Math.max(5_000, Math.min(120_000, intervalMs));
  timerId = setInterval(() => {
    void pollNotifications(false);
  }, safeInterval);
}

ctx.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'START') {
    authToken = msg.token;
    apiBaseUrl = msg.apiBase || '/api/v1';
    intervalMs = Math.max(5_000, Math.min(120_000, Number(msg.pollIntervalMs) || 15_000));
    seenIds.clear();
    if (Array.isArray(msg.seenIds)) {
      for (const id of msg.seenIds) seenIds.add(id);
    }
    lastCursor = msg.lastSince ?? null;
    schedulePolling();
    // Seed existing unread IDs without re-firing old notifications on startup
    void pollNotifications(true);
    return;
  }

  if (msg.type === 'UPDATE_CONFIG') {
    if (typeof msg.token === 'string') {
      authToken = msg.token;
    }
    if (typeof msg.pollIntervalMs === 'number') {
      intervalMs = Math.max(5_000, Math.min(120_000, msg.pollIntervalMs));
      schedulePolling();
    }
    if (Array.isArray(msg.seenIds)) {
      for (const id of msg.seenIds) seenIds.add(id);
    }
    return;
  }

  if (msg.type === 'MARK_SEEN') {
    if (Array.isArray(msg.ids)) {
      for (const id of msg.ids) seenIds.add(id);
    }
    return;
  }

  if (msg.type === 'CHECK_NOW') {
    void pollNotifications(false);
    return;
  }

  if (msg.type === 'STOP') {
    clearPollTimer();
    authToken = null;
    lastCursor = null;
    seenIds.clear();
  }
};
