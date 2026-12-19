import {
  createNotification,
  db,
  runFiscalAutomations,
  syncObligationsForClients,
} from './db';
import { computeSlaStatus } from '../src/lib/domain';
import type { RequestStatus } from '../src/types/crm';

export interface MaintenanceTickResult {
  obligations_synced: number;
  reminders_created: number;
  tasks_created: number;
  sla_alerts_sent: number;
  expired_sessions_purged: number;
  idempotency_keys_purged: number;
}

/**
 * Runs one idempotent cycle of ContaCRM background maintenance:
 * 1. Generates current month obligations for active clients.
 * 2. Executes fiscal deadline automations (reminders + tasks).
 * 3. Alerts assignees about open requests whose SLA is at risk (<24h) or overdue.
 * 4. Purges expired/revoked refresh tokens (>30d) and stale idempotency keys (>7d).
 */
export function runScheduledMaintenanceTick(now: Date = new Date()): MaintenanceTickResult {
  const year = now.getUTCFullYear();
  const month1Based = now.getUTCMonth() + 1;

  const obligationsSynced = syncObligationsForClients(year, month1Based);
  const autoRes = runFiscalAutomations('system_scheduler', 'Agendador Automático');

  // Scan open requests for SLA at_risk (<24h) or late and notify assignee once per request
  const openReqs = db
    .prepare(
      `SELECT r.id, r.protocol, r.status, r.due_at, r.assignee_id, e.user_id as assignee_user_id,
              rt.name as request_type_name
       FROM requests r
       INNER JOIN employees e ON e.id = r.assignee_id AND e.active = 1
       INNER JOIN request_types rt ON rt.id = r.request_type_id
       WHERE r.status IN ('OPEN', 'IN_PROGRESS') AND r.assignee_id IS NOT NULL`,
    )
    .all() as {
    id: string;
    protocol: string;
    status: RequestStatus;
    due_at: string;
    assignee_id: string;
    assignee_user_id: string;
    request_type_name: string;
  }[];

  const existingSlaAlerts = new Set<string>(
    (
      db
        .prepare(`SELECT entity_id, type FROM notifications WHERE type IN ('sla_at_risk', 'sla_overdue')`)
        .all() as { entity_id: string; type: string }[]
    ).map((r) => `${r.entity_id}:${r.type}`),
  );

  let slaAlertsSent = 0;
  for (const r of openReqs) {
    const sla = computeSlaStatus(r.status, r.due_at, now);
    if (sla !== 'at_risk' && sla !== 'late') continue;

    const notifType = sla === 'late' ? 'sla_overdue' : 'sla_at_risk';
    const key = `${r.id}:${notifType}`;
    if (existingSlaAlerts.has(key)) continue;

    existingSlaAlerts.add(key);
    createNotification({
      userId: r.assignee_user_id,
      type: notifType,
      title:
        sla === 'late'
          ? `SLA vencido — Solicitação #${r.protocol}`
          : `SLA próximo do vencimento — #${r.protocol}`,
      body:
        sla === 'late'
          ? `${r.request_type_name} ultrapassou o prazo acordado.`
          : `${r.request_type_name} vence em menos de 24 horas.`,
      entityType: 'request',
      entityId: r.id,
    });
    slaAlertsSent += 1;
  }

  // Purge stale revoked/expired refresh tokens (>30d) and idempotency keys (>7d)
  const cutoff30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const cutoff7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const purgedSessions = db
    .prepare(
      `DELETE FROM refresh_tokens
       WHERE (revoked = 1 AND COALESCE(revoked_at, created_at) < ?)
          OR expires_at < ?`,
    )
    .run(cutoff30d, cutoff30d);

  const purgedKeys = db
    .prepare(`DELETE FROM idempotency_keys WHERE created_at < ?`)
    .run(cutoff7d);

  return {
    obligations_synced: obligationsSynced,
    reminders_created: autoRes.reminders_created,
    tasks_created: autoRes.tasks_created,
    sla_alerts_sent: slaAlertsSent,
    expired_sessions_purged: Number(purgedSessions.changes || 0),
    idempotency_keys_purged: Number(purgedKeys.changes || 0),
  };
}

let schedulerInterval: ReturnType<typeof setInterval> | null = null;
let startupTimer: ReturnType<typeof setTimeout> | null = null;

export function startBackgroundScheduler(intervalMs = 6 * 60 * 60 * 1000): () => void {
  if (schedulerInterval || startupTimer) {
    return stopBackgroundScheduler;
  }

  const runSafe = () => {
    try {
      const res = runScheduledMaintenanceTick();
      if (
        res.obligations_synced > 0 ||
        res.reminders_created > 0 ||
        res.tasks_created > 0 ||
        res.sla_alerts_sent > 0
      ) {
        console.log('[ContaCRM Scheduler] Manutenção executada:', res);
      }
    } catch (err) {
      console.error('[ContaCRM Scheduler] Erro na execução agendada:', err);
    }
  };

  // Run initial check 15s after boot and then periodically
  startupTimer = setTimeout(runSafe, 15_000);
  startupTimer.unref?.();

  schedulerInterval = setInterval(runSafe, intervalMs);
  schedulerInterval.unref?.();

  return stopBackgroundScheduler;
}

export function stopBackgroundScheduler(): void {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
}
