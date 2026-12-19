import { Router } from 'express';
import { requireAuth, sendProblem, type AuthedRequest } from '../../auth';
import { db, hasUnrestrictedAccess, resolveOfficeId, writeAuditLog } from '../../db';
import {
  buildAuditLogsCsv,
  filterAuditLogs,
  redactSensitiveAuditData,
  summarizeAuditLogs,
} from '../../../src/lib/auditHub';
import type {
  AuditActionCategory,
  AuditLog,
  AuditLogsQueryParams,
  AuditSeverity,
} from '../../../src/types/crm';

export const auditRouter = Router();

export function mapAuditRow(r: Record<string, unknown>): AuditLog {
  let before: Record<string, unknown> | null = null;
  let after: Record<string, unknown> | null = null;
  try {
    const parsed = r.before_json ? JSON.parse(String(r.before_json)) : null;
    before = parsed ? (redactSensitiveAuditData(parsed) as Record<string, unknown>) : null;
  } catch {
    before = null;
  }
  try {
    const parsed = r.after_json ? JSON.parse(String(r.after_json)) : null;
    after = parsed ? (redactSensitiveAuditData(parsed) as Record<string, unknown>) : null;
  } catch {
    after = null;
  }

  return {
    id: String(r.id),
    actor_user_id: String(r.actor_user_id),
    actor_name: String(r.actor_name),
    action: String(r.action),
    entity_type: String(r.entity_type),
    entity_id: String(r.entity_id),
    before,
    after,
    ip: String(r.ip || ''),
    user_agent: String(r.user_agent || ''),
    created_at: String(r.created_at),
  };
}

function parseAuditQueryParams(query: Record<string, unknown>): AuditLogsQueryParams {
  const str = (key: string) => (query[key] ? String(query[key]).trim() : '');
  const rawLimit = Number(query.limit);
  const rawOffset = Number(query.offset);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(500, Math.trunc(rawLimit)) : 200;
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.trunc(rawOffset) : 0;

  return {
    search: str('search'),
    actor_user_id: str('actor_user_id'),
    category: (str('category') || 'ALL') as AuditActionCategory | 'ALL',
    entity_type: str('entity_type'),
    action: str('action'),
    severity: (str('severity') || 'ALL') as AuditSeverity | 'ALL',
    date_from: str('date_from'),
    date_to: str('date_to'),
    limit,
    offset,
  };
}

function loadScopedAuditLogs(auth: NonNullable<AuthedRequest['auth']>): AuditLog[] {
  const officeId = resolveOfficeId(auth);
  const rows = hasUnrestrictedAccess(auth)
    ? (db
        .prepare(`SELECT * FROM audit_logs WHERE COALESCE(office_id, 'default') = ? ORDER BY created_at DESC LIMIT 1000`)
        .all(officeId) as Record<string, unknown>[])
    : (db
        .prepare(
          `SELECT * FROM audit_logs WHERE COALESCE(office_id, 'default') = ? AND actor_user_id = ? ORDER BY created_at DESC LIMIT 1000`,
        )
        .all(officeId, auth.user_id) as Record<string, unknown>[]);
  return rows.map(mapAuditRow);
}

auditRouter.get('/audit-logs', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (auth.role === 'client_user') {
    sendProblem(res, 403, 'Acesso restrito', 'Trilha de auditoria do escritório restrita à equipe interna.');
    return;
  }

  const allScoped = loadScopedAuditLogs(auth);
  const params = parseAuditQueryParams(req.query as Record<string, unknown>);
  if (!hasUnrestrictedAccess(auth)) {
    params.actor_user_id = auth.user_id;
  }

  const filtered = filterAuditLogs(allScoped, params);
  const summary = summarizeAuditLogs(filtered);

  const actorMap = new Map<string, string>();
  const entitySet = new Set<string>();
  const actionSet = new Set<string>();
  for (const item of allScoped) {
    if (item.actor_user_id && !actorMap.has(item.actor_user_id)) {
      actorMap.set(item.actor_user_id, item.actor_name);
    }
    if (item.entity_type) entitySet.add(item.entity_type);
    if (item.action) actionSet.add(item.action);
  }

  const limit = params.limit ?? 200;
  const offset = params.offset ?? 0;
  const paged = filtered.slice(offset, offset + limit);

  res.json({
    data: paged,
    total: filtered.length,
    summary,
    facets: {
      actors: Array.from(actorMap.entries())
        .map(([user_id, name]) => ({ user_id, name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      entity_types: Array.from(entitySet).sort(),
      actions: Array.from(actionSet).sort(),
    },
  });
});

auditRouter.get('/audit-logs/export', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (auth.role === 'client_user') {
    sendProblem(res, 403, 'Acesso restrito', 'Exportação de auditoria restrita à equipe interna.');
    return;
  }

  const rawFormat = String(req.query.format || 'csv').trim().toLowerCase();
  const format = rawFormat === 'json' ? 'json' : 'csv';

  const allScoped = loadScopedAuditLogs(auth);
  const params = parseAuditQueryParams(req.query as Record<string, unknown>);
  if (!hasUnrestrictedAccess(auth)) {
    params.actor_user_id = auth.user_id;
  }
  const filtered = filterAuditLogs(allScoped, params).slice(0, 1000);

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    officeId: resolveOfficeId(auth),
    action: 'audit.exported',
    entityType: 'audit_log',
    entityId: format,
    after: { format, exported_count: filtered.length },
    ip: req.ip,
    userAgent: String(req.headers['user-agent'] || 'ContaCRM-Web'),
  });

  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (format === 'json') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="auditoria-contacrm-${stamp}.json"`);
    res.send(JSON.stringify({ exported_at: new Date().toISOString(), count: filtered.length, data: filtered }, null, 2));
    return;
  }

  const csv = buildAuditLogsCsv(filtered);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="auditoria-contacrm-${stamp}.csv"`);
  res.send(csv);
});

auditRouter.get('/audit-logs/:id', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (auth.role === 'client_user') {
    sendProblem(res, 403, 'Acesso restrito', 'Trilha de auditoria restrita à equipe interna.');
    return;
  }

  const row = db
    .prepare(`SELECT * FROM audit_logs WHERE id = ? AND COALESCE(office_id, 'default') = ?`)
    .get(req.params.id, resolveOfficeId(auth)) as Record<string, unknown> | undefined;
  if (!row) {
    sendProblem(res, 404, 'Registro não encontrado', 'Evento de auditoria não localizado.');
    return;
  }
  if (!hasUnrestrictedAccess(auth) && String(row.actor_user_id) !== auth.user_id) {
    sendProblem(res, 403, 'Acesso restrito', 'Sem permissão para visualizar este registro de auditoria.');
    return;
  }

  res.json(mapAuditRow(row));
});
