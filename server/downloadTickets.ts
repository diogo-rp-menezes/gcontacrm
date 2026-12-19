import crypto from 'node:crypto';
import type { AuthContext } from './db';

export type DownloadResourceType = 'document' | 'request_attachment';

interface StoredDownloadTicket {
  userId: string;
  officeId: string;
  resourceType: DownloadResourceType;
  resourceId: string;
  expiresAt: number;
}

const DEFAULT_TICKET_TTL_MS = 30_000;
const tickets = new Map<string, StoredDownloadTicket>();

function pruneExpiredTickets(now = Date.now()): void {
  for (const [key, value] of tickets.entries()) {
    if (value.expiresAt <= now) {
      tickets.delete(key);
    }
  }
}

export function issueDownloadTicket(
  auth: Pick<AuthContext, 'user_id' | 'office_id'>,
  resourceType: DownloadResourceType,
  resourceId: string,
  ttlMs = DEFAULT_TICKET_TTL_MS,
): { ticket: string; expires_in_seconds: number; expires_at: string } {
  const now = Date.now();
  if (tickets.size > 500) pruneExpiredTickets(now);

  const safeTtl = Math.max(5_000, Math.min(120_000, ttlMs));
  const ticket = crypto.randomBytes(24).toString('base64url');
  const expiresAt = now + safeTtl;

  tickets.set(ticket, {
    userId: auth.user_id,
    officeId: auth.office_id || 'default',
    resourceType,
    resourceId,
    expiresAt,
  });

  return {
    ticket,
    expires_in_seconds: Math.round(safeTtl / 1000),
    expires_at: new Date(expiresAt).toISOString(),
  };
}

/**
 * Validates and immediately consumes a single-use download ticket.
 * Returns the owning userId if valid, or null if missing, expired, reused, or mismatched.
 */
export function consumeDownloadTicket(
  ticket: string | undefined | null,
  resourceType: DownloadResourceType,
  resourceId: string,
  now = Date.now(),
): { userId: string; officeId: string } | null {
  const key = String(ticket || '').trim();
  if (!key) return null;

  const entry = tickets.get(key);
  if (!entry) return null;

  // Single-use: always delete on first lookup attempt
  tickets.delete(key);

  if (entry.expiresAt <= now) return null;
  if (entry.resourceType !== resourceType || entry.resourceId !== resourceId) return null;

  return { userId: entry.userId, officeId: entry.officeId };
}

export function clearDownloadTickets(): void {
  tickets.clear();
}
