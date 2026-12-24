import { Router } from 'express';
import { requireAuth, requireRoles, sendProblem, type AuthedRequest } from '../auth';
import {
  canAccessClient,
  canAccessFiscalTask,
  canAccessObligation,
  canAccessRequest,
  createNotification,
  db,
  ensureClientVaultFolder,
  getAccessibleClientsScope,
  getAuthContextByUserId,
  getClientPermissions,
  getRecentTeamActivity,
  getServerVapidPublicKey,
  hasUnrestrictedAccess,
  newId,
  newSecureToken,
  runFiscalAutomations,
  syncObligationsForClients,
  writeAuditLog,
} from '../db';
import { multiSafeUpload, singleSafeUpload } from '../upload';
import { storageProvider } from '../storage';
import { computeSha256Hex, extractDocumentText } from '../pdfExtractor';
import { matchDocumentToObligation } from '../../src/lib/documentMatcher';
import {
  buildFiscalCalendarIcs,
  buildTasksCsv,
  buildTasksIcs,
  deliverNativeEmail,
  hashPassword,
} from '../nativeServices';
import { dispatchNativeWhatsApp } from '../whatsappService';
import { DEMO_DEFAULT_PASSWORD } from '../seed';
import { encryptSecret } from '../crypto';
import { getOnlineOfficePresence } from '../realtime';
import { generateTotpSecret } from '../totp';
import {
  buildReminderMessage,
  computeDepartmentResolutionMetrics,
  computeObligationStatus,
  computeSlaStatus,
  daysUntilDate,
} from '../../src/lib/domain';
import {
  isValidPushEndpointUrl,
  normalizePushPreferences,
  type PushPreferences,
} from '../../src/lib/pushLogic';
import {
  filterNotifications,
  summarizeNotifications,
  validateBulkNotificationRequest,
} from '../../src/lib/notificationsHub';
import { computeSlaBreakdown } from '../../src/lib/slaAnalytics';
import crypto from 'node:crypto';
import {
  buildAuditLogsCsv,
  filterAuditLogs,
  redactSensitiveAuditData,
  summarizeAuditLogs,
} from '../../src/lib/auditHub';
import {
  findReassignmentCandidates,
  validateEmployeeInput,
} from '../../src/lib/teamHub';
import {
  computeDepartmentHealth,
  normalizeDepartmentCode,
  normalizeDepartmentColor,
  validateDepartmentInput,
} from '../../src/lib/departmentsHub';
import type {
  AuditActionCategory,
  AuditLog,
  AuditLogsQueryParams,
  AuditSeverity,
  BulkObligationAction,
  BulkObligationsSkippedItem,
  ClientAssignedMember,
  ClientDashboardData,
  ClientUpcomingMeeting,
  CrcStatus,
  DashboardData,
  Department,
  DepartmentOverview,
  DocumentCategory,
  DocumentModel,
  DocumentModelKind,
  DocumentPendency,
  DocumentPendencyStatus,
  DocumentReviewStatus,
  Employee,
  EmployeeOverview,
  EmployeePortfolioItem,
  FiscalTask,
  FiscalTaskPriority,
  FiscalTaskStatus,
  NotificationItem,
  Obligation,
  ObligationDeliveryMode,
  ObligationFrequency,
  ObligationReminder,
  ObligationScope,
  ObligationStatus,
  ObligationTargetScope,
  ObligationTemplate,
  ReminderChannel,
  RequestPriority,
  RequestStatus,
  SmartInboxItem,
  SmartInboxStatus,
  TaxRegime,
} from '../../src/types/crm';

import { auditRouter, mapAuditRow } from './office/audit';

export const officeRouter = Router();
officeRouter.use('/', auditRouter);

interface DepartmentComputedMetrics {
  open_requests: number;
  completed_requests: number;
  late_requests: number;
  at_risk_requests: number;
  sla_compliance_pct: number | null;
  avg_resolution_hours: number | null;
}

function computeDepartmentMetricsMap(): Map<string, DepartmentComputedMetrics> {
  const reqRows = db
    .prepare(
      `SELECT department_id, status, due_at, created_at, closed_at
       FROM requests`,
    )
    .all() as {
    department_id: string;
    status: RequestStatus;
    due_at: string;
    created_at: string;
    closed_at: string | null;
  }[];

  const accum = new Map<
    string,
    {
      open: number;
      completed: number;
      late: number;
      atRisk: number;
      evaluated: number;
      compliant: number;
      totalHours: number;
      hoursCount: number;
    }
  >();

  for (const r of reqRows) {
    let entry = accum.get(r.department_id);
    if (!entry) {
      entry = {
        open: 0,
        completed: 0,
        late: 0,
        atRisk: 0,
        evaluated: 0,
        compliant: 0,
        totalHours: 0,
        hoursCount: 0,
      };
      accum.set(r.department_id, entry);
    }

    if (r.status === 'CANCELLED') continue;

    if (r.status === 'DONE') {
      entry.completed += 1;
      entry.evaluated += 1;
      const closedMs = r.closed_at ? Date.parse(r.closed_at) : NaN;
      const dueMs = Date.parse(r.due_at);
      const createdMs = Date.parse(r.created_at);
      if (Number.isFinite(closedMs) && Number.isFinite(dueMs)) {
        if (closedMs <= dueMs) entry.compliant += 1;
      } else {
        entry.compliant += 1;
      }
      if (Number.isFinite(closedMs) && Number.isFinite(createdMs) && closedMs >= createdMs) {
        entry.totalHours += (closedMs - createdMs) / 3600000;
        entry.hoursCount += 1;
      }
    } else {
      entry.open += 1;
      entry.evaluated += 1;
      const sla = computeSlaStatus(r.status, r.due_at);
      if (sla === 'late') {
        entry.late += 1;
      } else if (sla === 'at_risk') {
        entry.atRisk += 1;
        entry.compliant += 1;
      } else {
        entry.compliant += 1;
      }
    }
  }

  const out = new Map<string, DepartmentComputedMetrics>();
  for (const [depId, e] of accum.entries()) {
    out.set(depId, {
      open_requests: e.open,
      completed_requests: e.completed,
      late_requests: e.late,
      at_risk_requests: e.atRisk,
      sla_compliance_pct: e.evaluated > 0 ? Math.round((e.compliant / e.evaluated) * 100) : null,
      avg_resolution_hours:
        e.hoursCount > 0 ? Math.round((e.totalHours / e.hoursCount) * 10) / 10 : null,
    });
  }
  return out;
}

const DEPARTMENT_LIST_QUERY = `
  SELECT d.*, e.name as manager_name,
         (SELECT COUNT(*) FROM employees emp WHERE emp.department_id = d.id AND emp.active = 1) as employee_count,
         (SELECT COUNT(*) FROM employees emp WHERE emp.department_id = d.id AND emp.active = 1 AND emp.absent = 1) as absent_employees_count,
         (SELECT COUNT(*) FROM request_types rt WHERE rt.department_id = d.id) as request_types_count,
         (SELECT COUNT(*) FROM request_types rt WHERE rt.department_id = d.id AND rt.active = 1) as active_request_types_count,
         (SELECT COUNT(*) FROM fiscal_tasks ft WHERE ft.department_id = d.id AND ft.status != 'DONE') as open_fiscal_tasks,
         (SELECT COUNT(DISTINCT ca.client_id) FROM client_assignments ca WHERE ca.department_id = d.id AND ca.ends_at IS NULL) as portfolio_clients_count,
         (SELECT COUNT(*) FROM obligation_templates ot WHERE ot.department_id = d.id AND ot.active = 1) as obligation_templates_count
  FROM departments d
  LEFT JOIN employees e ON e.id = d.manager_id
`;

function mapDepartmentRow(
  r: Record<string, unknown>,
  metricsMap?: Map<string, DepartmentComputedMetrics>,
): Department {
  const id = String(r.id);
  const count = Number(r.employee_count || 0);
  const m = metricsMap?.get(id);
  return {
    id,
    code: r.code ? String(r.code) : '',
    name: String(r.name),
    description: r.description ? String(r.description) : '',
    color: normalizeDepartmentColor(r.color),
    sla_target_pct:
      r.sla_target_pct !== null && r.sla_target_pct !== undefined
        ? Number(r.sla_target_pct)
        : 90,
    manager_id: r.manager_id ? String(r.manager_id) : null,
    manager_name: r.manager_name ? String(r.manager_name) : null,
    active: Boolean(r.active),
    employees_count: count,
    employee_count: count,
    absent_employees_count: Number(r.absent_employees_count || 0),
    request_types_count: Number(r.request_types_count || 0),
    active_request_types_count: Number(r.active_request_types_count || 0),
    open_requests: m?.open_requests ?? 0,
    completed_requests: m?.completed_requests ?? 0,
    late_requests: m?.late_requests ?? 0,
    at_risk_requests: m?.at_risk_requests ?? 0,
    open_fiscal_tasks: Number(r.open_fiscal_tasks || 0),
    portfolio_clients_count: Number(r.portfolio_clients_count || 0),
    obligation_templates_count: Number(r.obligation_templates_count || 0),
    sla_compliance_pct: m?.sla_compliance_pct ?? null,
    avg_resolution_hours: m?.avg_resolution_hours ?? null,
    created_at: r.created_at ? String(r.created_at) : undefined,
    updated_at: r.updated_at ? String(r.updated_at) : undefined,
  };
}

officeRouter.get('/departments', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (auth.role === 'client_user') {
    res.json({ data: [] });
    return;
  }

  const rows = db
    .prepare(`${DEPARTMENT_LIST_QUERY} ORDER BY d.name ASC`)
    .all() as Record<string, unknown>[];

  const scopedRows =
    auth.role === 'employee' && !hasUnrestrictedAccess(auth)
      ? rows.filter((r) => auth.department_id && String(r.id) === auth.department_id)
      : rows;

  const metricsMap = computeDepartmentMetricsMap();
  res.json({ data: scopedRows.map((r) => mapDepartmentRow(r, metricsMap)) });
});

officeRouter.get('/departments/:id/overview', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (auth.role === 'client_user') {
    sendProblem(res, 403, 'Acesso negado', 'Clientes não possuem acesso aos detalhes internos dos departamentos.');
    return;
  }
  const depId = req.params.id;
  if (auth.role === 'employee' && !hasUnrestrictedAccess(auth) && auth.department_id !== depId) {
    sendProblem(res, 403, 'Acesso negado', 'Você só pode consultar os detalhes do seu próprio departamento.');
    return;
  }

  const row = db
    .prepare(`${DEPARTMENT_LIST_QUERY} WHERE d.id = ?`)
    .get(depId) as Record<string, unknown> | undefined;
  if (!row) {
    sendProblem(res, 404, 'Não encontrado', 'Departamento não localizado.');
    return;
  }

  const metricsMap = computeDepartmentMetricsMap();
  const department = mapDepartmentRow(row, metricsMap);
  const health = computeDepartmentHealth(department);

  const teamRows = db
    .prepare(
      `SELECT e.id, e.name, e.email, e.role_title, e.absent, e.absence_reason, e.max_concurrent, e.crc_status,
              CASE WHEN d.manager_id = e.id THEN 1 ELSE 0 END as is_manager,
              (SELECT COUNT(*) FROM requests r WHERE r.assignee_id = e.id AND r.status NOT IN ('DONE', 'CANCELLED')) as open_requests,
              (SELECT COUNT(*) FROM fiscal_tasks ft WHERE ft.assignee_id = e.id AND ft.status != 'DONE') as open_fiscal_tasks
       FROM employees e
       JOIN departments d ON d.id = e.department_id
       WHERE e.department_id = ? AND e.active = 1
       ORDER BY is_manager DESC, e.name ASC`,
    )
    .all(depId) as Record<string, unknown>[];

  const teamMembers: DepartmentOverview['team_members'] = teamRows.map((t) => {
    const openReqs = Number(t.open_requests || 0);
    const openTasks = Number(t.open_fiscal_tasks || 0);
    return {
      id: String(t.id),
      name: String(t.name),
      email: String(t.email),
      role_title: t.role_title ? String(t.role_title) : 'Analista Contábil',
      is_manager: Boolean(t.is_manager),
      absent: Boolean(t.absent),
      absence_reason: t.absence_reason ? String(t.absence_reason) : null,
      max_concurrent:
        t.max_concurrent !== null && t.max_concurrent !== undefined ? Number(t.max_concurrent) : null,
      open_requests: openReqs,
      open_fiscal_tasks: openTasks,
      total_workload: openReqs + openTasks,
      crc_status: (t.crc_status as CrcStatus) || 'NOT_REQUIRED',
    };
  });

  const serviceRows = db
    .prepare(
      `SELECT rt.id, rt.code, rt.name, rt.sla_days, rt.active, rt.client_visible,
              (SELECT COUNT(*) FROM request_type_fields f WHERE f.request_type_id = rt.id) as fields_count,
              (SELECT COUNT(*) FROM requests r WHERE r.request_type_id = rt.id AND r.status NOT IN ('DONE', 'CANCELLED')) as open_requests,
              (SELECT COUNT(*) FROM requests r WHERE r.request_type_id = rt.id AND r.status NOT IN ('DONE', 'CANCELLED', 'WAITING_CLIENT') AND r.due_at < datetime('now')) as late_requests
       FROM request_types rt
       WHERE rt.department_id = ?
       ORDER BY rt.active DESC, open_requests DESC, rt.name ASC`,
    )
    .all(depId) as Record<string, unknown>[];

  const services: DepartmentOverview['services'] = serviceRows.map((s) => ({
    id: String(s.id),
    code: s.code ? String(s.code) : '',
    name: String(s.name),
    sla_days: Number(s.sla_days || 3),
    active: Boolean(s.active),
    client_visible: Boolean(s.client_visible ?? 1),
    open_requests: Number(s.open_requests || 0),
    late_requests: Number(s.late_requests || 0),
    fields_count: Number(s.fields_count || 0),
  }));

  const reqRows = db
    .prepare(
      `SELECT r.id, r.protocol, r.client_id,
              COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
              rt.name as request_type_name, e.name as assignee_name,
              r.status, r.priority, r.due_at
       FROM requests r
       JOIN clients c ON c.id = r.client_id
       JOIN request_types rt ON rt.id = r.request_type_id
       LEFT JOIN employees e ON e.id = r.assignee_id
       WHERE r.department_id = ?
       ORDER BY CASE WHEN r.status IN ('DONE', 'CANCELLED') THEN 1 ELSE 0 END ASC, r.due_at ASC
       LIMIT 10`,
    )
    .all(depId) as Record<string, unknown>[];

  const recentRequests: DepartmentOverview['recent_requests'] = reqRows.map((r) => {
    const status = r.status as RequestStatus;
    const dueAt = String(r.due_at);
    return {
      id: String(r.id),
      protocol: String(r.protocol),
      client_id: String(r.client_id),
      client_name: String(r.client_name),
      request_type_name: String(r.request_type_name),
      assignee_name: r.assignee_name ? String(r.assignee_name) : null,
      status,
      priority: r.priority as RequestPriority,
      due_at: dueAt,
      sla_status: computeSlaStatus(status, dueAt),
    };
  });

  const taskRows = db
    .prepare(
      `SELECT ft.id, ft.title, ft.client_id,
              COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
              e.name as assignee_name, ft.due_date, ft.status, ft.priority
       FROM fiscal_tasks ft
       JOIN clients c ON c.id = ft.client_id
       LEFT JOIN employees e ON e.id = ft.assignee_id
       WHERE ft.department_id = ? AND ft.status != 'DONE'
       ORDER BY ft.due_date ASC
       LIMIT 8`,
    )
    .all(depId) as Record<string, unknown>[];

  const openFiscalTasks: DepartmentOverview['open_fiscal_tasks'] = taskRows.map((t) => ({
    id: String(t.id),
    title: String(t.title),
    client_id: String(t.client_id),
    client_name: String(t.client_name),
    assignee_name: t.assignee_name ? String(t.assignee_name) : null,
    due_date: String(t.due_date),
    status: t.status as FiscalTaskStatus,
    priority: t.priority as FiscalTaskPriority,
  }));

  const portfolioRows = db
    .prepare(
      `SELECT ca.client_id,
              COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
              c.tax_regime,
              pe.name as primary_employee_name,
              be.name as backup_employee_name
       FROM client_assignments ca
       JOIN clients c ON c.id = ca.client_id
       JOIN employees pe ON pe.id = ca.employee_id
       LEFT JOIN employees be ON be.id = ca.backup_employee_id
       WHERE ca.department_id = ? AND ca.ends_at IS NULL
       ORDER BY client_name ASC
       LIMIT 12`,
    )
    .all(depId) as Record<string, unknown>[];

  const portfolioClients: DepartmentOverview['portfolio_clients'] = portfolioRows.map((p) => ({
    client_id: String(p.client_id),
    client_name: String(p.client_name),
    tax_regime: p.tax_regime as TaxRegime,
    primary_employee_name: String(p.primary_employee_name),
    backup_employee_name: p.backup_employee_name ? String(p.backup_employee_name) : null,
  }));

  const auditRows = db
    .prepare(
      `SELECT * FROM audit_logs
       WHERE entity_type = 'department' AND entity_id = ?
       ORDER BY created_at DESC
       LIMIT 10`,
    )
    .all(depId) as Record<string, unknown>[];

  const payload: DepartmentOverview = {
    department,
    health,
    team_members: teamMembers,
    services,
    recent_requests: recentRequests,
    open_fiscal_tasks: openFiscalTasks,
    portfolio_clients: portfolioClients,
    recent_activity: auditRows.map((a) => mapAuditRow(a)),
  };
  res.json(payload);
});

officeRouter.post(
  '/departments',
  requireAuth,
  requireRoles('admin'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const name = String(req.body?.name || '').trim();
    const rawCode = req.body?.code !== undefined ? String(req.body.code) : '';
    const code = rawCode.trim() ? normalizeDepartmentCode(rawCode) : '';
    const description = String(req.body?.description || '').trim();
    const color = req.body?.color ? String(req.body.color).trim().toLowerCase() : 'amber';
    const slaTargetPct =
      req.body?.sla_target_pct !== undefined && req.body?.sla_target_pct !== ''
        ? Math.round(Number(req.body.sla_target_pct))
        : 90;

    const validationError = validateDepartmentInput({
      name,
      code: rawCode,
      description,
      sla_target_pct: slaTargetPct,
      color,
    });
    if (validationError) {
      sendProblem(res, 422, 'Dados inválidos', validationError);
      return;
    }

    const exists = db
      .prepare(`SELECT id FROM departments WHERE lower(name) = lower(?)`)
      .get(name) as { id: string } | undefined;
    if (exists) {
      sendProblem(res, 409, 'Departamento duplicado', 'Já existe um departamento com este nome.');
      return;
    }

    if (code) {
      const codeExists = db
        .prepare(`SELECT id FROM departments WHERE upper(code) = upper(?) AND code != ''`)
        .get(code) as { id: string } | undefined;
      if (codeExists) {
        sendProblem(res, 409, 'Sigla duplicada', 'Já existe um departamento com esta sigla.');
        return;
      }
    }

    const managerId = req.body?.manager_id ? String(req.body.manager_id) : null;
    if (managerId) {
      const mgr = db
        .prepare(`SELECT id, active FROM employees WHERE id = ?`)
        .get(managerId) as { id: string; active: number } | undefined;
      if (!mgr || !mgr.active) {
        sendProblem(
          res,
          422,
          'Gerente inválido',
          'O colaborador selecionado como gerente não existe ou está inativo.',
        );
        return;
      }
    }

    const id = newId();
    const iso = new Date().toISOString();

    db.prepare(
      `INSERT INTO departments (id, code, name, description, color, sla_target_pct, manager_id, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(id, code, name, description, color, slaTargetPct, managerId, iso, iso);

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'department.created',
      entityType: 'department',
      entityId: id,
      after: { code, name, description, color, sla_target_pct: slaTargetPct, manager_id: managerId },
    });

    const row = db
      .prepare(`${DEPARTMENT_LIST_QUERY} WHERE d.id = ?`)
      .get(id) as Record<string, unknown>;

    res.status(201).json(mapDepartmentRow(row, computeDepartmentMetricsMap()));
  },
);

officeRouter.put(
  '/departments/:id',
  requireAuth,
  requireRoles('admin'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const depId = req.params.id;
    const current = db.prepare(`SELECT * FROM departments WHERE id = ?`).get(depId) as
      | Record<string, unknown>
      | undefined;
    if (!current) {
      sendProblem(res, 404, 'Não encontrado', 'Departamento não localizado.');
      return;
    }

    const name =
      req.body?.name !== undefined ? String(req.body.name).trim() : String(current.name);
    const rawCode =
      req.body?.code !== undefined ? String(req.body.code) : String(current.code || '');
    const code = rawCode.trim() ? normalizeDepartmentCode(rawCode) : '';
    const description =
      req.body?.description !== undefined
        ? String(req.body.description).trim()
        : String(current.description || '');
    const color =
      req.body?.color !== undefined
        ? String(req.body.color).trim().toLowerCase()
        : normalizeDepartmentColor(current.color);
    const slaTargetPct =
      req.body?.sla_target_pct !== undefined && req.body?.sla_target_pct !== ''
        ? Math.round(Number(req.body.sla_target_pct))
        : Number(current.sla_target_pct ?? 90);

    const validationError = validateDepartmentInput({
      name,
      code: rawCode,
      description,
      sla_target_pct: slaTargetPct,
      color,
    });
    if (validationError) {
      sendProblem(res, 422, 'Dados inválidos', validationError);
      return;
    }

    const nameDup = db
      .prepare(`SELECT id FROM departments WHERE lower(name) = lower(?) AND id != ?`)
      .get(name, depId);
    if (nameDup) {
      sendProblem(res, 409, 'Departamento duplicado', 'Já existe outro departamento com este nome.');
      return;
    }

    if (code) {
      const codeDup = db
        .prepare(`SELECT id FROM departments WHERE upper(code) = upper(?) AND code != '' AND id != ?`)
        .get(code, depId);
      if (codeDup) {
        sendProblem(res, 409, 'Sigla duplicada', 'Já existe outro departamento com esta sigla.');
        return;
      }
    }

    const managerId =
      req.body?.manager_id !== undefined
        ? req.body.manager_id
          ? String(req.body.manager_id)
          : null
        : current.manager_id
          ? String(current.manager_id)
          : null;
    if (managerId) {
      const mgr = db
        .prepare(`SELECT id, department_id, active FROM employees WHERE id = ?`)
        .get(managerId) as { id: string; department_id: string; active: number } | undefined;
      if (!mgr || !mgr.active || mgr.department_id !== depId) {
        sendProblem(
          res,
          422,
          'Gerente inválido',
          'O gerente deve ser um colaborador ativo vinculado a este departamento.',
        );
        return;
      }
    }
    const active = req.body?.active !== undefined ? (req.body.active ? 1 : 0) : Number(current.active);
    const iso = new Date().toISOString();

    db.prepare(
      `UPDATE departments
       SET code = ?, name = ?, description = ?, color = ?, sla_target_pct = ?,
           manager_id = ?, active = ?, updated_at = ?
       WHERE id = ?`,
    ).run(code, name, description, color, slaTargetPct, managerId, active, iso, depId);

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'department.updated',
      entityType: 'department',
      entityId: depId,
      before: {
        code: current.code,
        name: current.name,
        description: current.description,
        color: current.color,
        sla_target_pct: current.sla_target_pct,
        manager_id: current.manager_id,
        active: Boolean(current.active),
      },
      after: {
        code,
        name,
        description,
        color,
        sla_target_pct: slaTargetPct,
        manager_id: managerId,
        active: Boolean(active),
      },
    });

    const row = db
      .prepare(`${DEPARTMENT_LIST_QUERY} WHERE d.id = ?`)
      .get(depId) as Record<string, unknown>;

    res.json(mapDepartmentRow(row, computeDepartmentMetricsMap()));
  },
);

officeRouter.delete(
  '/departments/:id',
  requireAuth,
  requireRoles('admin'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const depId = req.params.id;
    const current = db.prepare(`SELECT * FROM departments WHERE id = ?`).get(depId) as
      | Record<string, unknown>
      | undefined;
    if (!current) {
      sendProblem(res, 404, 'Não encontrado', 'Departamento não localizado.');
      return;
    }

    const activeEmpCount = (
      db
        .prepare(`SELECT COUNT(*) as c FROM employees WHERE department_id = ? AND active = 1`)
        .get(depId) as { c: number }
    ).c;
    if (activeEmpCount > 0) {
      sendProblem(
        res,
        409,
        'Departamento em uso',
        'Transfira os colaboradores ativos antes de arquivar ou excluir o departamento.',
      );
      return;
    }

    const anyRefCount =
      (db.prepare(`SELECT COUNT(*) as c FROM employees WHERE department_id = ?`).get(depId) as { c: number }).c +
      (db.prepare(`SELECT COUNT(*) as c FROM request_types WHERE department_id = ?`).get(depId) as { c: number }).c +
      (db.prepare(`SELECT COUNT(*) as c FROM requests WHERE department_id = ?`).get(depId) as { c: number }).c +
      (db.prepare(`SELECT COUNT(*) as c FROM fiscal_tasks WHERE department_id = ?`).get(depId) as { c: number }).c +
      (db.prepare(`SELECT COUNT(*) as c FROM client_assignments WHERE department_id = ?`).get(depId) as { c: number }).c;

    if (anyRefCount > 0) {
      const iso = new Date().toISOString();
      db.prepare(`UPDATE departments SET active = 0, manager_id = NULL, updated_at = ? WHERE id = ?`).run(
        iso,
        depId,
      );
      writeAuditLog({
        actorUserId: auth.user_id,
        actorName: auth.name,
        action: 'department.inactivated',
        entityType: 'department',
        entityId: depId,
        before: { name: current.name, code: current.code, active: Boolean(current.active) },
        after: { active: false },
      });
      const row = db
        .prepare(`${DEPARTMENT_LIST_QUERY} WHERE d.id = ?`)
        .get(depId) as Record<string, unknown>;
      res.json({ archived: true, department: mapDepartmentRow(row, computeDepartmentMetricsMap()) });
      return;
    }

    db.prepare(`DELETE FROM departments WHERE id = ?`).run(depId);

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'department.deleted',
      entityType: 'department',
      entityId: depId,
      before: { name: current.name, code: current.code },
    });

    res.status(204).end();
  },
);

/* ---- EMPLOYEES ---- */

function mapEmployeeRow(r: Record<string, unknown>): Employee {
  const crcNum = r.crc_number ? String(r.crc_number) : null;
  const crcStatusRaw = r.crc_status ? String(r.crc_status) : '';
  const crcStatus: CrcStatus =
    crcStatusRaw === 'ACTIVE' ||
    crcStatusRaw === 'PENDING' ||
    crcStatusRaw === 'EXPIRED' ||
    crcStatusRaw === 'NOT_REQUIRED'
      ? crcStatusRaw
      : crcNum
        ? 'ACTIVE'
        : 'NOT_REQUIRED';
  const roleTitle = r.role_title ? String(r.role_title) : 'Analista Contábil';
  return {
    id: String(r.id),
    user_id: String(r.user_id),
    name: String(r.name),
    email: String(r.email),
    phone: r.phone ? String(r.phone) : '',
    department_id: String(r.department_id),
    department_name: String(r.department_name || ''),
    role: r.user_role ? String(r.user_role) : undefined,
    system_role: r.user_role ? String(r.user_role) : undefined,
    position: roleTitle,
    role_title: roleTitle,
    crc: crcNum,
    crc_number: crcNum,
    crc_uf: r.crc_uf ? String(r.crc_uf) : null,
    crc_status: crcStatus,
    crc_expires_at: r.crc_expires_at ? String(r.crc_expires_at) : null,
    absent: Boolean(r.absent),
    absence_reason: r.absence_reason ? String(r.absence_reason) : null,
    absence_until: r.absence_until ? String(r.absence_until) : null,
    max_concurrent:
      r.max_concurrent !== null && r.max_concurrent !== undefined ? Number(r.max_concurrent) : null,
    active: Boolean(r.active),
    is_manager: Boolean(r.is_manager),
    view_all_scope: Boolean(r.view_all_scope),
    default_start_view:
      r.default_start_view === 'dash' ||
      r.default_start_view === 'cal' ||
      r.default_start_view === 'reqs' ||
      r.default_start_view === 'docs' ||
      r.default_start_view === 'clients'
        ? r.default_start_view
        : 'auto',
    default_fiscal_view:
      r.default_fiscal_view === 'calendar' ||
      r.default_fiscal_view === 'matrix' ||
      r.default_fiscal_view === 'list'
        ? r.default_fiscal_view
        : 'auto',
    totp_enabled: Boolean(r.totp_enabled ?? 1),
    open_requests: Number(r.open_requests || 0),
    open_fiscal_tasks: Number(r.open_fiscal_tasks || 0),
    late_requests: Number(r.late_requests || 0),
    total_workload: Number(r.open_requests || 0) + Number(r.open_fiscal_tasks || 0),
    portfolio_count: Number(r.portfolio_count || 0),
    backup_portfolio_count: Number(r.backup_portfolio_count || 0),
    last_assigned_at: r.last_assigned_at ? String(r.last_assigned_at) : null,
    last_login_at: r.last_login_at ? String(r.last_login_at) : null,
  };
}

const EMPLOYEE_QUERY = `
  SELECT e.*, d.name as department_name,
         u.totp_enabled, u.role as user_role, u.last_login_at,
         EXISTS(SELECT 1 FROM departments dm WHERE dm.manager_id = e.id AND dm.active = 1) as is_manager,
         (SELECT COUNT(*) FROM requests r WHERE r.assignee_id = e.id AND r.status NOT IN ('DONE', 'CANCELLED')) as open_requests,
         (SELECT COUNT(*) FROM requests r WHERE r.assignee_id = e.id AND r.status NOT IN ('DONE', 'CANCELLED', 'WAITING_CLIENT') AND r.due_at < datetime('now')) as late_requests,
         (SELECT COUNT(*) FROM fiscal_tasks ft WHERE ft.assignee_id = e.id AND ft.status != 'DONE') as open_fiscal_tasks,
         (SELECT COUNT(*) FROM client_assignments ca WHERE ca.employee_id = e.id AND ca.ends_at IS NULL) as portfolio_count,
         (SELECT COUNT(*) FROM client_assignments ca WHERE ca.backup_employee_id = e.id AND ca.ends_at IS NULL) as backup_portfolio_count
  FROM employees e
  JOIN departments d ON d.id = e.department_id
  LEFT JOIN users u ON u.id = e.user_id
`;

officeRouter.get('/employees', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (auth.role === 'client_user') {
    res.json({ data: [] });
    return;
  }
  const rows = db
    .prepare(`${EMPLOYEE_QUERY} ORDER BY e.name ASC`)
    .all() as Record<string, unknown>[];

  const scopedRows =
    auth.role === 'employee' && !hasUnrestrictedAccess(auth)
      ? rows.filter((r) => auth.employee_id && String(r.id) === auth.employee_id)
      : rows;

  res.json({ data: scopedRows.map(mapEmployeeRow) });
});

officeRouter.get('/employees/:id/overview', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (auth.role === 'client_user') {
    sendProblem(res, 403, 'Acesso negado', 'Clientes não possuem acesso aos detalhes da equipe.');
    return;
  }
  const empId = req.params.id;
  if (auth.role === 'employee' && !hasUnrestrictedAccess(auth) && auth.employee_id !== empId) {
    sendProblem(res, 403, 'Acesso negado', 'Você só pode consultar os detalhes do seu próprio cadastro.');
    return;
  }

  const row = db.prepare(`${EMPLOYEE_QUERY} WHERE e.id = ?`).get(empId) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    sendProblem(res, 404, 'Não encontrado', 'Colaborador não localizado.');
    return;
  }

  const employee = mapEmployeeRow(row);

  const reqRows = db
    .prepare(
      `SELECT r.id, r.protocol, r.client_id,
              COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
              rt.name as request_type_name, r.department_id, r.status, r.priority, r.due_at
       FROM requests r
       JOIN clients c ON c.id = r.client_id
       JOIN request_types rt ON rt.id = r.request_type_id
       WHERE r.assignee_id = ? AND r.status NOT IN ('DONE', 'CANCELLED')
       ORDER BY r.due_at ASC`,
    )
    .all(empId) as Record<string, unknown>[];

  const openRequests: EmployeeOverview['open_requests'] = reqRows.map((r) => {
    const status = r.status as RequestStatus;
    const dueAt = String(r.due_at);
    return {
      id: String(r.id),
      protocol: String(r.protocol),
      client_id: String(r.client_id),
      client_name: String(r.client_name),
      request_type_name: String(r.request_type_name),
      department_id: String(r.department_id),
      status,
      priority: r.priority as RequestPriority,
      due_at: dueAt,
      sla_status: computeSlaStatus(status, dueAt),
    };
  });

  const taskRows = db
    .prepare(
      `SELECT ft.id, ft.title, ft.client_id,
              COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
              ft.department_id, ft.due_date, ft.status, ft.priority
       FROM fiscal_tasks ft
       JOIN clients c ON c.id = ft.client_id
       WHERE ft.assignee_id = ? AND ft.status != 'DONE'
       ORDER BY ft.due_date ASC`,
    )
    .all(empId) as Record<string, unknown>[];

  const openFiscalTasks: EmployeeOverview['open_fiscal_tasks'] = taskRows.map((t) => ({
    id: String(t.id),
    title: String(t.title),
    client_id: String(t.client_id),
    client_name: String(t.client_name),
    department_id: String(t.department_id),
    due_date: String(t.due_date),
    status: t.status as FiscalTaskStatus,
    priority: t.priority as FiscalTaskPriority,
  }));

  const portfolioRows = db
    .prepare(
      `SELECT ca.client_id,
              COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
              c.document, c.tax_regime, ca.department_id, d.name as department_name,
              CASE WHEN ca.employee_id = ? THEN 'primary' ELSE 'backup' END as role_type
       FROM client_assignments ca
       JOIN clients c ON c.id = ca.client_id
       JOIN departments d ON d.id = ca.department_id
       WHERE (ca.employee_id = ? OR ca.backup_employee_id = ?) AND ca.ends_at IS NULL
       ORDER BY role_type ASC, client_name ASC`,
    )
    .all(empId, empId, empId) as Record<string, unknown>[];

  const portfolio: EmployeePortfolioItem[] = portfolioRows.map((p) => ({
    client_id: String(p.client_id),
    client_name: String(p.client_name),
    document: String(p.document),
    tax_regime: p.tax_regime as TaxRegime,
    department_id: String(p.department_id),
    department_name: String(p.department_name),
    role_type: p.role_type === 'primary' ? 'primary' : 'backup',
  }));

  const canManageReassign = auth.role === 'admin' || auth.is_manager;
  let reassignmentCandidates: EmployeeOverview['reassignment_candidates'] = [];
  if (canManageReassign) {
    const allEmpRows = db
      .prepare(`${EMPLOYEE_QUERY} ORDER BY e.name ASC`)
      .all() as Record<string, unknown>[];
    const allEmps = allEmpRows.map(mapEmployeeRow);
    reassignmentCandidates = findReassignmentCandidates(
      employee.id,
      employee.department_id,
      allEmps,
    ).map((c) => ({
      id: c.id,
      name: c.name,
      department_id: c.department_id,
      department_name: c.department_name || '',
      total_workload: Number(c.open_requests || 0) + Number(c.open_fiscal_tasks || 0),
      max_concurrent: c.max_concurrent,
      absent: Boolean(c.absent),
    }));
  }

  const auditRows = db
    .prepare(
      `SELECT * FROM audit_logs
       WHERE actor_user_id = ? OR (entity_type = 'employee' AND entity_id = ?)
       ORDER BY created_at DESC
       LIMIT 12`,
    )
    .all(employee.user_id, empId) as Record<string, unknown>[];

  const recentActivity = auditRows.map((a) => mapAuditRow(a));

  const payload: EmployeeOverview = {
    employee,
    open_requests: openRequests,
    open_fiscal_tasks: openFiscalTasks,
    portfolio,
    reassignment_candidates: reassignmentCandidates,
    recent_activity: recentActivity,
  };
  res.json(payload);
});

officeRouter.post(
  '/employees',
  requireAuth,
  requireRoles('admin', 'manager'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const phone = String(req.body?.phone || '').trim();
    const departmentId = String(req.body?.department_id || '');
    const roleTitle = String(req.body?.role_title || req.body?.position || 'Analista Contábil').trim() || 'Analista Contábil';
    const crcNumber = req.body?.crc_number ? String(req.body.crc_number).trim() : null;
    const crcUf = req.body?.crc_uf ? String(req.body.crc_uf).trim().toUpperCase() : null;
    const crcStatus: CrcStatus =
      req.body?.crc_status && ['ACTIVE', 'PENDING', 'EXPIRED', 'NOT_REQUIRED'].includes(String(req.body.crc_status))
        ? (String(req.body.crc_status) as CrcStatus)
        : crcNumber
          ? 'ACTIVE'
          : 'NOT_REQUIRED';
    const crcExpiresAt = req.body?.crc_expires_at ? String(req.body.crc_expires_at).trim() : null;
    const maxConcurrent =
      req.body?.max_concurrent !== null &&
      req.body?.max_concurrent !== undefined &&
      req.body?.max_concurrent !== ''
        ? Number(req.body.max_concurrent)
        : 8;

    const validationError = validateEmployeeInput({
      isEdit: false,
      name,
      email,
      department_id: departmentId,
      max_concurrent: maxConcurrent,
      crc_status: crcStatus,
      crc_uf: crcUf,
      crc_expires_at: crcExpiresAt,
    });
    if (validationError) {
      sendProblem(res, 422, 'Dados inválidos', validationError);
      return;
    }

    const dep = db.prepare(`SELECT id FROM departments WHERE id = ?`).get(departmentId);
    if (!dep) {
      sendProblem(res, 422, 'Departamento inválido', 'O departamento selecionado não existe.');
      return;
    }

    const existingEmp = db
      .prepare(`SELECT id FROM employees WHERE lower(email) = lower(?)`)
      .get(email);
    if (existingEmp) {
      sendProblem(res, 409, 'E-mail em uso', 'Já existe um funcionário cadastrado com este e-mail.');
      return;
    }

    // Only admins can create another admin user account
    const requestedRole = String(req.body?.role || 'employee');
    const persistedUserRole = auth.role === 'admin' && requestedRole === 'admin' ? 'admin' : 'employee';

    const iso = new Date().toISOString();
    const empId = newId();
    let userId: string;

    const tx = db.transaction(() => {
      const existingUser = db
        .prepare(`SELECT id FROM users WHERE lower(email) = lower(?)`)
        .get(email) as { id: string } | undefined;

      if (existingUser) {
        userId = existingUser.id;
        db.prepare(`UPDATE users SET name = ?, status = 'active', updated_at = ? WHERE id = ?`).run(
          name,
          iso,
          userId,
        );
      } else {
        userId = newId();
        db.prepare(
          `INSERT INTO users (id, email, name, password_hash, role, totp_enabled, totp_secret, ical_token, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?, 'active', ?, ?)`,
        ).run(
          userId,
          email,
          name,
          hashPassword(DEMO_DEFAULT_PASSWORD),
          persistedUserRole,
          encryptSecret(generateTotpSecret()),
          newSecureToken(18),
          iso,
          iso,
        );
      }

      const viewAllScope = req.body?.view_all_scope ? 1 : 0;
      const defaultStartView =
        req.body?.default_start_view === 'dash' ||
        req.body?.default_start_view === 'cal' ||
        req.body?.default_start_view === 'reqs' ||
        req.body?.default_start_view === 'docs' ||
        req.body?.default_start_view === 'clients'
          ? req.body.default_start_view
          : 'auto';
      const defaultFiscalView =
        req.body?.default_fiscal_view === 'calendar' ||
        req.body?.default_fiscal_view === 'matrix' ||
        req.body?.default_fiscal_view === 'list'
          ? req.body.default_fiscal_view
          : 'auto';

      db.prepare(
        `INSERT INTO employees (
           id, user_id, name, email, phone, department_id, role_title,
           crc_number, crc_uf, crc_status, crc_expires_at,
           absent, absence_reason, absence_until, max_concurrent, active, view_all_scope,
           default_start_view, default_fiscal_view, last_assigned_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, 1, ?, ?, ?, NULL, ?, ?)`,
      ).run(
        empId,
        userId,
        name,
        email,
        phone,
        departmentId,
        roleTitle,
        crcNumber,
        crcUf,
        crcStatus,
        crcExpiresAt,
        maxConcurrent,
        viewAllScope,
        defaultStartView,
        defaultFiscalView,
        iso,
        iso,
      );
    });

    tx();

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'employee.created',
      entityType: 'employee',
      entityId: empId,
      after: {
        name,
        email,
        department_id: departmentId,
        role_title: roleTitle,
        crc_number: crcNumber,
        crc_uf: crcUf,
        crc_status: crcStatus,
        crc_expires_at: crcExpiresAt,
        max_concurrent: maxConcurrent,
        view_all_scope: Boolean(req.body?.view_all_scope),
      },
    });

    const row = db
      .prepare(`${EMPLOYEE_QUERY} WHERE e.id = ?`)
      .get(empId) as Record<string, unknown>;

    res.status(201).json(mapEmployeeRow(row));
  },
);

officeRouter.put(
  '/employees/:id',
  requireAuth,
  requireRoles('admin', 'manager'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const empId = req.params.id;
    const current = db
      .prepare(
        `SELECT e.*, u.role as user_role FROM employees e LEFT JOIN users u ON u.id = e.user_id WHERE e.id = ?`,
      )
      .get(empId) as Record<string, unknown> | undefined;

    if (!current) {
      sendProblem(res, 404, 'Não encontrado', 'Funcionário não localizado.');
      return;
    }

    if (auth.role !== 'admin' && String(current.user_role || '') === 'admin') {
      sendProblem(res, 403, 'Acesso negado', 'Apenas administradores podem alterar contas de sócio/admin.');
      return;
    }

    const name = req.body?.name !== undefined ? String(req.body.name).trim() : String(current.name);
    const phone = req.body?.phone !== undefined ? String(req.body.phone).trim() : String(current.phone || '');
    const departmentId =
      req.body?.department_id !== undefined
        ? String(req.body.department_id)
        : String(current.department_id);
    const roleTitle =
      req.body?.role_title !== undefined
        ? String(req.body.role_title).trim() || 'Analista Contábil'
        : req.body?.position !== undefined
          ? String(req.body.position).trim() || 'Analista Contábil'
          : String(current.role_title || 'Analista Contábil');
    const crcNumber =
      req.body?.crc_number !== undefined
        ? req.body.crc_number
          ? String(req.body.crc_number).trim()
          : null
        : current.crc_number
          ? String(current.crc_number)
          : null;
    const crcUf =
      req.body?.crc_uf !== undefined
        ? req.body.crc_uf
          ? String(req.body.crc_uf).trim().toUpperCase()
          : null
        : current.crc_uf
          ? String(current.crc_uf)
          : null;
    const crcStatus: CrcStatus =
      req.body?.crc_status !== undefined
        ? (String(req.body.crc_status) as CrcStatus)
        : ((current.crc_status as CrcStatus) || (crcNumber ? 'ACTIVE' : 'NOT_REQUIRED'));
    const crcExpiresAt =
      req.body?.crc_expires_at !== undefined
        ? req.body.crc_expires_at
          ? String(req.body.crc_expires_at).trim()
          : null
        : current.crc_expires_at
          ? String(current.crc_expires_at)
          : null;
    const absent = req.body?.absent !== undefined ? (req.body.absent ? 1 : 0) : Number(current.absent);
    const absenceReason = !absent
      ? null
      : req.body?.absence_reason !== undefined
        ? req.body.absence_reason
          ? String(req.body.absence_reason).trim()
          : null
        : current.absence_reason
          ? String(current.absence_reason)
          : null;
    const absenceUntil = !absent
      ? null
      : req.body?.absence_until !== undefined
        ? req.body.absence_until
          ? String(req.body.absence_until).trim()
          : null
        : current.absence_until
          ? String(current.absence_until)
          : null;
    const active = req.body?.active !== undefined ? (req.body.active ? 1 : 0) : Number(current.active);
    const viewAllScope =
      req.body?.view_all_scope !== undefined
        ? req.body.view_all_scope
          ? 1
          : 0
        : Number(current.view_all_scope ?? 0);
    const defaultStartView =
      req.body?.default_start_view !== undefined
        ? req.body.default_start_view === 'dash' ||
          req.body.default_start_view === 'cal' ||
          req.body.default_start_view === 'reqs' ||
          req.body.default_start_view === 'docs' ||
          req.body.default_start_view === 'clients'
          ? req.body.default_start_view
          : 'auto'
        : String(current.default_start_view || 'auto');
    const defaultFiscalView =
      req.body?.default_fiscal_view !== undefined
        ? req.body.default_fiscal_view === 'calendar' ||
          req.body.default_fiscal_view === 'matrix' ||
          req.body.default_fiscal_view === 'list'
          ? req.body.default_fiscal_view
          : 'auto'
        : String(current.default_fiscal_view || 'auto');
    const maxConcurrent =
      req.body?.max_concurrent !== undefined
        ? req.body.max_concurrent !== null && req.body.max_concurrent !== ''
          ? Number(req.body.max_concurrent)
          : null
        : current.max_concurrent !== null
          ? Number(current.max_concurrent)
          : null;

    if (!active && auth.employee_id === empId) {
      sendProblem(res, 422, 'Operação inválida', 'Você não pode inativar o seu próprio cadastro.');
      return;
    }

    const validationError = validateEmployeeInput({
      isEdit: true,
      name,
      department_id: departmentId,
      max_concurrent: maxConcurrent,
      crc_status: crcStatus,
      crc_uf: crcUf,
      crc_expires_at: crcExpiresAt,
      absence_until: absenceUntil,
    });
    if (validationError) {
      sendProblem(res, 422, 'Dados inválidos', validationError);
      return;
    }

    const dep = db.prepare(`SELECT id FROM departments WHERE id = ?`).get(departmentId);
    if (!dep) {
      sendProblem(res, 422, 'Departamento inválido', 'O departamento selecionado não existe.');
      return;
    }

    const iso = new Date().toISOString();

    db.prepare(
      `UPDATE employees
       SET name = ?, phone = ?, department_id = ?, role_title = ?,
           crc_number = ?, crc_uf = ?, crc_status = ?, crc_expires_at = ?,
           absent = ?, absence_reason = ?, absence_until = ?,
           active = ?, view_all_scope = ?, default_start_view = ?, default_fiscal_view = ?,
           max_concurrent = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      name,
      phone,
      departmentId,
      roleTitle,
      crcNumber,
      crcUf,
      crcStatus,
      crcExpiresAt,
      absent,
      absenceReason,
      absenceUntil,
      active,
      viewAllScope,
      defaultStartView,
      defaultFiscalView,
      maxConcurrent,
      iso,
      empId,
    );

    db.prepare(`UPDATE users SET name = ?, updated_at = ? WHERE id = ?`).run(
      name,
      iso,
      current.user_id,
    );

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'employee.updated',
      entityType: 'employee',
      entityId: empId,
      before: {
        name: current.name,
        department_id: current.department_id,
        role_title: current.role_title,
        crc_number: current.crc_number,
        crc_uf: current.crc_uf,
        crc_status: current.crc_status,
        crc_expires_at: current.crc_expires_at,
        absent: Boolean(current.absent),
        absence_reason: current.absence_reason,
        absence_until: current.absence_until,
        active: Boolean(current.active),
        view_all_scope: Boolean(current.view_all_scope),
        max_concurrent: current.max_concurrent,
      },
      after: {
        name,
        department_id: departmentId,
        role_title: roleTitle,
        crc_number: crcNumber,
        crc_uf: crcUf,
        crc_status: crcStatus,
        crc_expires_at: crcExpiresAt,
        absent: Boolean(absent),
        absence_reason: absenceReason,
        absence_until: absenceUntil,
        active: Boolean(active),
        view_all_scope: Boolean(viewAllScope),
        max_concurrent: maxConcurrent,
      },
    });

    const row = db
      .prepare(`${EMPLOYEE_QUERY} WHERE e.id = ?`)
      .get(empId) as Record<string, unknown>;

    res.json(mapEmployeeRow(row));
  },
);

officeRouter.post(
  '/employees/:id/reassign',
  requireAuth,
  requireRoles('admin', 'manager'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const sourceId = req.params.id;
    const targetId = String(req.body?.target_employee_id || '').trim();
    const includeAll = Boolean(req.body?.include_all_open);
    const reason = String(req.body?.reason || '').trim().slice(0, 240);
    const requestIds: string[] = Array.isArray(req.body?.request_ids)
      ? req.body.request_ids.map((x: unknown) => String(x)).filter(Boolean)
      : [];
    const taskIds: string[] = Array.isArray(req.body?.task_ids)
      ? req.body.task_ids.map((x: unknown) => String(x)).filter(Boolean)
      : [];

    if (!targetId) {
      sendProblem(res, 422, 'Destino obrigatório', 'Selecione o colaborador que receberá as demandas.');
      return;
    }
    if (targetId === sourceId) {
      sendProblem(res, 422, 'Destino inválido', 'Selecione um colaborador diferente do atual.');
      return;
    }

    const source = db.prepare(`SELECT id, user_id, name FROM employees WHERE id = ?`).get(sourceId) as
      | { id: string; user_id: string; name: string }
      | undefined;
    if (!source) {
      sendProblem(res, 404, 'Não encontrado', 'Colaborador de origem não localizado.');
      return;
    }

    const target = db
      .prepare(`SELECT id, user_id, name, active, absent FROM employees WHERE id = ?`)
      .get(targetId) as
      | { id: string; user_id: string; name: string; active: number; absent: number }
      | undefined;
    if (!target || !target.active) {
      sendProblem(res, 422, 'Destino inválido', 'Colaborador de destino não encontrado ou inativo.');
      return;
    }
    if (target.absent) {
      sendProblem(res, 422, 'Destino ausente', 'Não é possível redistribuir demandas para um colaborador marcado como ausente.');
      return;
    }

    if (!includeAll && requestIds.length === 0 && taskIds.length === 0) {
      sendProblem(res, 422, 'Nada selecionado', 'Selecione ao menos uma solicitação ou tarefa para redistribuir.');
      return;
    }

    const iso = new Date().toISOString();
    let reassignedRequests = 0;
    let reassignedTasks = 0;

    const tx = db.transaction(() => {
      let targetReqIds: string[] = [];
      if (includeAll) {
        const rows = db
          .prepare(
            `SELECT id FROM requests WHERE assignee_id = ? AND status NOT IN ('DONE', 'CANCELLED')`,
          )
          .all(sourceId) as { id: string }[];
        targetReqIds = rows.map((r) => r.id);
      } else if (requestIds.length > 0) {
        const placeholders = requestIds.map(() => '?').join(',');
        const rows = db
          .prepare(
            `SELECT id FROM requests WHERE assignee_id = ? AND status NOT IN ('DONE', 'CANCELLED') AND id IN (${placeholders})`,
          )
          .all(sourceId, ...requestIds) as { id: string }[];
        targetReqIds = rows.map((r) => r.id);
      }

      if (targetReqIds.length > 0) {
        const updReq = db.prepare(`UPDATE requests SET assignee_id = ? WHERE id = ?`);
        const insEvent = db.prepare(
          `INSERT INTO request_events (id, request_id, type, actor_user_id, actor_name, payload_json, created_at)
           VALUES (?, ?, 'reassigned', ?, ?, ?, ?)`,
        );
        for (const rId of targetReqIds) {
          updReq.run(targetId, rId);
          insEvent.run(
            newId(),
            rId,
            auth.user_id,
            auth.name,
            JSON.stringify({ from: source.name, to: target.name, reason: reason || 'Balanceamento de carga' }),
            iso,
          );
          reassignedRequests += 1;
        }
      }

      let targetTaskIds: string[] = [];
      if (includeAll) {
        const rows = db
          .prepare(`SELECT id FROM fiscal_tasks WHERE assignee_id = ? AND status != 'DONE'`)
          .all(sourceId) as { id: string }[];
        targetTaskIds = rows.map((t) => t.id);
      } else if (taskIds.length > 0) {
        const placeholders = taskIds.map(() => '?').join(',');
        const rows = db
          .prepare(
            `SELECT id FROM fiscal_tasks WHERE assignee_id = ? AND status != 'DONE' AND id IN (${placeholders})`,
          )
          .all(sourceId, ...taskIds) as { id: string }[];
        targetTaskIds = rows.map((t) => t.id);
      }

      if (targetTaskIds.length > 0) {
        const updTask = db.prepare(`UPDATE fiscal_tasks SET assignee_id = ?, routing_reason = 'manual_rebalance' WHERE id = ?`);
        for (const tId of targetTaskIds) {
          updTask.run(targetId, tId);
          reassignedTasks += 1;
        }
      }

      if (reassignedRequests > 0 || reassignedTasks > 0) {
        db.prepare(`UPDATE employees SET last_assigned_at = ? WHERE id = ?`).run(iso, targetId);
      }
    });

    tx();

    if (reassignedRequests > 0 || reassignedTasks > 0) {
      createNotification({
        userId: target.user_id,
        type: 'request_assigned',
        title: 'Demandas redistribuídas para você',
        body: `${auth.name} transferiu ${reassignedRequests} solicitação(ões) e ${reassignedTasks} tarefa(s) fiscal(is) de ${source.name}.`,
        entityType: 'employee',
        entityId: target.id,
      });

      writeAuditLog({
        actorUserId: auth.user_id,
        actorName: auth.name,
        action: 'employee.workload_reassigned',
        entityType: 'employee',
        entityId: sourceId,
        before: { assignee_id: sourceId, assignee_name: source.name },
        after: {
          assignee_id: targetId,
          assignee_name: target.name,
          reassigned_requests: reassignedRequests,
          reassigned_tasks: reassignedTasks,
          reason: reason || null,
        },
      });
    }

    res.json({
      reassigned_requests: reassignedRequests,
      reassigned_tasks: reassignedTasks,
      source_employee_id: sourceId,
      target_employee_id: targetId,
      target_employee_name: target.name,
    });
  },
);

officeRouter.post(
  '/employees/:id/reset-password',
  requireAuth,
  requireRoles('admin'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const empId = req.params.id;
    const emp = db
      .prepare(`SELECT id, user_id, name, email FROM employees WHERE id = ?`)
      .get(empId) as { id: string; user_id: string; name: string; email: string } | undefined;
    if (!emp) {
      sendProblem(res, 404, 'Não encontrado', 'Colaborador não localizado.');
      return;
    }

    const customPassword =
      typeof req.body?.new_password === 'string' && req.body.new_password.trim().length >= 8
        ? req.body.new_password.trim()
        : null;
    const tempPassword =
      customPassword || `Cc!${crypto.randomBytes(6).toString('base64url').slice(0, 9)}`;
    const iso = new Date().toISOString();

    db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(
      hashPassword(tempPassword),
      iso,
      emp.user_id,
    );
    // Revoke existing refresh tokens so compromised sessions end immediately
    db.prepare(`UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ?`).run(emp.user_id);

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'employee.password_reset',
      entityType: 'employee',
      entityId: empId,
      after: { email: emp.email, sessions_revoked: true },
    });

    res.json({ ok: true, temporary_password: tempPassword });
  },
);

officeRouter.delete(
  '/employees/:id',
  requireAuth,
  requireRoles('admin', 'manager'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const empId = req.params.id;
    const current = db.prepare(`SELECT * FROM employees WHERE id = ?`).get(empId) as
      | Record<string, unknown>
      | undefined;

    if (!current) {
      sendProblem(res, 404, 'Não encontrado', 'Funcionário não localizado.');
      return;
    }

    if (auth.employee_id === empId) {
      sendProblem(res, 422, 'Operação inválida', 'Você não pode excluir o seu próprio cadastro.');
      return;
    }

    const tx = db.transaction(() => {
      db.prepare(`UPDATE departments SET manager_id = NULL WHERE manager_id = ?`).run(empId);
      db.prepare(`DELETE FROM client_assignments WHERE employee_id = ?`).run(empId);
      db.prepare(`UPDATE client_assignments SET backup_employee_id = NULL WHERE backup_employee_id = ?`).run(empId);
      db.prepare(`UPDATE requests SET assignee_id = NULL WHERE assignee_id = ?`).run(empId);
      db.prepare(`UPDATE fiscal_tasks SET assignee_id = NULL WHERE assignee_id = ?`).run(empId);
      db.prepare(`DELETE FROM employees WHERE id = ?`).run(empId);
    });
    tx();

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'employee.deleted',
      entityType: 'employee',
      entityId: empId,
      before: { name: current.name, email: current.email },
    });

    res.status(204).end();
  },
);

/* ---- OBLIGATION TEMPLATES ---- */

function normalizeDeliveryMode(raw: unknown): ObligationDeliveryMode {
  return raw === 'client_tax' || raw === 'client_doc' ? raw : 'internal';
}

function normalizeTargetScope(raw: unknown): ObligationTargetScope {
  return raw === 'selected_clients' ? 'selected_clients' : 'by_regime';
}

function normalizeFrequency(raw: unknown): ObligationFrequency {
  if (raw === 'quarterly' || raw === 'yearly' || raw === 'once') return raw;
  return 'monthly';
}

function inferDocumentCategory(scope: string): DocumentCategory {
  const s = scope.toUpperCase();
  if (s === 'TRABALHISTA') return 'DP';
  if (s === 'SOCIETARIO') return 'SOCIETARIO';
  return 'FISCAL';
}

function mapTemplateRow(r: Record<string, unknown>): ObligationTemplate {
  let rule: {
    day?: number;
    frequency?: string;
    business_day_adjust?: 'previous' | 'next' | 'none';
    months?: number[];
  } = {};
  let regimes: TaxRegime[] = [];
  let channels: ReminderChannel[] = ['email', 'whatsapp'];
  let targetClientIds: string[] = [];
  try {
    rule = JSON.parse(String(r.due_rule_json || '{}'));
  } catch {
    rule = {};
  }
  try {
    regimes = JSON.parse(String(r.regimes_json || '[]'));
  } catch {
    regimes = [];
  }
  try {
    channels = JSON.parse(String(r.reminder_channels_json || '["email","whatsapp"]'));
  } catch {
    channels = ['email', 'whatsapp'];
  }
  try {
    const parsed = JSON.parse(String(r.target_client_ids_json || '[]'));
    targetClientIds = Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    targetClientIds = [];
  }

  const day = Number(rule.day || 20);
  const frequency = normalizeFrequency(rule.frequency);
  const adjust: 'previous' | 'next' | 'none' =
    rule.business_day_adjust === 'next'
      ? 'next'
      : rule.business_day_adjust === 'none'
        ? 'none'
        : 'previous';
  const months = Array.isArray(rule.months)
    ? rule.months.map((m) => Number(m)).filter((m) => Number.isFinite(m) && m >= 1 && m <= 12)
    : undefined;

  return {
    id: String(r.id),
    code: String(r.code),
    name: String(r.name),
    scope: (r.scope as ObligationScope) || 'FEDERAL',
    jurisdiction: String(r.jurisdiction || 'Nacional'),
    department_id: r.department_id ? String(r.department_id) : null,
    department_name: r.department_name ? String(r.department_name) : null,
    day,
    frequency,
    business_day_adjust: adjust,
    due_rule: {
      day,
      frequency,
      business_day_adjust: adjust,
      ...(months && months.length > 0 ? { months } : {}),
    },
    regimes,
    delivery_mode: normalizeDeliveryMode(r.delivery_mode),
    competence_offset: Number(r.competence_offset ?? 0),
    target_scope: normalizeTargetScope(r.target_scope),
    target_client_ids: targetClientIds,
    vault_folder_name: r.vault_folder_name ? String(r.vault_folder_name) : null,
    client_reminder_days_before: Number(r.client_reminder_days_before ?? 3),
    reminder_days_before: Number(r.reminder_days_before ?? 5),
    reminder_channels: channels,
    auto_task_days_before: Number(r.auto_task_days_before ?? 7),
    active: Boolean(r.active),
  };
}

officeRouter.get('/obligation-templates', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const rows = db
    .prepare(
      `SELECT t.*, d.name as department_name
       FROM obligation_templates t
       LEFT JOIN departments d ON d.id = t.department_id
       ORDER BY t.code ASC`,
    )
    .all() as Record<string, unknown>[];

  const scopedRows =
    auth.role === 'employee' && !hasUnrestrictedAccess(auth) && auth.department_id
      ? rows.filter((r) => !r.department_id || String(r.department_id) === auth.department_id)
      : rows;

  res.json({ data: scopedRows.map(mapTemplateRow) });
});

officeRouter.post(
  '/obligation-templates',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const code = String(req.body?.code || '').trim().toUpperCase();
    const name = String(req.body?.name || '').trim();
    const scope = (req.body?.scope as ObligationScope) || 'FEDERAL';
    const jurisdiction = String(req.body?.jurisdiction || 'Nacional').trim();
    const departmentId = req.body?.department_id ? String(req.body.department_id) : null;
    const day = Math.min(
      28,
      Math.max(1, Number(req.body?.due_rule?.day ?? req.body?.day ?? 20)),
    );
    const frequency = normalizeFrequency(req.body?.due_rule?.frequency ?? req.body?.frequency);
    const rawAdjust = req.body?.due_rule?.business_day_adjust ?? req.body?.business_day_adjust;
    const adjust: 'previous' | 'next' | 'none' =
      rawAdjust === 'next' ? 'next' : rawAdjust === 'none' ? 'none' : 'previous';
    const rawMonths = req.body?.due_rule?.months ?? req.body?.months;
    const months = Array.isArray(rawMonths)
      ? rawMonths.map((m: unknown) => Number(m)).filter((m: number) => Number.isFinite(m) && m >= 1 && m <= 12)
      : undefined;
    const targetScope = normalizeTargetScope(req.body?.target_scope);
    const targetClientIds: string[] = Array.isArray(req.body?.target_client_ids)
      ? req.body.target_client_ids.map(String).filter(Boolean)
      : [];
    const regimes: TaxRegime[] = Array.isArray(req.body?.regimes)
      ? req.body.regimes
      : targetScope === 'selected_clients'
        ? []
        : ['SIMPLES'];
    const deliveryMode = normalizeDeliveryMode(req.body?.delivery_mode);
    const competenceOffset = Number.isFinite(Number(req.body?.competence_offset))
      ? Number(req.body.competence_offset)
      : 0;
    const vaultFolderName = req.body?.vault_folder_name
      ? String(req.body.vault_folder_name).trim() || null
      : null;
    const clientReminderDaysBefore = Math.max(1, Number(req.body?.client_reminder_days_before ?? 3));
    const reminderDaysBefore = Math.max(1, Number(req.body?.reminder_days_before ?? 5));
    const reminderChannels: ReminderChannel[] = Array.isArray(req.body?.reminder_channels)
      ? req.body.reminder_channels
      : ['email', 'whatsapp'];
    const autoTaskDaysBefore = Math.max(1, Number(req.body?.auto_task_days_before ?? 7));

    if (
      !code ||
      !name ||
      (targetScope === 'by_regime' && regimes.length === 0) ||
      (targetScope === 'selected_clients' && targetClientIds.length === 0)
    ) {
      sendProblem(
        res,
        422,
        'Dados inválidos',
        'Informe código, nome e ao menos um regime tributário ou cliente selecionado.',
      );
      return;
    }

    const existing = db.prepare(`SELECT id FROM obligation_templates WHERE code = ?`).get(code);
    if (existing) {
      sendProblem(res, 409, 'Código duplicado', 'Já existe um template fiscal com este código.');
      return;
    }

    const id = newId();
    const iso = new Date().toISOString();

    db.prepare(
      `INSERT INTO obligation_templates (
        id, code, name, scope, jurisdiction, department_id, due_rule_json,
        regimes_json, reminder_days_before, reminder_channels_json, auto_task_days_before,
        delivery_mode, competence_offset, target_scope, target_client_ids_json,
        vault_folder_name, client_reminder_days_before, active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run(
      id,
      code,
      name,
      scope,
      jurisdiction,
      departmentId,
      JSON.stringify({
        day,
        frequency,
        business_day_adjust: adjust,
        ...(months && months.length > 0 ? { months } : {}),
      }),
      JSON.stringify(regimes),
      reminderDaysBefore,
      JSON.stringify(reminderChannels),
      autoTaskDaysBefore,
      deliveryMode,
      competenceOffset,
      targetScope,
      JSON.stringify(targetClientIds),
      vaultFolderName,
      clientReminderDaysBefore,
      iso,
    );

    const now = new Date();
    syncObligationsForClients(now.getFullYear(), now.getMonth() + 1);

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'obligation_template.created',
      entityType: 'obligation_template',
      entityId: id,
      after: { code, name, scope, day, frequency, delivery_mode: deliveryMode, target_scope: targetScope, regimes },
    });

    const row = db
      .prepare(
        `SELECT t.*, d.name as department_name
         FROM obligation_templates t
         LEFT JOIN departments d ON d.id = t.department_id
         WHERE t.id = ?`,
      )
      .get(id) as Record<string, unknown>;

    res.status(201).json(mapTemplateRow(row));
  },
);

officeRouter.put(
  '/obligation-templates/:id',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const tplId = req.params.id;
    const current = db.prepare(`SELECT * FROM obligation_templates WHERE id = ?`).get(tplId) as
      | Record<string, unknown>
      | undefined;

    if (!current) {
      sendProblem(res, 404, 'Não encontrado', 'Template fiscal não localizado.');
      return;
    }

    const mappedCurrent = mapTemplateRow(current);
    const code = req.body?.code ? String(req.body.code).trim().toUpperCase() : mappedCurrent.code;
    const name = req.body?.name ? String(req.body.name).trim() : mappedCurrent.name;
    const scope = (req.body?.scope as ObligationScope) || mappedCurrent.scope;
    const jurisdiction =
      req.body?.jurisdiction !== undefined
        ? String(req.body.jurisdiction).trim()
        : mappedCurrent.jurisdiction;
    const departmentId =
      req.body?.department_id !== undefined
        ? req.body.department_id
          ? String(req.body.department_id)
          : null
        : mappedCurrent.department_id;
    const rawDay = req.body?.due_rule?.day ?? req.body?.day;
    const day =
      rawDay !== undefined
        ? Math.min(28, Math.max(1, Number(rawDay)))
        : mappedCurrent.due_rule.day;
    const rawFreq = req.body?.due_rule?.frequency ?? req.body?.frequency;
    const frequency = rawFreq !== undefined ? normalizeFrequency(rawFreq) : mappedCurrent.frequency;
    const rawAdjust = req.body?.due_rule?.business_day_adjust ?? req.body?.business_day_adjust;
    const adjust: 'previous' | 'next' | 'none' =
      rawAdjust !== undefined
        ? rawAdjust === 'next'
          ? 'next'
          : rawAdjust === 'none'
            ? 'none'
            : 'previous'
        : mappedCurrent.due_rule.business_day_adjust;
    const rawMonths = req.body?.due_rule?.months ?? req.body?.months;
    const months =
      rawMonths !== undefined
        ? Array.isArray(rawMonths)
          ? rawMonths.map((m: unknown) => Number(m)).filter((m: number) => Number.isFinite(m) && m >= 1 && m <= 12)
          : undefined
        : mappedCurrent.due_rule.months;
    const regimes: TaxRegime[] = Array.isArray(req.body?.regimes)
      ? req.body.regimes
      : mappedCurrent.regimes;
    const deliveryMode =
      req.body?.delivery_mode !== undefined
        ? normalizeDeliveryMode(req.body.delivery_mode)
        : mappedCurrent.delivery_mode;
    const competenceOffset =
      req.body?.competence_offset !== undefined
        ? Number(req.body.competence_offset)
        : mappedCurrent.competence_offset;
    const targetScope =
      req.body?.target_scope !== undefined
        ? normalizeTargetScope(req.body.target_scope)
        : mappedCurrent.target_scope;
    const targetClientIds: string[] = Array.isArray(req.body?.target_client_ids)
      ? req.body.target_client_ids.map(String).filter(Boolean)
      : mappedCurrent.target_client_ids;
    const vaultFolderName =
      req.body?.vault_folder_name !== undefined
        ? req.body.vault_folder_name
          ? String(req.body.vault_folder_name).trim()
          : null
        : mappedCurrent.vault_folder_name;
    const clientReminderDaysBefore =
      req.body?.client_reminder_days_before !== undefined
        ? Math.max(1, Number(req.body.client_reminder_days_before))
        : mappedCurrent.client_reminder_days_before;
    const reminderDaysBefore =
      req.body?.reminder_days_before !== undefined
        ? Math.max(1, Number(req.body.reminder_days_before))
        : mappedCurrent.reminder_days_before;
    const reminderChannels: ReminderChannel[] = Array.isArray(req.body?.reminder_channels)
      ? req.body.reminder_channels
      : mappedCurrent.reminder_channels;
    const autoTaskDaysBefore =
      req.body?.auto_task_days_before !== undefined
        ? Math.max(1, Number(req.body.auto_task_days_before))
        : mappedCurrent.auto_task_days_before;
    const active =
      req.body?.active !== undefined ? (req.body.active ? 1 : 0) : mappedCurrent.active ? 1 : 0;

    db.prepare(
      `UPDATE obligation_templates
       SET code = ?, name = ?, scope = ?, jurisdiction = ?, department_id = ?,
           due_rule_json = ?, regimes_json = ?, reminder_days_before = ?,
           reminder_channels_json = ?, auto_task_days_before = ?,
           delivery_mode = ?, competence_offset = ?, target_scope = ?,
           target_client_ids_json = ?, vault_folder_name = ?,
           client_reminder_days_before = ?, active = ?
       WHERE id = ?`,
    ).run(
      code,
      name,
      scope,
      jurisdiction,
      departmentId,
      JSON.stringify({
        day,
        frequency,
        business_day_adjust: adjust,
        ...(months && months.length > 0 ? { months } : {}),
      }),
      JSON.stringify(regimes),
      reminderDaysBefore,
      JSON.stringify(reminderChannels),
      autoTaskDaysBefore,
      deliveryMode,
      competenceOffset,
      targetScope,
      JSON.stringify(targetClientIds),
      vaultFolderName,
      clientReminderDaysBefore,
      active,
      tplId,
    );

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'obligation_template.updated',
      entityType: 'obligation_template',
      entityId: tplId,
      after: { code, name, day, frequency, delivery_mode: deliveryMode, target_scope: targetScope, regimes, active: Boolean(active) },
    });

    const row = db
      .prepare(
        `SELECT t.*, d.name as department_name
         FROM obligation_templates t
         LEFT JOIN departments d ON d.id = t.department_id
         WHERE t.id = ?`,
      )
      .get(tplId) as Record<string, unknown>;

    res.json(mapTemplateRow(row));
  },
);

officeRouter.delete(
  '/obligation-templates/:id',
  requireAuth,
  requireRoles('admin', 'manager'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const tplId = req.params.id;
    const current = db.prepare(`SELECT * FROM obligation_templates WHERE id = ?`).get(tplId) as
      | Record<string, unknown>
      | undefined;

    if (!current) {
      sendProblem(res, 404, 'Não encontrado', 'Template fiscal não localizado.');
      return;
    }

    const tx = db.transaction(() => {
      db.prepare(`DELETE FROM client_obligations WHERE template_id = ?`).run(tplId);
      db.prepare(`DELETE FROM obligation_templates WHERE id = ?`).run(tplId);
    });
    tx();

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'obligation_template.deleted',
      entityType: 'obligation_template',
      entityId: tplId,
      before: { code: current.code, name: current.name },
    });

    res.status(204).end();
  },
);

/* ---- OBLIGATIONS & FISCAL CALENDAR ---- */

function isObligationVisibleToClient(row: Record<string, unknown>): boolean {
  const mode = normalizeDeliveryMode(row.delivery_mode);
  if (mode === 'internal') return false;
  return Boolean(row.published_to_client_at);
}

function mapObligationRow(r: Record<string, unknown>, todayIso: string): Obligation {
  const dueDate = String(r.due_date);
  const doneAt = r.done_at ? String(r.done_at) : null;
  const storedStatus: ObligationStatus = r.status === 'done' || doneAt ? 'done' : 'pending';
  const computedStatus = computeObligationStatus(storedStatus, dueDate, todayIso);
  let channels: ReminderChannel[] = ['email', 'whatsapp'];
  let frequency: ObligationFrequency = 'monthly';
  try {
    channels = JSON.parse(String(r.reminder_channels_json || '["email","whatsapp"]'));
  } catch {
    channels = ['email', 'whatsapp'];
  }
  try {
    const parsedRule = JSON.parse(String(r.due_rule_json || '{}'));
    frequency = normalizeFrequency(parsedRule.frequency);
  } catch {
    frequency = 'monthly';
  }

  const daysUntil = daysUntilDate(dueDate, todayIso);
  const remCount = Number(r.reminders_count || 0);
  const linkedTaskId = r.linked_task_id ? String(r.linked_task_id) : null;
  const linkedTaskStatus = (r.linked_task_status as FiscalTaskStatus) || null;
  const deliveryMode = normalizeDeliveryMode(r.delivery_mode);

  return {
    id: String(r.id),
    client_id: String(r.client_id),
    client_name: String(r.client_name || ''),
    client_email: String(r.client_email || ''),
    client_phone: String(r.client_phone || ''),
    client_notify_whatsapp: Boolean(r.client_notify_whatsapp),
    client_regime: (r.client_regime as TaxRegime) || 'SIMPLES',
    template_id: String(r.template_id),
    code: String(r.code),
    name: String(r.name),
    scope: (r.scope as ObligationScope) || 'FEDERAL',
    jurisdiction: String(r.jurisdiction || 'Nacional'),
    department_id: r.department_id ? String(r.department_id) : null,
    department_name: r.department_name ? String(r.department_name) : null,
    frequency,
    delivery_mode: deliveryMode,
    competence: String(r.competence),
    due_date: dueDate,
    status: computedStatus,
    days_remaining: daysUntil,
    days_until_due: daysUntil,
    reminder_days_before: Number(r.reminder_days_before ?? 5),
    reminder_channels: channels,
    auto_task_days_before: Number(r.auto_task_days_before ?? 7),
    reminders_sent: remCount,
    reminders_count: remCount,
    last_reminder_at: r.last_reminder_at ? String(r.last_reminder_at) : null,
    task_id: linkedTaskId,
    task_status: linkedTaskStatus,
    linked_task_id: linkedTaskId,
    linked_task_status: linkedTaskStatus,
    done_at: doneAt,
    done_by: r.done_by ? String(r.done_by) : null,
    document_id: r.document_id ? String(r.document_id) : null,
    document_name: r.document_name ? String(r.document_name) : null,
    published_to_client_at: r.published_to_client_at ? String(r.published_to_client_at) : null,
    tax_amount_cents:
      r.tax_amount_cents !== null && r.tax_amount_cents !== undefined
        ? Number(r.tax_amount_cents)
        : null,
    client_paid_at: r.client_paid_at ? String(r.client_paid_at) : null,
    payment_receipt_document_id: r.payment_receipt_document_id
      ? String(r.payment_receipt_document_id)
      : null,
    payment_receipt_name: r.payment_receipt_name ? String(r.payment_receipt_name) : null,
    completion_note: r.completion_note ? String(r.completion_note) : null,
    rectified_at: r.rectified_at ? String(r.rectified_at) : null,
    vault_folder_name: r.vault_folder_name ? String(r.vault_folder_name) : null,
  };
}

const OBLIGATION_QUERY = `
  SELECT o.*,
         COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
         c.email as client_email,
         c.phone as client_phone,
         c.notify_whatsapp_guides as client_notify_whatsapp,
         c.tax_regime as client_regime,
         t.code, t.name, t.scope, t.jurisdiction, t.department_id,
         d.name as department_name,
         t.due_rule_json,
         t.delivery_mode,
         t.vault_folder_name,
         t.reminder_days_before, t.reminder_channels_json, t.auto_task_days_before,
         doc.name as document_name,
         rec.name as payment_receipt_name,
         (SELECT COUNT(*) FROM obligation_reminders r WHERE r.obligation_id = o.id) as reminders_count,
         (SELECT MAX(r.sent_at) FROM obligation_reminders r WHERE r.obligation_id = o.id) as last_reminder_at,
         (SELECT ft.id FROM fiscal_tasks ft WHERE ft.obligation_id = o.id LIMIT 1) as linked_task_id,
         (SELECT ft.status FROM fiscal_tasks ft WHERE ft.obligation_id = o.id LIMIT 1) as linked_task_status
  FROM client_obligations o
  JOIN clients c ON c.id = o.client_id
  JOIN obligation_templates t ON t.id = o.template_id
  LEFT JOIN departments d ON d.id = t.department_id
  LEFT JOIN documents doc ON doc.id = o.document_id
  LEFT JOIN documents rec ON rec.id = o.payment_receipt_document_id
`;

officeRouter.get('/obligations', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const scope = getAccessibleClientsScope(auth);
  const todayIso = new Date().toISOString().slice(0, 10);

  const clientIdFilter = req.query.client_id ? String(req.query.client_id) : '';
  const competenceFilter = req.query.competence ? String(req.query.competence) : '';
  const dueMonthFilter = req.query.due_month ? String(req.query.due_month).slice(0, 7) : '';
  const statusFilter = req.query.status ? String(req.query.status) : '';

  const rows = db
    .prepare(`${OBLIGATION_QUERY} ORDER BY o.due_date ASC, t.code ASC`)
    .all() as Record<string, unknown>[];

  const mapped = rows
    .filter((r) => {
      if (auth.role === 'client_user' && !isObligationVisibleToClient(r)) return false;
      return canAccessObligation(
        auth,
        {
          client_id: String(r.client_id),
          department_id: r.department_id ? String(r.department_id) : null,
        },
        scope,
      );
    })
    .map((r) => mapObligationRow(r, todayIso))
    .filter((o) => {
      if (clientIdFilter && o.client_id !== clientIdFilter) return false;
      if (competenceFilter && o.competence !== competenceFilter) return false;
      if (dueMonthFilter && !o.due_date.startsWith(dueMonthFilter)) return false;
      if (statusFilter && o.status !== statusFilter) return false;
      return true;
    });

  res.json({ data: mapped });
});

officeRouter.post(
  '/obligations/generate',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const now = new Date();
    let year = Number(req.body?.year || now.getFullYear());
    let month = Number(req.body?.month || now.getMonth() + 1);

    if (req.body?.competence && typeof req.body.competence === 'string') {
      const [yStr, mStr] = req.body.competence.split('-');
      if (Number(yStr) && Number(mStr)) {
        year = Number(yStr);
        month = Number(mStr);
      }
    }

    const clientId = req.body?.client_id ? String(req.body.client_id) : undefined;
    const inserted = syncObligationsForClients(year, month, clientId);
    const autoRes = runFiscalAutomations(auth.user_id, auth.name);

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'obligations.generated',
      entityType: 'obligation',
      entityId: `${year}-${String(month).padStart(2, '0')}`,
      after: { inserted, ...autoRes },
    });

    res.json({
      created: inserted,
      generated: inserted,
      competence: `${year}-${String(month).padStart(2, '0')}`,
      ...autoRes,
    });
  },
);

const VALID_BULK_OBLIGATION_ACTIONS: readonly BulkObligationAction[] = [
  'complete',
  'reopen',
  'remind',
];

officeRouter.post(
  '/obligations/bulk',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  async (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const rawIds = req.body?.obligation_ids;
    const rawAction = req.body?.action;
    const channel: ReminderChannel = req.body?.channel === 'whatsapp' ? 'whatsapp' : 'email';

    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      sendProblem(
        res,
        422,
        'Seleção obrigatória',
        'Selecione ao menos uma obrigação fiscal para executar a ação em lote.',
      );
      return;
    }

    const uniqueIds = Array.from(
      new Set(rawIds.map((v) => String(v || '').trim()).filter(Boolean)),
    );
    if (uniqueIds.length === 0 || uniqueIds.length > 100) {
      sendProblem(
        res,
        422,
        'Quantidade inválida',
        'Informe entre 1 e 100 obrigações válidas por operação em lote.',
      );
      return;
    }

    if (
      typeof rawAction !== 'string' ||
      !(VALID_BULK_OBLIGATION_ACTIONS as readonly string[]).includes(rawAction)
    ) {
      sendProblem(
        res,
        422,
        'Ação inválida',
        'Ação em lote não reconhecida. Use complete, reopen ou remind.',
      );
      return;
    }

    const action = rawAction as BulkObligationAction;
    const scope = getAccessibleClientsScope(auth);
    const iso = new Date().toISOString();
    const todayIso = iso.slice(0, 10);

    const updated: Obligation[] = [];
    const skipped: BulkObligationsSkippedItem[] = [];
    let remindersSent = 0;

    if (action === 'complete' || action === 'reopen') {
      const tx = db.transaction(() => {
        for (const obId of uniqueIds) {
          const row = db
            .prepare(`${OBLIGATION_QUERY} WHERE o.id = ?`)
            .get(obId) as Record<string, unknown> | undefined;

          if (!row) {
            skipped.push({ id: obId, reason: 'Obrigação fiscal não encontrada.' });
            continue;
          }

          if (
            !canAccessObligation(
              auth,
              {
                client_id: String(row.client_id),
                department_id: row.department_id ? String(row.department_id) : null,
              },
              scope,
            )
          ) {
            skipped.push({
              id: obId,
              code: String(row.code || ''),
              client_name: String(row.client_name || ''),
              reason: 'Sem permissão para alterar esta obrigação.',
            });
            continue;
          }

          const currentMapped = mapObligationRow(row, todayIso);
          if (action === 'complete' && currentMapped.status === 'done') {
            skipped.push({
              id: obId,
              code: currentMapped.code,
              client_name: currentMapped.client_name,
              reason: 'Obrigação já marcada como entregue.',
            });
            continue;
          }
          if (action === 'reopen' && currentMapped.status !== 'done') {
            skipped.push({
              id: obId,
              code: currentMapped.code,
              client_name: currentMapped.client_name,
              reason: 'Obrigação já está em aberto.',
            });
            continue;
          }

          if (action === 'complete') {
            db.prepare(
              `UPDATE client_obligations SET status = 'done', done_at = ?, done_by = ? WHERE id = ?`,
            ).run(iso, auth.name, obId);
            db.prepare(
              `UPDATE fiscal_tasks SET status = 'DONE', completed_at = ?, completed_by = ? WHERE obligation_id = ? AND status != 'DONE'`,
            ).run(iso, auth.name, obId);
          } else {
            const recomputed = computeObligationStatus('pending', String(row.due_date), todayIso);
            db.prepare(
              `UPDATE client_obligations SET status = ?, done_at = NULL, done_by = NULL WHERE id = ?`,
            ).run(recomputed, obId);
          }

          writeAuditLog({
            actorUserId: auth.user_id,
            actorName: auth.name,
            action: action === 'complete' ? 'obligation.bulk_completed' : 'obligation.bulk_reopened',
            entityType: 'obligation',
            entityId: obId,
            after: {
              status: action === 'complete' ? 'done' : 'pending',
              code: row.code,
              competence: row.competence,
              bulk: true,
            },
          });

          const freshRow = db
            .prepare(`${OBLIGATION_QUERY} WHERE o.id = ?`)
            .get(obId) as Record<string, unknown>;
          updated.push(mapObligationRow(freshRow, todayIso));
        }
      });

      tx();
    } else {
      // action === 'remind'
      for (const obId of uniqueIds) {
        const row = db
          .prepare(`${OBLIGATION_QUERY} WHERE o.id = ?`)
          .get(obId) as Record<string, unknown> | undefined;

        if (!row) {
          skipped.push({ id: obId, reason: 'Obrigação fiscal não encontrada.' });
          continue;
        }

        if (
          !canAccessObligation(
            auth,
            {
              client_id: String(row.client_id),
              department_id: row.department_id ? String(row.department_id) : null,
            },
            scope,
          )
        ) {
          skipped.push({
            id: obId,
            code: String(row.code || ''),
            client_name: String(row.client_name || ''),
            reason: 'Sem permissão para enviar lembretes desta obrigação.',
          });
          continue;
        }

        const ob = mapObligationRow(row, todayIso);
        if (ob.status === 'done') {
          skipped.push({
            id: obId,
            code: ob.code,
            client_name: ob.client_name,
            reason: 'Obrigação já entregue; lembrete não necessário.',
          });
          continue;
        }

        const clientName = ob.client_name || 'Cliente';
        const recipient =
          channel === 'whatsapp'
            ? ob.client_phone || '(41) 99999-0000'
            : ob.client_email || 'cliente@empresa.com.br';

        const message = buildReminderMessage({
          channel,
          clientName,
          obligationCode: ob.code,
          obligationName: ob.name,
          competence: ob.competence,
          dueDateIso: ob.due_date,
          daysRemaining: ob.days_until_due ?? 0,
        });

        let deliveryProvider: 'smtp' | 'outbox' | 'whatsapp_gateway' =
          channel === 'whatsapp' ? 'whatsapp_gateway' : 'outbox';
        let externalMessageId: string | null = null;

        if (channel === 'email') {
          const emailRes = await deliverNativeEmail({
            clientId: ob.client_id,
            obligationId: ob.id,
            toEmail: recipient,
            subject: `Aviso Fiscal: ${ob.code} (${ob.competence}) — ${clientName}`,
            body: message,
            sentBy: auth.name,
          });
          deliveryProvider = emailRes.provider;
          externalMessageId = emailRes.message_id;
        }

        const remId = newId();
        const sentIso = new Date().toISOString();

        db.prepare(
          `INSERT INTO obligation_reminders (
            id, obligation_id, client_id, channel, recipient, message,
            trigger_days_before, status, delivery_provider, external_message_id, sent_at, sent_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?)`,
        ).run(
          remId,
          ob.id,
          ob.client_id,
          channel,
          recipient,
          message,
          ob.reminder_days_before ?? 5,
          deliveryProvider,
          externalMessageId,
          sentIso,
          auth.name,
        );

        const clientUsers = db
          .prepare(`SELECT user_id FROM client_users WHERE client_id = ?`)
          .all(ob.client_id) as { user_id: string }[];
        for (const cu of clientUsers) {
          createNotification({
            userId: cu.user_id,
            type: 'obligation.reminder',
            title: `Lembrete Fiscal: ${ob.code}`,
            body: `Vencimento em ${ob.due_date} (${ob.competence}) — ${ob.name}`,
            entityType: 'obligation',
            entityId: ob.id,
          });
        }

        writeAuditLog({
          actorUserId: auth.user_id,
          actorName: auth.name,
          action: 'obligation.bulk_reminded',
          entityType: 'obligation',
          entityId: ob.id,
          after: { code: ob.code, competence: ob.competence, channel, recipient, bulk: true },
        });

        remindersSent += 1;
        const freshRow = db
          .prepare(`${OBLIGATION_QUERY} WHERE o.id = ?`)
          .get(obId) as Record<string, unknown>;
        updated.push(mapObligationRow(freshRow, todayIso));
      }
    }

    res.json({
      action,
      updated_count: updated.length,
      skipped_count: skipped.length,
      reminders_sent: remindersSent,
      updated,
      skipped,
    });
  },
);

function handleRunAutomations(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const result = runFiscalAutomations(auth.user_id, auth.name);
  res.json({
    ...result,
    reference_date: new Date().toISOString().slice(0, 10),
    reminders_dispatched: result.reminders_created,
  });
}

officeRouter.post(
  '/obligations/run-automations',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleRunAutomations,
);

officeRouter.post(
  '/obligations/automations/run',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleRunAutomations,
);

officeRouter.patch('/obligations/:id', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const obId = req.params.id;
  const row = db
    .prepare(`${OBLIGATION_QUERY} WHERE o.id = ?`)
    .get(obId) as Record<string, unknown> | undefined;

  if (!row) {
    sendProblem(res, 404, 'Não encontrado', 'Obrigação fiscal não localizada.');
    return;
  }

  if (
    !canAccessObligation(auth, {
      client_id: String(row.client_id),
      department_id: row.department_id ? String(row.department_id) : null,
    })
  ) {
    sendProblem(res, 403, 'Acesso negado', 'Sem permissão para alterar esta obrigação.');
    return;
  }

  const nextStatus = req.body?.status === 'done' ? 'done' : 'pending';
  const iso = new Date().toISOString();
  const todayIso = iso.slice(0, 10);

  if (nextStatus === 'done') {
    db.prepare(
      `UPDATE client_obligations SET status = 'done', done_at = ?, done_by = ? WHERE id = ?`,
    ).run(iso, auth.name, obId);
    db.prepare(
      `UPDATE fiscal_tasks SET status = 'DONE', completed_at = ?, completed_by = ? WHERE obligation_id = ? AND status != 'DONE'`,
    ).run(iso, auth.name, obId);
  } else {
    const recomputed = computeObligationStatus('pending', String(row.due_date), todayIso);
    db.prepare(
      `UPDATE client_obligations SET status = ?, done_at = NULL, done_by = NULL WHERE id = ?`,
    ).run(recomputed, obId);
  }

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: nextStatus === 'done' ? 'obligation.completed' : 'obligation.reopened',
    entityType: 'obligation',
    entityId: obId,
    after: { status: nextStatus, code: row.code, competence: row.competence },
  });

  const updated = db
    .prepare(`${OBLIGATION_QUERY} WHERE o.id = ?`)
    .get(obId) as Record<string, unknown>;

  res.json(mapObligationRow(updated, todayIso));
});

officeRouter.post(
  '/obligations/single',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  singleSafeUpload('file'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const name = String(req.body?.name || '').trim();
    const scope = (req.body?.scope as ObligationScope) || 'FEDERAL';
    const jurisdiction = String(req.body?.jurisdiction || 'Nacional').trim();
    const departmentId = req.body?.department_id ? String(req.body.department_id) : null;
    const deliveryMode = normalizeDeliveryMode(req.body?.delivery_mode);
    const dueDate = String(req.body?.due_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const competence = String(req.body?.competence || dueDate.slice(0, 7));
    const vaultFolderName = req.body?.vault_folder_name
      ? String(req.body.vault_folder_name).trim()
      : deliveryMode === 'client_tax'
        ? 'Fiscal / Guias Avulsas'
        : deliveryMode === 'client_doc'
          ? 'Documentos Entregues'
          : 'Interno / Avulsas';
    const completionNote = req.body?.completion_note
      ? String(req.body.completion_note).trim()
      : null;
    const rawAmount = req.body?.tax_amount_cents;
    const taxAmountCents =
      rawAmount !== undefined && rawAmount !== null && String(rawAmount).trim() !== ''
        ? Math.max(0, Math.round(Number(rawAmount)))
        : null;

    let clientIds: string[] = [];
    if (Array.isArray(req.body?.client_ids)) {
      clientIds = req.body.client_ids.map(String).filter(Boolean);
    } else if (typeof req.body?.client_ids === 'string' && req.body.client_ids.trim()) {
      try {
        const parsed = JSON.parse(req.body.client_ids);
        if (Array.isArray(parsed)) clientIds = parsed.map(String).filter(Boolean);
      } catch {
        clientIds = req.body.client_ids.split(',').map((s: string) => s.trim()).filter(Boolean);
      }
    } else if (req.body?.client_id) {
      clientIds = [String(req.body.client_id)];
    }

    if (!name || clientIds.length === 0) {
      sendProblem(res, 422, 'Dados incompletos', 'Informe o nome da tarefa única e ao menos um cliente.');
      return;
    }

    for (const cid of clientIds) {
      if (!canAccessClient(auth, cid)) {
        sendProblem(res, 403, 'Acesso negado', 'Você não tem permissão para criar tarefa para um dos clientes selecionados.');
        return;
      }
    }

    const iso = new Date().toISOString();
    const todayIso = iso.slice(0, 10);
    const baseCode = String(req.body?.code || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 14);
    const uniqueCode = `${baseCode || 'AVULSA'}-${newId().slice(0, 5).toUpperCase()}`;
    const tplId = newId();
    const uploadedFile = req.file;
    const hasFile = Boolean(uploadedFile);
    const createdIds: string[] = [];

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO obligation_templates (
           id, code, name, scope, jurisdiction, department_id, due_rule_json,
           regimes_json, reminder_days_before, reminder_channels_json, auto_task_days_before,
           delivery_mode, competence_offset, target_scope, target_client_ids_json,
           vault_folder_name, client_reminder_days_before, active, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 5, '["email","whatsapp"]', 7, ?, 0, 'selected_clients', ?, ?, 3, 1, ?)`,
      ).run(
        tplId,
        uniqueCode,
        name,
        scope,
        jurisdiction,
        departmentId,
        JSON.stringify({ day: Number(dueDate.slice(8, 10)) || 20, frequency: 'once', business_day_adjust: 'none' }),
        deliveryMode,
        JSON.stringify(clientIds),
        vaultFolderName,
        iso,
      );

      for (const cid of clientIds) {
        const obId = newId();
        let docId: string | null = null;
        if (hasFile && uploadedFile) {
          const clientVisible = deliveryMode !== 'internal';
          const docCategory = inferDocumentCategory(scope);
          const folderId = ensureClientVaultFolder(
            cid,
            vaultFolderName,
            auth.user_id,
            auth.name,
            clientVisible,
            docCategory,
          );
          docId = newId();
          db.prepare(
            `INSERT INTO documents (
               id, client_id, parent_folder_id, name, mime_type, size, is_folder, client_visible,
               review_status, review_note, reviewed_by, reviewed_by_name, reviewed_at,
               category, competence, storage_name, uploaded_by, uploaded_by_name, modified_at
             ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'APPROVED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            docId,
            cid,
            folderId,
            uploadedFile.originalname,
            uploadedFile.mimetype || 'application/octet-stream',
            uploadedFile.size || 0,
            clientVisible ? 1 : 0,
            completionNote,
            auth.user_id,
            auth.name,
            iso,
            docCategory,
            competence,
            uploadedFile.filename,
            auth.user_id,
            auth.name,
            iso,
          );
        }

        const initialStatus = hasFile ? 'done' : computeObligationStatus('pending', dueDate, todayIso);
        const publishedAt = hasFile && deliveryMode !== 'internal' ? iso : null;

        db.prepare(
          `INSERT INTO client_obligations (
             id, client_id, template_id, competence, due_date, status,
             done_at, done_by, document_id, published_to_client_at,
             tax_amount_cents, completion_note
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          obId,
          cid,
          tplId,
          competence,
          dueDate,
          initialStatus,
          hasFile ? iso : null,
          hasFile ? auth.name : null,
          docId,
          publishedAt,
          taxAmountCents,
          completionNote,
        );

        if (publishedAt) {
          const clientUsers = db
            .prepare(`SELECT user_id FROM client_users WHERE client_id = ?`)
            .all(cid) as { user_id: string }[];
          for (const cu of clientUsers) {
            createNotification({
              userId: cu.user_id,
              type: deliveryMode === 'client_tax' ? 'tax.published' : 'document.delivered',
              title: deliveryMode === 'client_tax' ? `Nova guia disponível: ${name}` : `Novo documento entregue: ${name}`,
              body: `Competência ${competence} • Prazo ${dueDate.split('-').reverse().join('/')}.`,
              entityType: 'obligation',
              entityId: obId,
            });
          }
        }

        createdIds.push(obId);
      }
    });

    tx();

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'obligation.single_created',
      entityType: 'obligation',
      entityId: createdIds[0] || tplId,
      after: { name, delivery_mode: deliveryMode, clients_count: clientIds.length, with_file: hasFile },
    });

    const created = createdIds
      .map((id) => db.prepare(`${OBLIGATION_QUERY} WHERE o.id = ?`).get(id) as Record<string, unknown> | undefined)
      .filter((r): r is Record<string, unknown> => Boolean(r))
      .map((r) => mapObligationRow(r, todayIso));

    res.status(201).json({ data: created, created_count: created.length });
  },
);

async function readStorageBuffer(storageKey: string | null | undefined): Promise<Buffer | null> {
  if (!storageKey) return null;
  const stream = await storageProvider.getReadStream(storageKey);
  if (!stream) return null;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : null;
}

async function dispatchObligationExternalNotifications(params: {
  actorName: string;
  clientId: string;
  obligationId: string | null;
  title: string;
  competence: string;
  dueDate: string;
  taxAmountCents: number | null;
  deliveryMode: 'internal' | 'client_tax' | 'client_doc';
  note?: string | null;
  documentId?: string | null;
  isRectification?: boolean;
  notifyEmail: boolean;
  notifyWhatsapp: boolean;
}): Promise<{
  email_status?: string;
  whatsapp_status?: string;
  wa_me_url?: string | null;
  errors: string[];
}> {
  const summary: {
    email_status?: string;
    whatsapp_status?: string;
    wa_me_url?: string | null;
    errors: string[];
  } = { errors: [] };

  if (params.deliveryMode === 'internal' || (!params.notifyEmail && !params.notifyWhatsapp)) {
    return summary;
  }

  const client = db
    .prepare(`SELECT legal_name, trade_name, email, phone FROM clients WHERE id = ?`)
    .get(params.clientId) as
    | { legal_name: string; trade_name: string; email: string; phone: string }
    | undefined;
  if (!client) return summary;

  let attachment: { filename: string; content: Buffer; mimeType: string } | null = null;
  if (params.documentId) {
    const docRow = db
      .prepare(`SELECT name, mime_type, storage_name FROM documents WHERE id = ?`)
      .get(params.documentId) as { name: string; mime_type: string; storage_name: string | null } | undefined;
    if (docRow?.storage_name) {
      const buf = await readStorageBuffer(docRow.storage_name);
      if (buf) {
        attachment = {
          filename: docRow.name,
          content: buf,
          mimeType: docRow.mime_type || 'application/pdf',
        };
      }
    }
  }

  const clientName = client.trade_name || client.legal_name;
  const dueBr = params.dueDate ? params.dueDate.split('-').reverse().join('/') : '';
  const amountLine =
    params.taxAmountCents !== null && params.taxAmountCents !== undefined
      ? `Valor: R$ ${(params.taxAmountCents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
      : '';
  const actionLabel = params.isRectification ? 'Retificada' : 'Disponível';
  const subject =
    params.deliveryMode === 'client_tax'
      ? `Guia ${actionLabel}: ${params.title} (${params.competence}) — ${clientName}`
      : `Documento ${actionLabel}: ${params.title} (${params.competence}) — ${clientName}`;
  const body = [
    `Olá, ${clientName}!`,
    '',
    params.deliveryMode === 'client_tax'
      ? `Informamos que sua guia *${params.title}* referente à competência ${params.competence} já está disponível${attachment ? ' em anexo e também no Portal do Cliente' : ' no Portal do Cliente'}.`
      : `Informamos que o documento *${params.title}* referente à competência ${params.competence} já está disponível${attachment ? ' em anexo e no Cofre de Documentos' : ' no Cofre de Documentos'}.`,
    dueBr ? `Vencimento / Prazo: ${dueBr}` : '',
    amountLine,
    params.note ? `Observação: ${params.note}` : '',
  ]
    .filter((line) => line !== '')
    .join('\n');

  if (params.notifyEmail) {
    const email = String(client.email || '').trim();
    if (!email || !email.includes('@')) {
      summary.email_status = 'skipped_no_email';
      summary.errors.push('Cliente sem e-mail cadastrado.');
    } else {
      const res = await deliverNativeEmail({
        clientId: params.clientId,
        obligationId: params.obligationId,
        category: params.deliveryMode === 'client_tax' ? 'FISCAL' : 'GERAL',
        toEmail: email,
        subject,
        body,
        attachments: attachment
          ? [{ filename: attachment.filename, content: attachment.content, contentType: attachment.mimeType }]
          : undefined,
        sentBy: params.actorName,
      });
      summary.email_status = res.status;
      if (res.error_message) summary.errors.push(`E-mail: ${res.error_message}`);
    }
  }

  if (params.notifyWhatsapp) {
    const phone = String(client.phone || '').trim();
    if (!phone) {
      summary.whatsapp_status = 'skipped_no_phone';
      summary.errors.push('Cliente sem telefone/WhatsApp cadastrado.');
    } else {
      const res = await dispatchNativeWhatsApp({
        clientId: params.clientId,
        obligationId: params.obligationId,
        category: params.deliveryMode === 'client_tax' ? 'FISCAL' : 'GERAL',
        toPhone: phone,
        subject,
        body,
        attachment,
        sentBy: params.actorName,
      });
      summary.whatsapp_status = res.status;
      summary.wa_me_url = res.wa_me_url;
      if (res.error_message && res.status === 'failed') {
        summary.errors.push(`WhatsApp: ${res.error_message}`);
      }
    }
  }

  return summary;
}

officeRouter.post(
  '/obligations/:id/execute',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  singleSafeUpload('file'),
  async (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const obId = req.params.id;
    const row = db
      .prepare(`${OBLIGATION_QUERY} WHERE o.id = ?`)
      .get(obId) as Record<string, unknown> | undefined;

    if (!row) {
      sendProblem(res, 404, 'Não encontrado', 'Obrigação fiscal não localizada.');
      return;
    }

    if (
      !canAccessObligation(auth, {
        client_id: String(row.client_id),
        department_id: row.department_id ? String(row.department_id) : null,
      })
    ) {
      sendProblem(res, 403, 'Acesso negado', 'Sem permissão para executar esta obrigação.');
      return;
    }

    const deliveryMode = normalizeDeliveryMode(row.delivery_mode);
    const iso = new Date().toISOString();
    const todayIso = iso.slice(0, 10);
    const uploadedFile = req.file;
    const nextDueDate = req.body?.due_date ? String(req.body.due_date).slice(0, 10) : String(row.due_date);
    const completionNote =
      req.body?.completion_note !== undefined
        ? String(req.body.completion_note).trim() || null
        : row.completion_note
          ? String(row.completion_note)
          : null;
    const rawAmount = req.body?.tax_amount_cents;
    const taxAmountCents =
      rawAmount !== undefined && rawAmount !== null && String(rawAmount).trim() !== ''
        ? Math.max(0, Math.round(Number(rawAmount)))
        : row.tax_amount_cents !== null && row.tax_amount_cents !== undefined
          ? Number(row.tax_amount_cents)
          : null;
    const publishFlag = req.body?.publish_to_client !== 'false' && req.body?.publish_to_client !== false;
    const wasAlreadyPublished = Boolean(row.published_to_client_at);

    let docId: string | null = row.document_id ? String(row.document_id) : null;

    const tx = db.transaction(() => {
      if (uploadedFile) {
        const clientVisible = deliveryMode !== 'internal' && publishFlag;
        const docCategory = inferDocumentCategory(String(row.scope || 'FEDERAL'));
        const folderPath = row.vault_folder_name
          ? String(row.vault_folder_name)
          : deliveryMode === 'client_tax'
            ? `Fiscal / Guias ${row.code}`
            : deliveryMode === 'client_doc'
              ? `Documentos / ${row.code}`
              : `Interno / Recibos ${row.code}`;
        const folderId = ensureClientVaultFolder(
          String(row.client_id),
          folderPath,
          auth.user_id,
          auth.name,
          clientVisible,
          docCategory,
        );
        docId = newId();
        db.prepare(
          `INSERT INTO documents (
             id, client_id, parent_folder_id, name, mime_type, size, is_folder, client_visible,
             review_status, review_note, reviewed_by, reviewed_by_name, reviewed_at,
             category, competence, storage_name, uploaded_by, uploaded_by_name, modified_at
           ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'APPROVED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          docId,
          String(row.client_id),
          folderId,
          uploadedFile.originalname,
          uploadedFile.mimetype || 'application/octet-stream',
          uploadedFile.size || 0,
          clientVisible ? 1 : 0,
          completionNote,
          auth.user_id,
          auth.name,
          iso,
          docCategory,
          String(row.competence),
          uploadedFile.filename,
          auth.user_id,
          auth.name,
          iso,
        );
      }

      const publishedAt =
        deliveryMode !== 'internal' && publishFlag
          ? row.published_to_client_at
            ? String(row.published_to_client_at)
            : iso
          : row.published_to_client_at
            ? String(row.published_to_client_at)
            : null;
      const rectifiedAt =
        wasAlreadyPublished && (Boolean(uploadedFile) || req.body?.tax_amount_cents !== undefined || req.body?.due_date !== undefined)
          ? iso
          : row.rectified_at
            ? String(row.rectified_at)
            : null;

      db.prepare(
        `UPDATE client_obligations
         SET status = 'done', done_at = ?, done_by = ?, due_date = ?,
             document_id = ?, published_to_client_at = ?, tax_amount_cents = ?,
             completion_note = ?, rectified_at = ?
         WHERE id = ?`,
      ).run(
        iso,
        auth.name,
        nextDueDate,
        docId,
        publishedAt,
        taxAmountCents,
        completionNote,
        rectifiedAt,
        obId,
      );

      db.prepare(
        `UPDATE fiscal_tasks SET status = 'DONE', completed_at = ?, completed_by = ?
         WHERE obligation_id = ? AND status != 'DONE'`,
      ).run(iso, auth.name, obId);

      if (deliveryMode !== 'internal' && publishedAt) {
        const clientUsers = db
          .prepare(`SELECT user_id FROM client_users WHERE client_id = ?`)
          .all(String(row.client_id)) as { user_id: string }[];
        const label = wasAlreadyPublished ? 'Retificada' : 'Disponível';
        for (const cu of clientUsers) {
          createNotification({
            userId: cu.user_id,
            type: deliveryMode === 'client_tax' ? 'tax.published' : 'document.delivered',
            title:
              deliveryMode === 'client_tax'
                ? `Guia ${label}: ${row.code} (${row.competence})`
                : `Documento ${label}: ${row.name} (${row.competence})`,
            body: `Prazo ${nextDueDate.split('-').reverse().join('/')}${completionNote ? ` • ${completionNote}` : ''}`,
            entityType: 'obligation',
            entityId: obId,
          });
        }
      }
    });

    tx();

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: wasAlreadyPublished ? 'obligation.rectified' : 'obligation.executed',
      entityType: 'obligation',
      entityId: obId,
      after: {
        code: row.code,
        competence: row.competence,
        delivery_mode: deliveryMode,
        document_id: docId,
        tax_amount_cents: taxAmountCents,
      },
    });

    const updated = db
      .prepare(`${OBLIGATION_QUERY} WHERE o.id = ?`)
      .get(obId) as Record<string, unknown>;

    const notifyEmail = req.body?.notify_email === 'true' || req.body?.notify_email === true;
    const notifyWhatsapp = req.body?.notify_whatsapp === 'true' || req.body?.notify_whatsapp === true;
    const externalDelivery = await dispatchObligationExternalNotifications({
      actorName: auth.name,
      clientId: String(row.client_id),
      obligationId: obId,
      title: `${String(row.code)} — ${String(row.name)}`,
      competence: String(row.competence),
      dueDate: nextDueDate,
      taxAmountCents,
      deliveryMode,
      note: completionNote,
      documentId: docId,
      isRectification: wasAlreadyPublished,
      notifyEmail,
      notifyWhatsapp,
    });

    res.json({
      ...mapObligationRow(updated, todayIso),
      external_delivery: externalDelivery,
    });
  },
);

officeRouter.post(
  '/obligations/:id/client-payment',
  requireAuth,
  singleSafeUpload('file'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const obId = req.params.id;
    const row = db
      .prepare(`${OBLIGATION_QUERY} WHERE o.id = ?`)
      .get(obId) as Record<string, unknown> | undefined;

    if (!row) {
      sendProblem(res, 404, 'Não encontrado', 'Obrigação não localizada.');
      return;
    }

    if (auth.role === 'client_user') {
      if (auth.client_id !== String(row.client_id) || !isObligationVisibleToClient(row)) {
        sendProblem(res, 403, 'Acesso negado', 'Sem permissão para atualizar esta guia.');
        return;
      }
    } else if (
      !canAccessObligation(auth, {
        client_id: String(row.client_id),
        department_id: row.department_id ? String(row.department_id) : null,
      })
    ) {
      sendProblem(res, 403, 'Acesso negado', 'Sem permissão para atualizar esta guia.');
      return;
    }

    const paid = req.body?.paid !== 'false' && req.body?.paid !== false;
    const iso = new Date().toISOString();
    const todayIso = iso.slice(0, 10);
    const uploadedFile = req.file;
    let receiptDocId: string | null = row.payment_receipt_document_id
      ? String(row.payment_receipt_document_id)
      : null;

    const tx = db.transaction(() => {
      if (uploadedFile) {
        const folderId = ensureClientVaultFolder(
          String(row.client_id),
          'Fiscal / Comprovantes de Pagamento',
          auth.user_id,
          auth.name,
          true,
          'FISCAL',
        );
        receiptDocId = newId();
        db.prepare(
          `INSERT INTO documents (
             id, client_id, parent_folder_id, name, mime_type, size, is_folder, client_visible,
             review_status, category, competence, storage_name, uploaded_by, uploaded_by_name, modified_at
           ) VALUES (?, ?, ?, ?, ?, ?, 0, 1, 'APPROVED', 'FISCAL', ?, ?, ?, ?, ?)`,
        ).run(
          receiptDocId,
          String(row.client_id),
          folderId,
          uploadedFile.originalname,
          uploadedFile.mimetype || 'application/octet-stream',
          uploadedFile.size || 0,
          String(row.competence),
          uploadedFile.filename,
          auth.user_id,
          auth.name,
          iso,
        );
      }

      db.prepare(
        `UPDATE client_obligations
         SET client_paid_at = ?, payment_receipt_document_id = ?
         WHERE id = ?`,
      ).run(paid ? iso : null, receiptDocId, obId);
    });

    tx();

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: paid ? 'obligation.client_marked_paid' : 'obligation.client_unmarked_paid',
      entityType: 'obligation',
      entityId: obId,
      after: { code: row.code, competence: row.competence, paid, receipt_document_id: receiptDocId },
    });

    const updated = db
      .prepare(`${OBLIGATION_QUERY} WHERE o.id = ?`)
      .get(obId) as Record<string, unknown>;
    res.json(mapObligationRow(updated, todayIso));
  },
);

officeRouter.get('/obligations/export.ics', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const scope = getAccessibleClientsScope(auth);
  const rawComp = req.query.competence ? String(req.query.competence).trim() : '';
  const competenceFilter = /^\d{4}-\d{2}$/.test(rawComp) ? rawComp : '';
  const rows = db
    .prepare(
      `SELECT o.id, o.client_id, o.due_date, o.competence, o.status, o.published_to_client_at,
              COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
              t.code, t.name, t.scope, t.jurisdiction, t.department_id, t.delivery_mode
       FROM client_obligations o
       JOIN clients c ON c.id = o.client_id
       JOIN obligation_templates t ON t.id = o.template_id
       WHERE c.status = 'active'
       ORDER BY o.due_date ASC`,
    )
    .all() as Record<string, unknown>[];

  const filtered = rows
    .filter((r) => {
      if (auth.role === 'client_user' && !isObligationVisibleToClient(r)) return false;
      return (
        (!competenceFilter || String(r.competence) === competenceFilter) &&
        canAccessObligation(
          auth,
          {
            client_id: String(r.client_id || ''),
            department_id: r.department_id ? String(r.department_id) : null,
          },
          scope,
        )
      );
    })
    .map((r) => ({
      id: String(r.id),
      code: String(r.code),
      name: String(r.name),
      client_name: String(r.client_name),
      competence: String(r.competence),
      due_date: String(r.due_date),
      status: String(r.status),
      scope: String(r.scope || 'FEDERAL'),
    }));

  const cfg = db
    .prepare(`SELECT office_name FROM office_config WHERE id = 'default'`)
    .get() as { office_name: string } | undefined;

  const ics = buildFiscalCalendarIcs(filtered, cfg?.office_name || 'ContaCRM');
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="calendario-fiscal-contacrm.ics"');
  res.send(ics);
});

/* ---- PUBLIC TOKENIZED RFC 5545 ICAL SUBSCRIPTION FEED ---- */

function handlePublicCalendarFeed(req: any, res: any) {
  const rawToken = String(req.params.token || '').replace(/\.ics$/i, '');
  if (!rawToken) {
    sendProblem(res, 404, 'Feed não encontrado', 'Token iCal ausente.');
    return;
  }

  const officeMatch = db
    .prepare(`SELECT office_name FROM office_config WHERE id = 'default' AND ical_token = ?`)
    .get(rawToken) as { office_name: string } | undefined;

  const userMatch = !officeMatch
    ? (db
        .prepare(`SELECT id, name, role FROM users WHERE ical_token = ? AND status = 'active'`)
        .get(rawToken) as { id: string; name: string; role: string } | undefined)
    : undefined;

  if (!officeMatch && !userMatch) {
    sendProblem(res, 404, 'Feed inválido', 'Token de assinatura iCal inválido ou rotacionado.');
    return;
  }

  const allRows = db
    .prepare(
      `SELECT o.id, o.client_id, o.due_date, o.competence, o.status, o.published_to_client_at,
              COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
              t.code, t.name, t.scope, t.department_id, t.delivery_mode
       FROM client_obligations o
       JOIN clients c ON c.id = o.client_id
       JOIN obligation_templates t ON t.id = o.template_id
       WHERE c.status = 'active'
       ORDER BY o.due_date ASC`,
    )
    .all() as Record<string, unknown>[];

  let rows = allRows;
  if (userMatch) {
    const userCtx = getAuthContextByUserId(userMatch.id);
    if (userCtx && !hasUnrestrictedAccess(userCtx)) {
      const userScope = getAccessibleClientsScope(userCtx);
      rows = allRows.filter((r) => {
        if (userCtx.role === 'client_user' && !isObligationVisibleToClient(r)) return false;
        return canAccessObligation(
          userCtx,
          {
            client_id: String(r.client_id || ''),
            department_id: r.department_id ? String(r.department_id) : null,
          },
          userScope,
        );
      });
    }
  }

  const cfg = db
    .prepare(`SELECT office_name FROM office_config WHERE id = 'default'`)
    .get() as { office_name: string } | undefined;

  const ics = buildFiscalCalendarIcs(
    rows.map((r) => ({
      id: String(r.id),
      code: String(r.code),
      name: String(r.name),
      client_name: String(r.client_name),
      competence: String(r.competence),
      due_date: String(r.due_date),
      status: String(r.status),
      scope: String(r.scope || 'FEDERAL'),
    })),
    cfg?.office_name || 'ContaCRM',
  );

  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.send(ics);
}

officeRouter.get('/public/calendars/:token.ics', handlePublicCalendarFeed);
officeRouter.get('/public/calendar/:token.ics', handlePublicCalendarFeed);

/* ---- OBLIGATION REMINDERS ---- */

function mapReminderRow(r: Record<string, unknown>): ObligationReminder {
  return {
    id: String(r.id),
    obligation_id: String(r.obligation_id),
    obligation_code: String(r.obligation_code || ''),
    obligation_name: String(r.obligation_name || ''),
    competence: String(r.competence || ''),
    due_date: String(r.due_date || ''),
    client_id: String(r.client_id),
    client_name: String(r.client_name || ''),
    channel: (r.channel as ReminderChannel) || 'email',
    recipient: String(r.recipient),
    message: String(r.message),
    trigger_days_before: Number(r.trigger_days_before ?? 5),
    status: r.status === 'failed' ? 'failed' : 'sent',
    delivery_provider:
      r.delivery_provider === 'smtp'
        ? 'smtp'
        : r.delivery_provider === 'whatsapp_gateway'
          ? 'whatsapp_gateway'
          : 'outbox',
    external_message_id: r.external_message_id ? String(r.external_message_id) : null,
    sent_at: String(r.sent_at),
    sent_by: String(r.sent_by),
  };
}

const REMINDER_QUERY = `
  SELECT r.*,
         t.code as obligation_code,
         t.name as obligation_name,
         t.department_id as department_id,
         o.competence,
         o.due_date,
         COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name
  FROM obligation_reminders r
  JOIN client_obligations o ON o.id = r.obligation_id
  JOIN obligation_templates t ON t.id = o.template_id
  JOIN clients c ON c.id = r.client_id
`;

officeRouter.get('/obligation-reminders', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const scope = getAccessibleClientsScope(auth);
  const clientIdFilter = req.query.client_id ? String(req.query.client_id) : '';

  const rows = db
    .prepare(`${REMINDER_QUERY} ORDER BY r.sent_at DESC LIMIT 100`)
    .all() as Record<string, unknown>[];

  const data = rows
    .filter(
      (r) =>
        canAccessObligation(
          auth,
          {
            client_id: String(r.client_id),
            department_id: r.department_id ? String(r.department_id) : null,
          },
          scope,
        ) || (auth.role === 'employee' && String(r.sent_by || '') === auth.name),
    )
    .filter((r) => (!clientIdFilter ? true : String(r.client_id) === clientIdFilter))
    .map(mapReminderRow);

  res.json({ data });
});

async function handleSendObligationReminder(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const obligationId = String(req.params.id || req.body?.obligation_id || '');
  const channel: ReminderChannel = req.body?.channel === 'whatsapp' ? 'whatsapp' : 'email';

  const todayIso = new Date().toISOString().slice(0, 10);
  const obRow = db
    .prepare(`${OBLIGATION_QUERY} WHERE o.id = ?`)
    .get(obligationId) as Record<string, unknown> | undefined;

  if (!obRow) {
    sendProblem(res, 404, 'Não encontrado', 'Obrigação fiscal não localizada.');
    return;
  }

  if (
    !canAccessObligation(auth, {
      client_id: String(obRow.client_id),
      department_id: obRow.department_id ? String(obRow.department_id) : null,
    })
  ) {
    sendProblem(res, 403, 'Acesso negado', 'Sem permissão para enviar lembretes desta obrigação.');
    return;
  }

  const ob = mapObligationRow(obRow, todayIso);
  const clientName = ob.client_name || 'Cliente';
  const recipient =
    channel === 'whatsapp'
      ? ob.client_phone || '(41) 99999-0000'
      : ob.client_email || 'cliente@empresa.com.br';

  const customMessage = req.body?.message ? String(req.body.message).trim() : '';
  const message =
    customMessage ||
    buildReminderMessage({
      channel,
      clientName,
      obligationCode: ob.code,
      obligationName: ob.name,
      competence: ob.competence,
      dueDateIso: ob.due_date,
      daysRemaining: ob.days_until_due ?? 0,
    });

  let deliveryProvider: 'smtp' | 'outbox' | 'whatsapp_gateway' =
    channel === 'whatsapp' ? 'whatsapp_gateway' : 'outbox';
  let externalMessageId: string | null = null;

  if (channel === 'email') {
    const emailRes = await deliverNativeEmail({
      clientId: ob.client_id,
      obligationId: ob.id,
      toEmail: recipient,
      subject: `Aviso Fiscal: ${ob.code} (${ob.competence}) — ${clientName}`,
      body: message,
      sentBy: auth.name,
    });
    deliveryProvider = emailRes.provider;
    externalMessageId = emailRes.message_id;
  }

  const remId = newId();
  const iso = new Date().toISOString();

  db.prepare(
    `INSERT INTO obligation_reminders (
      id, obligation_id, client_id, channel, recipient, message,
      trigger_days_before, status, delivery_provider, external_message_id, sent_at, sent_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?)`,
  ).run(
    remId,
    ob.id,
    ob.client_id,
    channel,
    recipient,
    message,
    ob.reminder_days_before ?? 5,
    deliveryProvider,
    externalMessageId,
    iso,
    auth.name,
  );

  const clientUsers = db
    .prepare(`SELECT user_id FROM client_users WHERE client_id = ?`)
    .all(ob.client_id) as { user_id: string }[];
  for (const cu of clientUsers) {
    createNotification({
      userId: cu.user_id,
      type: 'fiscal_reminder',
      title: `Lembrete Fiscal (${ob.code} ${ob.competence})`,
      body: message,
      entityType: 'obligation',
      entityId: ob.id,
    });
  }

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'obligation.reminder_sent',
    entityType: 'obligation',
    entityId: ob.id,
    after: { channel, recipient, delivery_provider: deliveryProvider },
  });

  const created = db
    .prepare(`${REMINDER_QUERY} WHERE r.id = ?`)
    .get(remId) as Record<string, unknown>;

  res.status(201).json(mapReminderRow(created));
}

officeRouter.post(
  '/obligations/:id/reminders',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleSendObligationReminder,
);

officeRouter.post(
  '/obligation-reminders',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleSendObligationReminder,
);

/* ---- FISCAL TASKS ---- */

function mapFiscalTaskRow(r: Record<string, unknown>): FiscalTask {
  return {
    id: String(r.id),
    obligation_id: r.obligation_id ? String(r.obligation_id) : null,
    obligation_code: r.obligation_code ? String(r.obligation_code) : null,
    competence: r.competence ? String(r.competence) : null,
    client_id: String(r.client_id),
    client_name: String(r.client_name || ''),
    department_id: String(r.department_id),
    department_name: String(r.department_name || ''),
    assignee_id: r.assignee_id ? String(r.assignee_id) : null,
    assignee_name: r.assignee_name ? String(r.assignee_name) : null,
    title: String(r.title),
    description: String(r.description || ''),
    due_date: String(r.due_date),
    status: (r.status as FiscalTaskStatus) || 'TODO',
    priority: (r.priority as FiscalTaskPriority) || 'NORMAL',
    auto_generated: Boolean(r.auto_generated),
    routing_reason: String(r.routing_reason || 'manual'),
    created_at: String(r.created_at),
    completed_at: r.completed_at ? String(r.completed_at) : null,
    completed_by: r.completed_by ? String(r.completed_by) : null,
  };
}

const FISCAL_TASK_QUERY = `
  SELECT ft.*,
         COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
         d.name as department_name,
         e.name as assignee_name,
         t.code as obligation_code,
         o.competence
  FROM fiscal_tasks ft
  JOIN clients c ON c.id = ft.client_id
  JOIN departments d ON d.id = ft.department_id
  LEFT JOIN employees e ON e.id = ft.assignee_id
  LEFT JOIN client_obligations o ON o.id = ft.obligation_id
  LEFT JOIN obligation_templates t ON t.id = o.template_id
`;

officeRouter.get('/fiscal-tasks', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (auth.role === 'client_user') {
    res.json({ data: [] });
    return;
  }
  const scope = getAccessibleClientsScope(auth);

  const rows = db
    .prepare(
      `${FISCAL_TASK_QUERY}
       ORDER BY CASE ft.status WHEN 'TODO' THEN 0 WHEN 'IN_PROGRESS' THEN 1 ELSE 2 END, ft.due_date ASC`,
    )
    .all() as Record<string, unknown>[];

  const data = rows
    .filter((r) =>
      canAccessFiscalTask(
        auth,
        {
          client_id: r.client_id ? String(r.client_id) : null,
          department_id: r.department_id ? String(r.department_id) : null,
          assignee_id: r.assignee_id ? String(r.assignee_id) : null,
        },
        scope,
      ),
    )
    .map(mapFiscalTaskRow);

  res.json({ data });
});

officeRouter.post(
  '/fiscal-tasks',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const clientId = String(req.body?.client_id || '');
    const departmentId = String(req.body?.department_id || '');
    const assigneeId = req.body?.assignee_id
      ? String(req.body.assignee_id)
      : !hasUnrestrictedAccess(auth)
        ? auth.employee_id
        : null;
    const obligationId = req.body?.obligation_id ? String(req.body.obligation_id) : null;
    const title = String(req.body?.title || '').trim();
    const description = String(req.body?.description || '').trim();
    const dueDate = String(req.body?.due_date || new Date().toISOString().slice(0, 10));
    const priority: FiscalTaskPriority =
      req.body?.priority === 'URGENT' || req.body?.priority === 'HIGH' ? req.body.priority : 'NORMAL';

    if (!clientId || !departmentId || !title) {
      sendProblem(res, 422, 'Dados incompletos', 'Informe cliente, departamento e título da tarefa.');
      return;
    }

    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Você não possui permissão para criar tarefas para este cliente.');
      return;
    }

    const id = newId();
    const iso = new Date().toISOString();

    db.prepare(
      `INSERT INTO fiscal_tasks (
        id, obligation_id, client_id, department_id, assignee_id, title, description,
        due_date, status, priority, auto_generated, routing_reason, created_at, completed_at, completed_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'TODO', ?, 0, 'manual', ?, NULL, NULL)`,
    ).run(id, obligationId, clientId, departmentId, assigneeId, title, description, dueDate, priority, iso);

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'fiscal_task.created',
      entityType: 'fiscal_task',
      entityId: id,
      after: { title, client_id: clientId, assignee_id: assigneeId, due_date: dueDate },
    });

    const row = db
      .prepare(`${FISCAL_TASK_QUERY} WHERE ft.id = ?`)
      .get(id) as Record<string, unknown>;

    res.status(201).json(mapFiscalTaskRow(row));
  },
);

officeRouter.patch(
  '/fiscal-tasks/:id',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const taskId = req.params.id;
    const current = db.prepare(`SELECT * FROM fiscal_tasks WHERE id = ?`).get(taskId) as
      | Record<string, unknown>
      | undefined;

    if (!current) {
      sendProblem(res, 404, 'Não encontrado', 'Tarefa fiscal não localizada.');
      return;
    }

    if (
      !canAccessFiscalTask(auth, {
        client_id: current.client_id ? String(current.client_id) : null,
        department_id: current.department_id ? String(current.department_id) : null,
        assignee_id: current.assignee_id ? String(current.assignee_id) : null,
      })
    ) {
      sendProblem(res, 403, 'Acesso negado', 'Sem permissão para alterar esta tarefa fiscal.');
      return;
    }

    const status: FiscalTaskStatus =
      req.body?.status === 'DONE' || req.body?.status === 'IN_PROGRESS' || req.body?.status === 'TODO'
        ? req.body.status
        : (current.status as FiscalTaskStatus);
    const assigneeId =
      req.body?.assignee_id !== undefined
        ? req.body.assignee_id
          ? String(req.body.assignee_id)
          : null
        : current.assignee_id
          ? String(current.assignee_id)
          : null;
    const priority: FiscalTaskPriority =
      req.body?.priority === 'URGENT' || req.body?.priority === 'HIGH' || req.body?.priority === 'NORMAL'
        ? req.body.priority
        : (current.priority as FiscalTaskPriority);
    const iso = new Date().toISOString();

    const completedAt = status === 'DONE' ? iso : null;
    const completedBy = status === 'DONE' ? auth.name : null;

    db.prepare(
      `UPDATE fiscal_tasks
       SET status = ?, assignee_id = ?, priority = ?, completed_at = ?, completed_by = ?
       WHERE id = ?`,
    ).run(status, assigneeId, priority, completedAt, completedBy, taskId);

    if (status === 'DONE' && current.obligation_id) {
      db.prepare(
        `UPDATE client_obligations SET status = 'done', done_at = ?, done_by = ? WHERE id = ? AND status != 'done'`,
      ).run(iso, auth.name, current.obligation_id);
    }

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'fiscal_task.updated',
      entityType: 'fiscal_task',
      entityId: taskId,
      before: { status: current.status, assignee_id: current.assignee_id },
      after: { status, assignee_id: assigneeId, priority },
    });

    const row = db
      .prepare(`${FISCAL_TASK_QUERY} WHERE ft.id = ?`)
      .get(taskId) as Record<string, unknown>;

    res.json(mapFiscalTaskRow(row));
  },
);

officeRouter.delete(
  '/fiscal-tasks/:id',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const taskId = req.params.id;
    const current = db.prepare(`SELECT * FROM fiscal_tasks WHERE id = ?`).get(taskId) as
      | Record<string, unknown>
      | undefined;

    if (!current) {
      sendProblem(res, 404, 'Não encontrado', 'Tarefa fiscal não localizada.');
      return;
    }

    if (
      !canAccessFiscalTask(auth, {
        client_id: current.client_id ? String(current.client_id) : null,
        department_id: current.department_id ? String(current.department_id) : null,
        assignee_id: current.assignee_id ? String(current.assignee_id) : null,
      })
    ) {
      sendProblem(res, 403, 'Acesso negado', 'Sem permissão para excluir esta tarefa fiscal.');
      return;
    }

    db.prepare(`DELETE FROM fiscal_tasks WHERE id = ?`).run(taskId);

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'fiscal_task.deleted',
      entityType: 'fiscal_task',
      entityId: taskId,
      before: { title: current.title },
    });

    res.status(204).end();
  },
);

officeRouter.get('/fiscal-tasks/export.ics', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (auth.role === 'client_user') {
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.send(buildTasksIcs([], 'ContaCRM'));
    return;
  }
  const scope = getAccessibleClientsScope(auth);
  const rows = (
    db
      .prepare(
        `${FISCAL_TASK_QUERY}
         ORDER BY ft.due_date ASC`,
      )
      .all() as Record<string, unknown>[]
  ).filter((r) =>
    canAccessFiscalTask(
      auth,
      {
        client_id: r.client_id ? String(r.client_id) : null,
        department_id: r.department_id ? String(r.department_id) : null,
        assignee_id: r.assignee_id ? String(r.assignee_id) : null,
      },
      scope,
    ),
  );

  const cfg = db
    .prepare(`SELECT office_name FROM office_config WHERE id = 'default'`)
    .get() as { office_name: string } | undefined;

  const ics = buildTasksIcs(
    rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      description: String(r.description || ''),
      client_name: String(r.client_name || ''),
      assignee_name: r.assignee_name ? String(r.assignee_name) : null,
      due_date: String(r.due_date),
      status: String(r.status),
      priority: String(r.priority),
    })),
    cfg?.office_name || 'ContaCRM',
  );

  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="tarefas-fiscais-contacrm.ics"');
  res.send(ics);
});

officeRouter.get('/fiscal-tasks/export.csv', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (auth.role === 'client_user') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.send(buildTasksCsv([]));
    return;
  }
  const scope = getAccessibleClientsScope(auth);
  const rows = (
    db
      .prepare(
        `${FISCAL_TASK_QUERY}
         ORDER BY ft.due_date ASC`,
      )
      .all() as Record<string, unknown>[]
  ).filter((r) =>
    canAccessFiscalTask(
      auth,
      {
        client_id: r.client_id ? String(r.client_id) : null,
        department_id: r.department_id ? String(r.department_id) : null,
        assignee_id: r.assignee_id ? String(r.assignee_id) : null,
      },
      scope,
    ),
  );

  const csv = buildTasksCsv(
    rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      description: String(r.description || ''),
      client_name: String(r.client_name || ''),
      assignee_name: r.assignee_name ? String(r.assignee_name) : null,
      due_date: String(r.due_date),
      status: String(r.status),
      priority: String(r.priority),
    })),
  );

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="tarefas-fiscais-contacrm.csv"');
  res.send(csv);
});

/* ---- NOTIFICATIONS & WEB WORKER PUSH ---- */

function mapNotificationRow(r: Record<string, unknown>, fallbackUserId: string): NotificationItem {
  return {
    id: String(r.id),
    user_id: String(r.user_id || fallbackUserId),
    type: String(r.type),
    title: String(r.title),
    body: String(r.body),
    entity_type: String(r.entity_type || ''),
    entity_id: String(r.entity_id || ''),
    read_at: r.read_at ? String(r.read_at) : null,
    archived_at: r.archived_at ? String(r.archived_at) : null,
    created_at: String(r.created_at),
  };
}

function readUserPushPreferences(userId: string): PushPreferences {
  const row = db
    .prepare(
      `SELECT push_enabled, notify_new_requests, notify_messages, notify_deadlines,
              notify_documents, notify_team, in_app_toast_enabled,
              quiet_hours_enabled, quiet_hours_start, quiet_hours_end,
              background_only, poll_interval_sec
       FROM notification_preferences
       WHERE user_id = ?`,
    )
    .get(userId) as Record<string, unknown> | undefined;

  return normalizePushPreferences(row);
}

officeRouter.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const sinceParam = typeof req.query.since === 'string' ? req.query.since.trim() : '';
  const unreadOnly = req.query.unread_only === '1' || req.query.unread_only === 'true';
  const includeArchived =
    req.query.include_archived === '1' || req.query.include_archived === 'true';
  const statusParam = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
  const categoryParam = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
  const searchParam = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const onlyCritical = req.query.critical === '1' || req.query.critical === 'true';

  const allUserRows = db
    .prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 250`)
    .all(auth.user_id) as Record<string, unknown>[];
  const allItems = allUserRows.map((r) => mapNotificationRow(r, auth.user_id));
  const summary = summarizeNotifications(allItems);

  const conditions: string[] = ['user_id = ?'];
  const params: unknown[] = [auth.user_id];

  if (!includeArchived && statusParam !== 'ARCHIVED') {
    conditions.push('archived_at IS NULL');
  }
  if (unreadOnly || statusParam === 'UNREAD') {
    conditions.push('read_at IS NULL');
  } else if (statusParam === 'READ') {
    conditions.push('read_at IS NOT NULL');
  } else if (statusParam === 'ARCHIVED') {
    conditions.push('archived_at IS NOT NULL');
  }
  if (sinceParam) {
    const parsedTime = Date.parse(sinceParam);
    if (!Number.isNaN(parsedTime)) {
      conditions.push('created_at > ?');
      params.push(sinceParam);
    }
  }

  const limitRaw = Number(req.query.limit || (includeArchived ? 200 : 50));
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(250, Math.round(limitRaw))) : 50;

  const rows = db
    .prepare(
      `SELECT * FROM notifications WHERE ${conditions.join(' AND ')} ORDER BY created_at DESC LIMIT ?`,
    )
    .all(...params, limit) as Record<string, unknown>[];

  let data: NotificationItem[] = rows.map((r) => mapNotificationRow(r, auth.user_id));

  if ((categoryParam && categoryParam !== 'all') || searchParam || onlyCritical) {
    data = filterNotifications(data, {
      status:
        statusParam === 'UNREAD' || statusParam === 'READ' || statusParam === 'ARCHIVED'
          ? statusParam
          : includeArchived
            ? undefined
            : 'ALL',
      category:
        categoryParam && categoryParam !== 'all'
          ? (categoryParam as 'deadline' | 'request' | 'message' | 'document' | 'team' | 'system')
          : 'ALL',
      search: searchParam,
      onlyCritical,
    });
  }

  res.json({
    data,
    unread_count: summary.unread,
    summary,
  });
});

officeRouter.post('/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const iso = new Date().toISOString();
  const info = db
    .prepare(`UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ?`)
    .run(iso, req.params.id, auth.user_id);
  if (info.changes === 0) {
    sendProblem(res, 404, 'Notificação não encontrada', 'Registro inexistente ou sem permissão.');
    return;
  }
  res.json({ id: req.params.id, read_at: iso });
});

officeRouter.post('/notifications/:id/unread', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const info = db
    .prepare(`UPDATE notifications SET read_at = NULL WHERE id = ? AND user_id = ?`)
    .run(req.params.id, auth.user_id);
  if (info.changes === 0) {
    sendProblem(res, 404, 'Notificação não encontrada', 'Registro inexistente ou sem permissão.');
    return;
  }
  res.json({ id: req.params.id, read_at: null });
});

officeRouter.post('/notifications/:id/archive', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const iso = new Date().toISOString();
  const info = db
    .prepare(
      `UPDATE notifications
       SET archived_at = ?, read_at = COALESCE(read_at, ?)
       WHERE id = ? AND user_id = ?`,
    )
    .run(iso, iso, req.params.id, auth.user_id);
  if (info.changes === 0) {
    sendProblem(res, 404, 'Notificação não encontrada', 'Registro inexistente ou sem permissão.');
    return;
  }
  res.json({ id: req.params.id, archived_at: iso });
});

officeRouter.post('/notifications/:id/unarchive', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const info = db
    .prepare(`UPDATE notifications SET archived_at = NULL WHERE id = ? AND user_id = ?`)
    .run(req.params.id, auth.user_id);
  if (info.changes === 0) {
    sendProblem(res, 404, 'Notificação não encontrada', 'Registro inexistente ou sem permissão.');
    return;
  }
  res.json({ id: req.params.id, archived_at: null });
});

officeRouter.delete('/notifications/:id', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const info = db
    .prepare(`DELETE FROM notifications WHERE id = ? AND user_id = ?`)
    .run(req.params.id, auth.user_id);
  if (info.changes === 0) {
    sendProblem(res, 404, 'Notificação não encontrada', 'Registro inexistente ou sem permissão.');
    return;
  }
  res.status(204).end();
});

officeRouter.post('/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const iso = new Date().toISOString();
  const info = db
    .prepare(
      `UPDATE notifications
       SET read_at = ?
       WHERE user_id = ? AND read_at IS NULL AND archived_at IS NULL`,
    )
    .run(iso, auth.user_id);
  res.json({ read_at: iso, affected_count: info.changes });
});

officeRouter.post('/notifications/clear-read', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const iso = new Date().toISOString();
  const info = db
    .prepare(
      `UPDATE notifications
       SET archived_at = ?
       WHERE user_id = ? AND read_at IS NOT NULL AND archived_at IS NULL`,
    )
    .run(iso, auth.user_id);
  res.json({ archived_at: iso, affected_count: info.changes });
});

officeRouter.post('/notifications/bulk', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const validation = validateBulkNotificationRequest(req.body?.ids, req.body?.action);
  if (!validation.ok) {
    sendProblem(res, 422, 'Requisição em lote inválida', validation.error);
    return;
  }

  const { ids, action } = validation;
  const placeholders = ids.map(() => '?').join(', ');
  const iso = new Date().toISOString();
  let info: { changes: number };

  if (action === 'read') {
    info = db
      .prepare(
        `UPDATE notifications SET read_at = ? WHERE user_id = ? AND id IN (${placeholders}) AND read_at IS NULL`,
      )
      .run(iso, auth.user_id, ...ids);
  } else if (action === 'unread') {
    info = db
      .prepare(
        `UPDATE notifications SET read_at = NULL WHERE user_id = ? AND id IN (${placeholders}) AND read_at IS NOT NULL`,
      )
      .run(auth.user_id, ...ids);
  } else if (action === 'archive') {
    info = db
      .prepare(
        `UPDATE notifications SET archived_at = ?, read_at = COALESCE(read_at, ?)
         WHERE user_id = ? AND id IN (${placeholders}) AND archived_at IS NULL`,
      )
      .run(iso, iso, auth.user_id, ...ids);
  } else if (action === 'unarchive') {
    info = db
      .prepare(
        `UPDATE notifications SET archived_at = NULL
         WHERE user_id = ? AND id IN (${placeholders}) AND archived_at IS NOT NULL`,
      )
      .run(auth.user_id, ...ids);
  } else {
    info = db
      .prepare(`DELETE FROM notifications WHERE user_id = ? AND id IN (${placeholders})`)
      .run(auth.user_id, ...ids);
  }

  const unreadRow = db
    .prepare(
      `SELECT COUNT(*) as total FROM notifications WHERE user_id = ? AND read_at IS NULL AND archived_at IS NULL`,
    )
    .get(auth.user_id) as { total: number };

  res.json({
    action,
    requested_count: ids.length,
    affected_count: info.changes,
    unread_count: Number(unreadRow?.total || 0),
  });
});

officeRouter.get('/push/config', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const preferences = readUserPushPreferences(auth.user_id);
  const subs = db
    .prepare(
      `SELECT id, endpoint, user_agent, created_at, updated_at
       FROM push_subscriptions
       WHERE user_id = ?
       ORDER BY updated_at DESC`,
    )
    .all(auth.user_id) as Record<string, unknown>[];

  res.json({
    vapid_public_key: getServerVapidPublicKey(),
    preferences,
    subscriptions_count: subs.length,
    subscriptions: subs.map((s) => ({
      id: String(s.id),
      endpoint: String(s.endpoint),
      user_agent: String(s.user_agent || ''),
      created_at: String(s.created_at),
      updated_at: String(s.updated_at),
    })),
  });
});

officeRouter.put('/push/preferences', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const current = readUserPushPreferences(auth.user_id);
  const next = normalizePushPreferences({
    ...current,
    ...(req.body && typeof req.body === 'object' ? req.body : {}),
  });
  const iso = new Date().toISOString();

  db.prepare(
    `INSERT INTO notification_preferences (
       user_id, push_enabled, notify_new_requests, notify_messages,
       notify_deadlines, notify_documents, notify_team, in_app_toast_enabled,
       quiet_hours_enabled, quiet_hours_start, quiet_hours_end,
       background_only, poll_interval_sec, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       push_enabled = excluded.push_enabled,
       notify_new_requests = excluded.notify_new_requests,
       notify_messages = excluded.notify_messages,
       notify_deadlines = excluded.notify_deadlines,
       notify_documents = excluded.notify_documents,
       notify_team = excluded.notify_team,
       in_app_toast_enabled = excluded.in_app_toast_enabled,
       quiet_hours_enabled = excluded.quiet_hours_enabled,
       quiet_hours_start = excluded.quiet_hours_start,
       quiet_hours_end = excluded.quiet_hours_end,
       background_only = excluded.background_only,
       poll_interval_sec = excluded.poll_interval_sec,
       updated_at = excluded.updated_at`,
  ).run(
    auth.user_id,
    next.push_enabled ? 1 : 0,
    next.notify_new_requests ? 1 : 0,
    next.notify_messages ? 1 : 0,
    next.notify_deadlines ? 1 : 0,
    next.notify_documents ? 1 : 0,
    next.notify_team ? 1 : 0,
    next.in_app_toast_enabled ? 1 : 0,
    next.quiet_hours_enabled ? 1 : 0,
    next.quiet_hours_start,
    next.quiet_hours_end,
    next.background_only ? 1 : 0,
    next.poll_interval_sec,
    iso,
  );

  res.json({ preferences: next, updated_at: iso });
});

officeRouter.post('/push/subscriptions', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const endpoint = String(req.body?.endpoint || '').trim();
  const p256dh = String(req.body?.keys?.p256dh || req.body?.p256dh || '').trim();
  const authKey = String(req.body?.keys?.auth || req.body?.auth || '').trim();

  if (!isValidPushEndpointUrl(endpoint)) {
    sendProblem(
      res,
      422,
      'Endpoint push inválido',
      'O endpoint de inscrição Web Push deve ser uma URL HTTPS pública válida.',
    );
    return;
  }

  if (!p256dh || p256dh.length > 512 || !authKey || authKey.length > 256) {
    sendProblem(
      res,
      422,
      'Chaves de criptografia inválidas',
      'Informe as chaves públicas p256dh e auth válidas da inscrição do navegador.',
    );
    return;
  }

  const iso = new Date().toISOString();
  const ua = String(req.header('user-agent') || 'ContaCRM-Web').slice(0, 240);
  const id = newId();

  db.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, endpoint) DO UPDATE SET
       p256dh = excluded.p256dh,
       auth = excluded.auth,
       user_agent = excluded.user_agent,
       updated_at = excluded.updated_at`,
  ).run(id, auth.user_id, endpoint, p256dh, authKey, ua, iso, iso);

  const countRow = db
    .prepare(`SELECT COUNT(*) as total FROM push_subscriptions WHERE user_id = ?`)
    .get(auth.user_id) as { total: number };

  res.status(201).json({
    ok: true,
    endpoint,
    subscriptions_count: Number(countRow?.total || 1),
    updated_at: iso,
  });
});

officeRouter.delete('/push/subscriptions', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const endpoint = String(req.body?.endpoint || req.query.endpoint || '').trim();
  if (endpoint) {
    db.prepare(`DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?`).run(
      auth.user_id,
      endpoint,
    );
  } else {
    db.prepare(`DELETE FROM push_subscriptions WHERE user_id = ?`).run(auth.user_id);
  }
  const countRow = db
    .prepare(`SELECT COUNT(*) as total FROM push_subscriptions WHERE user_id = ?`)
    .get(auth.user_id) as { total: number };
  res.json({ ok: true, subscriptions_count: Number(countRow?.total || 0) });
});

officeRouter.post('/push/test', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const latestReq = db
    .prepare(
      `SELECT r.id, r.protocol, r.client_id, r.department_id, r.assignee_id, r.created_by,
              COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
              rt.name as request_type_name
       FROM requests r
       JOIN clients c ON c.id = r.client_id
       JOIN request_types rt ON rt.id = r.request_type_id
       ORDER BY r.created_at DESC
       LIMIT 20`,
    )
    .all() as {
    id: string;
    protocol: string;
    client_id: string;
    department_id: string;
    assignee_id: string | null;
    created_by: string;
    client_name: string;
    request_type_name: string;
  }[];

  const accessible = latestReq.find((r) => canAccessRequest(auth, r));
  const title = accessible
    ? `Teste Push — Solicitação #${accessible.protocol}`
    : 'Teste de Notificação Push — ContaCRM';
  const body = accessible
    ? `${accessible.request_type_name} (${accessible.client_name}) pronta para atendimento em segundo plano.`
    : 'Seu navegador está configurado para receber avisos de novas solicitações via Web Worker.';

  createNotification({
    userId: auth.user_id,
    type: 'push_test',
    title,
    body,
    entityType: accessible ? 'request' : 'notification',
    entityId: accessible ? accessible.id : '',
  });

  const created = db
    .prepare(
      `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`,
    )
    .get(auth.user_id) as Record<string, unknown>;

  res.status(201).json({
    ok: true,
    notification: {
      id: String(created.id),
      user_id: String(created.user_id),
      type: String(created.type),
      title: String(created.title),
      body: String(created.body),
      entity_type: String(created.entity_type || ''),
      entity_id: String(created.entity_id || ''),
      read_at: created.read_at ? String(created.read_at) : null,
      created_at: String(created.created_at),
    },
  });
});

/* ---- AUDIT LOGS (mounted via ./office/audit.ts) ---- */

/* ---- DASHBOARDS ---- */

officeRouter.get('/dashboard', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (auth.role === 'client_user') {
    sendProblem(res, 403, 'Acesso restrito', 'Painel operacional restrito à equipe interna.');
    return;
  }

  const unrestricted = hasUnrestrictedAccess(auth);
  const scope = getAccessibleClientsScope(auth);
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);

  const activeDeptRows = db
    .prepare(`SELECT id as department_id, name FROM departments WHERE active = 1 ORDER BY name ASC`)
    .all() as { department_id: string; name: string }[];

  const rawDeptParam = req.query.department_id ? String(req.query.department_id).trim() : '';
  const requestedDept =
    rawDeptParam && rawDeptParam !== 'ALL'
      ? activeDeptRows.find((d) => d.department_id === rawDeptParam) ?? null
      : null;
  // Scoped employees may never widen their view to another department via query param
  const filterDept = unrestricted
    ? requestedDept
    : requestedDept && auth.department_id && requestedDept.department_id === auth.department_id
      ? requestedDept
      : null;
  const filterDeptId = filterDept?.department_id ?? null;

  const deptClientIds = filterDeptId
    ? new Set(
        (
          db
            .prepare(
              `SELECT DISTINCT client_id FROM client_assignments WHERE department_id = ? AND ends_at IS NULL`,
            )
            .all(filterDeptId) as { client_id: string }[]
        ).map((r) => r.client_id),
      )
    : null;

  const clientRows = db
    .prepare(`SELECT id, tax_regime FROM clients WHERE status = 'active'`)
    .all() as { id: string; tax_regime: string }[];
  const baseClients = unrestricted
    ? clientRows
    : clientRows.filter((c) => scope.allIds.has(c.id));
  const scopedClients = deptClientIds
    ? baseClients.filter((c) => deptClientIds.has(c.id))
    : baseClients;

  const activeClients = scopedClients.length;
  const clientsByRegime: Record<string, number> = {};
  for (const c of scopedClients) {
    clientsByRegime[c.tax_regime] = (clientsByRegime[c.tax_regime] || 0) + 1;
  }

  const allReqRows = db
    .prepare(
      `SELECT r.*,
              COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
              rt.name as request_type_name,
              rt.sla_days as sla_days,
              d.name as department_name,
              e.name as assignee_name
       FROM requests r
       JOIN clients c ON c.id = r.client_id
       JOIN request_types rt ON rt.id = r.request_type_id
       JOIN departments d ON d.id = r.department_id
       LEFT JOIN employees e ON e.id = r.assignee_id
       ORDER BY r.created_at DESC`,
    )
    .all() as Record<string, unknown>[];

  const baseReqRows = unrestricted
    ? allReqRows
    : allReqRows.filter((r) =>
        canAccessRequest(
          auth,
          {
            client_id: String(r.client_id),
            department_id: String(r.department_id),
            assignee_id: r.assignee_id ? String(r.assignee_id) : null,
            created_by: r.created_by ? String(r.created_by) : null,
          },
          scope,
        ),
      );
  const reqRows = filterDeptId
    ? baseReqRows.filter((r) => String(r.department_id) === filterDeptId)
    : baseReqRows;

  let openRequests = 0;
  let atRiskRequests = 0;
  let lateRequests = 0;

  const thirtyDaysAgoMs = now.getTime() - 29 * 24 * 60 * 60 * 1000;
  const dailyMap = new Map<string, { received: number; completed: number }>();
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const key = d.toISOString().slice(0, 10);
    dailyMap.set(key, { received: 0, completed: 0 });
  }

  let received30dTotal = 0;
  let completed30dTotal = 0;

  for (const r of reqRows) {
    const status = r.status as RequestStatus;
    const sla = computeSlaStatus(status, String(r.due_at), now);
    if (status !== 'DONE' && status !== 'CANCELLED') {
      openRequests++;
      if (sla === 'at_risk') atRiskRequests++;
      if (sla === 'late') lateRequests++;
    }

    const createdAtStr = String(r.created_at || '');
    const createdDay = createdAtStr.slice(0, 10);
    if (dailyMap.has(createdDay)) {
      dailyMap.get(createdDay)!.received += 1;
      received30dTotal += 1;
    }

    if (status === 'DONE') {
      const closedAtStr = String(r.closed_at || r.created_at || '');
      const closedDay = closedAtStr.slice(0, 10);
      if (dailyMap.has(closedDay)) {
        dailyMap.get(closedDay)!.completed += 1;
        completed30dTotal += 1;
      }
    }
  }

  let cumReceived = 0;
  let cumCompleted = 0;
  const performance30d = Array.from(dailyMap.entries()).map(([date, counts]) => {
    cumReceived += counts.received;
    cumCompleted += counts.completed;
    const [, mm, dd] = date.split('-');
    return {
      date,
      label: `${dd}/${mm}`,
      received: counts.received,
      completed: counts.completed,
      cumulative_received: cumReceived,
      cumulative_completed: cumCompleted,
    };
  });

  const allObRows = db
    .prepare(`${OBLIGATION_QUERY} ORDER BY o.due_date ASC`)
    .all() as Record<string, unknown>[];
  const baseObRows = unrestricted
    ? allObRows
    : allObRows.filter((r) =>
        canAccessObligation(
          auth,
          {
            client_id: String(r.client_id),
            department_id: r.department_id ? String(r.department_id) : null,
          },
          scope,
        ),
      );
  const obRows = filterDeptId
    ? baseObRows.filter((r) => {
        const matchesDept = !r.department_id || String(r.department_id) === filterDeptId;
        const matchesClient = !deptClientIds || deptClientIds.has(String(r.client_id));
        return matchesDept && matchesClient;
      })
    : baseObRows;
  const obligations = obRows.map((r) => mapObligationRow(r, todayIso));

  const pendingObligations = obligations.filter((o) => o.status === 'pending').length;
  const lateObligations = obligations.filter((o) => o.status === 'late').length;

  const allTaskRows = db
    .prepare(
      `${FISCAL_TASK_QUERY}
       WHERE ft.status != 'DONE'
       ORDER BY ft.due_date ASC`,
    )
    .all() as Record<string, unknown>[];
  const baseOpenTaskRows = unrestricted
    ? allTaskRows
    : allTaskRows.filter((r) =>
        canAccessFiscalTask(
          auth,
          {
            client_id: r.client_id ? String(r.client_id) : null,
            department_id: r.department_id ? String(r.department_id) : null,
            assignee_id: r.assignee_id ? String(r.assignee_id) : null,
          },
          scope,
        ),
      );
  const scopedOpenTaskRows = filterDeptId
    ? baseOpenTaskRows.filter((r) => String(r.department_id) === filterDeptId)
    : baseOpenTaskRows;

  const openFiscalTasks = scopedOpenTaskRows.length;
  const taskRows = scopedOpenTaskRows.slice(0, 6);

  const allRemRows = db
    .prepare(
      `SELECT r.client_id, r.sent_by, t.department_id
       FROM obligation_reminders r
       JOIN client_obligations o ON o.id = r.obligation_id
       JOIN obligation_templates t ON t.id = o.template_id`,
    )
    .all() as { client_id: string; sent_by: string; department_id: string | null }[];
  const baseRemRows = unrestricted
    ? allRemRows
    : allRemRows.filter(
        (r) =>
          canAccessObligation(
            auth,
            { client_id: r.client_id, department_id: r.department_id },
            scope,
          ) || r.sent_by === auth.name,
      );
  const remindersSentTotal = filterDeptId
    ? baseRemRows.filter(
        (r) =>
          (!r.department_id || r.department_id === filterDeptId) &&
          (!deptClientIds || deptClientIds.has(r.client_id)),
      ).length
    : baseRemRows.length;

  const thirtyDaysAgoIso = new Date(thirtyDaysAgoMs).toISOString();
  const nowIso = now.toISOString();

  const scopedReqDeptIds = new Set(reqRows.map((r) => String(r.department_id)));
  const visibleDeptRows = filterDept
    ? [filterDept]
    : unrestricted
      ? activeDeptRows
      : activeDeptRows.filter(
          (d) =>
            (auth.department_id && d.department_id === auth.department_id) ||
            scopedReqDeptIds.has(d.department_id),
        );

  const byDeptRows = visibleDeptRows.map((dept) => {
    const deptReqs = reqRows.filter((r) => String(r.department_id) === dept.department_id);
    const open = deptReqs.filter((r) => r.status !== 'DONE' && r.status !== 'CANCELLED');
    const completed = deptReqs.filter((r) => r.status === 'DONE');
    const received30 = deptReqs.filter((r) => String(r.created_at || '') >= thirtyDaysAgoIso);
    const completed30 = completed.filter(
      (r) => String(r.closed_at || r.created_at || '') >= thirtyDaysAgoIso,
    );
    const overdue = open.filter((r) => String(r.due_at || '') < nowIso);

    return {
      department_id: dept.department_id,
      name: dept.name,
      open_requests: open.length,
      completed_requests: completed.length,
      received_30d: received30.length,
      completed_30d: completed30.length,
      overdue_requests: overdue.length,
    };
  });

  const allEmpRows = db
    .prepare(`${EMPLOYEE_QUERY} ORDER BY e.name ASC`)
    .all() as Record<string, unknown>[];
  const baseEmpRows = unrestricted
    ? allEmpRows
    : allEmpRows.filter((e) => auth.employee_id && String(e.id) === auth.employee_id);
  const empRows = filterDeptId
    ? baseEmpRows.filter((e) => String(e.department_id) === filterDeptId)
    : baseEmpRows;
  const livePresence = getOnlineOfficePresence();
  const onlineUserSet = new Set(livePresence.online_user_ids);
  const employees = empRows.map((row) => {
    const mapped = mapEmployeeRow(row);
    const isOnline = onlineUserSet.has(mapped.user_id);
    return {
      ...mapped,
      is_online: isOnline,
      last_seen_at: isOnline ? null : (livePresence.last_seen[mapped.user_id] ?? null),
    };
  });
  const visibleUserIds = new Set(employees.map((e) => e.user_id));
  const scopedOnlineUserIds = livePresence.online_user_ids.filter((id) => visibleUserIds.has(id));
  const scopedLastSeen: Record<string, string> = {};
  for (const [uid, ts] of Object.entries(livePresence.last_seen)) {
    if (visibleUserIds.has(uid) && !onlineUserSet.has(uid)) {
      scopedLastSeen[uid] = ts;
    }
  }

  const auditRows = unrestricted
    ? (db
        .prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 8`)
        .all() as Record<string, unknown>[])
    : (db
        .prepare(`SELECT * FROM audit_logs WHERE actor_user_id = ? ORDER BY created_at DESC LIMIT 8`)
        .all(auth.user_id) as Record<string, unknown>[]);

  // Team activity feed: strictly scoped to the logged-in user's department for scoped employees,
  // or respecting the active department filter (which defaults to the logged-in user's department)
  const teamActivityDeptId = !unrestricted ? auth.department_id : filterDeptId;
  const teamActivity =
    !unrestricted && !teamActivityDeptId ? [] : getRecentTeamActivity(teamActivityDeptId, 5);

  const mappedReqInputs = reqRows.map((r) => ({
    department_id: String(r.department_id),
    status: r.status as RequestStatus,
    created_at: String(r.created_at),
    closed_at: r.closed_at ? String(r.closed_at) : null,
    due_at: String(r.due_at),
    sla_days: Number(r.sla_days || 3),
  }));

  const resolutionReport = computeDepartmentResolutionMetrics(
    byDeptRows.map((d) => ({ department_id: d.department_id, name: d.name })),
    mappedReqInputs,
    now,
  );
  const slaBreakdown = computeSlaBreakdown(mappedReqInputs, now);

  // Unrestricted users (admins / managers / view_all_scope) also receive a full-office
  // comparative SLA breakdown across all active departments even when a single department
  // filter is active. Scoped non-manager employees NEVER receive cross-department metrics.
  let allDepartmentsResolution: ReturnType<typeof computeDepartmentResolutionMetrics> | null = null;
  let allDepartmentsSlaBreakdown: ReturnType<typeof computeSlaBreakdown> | null = null;
  if (unrestricted) {
    const allBaseReqInputs = baseReqRows.map((r) => ({
      department_id: String(r.department_id),
      status: r.status as RequestStatus,
      created_at: String(r.created_at),
      closed_at: r.closed_at ? String(r.closed_at) : null,
      due_at: String(r.due_at),
      sla_days: Number(r.sla_days || 3),
    }));
    allDepartmentsResolution = computeDepartmentResolutionMetrics(
      activeDeptRows.map((d) => ({ department_id: d.department_id, name: d.name })),
      allBaseReqInputs,
      now,
    );
    allDepartmentsSlaBreakdown = computeSlaBreakdown(allBaseReqInputs, now);
  }

  const ownDeptName = auth.department_id
    ? activeDeptRows.find((d) => d.department_id === auth.department_id)?.name || null
    : null;

  const payload: DashboardData = {
    clients: activeClients,
    open_requests: openRequests,
    late_requests: lateRequests,
    at_risk_requests: atRiskRequests,
    received_requests_30d: received30dTotal,
    completed_requests_30d: completed30dTotal,
    overall_avg_resolution_hours: resolutionReport.overall_avg_resolution_hours,
    pending_obligations: pendingObligations,
    late_obligations: lateObligations,
    open_fiscal_tasks: openFiscalTasks,
    reminders_sent_total: remindersSentTotal,
    performance_30d: performance30d,
    resolution_by_department: resolutionReport.by_department,
    sla_breakdown: slaBreakdown,
    ...(allDepartmentsResolution && allDepartmentsSlaBreakdown
      ? {
          all_departments_resolution: allDepartmentsResolution.by_department,
          all_departments_avg_resolution_hours:
            allDepartmentsResolution.overall_avg_resolution_hours,
          all_departments_sla_breakdown: allDepartmentsSlaBreakdown,
        }
      : {}),
    load_by_department: byDeptRows,
    clients_by_regime: clientsByRegime,
    employees_workload: employees,
    upcoming_obligations: obligations.filter((o) => o.status !== 'done').slice(0, 8),
    urgent_fiscal_tasks: taskRows.map(mapFiscalTaskRow),
    recent_requests: reqRows.slice(0, 6).map((r) => {
      const status = r.status as RequestStatus;
      return {
        id: String(r.id),
        protocol: String(r.protocol),
        client_id: String(r.client_id),
        client_name: String(r.client_name),
        request_type_id: String(r.request_type_id),
        request_type_name: String(r.request_type_name),
        department_id: String(r.department_id),
        department_name: String(r.department_name),
        assignee_id: r.assignee_id ? String(r.assignee_id) : null,
        assignee_name: r.assignee_name ? String(r.assignee_name) : null,
        status,
        priority: (r.priority as RequestPriority) || 'NORMAL',
        due_at: String(r.due_at),
        sla_status: computeSlaStatus(status, String(r.due_at), now),
        data: {},
        type_snapshot: { name: String(r.request_type_name), sla_days: 3, fields: [] },
        meeting_room_code: r.meeting_room_code ? String(r.meeting_room_code) : null,
        meeting: null,
        created_by: String(r.created_by),
        created_at: String(r.created_at),
        closed_at: r.closed_at ? String(r.closed_at) : null,
      };
    }),
    recent_activity: auditRows.map(mapAuditRow),
    team_activity: teamActivity,
    team_presence: {
      online_user_ids: scopedOnlineUserIds,
      last_seen: scopedLastSeen,
    },
    scoped_to_employee:
      !unrestricted && auth.employee_id
        ? {
            employee_id: auth.employee_id,
            employee_name: auth.name,
            department_name: ownDeptName,
          }
        : null,
    filtered_department: filterDept
      ? { id: filterDept.department_id, name: filterDept.name }
      : null,
  };

  res.json(payload);
});

officeRouter.get('/client-dashboard', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const isClientUser = auth.role === 'client_user';
  const requestedClientId =
    typeof req.query.client_id === 'string' && req.query.client_id.trim()
      ? req.query.client_id.trim()
      : null;

  // Strictly enforce client isolation for client_user; ignore/reject foreign client_id attempts.
  let clientId: string | null = null;
  if (isClientUser) {
    if (requestedClientId && requestedClientId !== auth.client_id) {
      sendProblem(res, 403, 'Acesso negado', 'Você só pode visualizar o painel da sua própria empresa.');
      return;
    }
    clientId = auth.client_id;
  } else if (requestedClientId) {
    if (!canAccessClient(auth, requestedClientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }
    clientId = requestedClientId;
  } else if (auth.client_id) {
    clientId = auth.client_id;
  } else {
    const firstClient = db.prepare(`SELECT id FROM clients ORDER BY legal_name ASC LIMIT 1`).get() as
      | { id: string }
      | undefined;
    clientId = firstClient?.id ?? null;
  }

  if (!clientId) {
    sendProblem(res, 404, 'Sem cliente vinculado', 'Nenhum cliente encontrado para o painel.');
    return;
  }

  const clientRow = db.prepare(`SELECT * FROM clients WHERE id = ?`).get(clientId) as
    | Record<string, unknown>
    | undefined;
  if (!clientRow) {
    sendProblem(res, 404, 'Cliente não encontrado', 'Registro do cliente não localizado.');
    return;
  }

  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);

  const reqRows = db
    .prepare(
      `SELECT r.*,
              COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
              rt.name as request_type_name,
              d.name as department_name,
              e.name as assignee_name
       FROM requests r
       JOIN clients c ON c.id = r.client_id
       JOIN request_types rt ON rt.id = r.request_type_id
       JOIN departments d ON d.id = r.department_id
       LEFT JOIN employees e ON e.id = r.assignee_id
       WHERE r.client_id = ?
       ORDER BY r.created_at DESC`,
    )
    .all(clientId) as Record<string, unknown>[];

  const obRows = db
    .prepare(`${OBLIGATION_QUERY} WHERE o.client_id = ? ORDER BY o.due_date ASC`)
    .all(clientId) as Record<string, unknown>[];
  const visibleObRows = isClientUser
    ? obRows.filter((r) => isObligationVisibleToClient(r))
    : obRows;
  const obligations = visibleObRows.map((r) => mapObligationRow(r, todayIso));
  const publishedTaxes = obligations.filter(
    (o) => o.delivery_mode === 'client_tax' && Boolean(o.published_to_client_at),
  );
  const deliveredDocuments = obligations.filter(
    (o) => o.delivery_mode === 'client_doc' && Boolean(o.published_to_client_at),
  );

  const docRows = db
    .prepare(
      `SELECT * FROM documents
       WHERE client_id = ? AND is_folder = 0 AND client_visible = 1
       ORDER BY modified_at DESC LIMIT 6`,
    )
    .all(clientId) as Record<string, unknown>[];

  const docsCount = (
    db
      .prepare(
        `SELECT COUNT(*) as c FROM documents WHERE client_id = ? AND is_folder = 0 AND client_visible = 1`,
      )
      .get(clientId) as { c: number }
  ).c;

  const activeSharesCount = (
    db
      .prepare(
        `SELECT COUNT(*) as c FROM document_shares WHERE client_id = ? AND revoked = 0`,
      )
      .get(clientId) as { c: number }
  ).c;

  const pendencyRows = db
    .prepare(
      `SELECT p.*, d.name as linked_document_name
       FROM document_pendencies p
       LEFT JOIN documents d ON d.id = p.linked_document_id AND d.client_visible = 1
       WHERE p.client_id = ? AND p.status IN ('OPEN', 'SUBMITTED')
       ORDER BY CASE p.status WHEN 'OPEN' THEN 0 ELSE 1 END,
                COALESCE(p.due_date, '9999-12-31') ASC,
                p.created_at DESC`,
    )
    .all(clientId) as Record<string, unknown>[];

  const pendingDocuments: DocumentPendency[] = pendencyRows.map((p) => {
    const rawStatus = String(p.status || 'OPEN');
    const status: DocumentPendencyStatus =
      rawStatus === 'SUBMITTED' || rawStatus === 'RESOLVED' ? rawStatus : 'OPEN';
    const rawCat = String(p.category || 'GERAL').toUpperCase();
    const category: DocumentCategory =
      rawCat === 'FISCAL' ||
      rawCat === 'CONTABIL' ||
      rawCat === 'DP' ||
      rawCat === 'SOCIETARIO' ||
      rawCat === 'FINANCEIRO'
        ? (rawCat as DocumentCategory)
        : 'GERAL';
    return {
      id: String(p.id),
      client_id: String(p.client_id),
      title: String(p.title),
      category,
      competence: p.competence ? String(p.competence) : null,
      due_date: p.due_date ? String(p.due_date) : null,
      status,
      note: p.note ? String(p.note) : null,
      linked_document_id: p.linked_document_id ? String(p.linked_document_id) : null,
      linked_document_name: p.linked_document_name ? String(p.linked_document_name) : null,
      requested_by: String(p.requested_by),
      requested_by_name: String(p.requested_by_name || ''),
      created_at: String(p.created_at),
      resolved_at: p.resolved_at ? String(p.resolved_at) : null,
      resolved_by_name: p.resolved_by_name ? String(p.resolved_by_name) : null,
    };
  });

  const openPendenciesCount = pendingDocuments.filter((p) => p.status === 'OPEN').length;
  const submittedPendenciesCount = pendingDocuments.filter((p) => p.status === 'SUBMITTED').length;
  const overduePendenciesCount = pendingDocuments.filter(
    (p) => p.status === 'OPEN' && p.due_date !== null && p.due_date < todayIso,
  ).length;

  const remRows = db
    .prepare(`${REMINDER_QUERY} WHERE r.client_id = ? ORDER BY r.sent_at DESC LIMIT 6`)
    .all(clientId) as Record<string, unknown>[];

  const teamRows = db
    .prepare(
      `SELECT e.name, e.email, e.role_title, d.name as department
       FROM client_assignments ca
       JOIN employees e ON e.id = ca.employee_id
       JOIN departments d ON d.id = ca.department_id
       WHERE ca.client_id = ? AND ca.ends_at IS NULL AND e.active = 1
       ORDER BY d.name ASC, e.name ASC`,
    )
    .all(clientId) as { name: string; email: string; role_title: string; department: string }[];

  const assignedTeam: ClientAssignedMember[] = teamRows.map((row) => ({
    name: String(row.name),
    email: String(row.email),
    department: String(row.department),
    role_title: row.role_title ? String(row.role_title) : undefined,
  }));

  const primaryContactRow = assignedTeam[0]
    ? {
        name: assignedTeam[0].name,
        email: assignedTeam[0].email,
        department: assignedTeam[0].department,
      }
    : null;

  const notifRows = db
    .prepare(
      `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 8`,
    )
    .all(auth.user_id) as Record<string, unknown>[];

  const mappedRequests = reqRows.map((r) => {
    const status = r.status as RequestStatus;
    return {
      id: String(r.id),
      protocol: String(r.protocol),
      client_id: String(r.client_id),
      client_name: String(r.client_name),
      request_type_id: String(r.request_type_id),
      request_type_name: String(r.request_type_name),
      department_id: String(r.department_id),
      department_name: String(r.department_name),
      assignee_id: r.assignee_id ? String(r.assignee_id) : null,
      assignee_name: r.assignee_name ? String(r.assignee_name) : null,
      status,
      priority: (r.priority as RequestPriority) || 'NORMAL',
      due_at: String(r.due_at),
      sla_status: computeSlaStatus(status, String(r.due_at), now),
      data: {},
      type_snapshot: { name: String(r.request_type_name), sla_days: 3, fields: [] },
      meeting_room_code: r.meeting_room_code ? String(r.meeting_room_code) : null,
      meeting: null,
      created_by: String(r.created_by),
      created_at: String(r.created_at),
      closed_at: r.closed_at ? String(r.closed_at) : null,
    };
  });

  const upcomingMeetings: ClientUpcomingMeeting[] = reqRows
    .filter((r) => {
      const status = String(r.status || '');
      return Boolean(r.meeting_room_code) && status !== 'DONE' && status !== 'CANCELLED';
    })
    .map((r) => ({
      request_id: String(r.id),
      protocol: String(r.protocol),
      title: String(r.meeting_title || `Reunião • ${r.request_type_name}`),
      department_name: String(r.department_name),
      room_code: String(r.meeting_room_code),
      starts_at: r.meeting_starts_at ? String(r.meeting_starts_at) : null,
      duration_min: r.meeting_duration_min ? Number(r.meeting_duration_min) : null,
      created_by: r.meeting_created_by ? String(r.meeting_created_by) : null,
    }))
    .sort((a, b) => {
      const aTime = a.starts_at ? Date.parse(a.starts_at) : Number.MAX_SAFE_INTEGER;
      const bTime = b.starts_at ? Date.parse(b.starts_at) : Number.MAX_SAFE_INTEGER;
      return aTime - bTime;
    });

  const payload: ClientDashboardData = {
    client: {
      id: String(clientRow.id),
      document_type: clientRow.document_type as 'CNPJ' | 'CPF',
      document: String(clientRow.document),
      legal_name: String(clientRow.legal_name),
      trade_name: String(clientRow.trade_name || ''),
      tax_regime: clientRow.tax_regime as TaxRegime,
      company_size: 'ME',
      legal_nature: String(clientRow.legal_nature || ''),
      main_cnae: String(clientRow.main_cnae || ''),
      secondary_cnaes: [],
      state_registration: String(clientRow.state_registration || ''),
      municipal_registration: String(clientRow.municipal_registration || ''),
      opened_at: String(clientRow.opened_at || ''),
      email: String(clientRow.email),
      phone: String(clientRow.phone || ''),
      address: {},
      // Never leak internal office notes to client_user accounts.
      notes: isClientUser ? '' : String(clientRow.notes || ''),
      status: clientRow.status === 'inactive' ? 'inactive' : 'active',
      assignments: [],
      created_at: String(clientRow.created_at),
      updated_at: String(clientRow.updated_at || clientRow.created_at),
    },
    permissions: getClientPermissions(clientId),
    active_shares_count: activeSharesCount,
    documents_count: docsCount,
    open_requests: mappedRequests.filter((r) => r.status !== 'DONE' && r.status !== 'CANCELLED').length,
    waiting_client_requests: mappedRequests.filter((r) => r.status === 'WAITING_CLIENT').length,
    pending_obligations: obligations.filter((o) => o.status === 'pending').length,
    late_obligations: obligations.filter((o) => o.status === 'late').length,
    open_pendencies_count: openPendenciesCount,
    submitted_pendencies_count: submittedPendenciesCount,
    overdue_pendencies_count: overduePendenciesCount,
    pending_documents: pendingDocuments,
    upcoming_meetings: upcomingMeetings,
    assigned_team: assignedTeam,
    recent_requests: mappedRequests.slice(0, 6),
    upcoming_obligations: obligations,
    published_taxes: publishedTaxes,
    delivered_documents: deliveredDocuments,
    recent_documents: docRows.map((d) => {
      const rawCat = String(d.category || 'GERAL').toUpperCase();
      const category: DocumentCategory =
        rawCat === 'FISCAL' ||
        rawCat === 'CONTABIL' ||
        rawCat === 'DP' ||
        rawCat === 'SOCIETARIO' ||
        rawCat === 'FINANCEIRO'
          ? (rawCat as DocumentCategory)
          : 'GERAL';
      const rawReview = String(d.review_status || 'APPROVED');
      const reviewStatus: DocumentReviewStatus =
        rawReview === 'PENDING_REVIEW' || rawReview === 'REJECTED' ? rawReview : 'APPROVED';
      return {
        id: String(d.id),
        client_id: String(d.client_id),
        parent_folder_id: d.parent_folder_id ? String(d.parent_folder_id) : null,
        name: String(d.name),
        mime_type: String(d.mime_type),
        size: Number(d.size),
        is_folder: false,
        client_visible: true,
        review_status: reviewStatus,
        category,
        competence: d.competence ? String(d.competence) : null,
        modified_at: String(d.modified_at),
        uploaded_by: String(d.uploaded_by),
        uploaded_by_name: String(d.uploaded_by_name || ''),
        has_binary: Boolean(d.storage_name),
      };
    }),
    recent_reminders: remRows.map(mapReminderRow),
    primary_contact: primaryContactRow,
    recent_notifications: notifRows.map((r) => ({
      id: String(r.id),
      user_id: String(r.user_id || auth.user_id),
      type: String(r.type),
      title: String(r.title),
      body: String(r.body),
      entity_type: String(r.entity_type || ''),
      entity_id: String(r.entity_id || ''),
      read_at: r.read_at ? String(r.read_at) : null,
      created_at: String(r.created_at),
    })),
  };

  res.json(payload);
});

/* ---- DOCUMENT MODELS & SMART INBOX (FASE 2 — OFFICE ONLY) ---- */

function normalizeDocModelKind(raw: unknown): DocumentModelKind {
  if (raw === 'payroll_doc' || raw === 'accounting_report' || raw === 'other') return raw;
  return 'tax_guide';
}

function mapDocumentModelRow(r: Record<string, unknown>): DocumentModel {
  let keywords: string[] = [];
  let fieldRules: NonNullable<DocumentModel['field_rules']> = [];
  try {
    const parsed = JSON.parse(String(r.identifier_keywords_json || '[]'));
    if (Array.isArray(parsed)) keywords = parsed.map(String).filter(Boolean);
  } catch {
    keywords = [];
  }
  try {
    const parsedRules = JSON.parse(String(r.field_rules_json || '[]'));
    if (Array.isArray(parsedRules)) fieldRules = parsedRules;
  } catch {
    fieldRules = [];
  }
  return {
    id: String(r.id),
    code: String(r.code),
    name: String(r.name),
    doc_kind: normalizeDocModelKind(r.doc_kind),
    department_id: r.department_id ? String(r.department_id) : null,
    department_name: r.department_name ? String(r.department_name) : null,
    linked_template_id: r.linked_template_id ? String(r.linked_template_id) : null,
    linked_template_code: r.linked_template_code ? String(r.linked_template_code) : null,
    linked_template_name: r.linked_template_name ? String(r.linked_template_name) : null,
    vault_folder_name: r.vault_folder_name ? String(r.vault_folder_name) : null,
    identifier_keywords: keywords,
    field_rules: fieldRules,
    sample_filename: r.sample_filename ? String(r.sample_filename) : null,
    sample_mime_type: r.sample_mime_type ? String(r.sample_mime_type) : null,
    cnpj_regex: r.cnpj_regex ? String(r.cnpj_regex) : null,
    competence_regex: r.competence_regex ? String(r.competence_regex) : null,
    due_date_regex: r.due_date_regex ? String(r.due_date_regex) : null,
    amount_regex: r.amount_regex ? String(r.amount_regex) : null,
    auto_publish_on_high_confidence: Boolean(r.auto_publish_on_high_confidence),
    active: Boolean(r.active),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at || r.created_at),
  };
}

const DOCUMENT_MODEL_QUERY = `
  SELECT m.*,
         d.name as department_name,
         t.code as linked_template_code,
         t.name as linked_template_name
  FROM document_models m
  LEFT JOIN departments d ON d.id = m.department_id
  LEFT JOIN obligation_templates t ON t.id = m.linked_template_id
`;

const SMART_INBOX_QUERY = `
  SELECT s.*,
         m.code as matched_model_code,
         m.name as matched_model_name,
         m.doc_kind as matched_model_kind,
         COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as matched_client_name,
         t.code as matched_obligation_code,
         o.status as matched_obligation_status,
         o.published_to_client_at as matched_obligation_published_at
  FROM smart_inbox_items s
  LEFT JOIN document_models m ON m.id = s.matched_model_id
  LEFT JOIN clients c ON c.id = s.matched_client_id
  LEFT JOIN client_obligations o ON o.id = s.matched_obligation_id
  LEFT JOIN obligation_templates t ON t.id = o.template_id
`;

function mapSmartInboxRow(r: Record<string, unknown>): SmartInboxItem {
  let signals: string[] = [];
  try {
    const parsed = JSON.parse(String(r.signals_json || '[]'));
    if (Array.isArray(parsed)) signals = parsed.map(String);
  } catch {
    signals = [];
  }
  const rawStatus = String(r.status || 'pending_review');
  const status: SmartInboxStatus =
    rawStatus === 'approved' || rawStatus === 'rejected' || rawStatus === 'duplicate'
      ? rawStatus
      : 'pending_review';
  return {
    id: String(r.id),
    batch_id: String(r.batch_id),
    original_filename: String(r.original_filename),
    mime_type: String(r.mime_type || 'application/octet-stream'),
    size: Number(r.size || 0),
    storage_name: String(r.storage_name),
    file_sha256: String(r.file_sha256),
    extracted_text_preview: String(r.extracted_text_preview || ''),
    matched_model_id: r.matched_model_id ? String(r.matched_model_id) : null,
    matched_model_code: r.matched_model_code ? String(r.matched_model_code) : null,
    matched_model_name: r.matched_model_name ? String(r.matched_model_name) : null,
    matched_model_kind: r.matched_model_kind ? normalizeDocModelKind(r.matched_model_kind) : null,
    matched_client_id: r.matched_client_id ? String(r.matched_client_id) : null,
    matched_client_name: r.matched_client_name ? String(r.matched_client_name) : null,
    matched_obligation_id: r.matched_obligation_id ? String(r.matched_obligation_id) : null,
    matched_obligation_code: r.matched_obligation_code ? String(r.matched_obligation_code) : null,
    matched_obligation_status: r.matched_obligation_status ? String(r.matched_obligation_status) : null,
    is_rectification: Boolean(r.matched_obligation_published_at || r.matched_obligation_status === 'done'),
    extracted_cnpj: r.extracted_cnpj ? String(r.extracted_cnpj) : null,
    extracted_competence: r.extracted_competence ? String(r.extracted_competence) : null,
    extracted_due_date: r.extracted_due_date ? String(r.extracted_due_date) : null,
    extracted_amount_cents:
      r.extracted_amount_cents !== null && r.extracted_amount_cents !== undefined
        ? Number(r.extracted_amount_cents)
        : null,
    confidence_score: Number(r.confidence_score || 0),
    signals,
    status,
    review_note: r.review_note ? String(r.review_note) : null,
    uploaded_by: String(r.uploaded_by),
    uploaded_by_name: String(r.uploaded_by_name),
    created_at: String(r.created_at),
    processed_at: r.processed_at ? String(r.processed_at) : null,
    processed_by: r.processed_by ? String(r.processed_by) : null,
  };
}

function loadMatcherContext(auth: NonNullable<AuthedRequest['auth']>) {
  const scope = getAccessibleClientsScope(auth);
  const models = (
    db.prepare(`${DOCUMENT_MODEL_QUERY} WHERE m.active = 1`).all() as Record<string, unknown>[]
  ).map(mapDocumentModelRow);

  const clientRows = db
    .prepare(`SELECT id, document, legal_name, trade_name FROM clients WHERE status = 'active'`)
    .all() as { id: string; document: string; legal_name: string; trade_name: string | null }[];
  const clients = clientRows.filter((c) => canAccessClient(auth, c.id));

  const obRows = db
    .prepare(
      `SELECT o.id, o.client_id, o.template_id, t.code, o.competence, o.due_date, o.status, o.published_to_client_at
       FROM client_obligations o
       JOIN obligation_templates t ON t.id = o.template_id
       ORDER BY o.due_date DESC`,
    )
    .all() as {
      id: string;
      client_id: string;
      template_id: string;
      code: string;
      competence: string;
      due_date: string;
      status: string;
      published_to_client_at: string | null;
    }[];
  const obligations = obRows.filter((o) => canAccessClient(auth, o.client_id));

  return { models, clients, obligations };
}

officeRouter.get(
  '/document-models',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (_req: AuthedRequest, res) => {
    const rows = db
      .prepare(`${DOCUMENT_MODEL_QUERY} ORDER BY m.code ASC`)
      .all() as Record<string, unknown>[];
    res.json({ data: rows.map(mapDocumentModelRow) });
  },
);

officeRouter.post(
  '/document-models',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const code = String(req.body?.code || '').trim().toUpperCase();
    const name = String(req.body?.name || '').trim();
    const docKind = normalizeDocModelKind(req.body?.doc_kind);
    const departmentId = req.body?.department_id ? String(req.body.department_id) : null;
    const linkedTemplateId = req.body?.linked_template_id ? String(req.body.linked_template_id) : null;
    const vaultFolderName = req.body?.vault_folder_name
      ? String(req.body.vault_folder_name).trim() || null
      : null;
    const rawKeywords = req.body?.identifier_keywords;
    const keywords: string[] = Array.isArray(rawKeywords)
      ? rawKeywords.map(String).map((s) => s.trim()).filter(Boolean)
      : typeof rawKeywords === 'string'
        ? rawKeywords.split(',').map((s) => s.trim()).filter(Boolean)
        : [code];
    const fieldRules = Array.isArray(req.body?.field_rules) ? req.body.field_rules : [];
    const cnpjRegex = req.body?.cnpj_regex ? String(req.body.cnpj_regex).trim() || null : null;
    const competenceRegex = req.body?.competence_regex
      ? String(req.body.competence_regex).trim() || null
      : null;
    const dueDateRegex = req.body?.due_date_regex ? String(req.body.due_date_regex).trim() || null : null;
    const amountRegex = req.body?.amount_regex ? String(req.body.amount_regex).trim() || null : null;
    const autoPublish = req.body?.auto_publish_on_high_confidence ? 1 : 0;

    if (!code || !name) {
      sendProblem(res, 422, 'Dados incompletos', 'Informe o código e o nome do modelo de documento.');
      return;
    }

    const exists = db.prepare(`SELECT id FROM document_models WHERE code = ?`).get(code);
    if (exists) {
      sendProblem(res, 409, 'Código duplicado', 'Já existe um modelo de documento com este código.');
      return;
    }

    const id = newId();
    const iso = new Date().toISOString();
    db.prepare(
      `INSERT INTO document_models (
         id, code, name, doc_kind, department_id, linked_template_id, vault_folder_name,
         identifier_keywords_json, field_rules_json, cnpj_regex, competence_regex, due_date_regex, amount_regex,
         auto_publish_on_high_confidence, active, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(
      id,
      code,
      name,
      docKind,
      departmentId,
      linkedTemplateId,
      vaultFolderName,
      JSON.stringify(keywords),
      JSON.stringify(fieldRules),
      cnpjRegex,
      competenceRegex,
      dueDateRegex,
      amountRegex,
      autoPublish,
      iso,
      iso,
    );

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'document_model.created',
      entityType: 'document_model',
      entityId: id,
      after: { code, name, doc_kind: docKind, linked_template_id: linkedTemplateId },
    });

    const row = db
      .prepare(`${DOCUMENT_MODEL_QUERY} WHERE m.id = ?`)
      .get(id) as Record<string, unknown>;
    res.status(201).json(mapDocumentModelRow(row));
  },
);

officeRouter.put(
  '/document-models/:id',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const modelId = req.params.id;
    const currentRow = db
      .prepare(`${DOCUMENT_MODEL_QUERY} WHERE m.id = ?`)
      .get(modelId) as Record<string, unknown> | undefined;
    if (!currentRow) {
      sendProblem(res, 404, 'Não encontrado', 'Modelo de documento não localizado.');
      return;
    }

    const cur = mapDocumentModelRow(currentRow);
    const code = req.body?.code ? String(req.body.code).trim().toUpperCase() : cur.code;
    const name = req.body?.name ? String(req.body.name).trim() : cur.name;
    const docKind = req.body?.doc_kind !== undefined ? normalizeDocModelKind(req.body.doc_kind) : cur.doc_kind;
    const departmentId =
      req.body?.department_id !== undefined
        ? req.body.department_id
          ? String(req.body.department_id)
          : null
        : cur.department_id;
    const linkedTemplateId =
      req.body?.linked_template_id !== undefined
        ? req.body.linked_template_id
          ? String(req.body.linked_template_id)
          : null
        : cur.linked_template_id;
    const vaultFolderName =
      req.body?.vault_folder_name !== undefined
        ? req.body.vault_folder_name
          ? String(req.body.vault_folder_name).trim()
          : null
        : cur.vault_folder_name;
    const rawKeywords = req.body?.identifier_keywords;
    const keywords =
      rawKeywords !== undefined
        ? Array.isArray(rawKeywords)
          ? rawKeywords.map(String).map((s) => s.trim()).filter(Boolean)
          : String(rawKeywords).split(',').map((s) => s.trim()).filter(Boolean)
        : cur.identifier_keywords;
    const fieldRules =
      req.body?.field_rules !== undefined
        ? Array.isArray(req.body.field_rules)
          ? req.body.field_rules
          : []
        : cur.field_rules || [];
    const cnpjRegex = req.body?.cnpj_regex !== undefined ? String(req.body.cnpj_regex || '').trim() || null : cur.cnpj_regex;
    const competenceRegex =
      req.body?.competence_regex !== undefined ? String(req.body.competence_regex || '').trim() || null : cur.competence_regex;
    const dueDateRegex =
      req.body?.due_date_regex !== undefined ? String(req.body.due_date_regex || '').trim() || null : cur.due_date_regex;
    const amountRegex =
      req.body?.amount_regex !== undefined ? String(req.body.amount_regex || '').trim() || null : cur.amount_regex;
    const autoPublish =
      req.body?.auto_publish_on_high_confidence !== undefined
        ? req.body.auto_publish_on_high_confidence
          ? 1
          : 0
        : cur.auto_publish_on_high_confidence
          ? 1
          : 0;
    const active = req.body?.active !== undefined ? (req.body.active ? 1 : 0) : cur.active ? 1 : 0;
    const iso = new Date().toISOString();

    db.prepare(
      `UPDATE document_models
       SET code = ?, name = ?, doc_kind = ?, department_id = ?, linked_template_id = ?,
           vault_folder_name = ?, identifier_keywords_json = ?, field_rules_json = ?, cnpj_regex = ?,
           competence_regex = ?, due_date_regex = ?, amount_regex = ?,
           auto_publish_on_high_confidence = ?, active = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      code,
      name,
      docKind,
      departmentId,
      linkedTemplateId,
      vaultFolderName,
      JSON.stringify(keywords),
      JSON.stringify(fieldRules),
      cnpjRegex,
      competenceRegex,
      dueDateRegex,
      amountRegex,
      autoPublish,
      active,
      iso,
      modelId,
    );

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'document_model.updated',
      entityType: 'document_model',
      entityId: modelId,
      after: { code, name, doc_kind: docKind, active: Boolean(active) },
    });

    const updated = db
      .prepare(`${DOCUMENT_MODEL_QUERY} WHERE m.id = ?`)
      .get(modelId) as Record<string, unknown>;
    res.json(mapDocumentModelRow(updated));
  },
);

officeRouter.delete(
  '/document-models/:id',
  requireAuth,
  requireRoles('admin', 'manager'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const modelId = req.params.id;
    const cur = db.prepare(`SELECT code, name FROM document_models WHERE id = ?`).get(modelId) as
      | { code: string; name: string }
      | undefined;
    if (!cur) {
      sendProblem(res, 404, 'Não encontrado', 'Modelo de documento não localizado.');
      return;
    }
    db.prepare(`DELETE FROM document_models WHERE id = ?`).run(modelId);
    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'document_model.deleted',
      entityType: 'document_model',
      entityId: modelId,
      before: cur,
    });
    res.status(204).end();
  },
);

officeRouter.post(
  '/document-models/:id/sample',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  singleSafeUpload('file'),
  (req: AuthedRequest, res) => {
    const modelId = req.params.id;
    const file = req.file;
    if (!file) {
      sendProblem(res, 422, 'Arquivo obrigatório', 'Envie um arquivo de exemplo para salvar no modelo.');
      return;
    }
    const exists = db.prepare(`SELECT id FROM document_models WHERE id = ?`).get(modelId);
    if (!exists) {
      sendProblem(res, 404, 'Não encontrado', 'Modelo de documento não localizado.');
      return;
    }
    const iso = new Date().toISOString();
    db.prepare(
      `UPDATE document_models
       SET sample_filename = ?, sample_mime_type = ?, sample_storage_name = ?, updated_at = ?
       WHERE id = ?`,
    ).run(file.originalname, file.mimetype || 'application/pdf', file.filename, iso, modelId);

    const updated = db
      .prepare(`${DOCUMENT_MODEL_QUERY} WHERE m.id = ?`)
      .get(modelId) as Record<string, unknown>;
    res.json(mapDocumentModelRow(updated));
  },
);

officeRouter.get(
  '/document-models/:id/sample',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  async (req: AuthedRequest, res) => {
    const row = db
      .prepare(
        `SELECT sample_filename, sample_mime_type, sample_storage_name
         FROM document_models WHERE id = ?`,
      )
      .get(req.params.id) as
      | { sample_filename: string | null; sample_mime_type: string | null; sample_storage_name: string | null }
      | undefined;

    if (!row || !row.sample_storage_name) {
      sendProblem(res, 404, 'Sem arquivo de exemplo', 'Este modelo ainda não possui arquivo de exemplo salvo.');
      return;
    }
    const stream = await storageProvider.getReadStream(row.sample_storage_name);
    if (!stream) {
      sendProblem(res, 404, 'Arquivo indisponível', 'Arquivo de exemplo não encontrado no armazenamento.');
      return;
    }
    res.setHeader('Content-Type', row.sample_mime_type || 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(row.sample_filename || 'modelo.pdf')}"`,
    );
    stream.pipe(res);
  },
);

officeRouter.post(
  '/document-models/test-extract',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  singleSafeUpload('file'),
  async (req: AuthedRequest, res) => {
    const auth = req.auth!;
    let buf: Buffer;
    let originalName = '';
    let mimeType = 'application/pdf';

    if (req.file) {
      buf = req.file.buffer || Buffer.alloc(0);
      originalName = req.file.originalname;
      mimeType = req.file.mimetype || 'application/pdf';
    } else if (req.body?.model_id) {
      const saved = db
        .prepare(
          `SELECT sample_filename, sample_mime_type, sample_storage_name
           FROM document_models WHERE id = ?`,
        )
        .get(String(req.body.model_id)) as
        | { sample_filename: string | null; sample_mime_type: string | null; sample_storage_name: string | null }
        | undefined;
      if (!saved || !saved.sample_storage_name) {
        sendProblem(res, 422, 'Arquivo obrigatório', 'Envie um arquivo de exemplo para testar a extração.');
        return;
      }
      const stream = await storageProvider.getReadStream(saved.sample_storage_name);
      if (!stream) {
        sendProblem(res, 404, 'Arquivo indisponível', 'Arquivo salvo não encontrado.');
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      buf = Buffer.concat(chunks);
      originalName = saved.sample_filename || 'modelo.pdf';
      mimeType = saved.sample_mime_type || 'application/pdf';
    } else {
      sendProblem(res, 422, 'Arquivo obrigatório', 'Envie um arquivo de exemplo para testar a extração.');
      return;
    }

    const sha256 = computeSha256Hex(buf);
    const extractedText = await extractDocumentText(buf, originalName, mimeType);
    const { models, clients, obligations } = loadMatcherContext(auth);

    let testModels = models;
    if (typeof req.body?.draft_model_json === 'string' && req.body.draft_model_json.trim()) {
      try {
        const draft = JSON.parse(req.body.draft_model_json);
        if (draft && typeof draft === 'object') {
          const draftModel: DocumentModel = {
            id: String(draft.id || 'draft-model'),
            code: String(draft.code || 'DRAFT').toUpperCase(),
            name: String(draft.name || 'Rascunho'),
            doc_kind: normalizeDocModelKind(draft.doc_kind),
            department_id: draft.department_id ? String(draft.department_id) : null,
            linked_template_id: draft.linked_template_id ? String(draft.linked_template_id) : null,
            vault_folder_name: draft.vault_folder_name ? String(draft.vault_folder_name) : null,
            identifier_keywords: Array.isArray(draft.identifier_keywords)
              ? draft.identifier_keywords.map(String)
              : [],
            field_rules: Array.isArray(draft.field_rules) ? draft.field_rules : [],
            auto_publish_on_high_confidence: false,
            active: true,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          testModels = [draftModel];
        }
      } catch {
        // Fallback to saved models
      }
    }

    const match = matchDocumentToObligation({
      filename: originalName,
      extractedText,
      models: testModels,
      clients,
      obligations,
    });
    const matchedClient = match.matched_client_id
      ? clients.find((c) => c.id === match.matched_client_id) || null
      : null;

    res.json({
      filename: originalName,
      file_sha256: sha256,
      extracted_text_preview: extractedText.slice(0, 6000),
      ...match,
      matched_client_name: matchedClient ? matchedClient.trade_name || matchedClient.legal_name : null,
    });
  },
);

officeRouter.get(
  '/smart-inbox',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const statusFilter = req.query.status ? String(req.query.status) : '';
    const rows = (
      statusFilter
        ? db
            .prepare(`${SMART_INBOX_QUERY} WHERE s.status = ? ORDER BY s.created_at DESC LIMIT 200`)
            .all(statusFilter)
        : db.prepare(`${SMART_INBOX_QUERY} ORDER BY s.created_at DESC LIMIT 200`).all()
    ) as Record<string, unknown>[];

    res.json({ data: rows.map(mapSmartInboxRow) });
  },
);

officeRouter.post(
  '/smart-inbox/upload',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  multiSafeUpload('files', 30),
  async (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const files = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : [];
    if (files.length === 0) {
      sendProblem(res, 422, 'Arquivos obrigatórios', 'Selecione ao menos um arquivo para a Caixa de Entrada.');
      return;
    }

    const batchId = newId();
    const iso = new Date().toISOString();
    const { models, clients, obligations } = loadMatcherContext(auth);

    // Pre-extract text with pdfjs-dist asynchronously before opening synchronous SQLite transaction
    const prepared = await Promise.all(
      files.map(async (file) => {
        const buf = file.buffer || Buffer.alloc(0);
        const sha256 = computeSha256Hex(buf);
        const extractedText = await extractDocumentText(buf, file.originalname, file.mimetype);
        return { file, buf, sha256, extractedText };
      }),
    );

    const createdIds: string[] = [];

    const tx = db.transaction(() => {
      for (const { file, buf, sha256, extractedText } of prepared) {
        const existingDup = db
          .prepare(
            `SELECT id, original_filename FROM smart_inbox_items
             WHERE file_sha256 = ? AND status IN ('pending_review', 'approved') LIMIT 1`,
          )
          .get(sha256) as { id: string; original_filename: string } | undefined;

        const match = matchDocumentToObligation({
          filename: file.originalname,
          extractedText,
          models,
          clients,
          obligations,
        });

        const signals = [...match.signals];
        let initialStatus: SmartInboxStatus = 'pending_review';
        if (existingDup) {
          initialStatus = 'duplicate';
          signals.unshift(`Duplicata SHA-256 detectada (igual a ${existingDup.original_filename})`);
        }

        const itemId = newId();
        db.prepare(
          `INSERT INTO smart_inbox_items (
             id, batch_id, original_filename, mime_type, size, storage_name, file_sha256,
             extracted_text_preview, matched_model_id, matched_client_id, matched_obligation_id,
             extracted_cnpj, extracted_competence, extracted_due_date, extracted_amount_cents,
             confidence_score, signals_json, status, uploaded_by, uploaded_by_name, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          itemId,
          batchId,
          file.originalname,
          file.mimetype || 'application/octet-stream',
          file.size || buf.length,
          file.filename,
          sha256,
          extractedText.slice(0, 600),
          match.matched_model_id,
          match.matched_client_id,
          match.matched_obligation_id,
          match.extracted_cnpj,
          match.extracted_competence,
          match.extracted_due_date,
          match.extracted_amount_cents,
          match.confidence_score,
          JSON.stringify(signals),
          initialStatus,
          auth.user_id,
          auth.name,
          iso,
        );
        createdIds.push(itemId);
      }
    });

    tx();

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'smart_inbox.batch_uploaded',
      entityType: 'smart_inbox',
      entityId: batchId,
      after: { files_count: createdIds.length },
    });

    const items = createdIds
      .map((id) => db.prepare(`${SMART_INBOX_QUERY} WHERE s.id = ?`).get(id) as Record<string, unknown> | undefined)
      .filter((r): r is Record<string, unknown> => Boolean(r))
      .map(mapSmartInboxRow);

    res.status(201).json({ batch_id: batchId, count: items.length, data: items });
  },
);

officeRouter.patch(
  '/smart-inbox/:id',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const itemId = req.params.id;
    const cur = db.prepare(`SELECT * FROM smart_inbox_items WHERE id = ?`).get(itemId) as
      | Record<string, unknown>
      | undefined;
    if (!cur) {
      sendProblem(res, 404, 'Não encontrado', 'Item da Caixa de Entrada não localizado.');
      return;
    }

    const matchedModelId =
      req.body?.matched_model_id !== undefined
        ? req.body.matched_model_id
          ? String(req.body.matched_model_id)
          : null
        : cur.matched_model_id
          ? String(cur.matched_model_id)
          : null;
    const matchedClientId =
      req.body?.matched_client_id !== undefined
        ? req.body.matched_client_id
          ? String(req.body.matched_client_id)
          : null
        : cur.matched_client_id
          ? String(cur.matched_client_id)
          : null;
    const extractedCompetence =
      req.body?.extracted_competence !== undefined
        ? req.body.extracted_competence
          ? String(req.body.extracted_competence).trim()
          : null
        : cur.extracted_competence
          ? String(cur.extracted_competence)
          : null;
    const extractedDueDate =
      req.body?.extracted_due_date !== undefined
        ? req.body.extracted_due_date
          ? String(req.body.extracted_due_date).slice(0, 10)
          : null
        : cur.extracted_due_date
          ? String(cur.extracted_due_date)
          : null;
    const extractedAmountCents =
      req.body?.extracted_amount_cents !== undefined
        ? req.body.extracted_amount_cents !== null && String(req.body.extracted_amount_cents).trim() !== ''
          ? Math.max(0, Math.round(Number(req.body.extracted_amount_cents)))
          : null
        : cur.extracted_amount_cents !== null && cur.extracted_amount_cents !== undefined
          ? Number(cur.extracted_amount_cents)
          : null;
    let matchedObligationId =
      req.body?.matched_obligation_id !== undefined
        ? req.body.matched_obligation_id
          ? String(req.body.matched_obligation_id)
          : null
        : cur.matched_obligation_id
          ? String(cur.matched_obligation_id)
          : null;

    // Auto-relink obligation if client/model/competence changed and obligation wasn't explicitly specified
    if (req.body?.matched_obligation_id === undefined && matchedClientId && matchedModelId) {
      const modelRow = db
        .prepare(`SELECT linked_template_id, code FROM document_models WHERE id = ?`)
        .get(matchedModelId) as { linked_template_id: string | null; code: string } | undefined;
      if (modelRow) {
        const obCandidate = (
          modelRow.linked_template_id
            ? db
                .prepare(
                  `SELECT id FROM client_obligations
                   WHERE client_id = ? AND template_id = ? AND (? IS NULL OR competence = ?)
                   ORDER BY CASE WHEN status != 'done' THEN 0 ELSE 1 END, due_date DESC LIMIT 1`,
                )
                .get(matchedClientId, modelRow.linked_template_id, extractedCompetence, extractedCompetence)
            : db
                .prepare(
                  `SELECT o.id FROM client_obligations o
                   JOIN obligation_templates t ON t.id = o.template_id
                   WHERE o.client_id = ? AND upper(t.code) = upper(?) AND (? IS NULL OR o.competence = ?)
                   ORDER BY CASE WHEN o.status != 'done' THEN 0 ELSE 1 END, o.due_date DESC LIMIT 1`,
                )
                .get(matchedClientId, modelRow.code, extractedCompetence, extractedCompetence)
        ) as { id: string } | undefined;
        matchedObligationId = obCandidate?.id || null;
      }
    }

    const nextStatus: SmartInboxStatus =
      req.body?.status === 'pending_review' ||
      req.body?.status === 'rejected' ||
      req.body?.status === 'duplicate'
        ? req.body.status
        : (cur.status as SmartInboxStatus);

    db.prepare(
      `UPDATE smart_inbox_items
       SET matched_model_id = ?, matched_client_id = ?, matched_obligation_id = ?,
           extracted_competence = ?, extracted_due_date = ?, extracted_amount_cents = ?,
           status = ?
       WHERE id = ?`,
    ).run(
      matchedModelId,
      matchedClientId,
      matchedObligationId,
      extractedCompetence,
      extractedDueDate,
      extractedAmountCents,
      nextStatus,
      itemId,
    );

    const updated = db
      .prepare(`${SMART_INBOX_QUERY} WHERE s.id = ?`)
      .get(itemId) as Record<string, unknown>;
    res.json(mapSmartInboxRow(updated));
  },
);

function approveSmartInboxItemTx(
  auth: NonNullable<AuthedRequest['auth']>,
  itemId: string,
  iso: string,
): { ok: true; item: SmartInboxItem } | { ok: false; reason: string } {
  const row = db
    .prepare(`${SMART_INBOX_QUERY} WHERE s.id = ?`)
    .get(itemId) as Record<string, unknown> | undefined;
  if (!row) return { ok: false, reason: 'Item não localizado.' };
  if (row.status === 'approved') return { ok: false, reason: 'Item já aprovado anteriormente.' };

  const clientId = row.matched_client_id ? String(row.matched_client_id) : null;
  if (!clientId) {
    return { ok: false, reason: 'Selecione o cliente antes de aprovar este documento.' };
  }
  if (!canAccessClient(auth, clientId)) {
    return { ok: false, reason: 'Sem permissão para publicar documentos para este cliente.' };
  }

  const modelId = row.matched_model_id ? String(row.matched_model_id) : null;
  const modelRow = modelId
    ? (db.prepare(`SELECT * FROM document_models WHERE id = ?`).get(modelId) as Record<string, unknown> | undefined)
    : undefined;
  const docKind = modelRow ? normalizeDocModelKind(modelRow.doc_kind) : 'tax_guide';
  const deliveryMode: ObligationDeliveryMode = docKind === 'tax_guide' ? 'client_tax' : 'client_doc';
  const competence = row.extracted_competence
    ? String(row.extracted_competence)
    : iso.slice(0, 7);
  const dueDate = row.extracted_due_date
    ? String(row.extracted_due_date)
    : iso.slice(0, 10);
  const amountCents =
    row.extracted_amount_cents !== null && row.extracted_amount_cents !== undefined
      ? Number(row.extracted_amount_cents)
      : null;

  const docCategory: DocumentCategory =
    docKind === 'payroll_doc' ? 'DP' : docKind === 'accounting_report' ? 'CONTABIL' : 'FISCAL';
  const folderPath = modelRow?.vault_folder_name
    ? String(modelRow.vault_folder_name)
    : deliveryMode === 'client_tax'
      ? `Fiscal / Guias ${modelRow?.code || 'Impostos'}`
      : `Documentos / ${modelRow?.code || 'Entregas'}`;

  const folderId = ensureClientVaultFolder(
    clientId,
    folderPath,
    auth.user_id,
    auth.name,
    true,
    docCategory,
  );

  // 1. Insert approved document into Client Vault (never pollutes Triage queue)
  const docId = newId();
  db.prepare(
    `INSERT INTO documents (
       id, client_id, parent_folder_id, name, mime_type, size, is_folder, client_visible,
       review_status, review_note, reviewed_by, reviewed_by_name, reviewed_at,
       category, competence, storage_name, uploaded_by, uploaded_by_name, modified_at
     ) VALUES (?, ?, ?, ?, ?, ?, 0, 1, 'APPROVED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    docId,
    clientId,
    folderId,
    String(row.original_filename),
    String(row.mime_type || 'application/octet-stream'),
    Number(row.size || 0),
    'Publicado automaticamente via Caixa de Entrada Inteligente.',
    auth.user_id,
    auth.name,
    iso,
    docCategory,
    competence,
    String(row.storage_name),
    auth.user_id,
    auth.name,
    iso,
  );

  let obId = row.matched_obligation_id ? String(row.matched_obligation_id) : null;
  let isRectification = false;

  if (obId) {
    const obRow = db
      .prepare(`SELECT published_to_client_at, due_date, tax_amount_cents FROM client_obligations WHERE id = ?`)
      .get(obId) as
      | { published_to_client_at: string | null; due_date: string; tax_amount_cents: number | null }
      | undefined;
    if (obRow) {
      isRectification = Boolean(obRow.published_to_client_at);
      db.prepare(
        `UPDATE client_obligations
         SET status = 'done', done_at = ?, done_by = ?,
             due_date = ?, document_id = ?,
             published_to_client_at = COALESCE(published_to_client_at, ?),
             tax_amount_cents = COALESCE(?, tax_amount_cents),
             rectified_at = CASE WHEN published_to_client_at IS NOT NULL THEN ? ELSE rectified_at END
         WHERE id = ?`,
      ).run(
        iso,
        auth.name,
        row.extracted_due_date ? dueDate : obRow.due_date,
        docId,
        iso,
        amountCents,
        iso,
        obId,
      );
      db.prepare(
        `UPDATE fiscal_tasks SET status = 'DONE', completed_at = ?, completed_by = ?
         WHERE obligation_id = ? AND status != 'DONE'`,
      ).run(iso, auth.name, obId);
    } else {
      obId = null;
    }
  }

  // If no open obligation existed, create a published one-off delivery so it appears in the Client Portal
  if (!obId) {
    let tplId = modelRow?.linked_template_id ? String(modelRow.linked_template_id) : null;
    if (!tplId) {
      const code = `${String(modelRow?.code || 'DOC').slice(0, 12)}-${newId().slice(0, 4).toUpperCase()}`;
      tplId = newId();
      db.prepare(
        `INSERT INTO obligation_templates (
           id, code, name, scope, jurisdiction, department_id, due_rule_json,
           regimes_json, reminder_days_before, reminder_channels_json, auto_task_days_before,
           delivery_mode, competence_offset, target_scope, target_client_ids_json,
           vault_folder_name, client_reminder_days_before, active, created_at
         ) VALUES (?, ?, ?, ?, 'Nacional', ?, ?, '[]', 5, '["email"]', 7, ?, 0, 'selected_clients', ?, ?, 3, 1, ?)`,
      ).run(
        tplId,
        code,
        String(modelRow?.name || row.original_filename),
        docKind === 'payroll_doc' ? 'TRABALHISTA' : 'FEDERAL',
        modelRow?.department_id ? String(modelRow.department_id) : null,
        JSON.stringify({ day: Number(dueDate.slice(8, 10)) || 20, frequency: 'once', business_day_adjust: 'none' }),
        deliveryMode,
        JSON.stringify([clientId]),
        folderPath,
        iso,
      );
    }
    obId = newId();
    db.prepare(
      `INSERT INTO client_obligations (
         id, client_id, template_id, competence, due_date, status,
         done_at, done_by, document_id, published_to_client_at, tax_amount_cents, completion_note
       ) VALUES (?, ?, ?, ?, ?, 'done', ?, ?, ?, ?, ?, ?)`,
    ).run(
      obId,
      clientId,
      tplId,
      competence,
      dueDate,
      iso,
      auth.name,
      docId,
      iso,
      amountCents,
      'Enviado via Caixa de Entrada Inteligente.',
    );
  }

  db.prepare(
    `UPDATE smart_inbox_items
     SET status = 'approved', matched_obligation_id = ?, processed_at = ?, processed_by = ?
     WHERE id = ?`,
  ).run(obId, iso, auth.name, itemId);

  const clientUsers = db
    .prepare(`SELECT user_id FROM client_users WHERE client_id = ?`)
    .all(clientId) as { user_id: string }[];
  const labelTitle = modelRow ? String(modelRow.name) : String(row.original_filename);
  for (const cu of clientUsers) {
    createNotification({
      userId: cu.user_id,
      type: deliveryMode === 'client_tax' ? 'tax.published' : 'document.delivered',
      title:
        deliveryMode === 'client_tax'
          ? `Guia ${isRectification ? 'Retificada' : 'Disponível'}: ${labelTitle}`
          : `Documento Entregue: ${labelTitle}`,
      body: `Competência ${competence} • Prazo ${dueDate.split('-').reverse().join('/')}.`,
      entityType: 'obligation',
      entityId: obId,
    });
  }

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'smart_inbox.approved',
    entityType: 'smart_inbox',
    entityId: itemId,
    after: { client_id: clientId, obligation_id: obId, document_id: docId, is_rectification: isRectification },
  });

  const fresh = db
    .prepare(`${SMART_INBOX_QUERY} WHERE s.id = ?`)
    .get(itemId) as Record<string, unknown>;
  return { ok: true, item: mapSmartInboxRow(fresh) };
}

officeRouter.post(
  '/smart-inbox/:id/approve',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  async (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const iso = new Date().toISOString();
    const tx = db.transaction(() => approveSmartInboxItemTx(auth, req.params.id, iso));
    const result = tx();

    if (!result.ok) {
      sendProblem(res, 422, 'Não foi possível aprovar', result.reason);
      return;
    }

    const notifyEmail = req.body?.notify_email === true || req.body?.notify_email === 'true';
    const notifyWhatsapp = req.body?.notify_whatsapp === true || req.body?.notify_whatsapp === 'true';
    let externalDelivery = undefined;
    if ((notifyEmail || notifyWhatsapp) && result.item.matched_client_id) {
      const obRow = result.item.matched_obligation_id
        ? (db
            .prepare(`SELECT document_id, due_date, tax_amount_cents FROM client_obligations WHERE id = ?`)
            .get(result.item.matched_obligation_id) as
            | { document_id: string | null; due_date: string; tax_amount_cents: number | null }
            | undefined)
        : undefined;
      externalDelivery = await dispatchObligationExternalNotifications({
        actorName: auth.name,
        clientId: result.item.matched_client_id,
        obligationId: result.item.matched_obligation_id,
        title: result.item.matched_model_name || result.item.original_filename,
        competence: result.item.extracted_competence || iso.slice(0, 7),
        dueDate: obRow?.due_date || result.item.extracted_due_date || iso.slice(0, 10),
        taxAmountCents: obRow?.tax_amount_cents ?? result.item.extracted_amount_cents ?? null,
        deliveryMode: result.item.matched_model_kind === 'payroll_doc' ? 'client_doc' : 'client_tax',
        documentId: obRow?.document_id || null,
        notifyEmail,
        notifyWhatsapp,
      });
    }

    res.json({
      ...result.item,
      external_delivery: externalDelivery,
    });
  },
);

officeRouter.post(
  '/smart-inbox/approve-batch',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  async (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const rawIds = req.body?.item_ids;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      sendProblem(res, 422, 'Seleção obrigatória', 'Selecione ao menos um item para aprovar em lote.');
      return;
    }

    const notifyEmail = req.body?.notify_email === true || req.body?.notify_email === 'true';
    const notifyWhatsapp = req.body?.notify_whatsapp === true || req.body?.notify_whatsapp === 'true';

    const ids = Array.from(new Set(rawIds.map(String).filter(Boolean))).slice(0, 50);

    // Anti-ban guardrail: max 10 items per batch when WhatsApp is enabled
    const MAX_WHATSAPP_BATCH = 10;
    if (notifyWhatsapp && ids.length > MAX_WHATSAPP_BATCH) {
      sendProblem(
        res,
        422,
        'Limite anti-ban excedido',
        `Por segurança anti-ban do WhatsApp, a aprovação em lote com envio via WhatsApp aceita no máximo ${MAX_WHATSAPP_BATCH} documentos por vez (selecionados: ${ids.length}). Reduza a seleção ou desmarque WhatsApp.`,
      );
      return;
    }

    const iso = new Date().toISOString();
    const approved: SmartInboxItem[] = [];
    const skipped: Array<{ id: string; reason: string }> = [];

    const tx = db.transaction(() => {
      for (const id of ids) {
        const r = approveSmartInboxItemTx(auth, id, iso);
        if (r.ok) approved.push(r.item);
        else skipped.push({ id, reason: r.reason });
      }
    });
    tx();

    let emailDispatched = 0;
    let whatsappDispatched = 0;
    if (notifyEmail || notifyWhatsapp) {
      let waSentIndex = 0;
      for (const item of approved) {
        if (!item.matched_client_id) continue;
        // Anti-ban cadence: random 4–8s pause between consecutive WhatsApp dispatches
        if (notifyWhatsapp && waSentIndex > 0 && process.env.NODE_ENV !== 'test') {
          const delayMs = 4000 + Math.floor(Math.random() * 4000);
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
        const obRow = item.matched_obligation_id
          ? (db
              .prepare(`SELECT document_id, due_date, tax_amount_cents FROM client_obligations WHERE id = ?`)
              .get(item.matched_obligation_id) as
              | { document_id: string | null; due_date: string; tax_amount_cents: number | null }
              | undefined)
          : undefined;
        const delivery = await dispatchObligationExternalNotifications({
          actorName: auth.name,
          clientId: item.matched_client_id,
          obligationId: item.matched_obligation_id,
          title: item.matched_model_name || item.original_filename,
          competence: item.extracted_competence || iso.slice(0, 7),
          dueDate: obRow?.due_date || item.extracted_due_date || iso.slice(0, 10),
          taxAmountCents: obRow?.tax_amount_cents ?? item.extracted_amount_cents ?? null,
          deliveryMode: item.matched_model_kind === 'payroll_doc' ? 'client_doc' : 'client_tax',
          documentId: obRow?.document_id || null,
          notifyEmail,
          notifyWhatsapp,
        });
        if (delivery.email_status === 'smtp_sent' || delivery.email_status === 'outbox_stored') {
          emailDispatched += 1;
        }
        if (delivery.whatsapp_status === 'smtp_sent' || delivery.whatsapp_status === 'outbox_stored') {
          whatsappDispatched += 1;
          waSentIndex += 1;
        }
      }
    }

    res.json({
      approved_count: approved.length,
      skipped_count: skipped.length,
      email_dispatched: emailDispatched,
      whatsapp_dispatched: whatsappDispatched,
      approved,
      skipped,
    });
  },
);

officeRouter.delete(
  '/smart-inbox/:id',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const cur = db
      .prepare(`SELECT original_filename FROM smart_inbox_items WHERE id = ?`)
      .get(req.params.id) as { original_filename: string } | undefined;
    if (!cur) {
      sendProblem(res, 404, 'Não encontrado', 'Item da Caixa de Entrada não localizado.');
      return;
    }
    db.prepare(`DELETE FROM smart_inbox_items WHERE id = ?`).run(req.params.id);
    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'smart_inbox.deleted',
      entityType: 'smart_inbox',
      entityId: req.params.id,
      before: cur,
    });
    res.status(204).end();
  },
);
