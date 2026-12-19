import type {
  DocumentShare,
  DocumentShareEventType,
  DocumentShareStatus,
  SharesHubSummary,
} from '../types/crm';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const SHARE_STATUS_LABELS: Record<DocumentShareStatus, string> = {
  ACTIVE: 'Ativo',
  EXPIRING_SOON: 'Expirando',
  EXPIRED: 'Expirado',
  LIMIT_REACHED: 'Limite atingido',
  REVOKED: 'Revogado',
};

export const SHARE_EVENT_LABELS: Record<DocumentShareEventType, string> = {
  VIEW: 'Acesso ao link',
  DOWNLOAD: 'Download de arquivo',
  UPLOAD: 'Upload externo',
  DENIED_PIN: 'Código incorreto',
  EXPIRED_ATTEMPT: 'Tentativa expirada',
  CREATED: 'Link criado',
  UPDATED: 'Configuração alterada',
  RENEWED: 'Validade renovada',
  REVOKED: 'Link revogado',
  REACTIVATED: 'Link reativado',
};

export function normalizeShareText(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function computeShareStatus(
  share: Pick<DocumentShare, 'revoked' | 'expires_at' | 'max_accesses' | 'access_count'>,
  now: Date = new Date(),
): DocumentShareStatus {
  if (share.revoked) return 'REVOKED';
  const nowMs = now.getTime();
  if (share.expires_at) {
    const expMs = Date.parse(share.expires_at);
    if (!Number.isNaN(expMs) && expMs <= nowMs) {
      return 'EXPIRED';
    }
  }
  if (
    typeof share.max_accesses === 'number' &&
    share.max_accesses > 0 &&
    share.access_count >= share.max_accesses
  ) {
    return 'LIMIT_REACHED';
  }
  if (share.expires_at) {
    const expMs = Date.parse(share.expires_at);
    if (!Number.isNaN(expMs)) {
      const daysLeft = (expMs - nowMs) / MS_PER_DAY;
      if (daysLeft <= 5) return 'EXPIRING_SOON';
    }
  }
  return 'ACTIVE';
}

export function formatShareExpiryPt(
  share: Pick<DocumentShare, 'revoked' | 'expires_at' | 'max_accesses' | 'access_count'>,
  now: Date = new Date(),
): string {
  const status = computeShareStatus(share, now);
  if (status === 'REVOKED') return 'Acesso revogado';
  if (status === 'LIMIT_REACHED') return 'Limite de acessos atingido';
  if (!share.expires_at) return 'Sem data de expiração';
  const expMs = Date.parse(share.expires_at);
  if (Number.isNaN(expMs)) return 'Validade inválida';
  const diffDays = Math.ceil((expMs - now.getTime()) / MS_PER_DAY);
  if (diffDays < -1) return `Expirado há ${Math.abs(diffDays)} dias`;
  if (diffDays <= 0) return 'Expirado hoje';
  if (diffDays === 1) return 'Expira amanhã';
  return `Expira em ${diffDays} dias`;
}

export function summarizeSharesHub(
  shares: DocumentShare[],
  now: Date = new Date(),
): SharesHubSummary {
  let active = 0;
  let expiringSoon = 0;
  let expiredOrLimit = 0;
  let revoked = 0;
  let totalAccesses = 0;
  let writerCount = 0;
  let protectedCount = 0;

  for (const s of shares) {
    const st = computeShareStatus(s, now);
    if (st === 'ACTIVE') active += 1;
    else if (st === 'EXPIRING_SOON') {
      active += 1;
      expiringSoon += 1;
    } else if (st === 'EXPIRED' || st === 'LIMIT_REACHED') {
      expiredOrLimit += 1;
    } else if (st === 'REVOKED') {
      revoked += 1;
    }
    totalAccesses += Number(s.access_count || 0);
    if (s.role === 'writer' && (st === 'ACTIVE' || st === 'EXPIRING_SOON')) {
      writerCount += 1;
    }
    if (s.has_passcode) protectedCount += 1;
  }

  return {
    total: shares.length,
    active,
    expiring_soon: expiringSoon,
    expired_or_limit: expiredOrLimit,
    revoked,
    total_accesses: totalAccesses,
    writer_count: writerCount,
    protected_count: protectedCount,
  };
}

export type SharesStatusFilter = 'ALL' | 'ACTIVE' | 'EXPIRING_SOON' | 'EXPIRED' | 'REVOKED';

export interface SharesFilterOptions {
  status?: SharesStatusFilter;
  role?: 'ALL' | 'reader' | 'writer';
  protectedOnly?: boolean;
  clientId?: string;
  query?: string;
}

export function filterShares(
  shares: DocumentShare[],
  opts: SharesFilterOptions,
  now: Date = new Date(),
): DocumentShare[] {
  const statusFilter = opts.status || 'ALL';
  const roleFilter = opts.role || 'ALL';
  const q = normalizeShareText(opts.query || '');

  return shares.filter((s) => {
    const st = computeShareStatus(s, now);
    if (statusFilter === 'ACTIVE' && st !== 'ACTIVE' && st !== 'EXPIRING_SOON') return false;
    if (statusFilter === 'EXPIRING_SOON' && st !== 'EXPIRING_SOON') return false;
    if (statusFilter === 'EXPIRED' && st !== 'EXPIRED' && st !== 'LIMIT_REACHED') return false;
    if (statusFilter === 'REVOKED' && st !== 'REVOKED') return false;
    if (roleFilter !== 'ALL' && s.role !== roleFilter) return false;
    if (opts.protectedOnly && !s.has_passcode) return false;
    if (opts.clientId && opts.clientId !== 'ALL' && s.client_id !== opts.clientId) return false;

    if (!q) return true;
    const hay = normalizeShareText(
      [s.label, s.client_name || '', s.folder_name || '', s.recipient_email || '', s.created_by].join(' '),
    );
    return hay.includes(q);
  });
}

export interface ShareValidationResult {
  valid: boolean;
  error?: string;
}

export function validateSharePasscode(raw: string | undefined | null): ShareValidationResult {
  if (!raw) return { valid: true };
  const trimmed = String(raw).trim();
  if (trimmed.length < 4 || trimmed.length > 32) {
    return { valid: false, error: 'O código de acesso deve ter entre 4 e 32 caracteres.' };
  }
  return { valid: true };
}

export function validateMaxAccesses(raw: unknown): ShareValidationResult {
  if (raw === undefined || raw === null || raw === '') return { valid: true };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 10000) {
    return { valid: false, error: 'O limite de acessos deve ser um número inteiro entre 1 e 10.000.' };
  }
  return { valid: true };
}

export function formatMaskIp(raw: string | null | undefined): string {
  const ip = String(raw || '').trim();
  if (!ip) return '—';
  const normalized = ip.replace(/^::ffff:/, '');
  if (normalized === '127.0.0.1' || normalized === '::1') return 'Local (dev)';
  const v4 = normalized.split('.');
  if (v4.length === 4 && v4.every((p) => /^\d{1,3}$/.test(p))) {
    return `${v4[0]}.${v4[1]}.***.***`;
  }
  if (normalized.includes(':')) {
    return `${normalized.split(':').slice(0, 3).join(':')}:****`;
  }
  return normalized.slice(0, 12);
}
