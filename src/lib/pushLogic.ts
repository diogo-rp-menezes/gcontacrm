import type { NotificationItem } from '../types/crm';

export interface PushPreferences {
  push_enabled: boolean;
  notify_new_requests: boolean;
  notify_messages: boolean;
  notify_deadlines: boolean;
  notify_documents: boolean;
  notify_team: boolean;
  in_app_toast_enabled: boolean;
  quiet_hours_enabled: boolean;
  quiet_hours_start: string;
  quiet_hours_end: string;
  background_only: boolean;
  poll_interval_sec: number;
}

export const DEFAULT_PUSH_PREFERENCES: PushPreferences = {
  push_enabled: true,
  notify_new_requests: true,
  notify_messages: true,
  notify_deadlines: true,
  notify_documents: true,
  notify_team: true,
  in_app_toast_enabled: true,
  quiet_hours_enabled: false,
  quiet_hours_start: '22:00',
  quiet_hours_end: '07:00',
  background_only: false,
  poll_interval_sec: 15,
};

export interface PushNotificationPayload {
  id: string;
  title: string;
  body: string;
  tag: string;
  url: string;
  entity_type: string;
  entity_id: string;
  type: string;
  created_at: string;
}

export function clampPollIntervalSec(value: unknown, fallback = 15): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(5, Math.min(120, Math.round(num)));
}

export function sanitizeTimeHHMM(value: unknown, fallback: string): string {
  const raw = String(value || '').trim();
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) {
    return raw;
  }
  return fallback;
}

export function isWithinQuietHours(
  prefs: Pick<PushPreferences, 'quiet_hours_enabled' | 'quiet_hours_start' | 'quiet_hours_end'>,
  now: Date = new Date(),
): boolean {
  if (!prefs.quiet_hours_enabled) return false;
  const start = sanitizeTimeHHMM(prefs.quiet_hours_start, '22:00');
  const end = sanitizeTimeHHMM(prefs.quiet_hours_end, '07:00');
  if (start === end) return false;

  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  const currentMin = now.getHours() * 60 + now.getMinutes();
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;

  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // Wraps past midnight (e.g. 22:00 -> 07:00)
  return currentMin >= startMin || currentMin < endMin;
}

export function normalizePushPreferences(
  input?: Partial<Record<keyof PushPreferences, unknown>> | null,
): PushPreferences {
  if (!input) return { ...DEFAULT_PUSH_PREFERENCES };
  return {
    push_enabled:
      input.push_enabled === undefined
        ? DEFAULT_PUSH_PREFERENCES.push_enabled
        : Boolean(input.push_enabled),
    notify_new_requests:
      input.notify_new_requests === undefined
        ? DEFAULT_PUSH_PREFERENCES.notify_new_requests
        : Boolean(input.notify_new_requests),
    notify_messages:
      input.notify_messages === undefined
        ? DEFAULT_PUSH_PREFERENCES.notify_messages
        : Boolean(input.notify_messages),
    notify_deadlines:
      input.notify_deadlines === undefined
        ? DEFAULT_PUSH_PREFERENCES.notify_deadlines
        : Boolean(input.notify_deadlines),
    notify_documents:
      input.notify_documents === undefined
        ? DEFAULT_PUSH_PREFERENCES.notify_documents
        : Boolean(input.notify_documents),
    notify_team:
      input.notify_team === undefined
        ? DEFAULT_PUSH_PREFERENCES.notify_team
        : Boolean(input.notify_team),
    in_app_toast_enabled:
      input.in_app_toast_enabled === undefined
        ? DEFAULT_PUSH_PREFERENCES.in_app_toast_enabled
        : Boolean(input.in_app_toast_enabled),
    quiet_hours_enabled:
      input.quiet_hours_enabled === undefined
        ? DEFAULT_PUSH_PREFERENCES.quiet_hours_enabled
        : Boolean(input.quiet_hours_enabled),
    quiet_hours_start: sanitizeTimeHHMM(
      input.quiet_hours_start,
      DEFAULT_PUSH_PREFERENCES.quiet_hours_start,
    ),
    quiet_hours_end: sanitizeTimeHHMM(
      input.quiet_hours_end,
      DEFAULT_PUSH_PREFERENCES.quiet_hours_end,
    ),
    background_only:
      input.background_only === undefined
        ? DEFAULT_PUSH_PREFERENCES.background_only
        : Boolean(input.background_only),
    poll_interval_sec: clampPollIntervalSec(
      input.poll_interval_sec,
      DEFAULT_PUSH_PREFERENCES.poll_interval_sec,
    ),
  };
}

export function classifyNotificationCategory(
  type: string,
): 'request' | 'message' | 'deadline' | 'document' | 'team' | 'test' | 'other' {
  const normalized = String(type || '').toLowerCase();
  if (normalized === 'push_test') return 'test';
  if (normalized.includes('message') || normalized.includes('chat')) {
    return 'message';
  }
  if (normalized.includes('doc') || normalized.includes('pendenc') || normalized.includes('vault')) {
    return 'document';
  }
  if (
    normalized.includes('crc') ||
    normalized.includes('employee') ||
    normalized.includes('team') ||
    normalized.includes('reassign')
  ) {
    return 'team';
  }
  if (
    normalized.includes('fiscal') ||
    normalized.includes('deadline') ||
    normalized.includes('reminder') ||
    normalized.includes('obligation') ||
    normalized.includes('sla')
  ) {
    return 'deadline';
  }
  if (
    normalized.includes('request') ||
    normalized.includes('solicit') ||
    normalized.includes('form_') ||
    normalized.includes('meeting') ||
    normalized === 'new_request'
  ) {
    return 'request';
  }
  return 'other';
}

export function shouldDispatchPushNotification(
  notification: Pick<NotificationItem, 'id' | 'type' | 'read_at'>,
  prefs: PushPreferences,
  context: { isDocumentHidden: boolean; seenIds?: ReadonlySet<string>; now?: Date },
): boolean {
  if (!notification.id) return false;
  if (notification.read_at) return false;
  if (context.seenIds && context.seenIds.has(notification.id)) return false;

  const category = classifyNotificationCategory(notification.type);
  // Explicit push tests bypass background_only and quiet hours so users can verify notifications immediately
  if (category === 'test') return true;

  if (!prefs.push_enabled) return false;
  if (isWithinQuietHours(prefs, context.now)) return false;
  if (prefs.background_only && !context.isDocumentHidden) return false;

  if (category === 'request') return prefs.notify_new_requests;
  if (category === 'message') return prefs.notify_messages;
  if (category === 'deadline') return prefs.notify_deadlines;
  if (category === 'document') return prefs.notify_documents;
  if (category === 'team') return prefs.notify_team;
  return true;
}

export function sanitizeEntityId(entityId: string): string {
  return String(entityId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
}

export function formatPushNotificationPayload(
  notification: Pick<
    NotificationItem,
    'id' | 'type' | 'title' | 'body' | 'entity_type' | 'entity_id' | 'created_at'
  >,
): PushNotificationPayload {
  const safeEntityId = sanitizeEntityId(notification.entity_id);
  const url =
    notification.entity_type === 'request' && safeEntityId
      ? `/?openRequest=${encodeURIComponent(safeEntityId)}`
      : '/?openView=not';

  return {
    id: notification.id,
    title: notification.title || 'ContaCRM — Nova notificação',
    body: notification.body || 'Você recebeu uma atualização no ContaCRM.',
    tag: `contacrm-${notification.id}`,
    url,
    entity_type: notification.entity_type || '',
    entity_id: safeEntityId,
    type: notification.type || 'general',
    created_at: notification.created_at || new Date().toISOString(),
  };
}

export function mergeIncrementalNotifications(
  existing: NotificationItem[],
  incoming: NotificationItem[],
): NotificationItem[] {
  const byId = new Map<string, NotificationItem>();
  for (const item of existing) {
    byId.set(item.id, item);
  }
  for (const item of incoming) {
    byId.set(item.id, item);
  }
  return Array.from(byId.values()).sort((a, b) =>
    String(b.created_at).localeCompare(String(a.created_at)),
  );
}

/**
 * Validates Web Push subscription endpoints:
 * requires strict HTTPS and blocks loopback/private/link-local hosts to prevent SSRF.
 */
export function isValidPushEndpointUrl(rawUrl: string): boolean {
  const value = String(rawUrl || '').trim();
  if (!value || value.length > 2048) return false;

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;

  const host = parsed.hostname.toLowerCase();
  if (!host || !host.includes('.')) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return false;
  }

  // Block IPv4 loopback, private, and link-local ranges
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return false;
    }
  }

  // Block bracketed IPv6 loopback/private addresses
  if (host.startsWith('[') || host.includes(':')) {
    return false;
  }

  return true;
}
