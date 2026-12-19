import type {
  SecurityEvent,
  SecurityHistoryCategory,
  SecuritySessionsSummary,
  UserSession,
} from '../types/crm';

export const SECURITY_EVENT_LABELS: Record<string, string> = {
  'auth.login': 'Acesso realizado com senha',
  'auth.login_2fa': 'Acesso confirmado com 2FA',
  'auth.logout': 'Sessão encerrada pelo usuário',
  'auth.session_revoked': 'Sessão encerrada remotamente',
  'auth.sessions_revoked_others': 'Outras sessões encerradas em lote',
  'user.password_changed': 'Senha de acesso alterada',
  'user.password_reset_by_admin': 'Senha redefinida pelo administrador',
  'user.totp_rotated_pending': 'Nova chave 2FA solicitada',
  'user.totp_confirmed': 'Verificação em 2 etapas confirmada',
  'user.totp_enabled': 'Verificação em 2 etapas ativada',
  'user.totp_disabled': 'Verificação em 2 etapas desativada',
  'user.ical_token_rotated': 'Link de sincronização de agenda renovado',
};

export const SECURITY_HISTORY_CATEGORY_LABELS: Record<SecurityHistoryCategory, string> = {
  login: 'Logins',
  session: 'Sessões',
  credential: 'Credenciais & 2FA',
};

export function parseUserAgent(raw: string | null | undefined): {
  browser: string;
  os: string;
  device_type: 'desktop' | 'mobile' | 'tablet';
  device_label: string;
} {
  const ua = String(raw || '').trim();
  if (!ua) {
    return {
      browser: 'Navegador web',
      os: 'Dispositivo desconhecido',
      device_type: 'desktop',
      device_label: 'Navegador web',
    };
  }

  let device_type: 'desktop' | 'mobile' | 'tablet' = 'desktop';
  if (/ipad|tablet|sm-x|sm-t|gt-p|\btab\b/i.test(ua)) {
    device_type = 'tablet';
  } else if (/iphone|android.+mobile|mobile|ipod/i.test(ua)) {
    device_type = 'mobile';
  }

  let os = 'Sistema desconhecido';
  if (/windows nt/i.test(ua)) os = 'Windows';
  else if (/mac os x|macintosh/i.test(ua) && !/iphone|ipad/i.test(ua)) os = 'macOS';
  else if (/iphone|ipod/i.test(ua)) os = 'iOS';
  else if (/ipad/i.test(ua)) os = 'iPadOS';
  else if (/android/i.test(ua)) os = 'Android';
  else if (/linux/i.test(ua)) os = 'Linux';

  let browser = 'Navegador web';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/opr\/|opera/i.test(ua)) browser = 'Opera';
  else if (/chrome\//i.test(ua) && !/edg\//i.test(ua)) browser = 'Chrome';
  else if (/firefox\//i.test(ua)) browser = 'Firefox';
  else if (/safari\//i.test(ua) && !/chrome\//i.test(ua)) browser = 'Safari';
  else if (/curl/i.test(ua)) browser = 'API / cURL';
  else if (/node|undici/i.test(ua)) browser = 'Cliente API';

  const device_label =
    os === 'Sistema desconhecido' ? browser : `${browser} · ${os}`;

  return { browser, os, device_type, device_label };
}

export function maskIpAddress(raw: string | null | undefined): string {
  const ip = String(raw || '').trim().replace(/^::ffff:/, '');
  if (!ip) return 'IP não informado';
  if (ip === '::1' || ip === '127.0.0.1') return 'Local (127.0.0.1)';
  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.•••`;
    }
  }
  if (ip.includes(':')) {
    const groups = ip.split(':').filter(Boolean);
    if (groups.length >= 2) {
      return `${groups[0]}:${groups[1]}:••••`;
    }
  }
  return ip.slice(0, 18);
}

export function classifySecurityAction(action: string): SecurityHistoryCategory {
  const a = String(action || '').toLowerCase();
  if (a === 'auth.login' || a === 'auth.login_2fa') return 'login';
  if (a === 'auth.logout' || a.startsWith('auth.session')) return 'session';
  return 'credential';
}

export function getSecurityEventLabel(action: string): string {
  return SECURITY_EVENT_LABELS[action] || action || 'Evento de segurança';
}

export function summarizeSecuritySessions(params: {
  sessions: UserSession[];
  revokedSessions: UserSession[];
  history: SecurityEvent[];
  totpEnabled: boolean;
  lastLoginAt: string | null;
  now?: Date;
}): SecuritySessionsSummary {
  const nowMs = (params.now || new Date()).getTime();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

  const uniqueDevices = new Set(
    params.sessions.map((s) => `${s.browser}|${s.os}|${s.device_type}`),
  ).size;

  const revoked30d = params.revokedSessions.filter((s) => {
    const ts = Date.parse(s.revoked_at || s.last_active_at || s.created_at);
    return !Number.isNaN(ts) && nowMs - ts <= thirtyDaysMs;
  }).length;

  const logins7d = params.history.filter((ev) => {
    if (ev.category !== 'login') return false;
    const ts = Date.parse(ev.created_at);
    return !Number.isNaN(ts) && nowMs - ts <= sevenDaysMs;
  }).length;

  const events7d = params.history.filter((ev) => {
    const ts = Date.parse(ev.created_at);
    return !Number.isNaN(ts) && nowMs - ts <= sevenDaysMs;
  }).length;

  return {
    active_sessions: params.sessions.length,
    unique_devices: uniqueDevices,
    revoked_sessions_30d: revoked30d,
    logins_7d: logins7d,
    security_events_7d: events7d,
    totp_enabled: params.totpEnabled,
    last_login_at: params.lastLoginAt,
  };
}

export function filterSecurityHistory(
  history: SecurityEvent[],
  category: 'ALL' | SecurityHistoryCategory,
  search = '',
): SecurityEvent[] {
  const q = search.trim().toLowerCase();
  return history.filter((ev) => {
    if (category !== 'ALL' && ev.category !== category) return false;
    if (q) {
      const hay = `${ev.label} ${ev.device_label} ${ev.ip_masked} ${ev.action}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function formatRevokedReasonLabel(reason: string | null | undefined): string {
  switch (reason) {
    case 'user_revoked':
      return 'Encerrada manualmente';
    case 'revoked_others':
      return 'Encerrada em lote';
    case 'logout':
      return 'Logout';
    case 'password_changed':
      return 'Senha alterada';
    case 'rotated':
      return 'Token renovado';
    default:
      return 'Revogada';
  }
}

export function formatSessionRelativeTime(iso: string, now: Date = new Date()): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.round((now.getTime() - ts) / 1000);
  if (diffSec < 60) return 'Agora mesmo';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `há ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `há ${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Ontem';
  if (diffDays < 7) return `há ${diffDays}d`;
  return new Date(ts).toLocaleDateString('pt-BR');
}
