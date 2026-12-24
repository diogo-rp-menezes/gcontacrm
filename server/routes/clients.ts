import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  requireAuth,
  requireAuthOrDownloadTicket,
  requireRoles,
  sendProblem,
  type AuthedRequest,
} from '../auth';
import {
  canAccessClient,
  canAccessFiscalTask,
  canAccessObligation,
  canAccessRequest,
  createNotification,
  db,
  getAccessibleClientsScope,
  getClientPermissions,
  newId,
  newSecureToken,
  resolveOfficeId,
  syncObligationsForClients,
  UPLOADS_DIR,
  writeAuditLog,
  type AuthContext,
} from '../db';
import { singleSafeUpload } from '../upload';
import { storageProvider, streamStoredDownload } from '../storage';
import { lookupCnpj } from '../connectors/cnpj';
import { encryptSecret } from '../crypto';
import { hashPassword, verifyPassword } from '../nativeServices';
import { DEMO_DEFAULT_PASSWORD } from '../seed';
import { generateTotpSecret } from '../totp';
import {
  computeSlaStatus,
  deriveShareRoleFromPermissions,
  maskCpf,
  validateCPF,
  validateDocument,
} from '../../src/lib/domain';
import {
  evaluateClientHealth,
  isValidClientNoteCategory,
} from '../../src/lib/clientHealth';
import {
  computeShareStatus,
  filterShares,
  formatMaskIp,
  summarizeSharesHub,
  validateMaxAccesses,
  validateSharePasscode,
  type SharesStatusFilter,
} from '../../src/lib/sharesHub';
import {
  buildDefaultOnboardingTemplate,
  computeOnboardingProgress,
  parseClientCsv,
  summarizeOnboardingHub,
} from '../../src/lib/clientOnboarding';
import type {
  Assignment,
  AuditLog,
  BulkDocumentReviewSkippedItem,
  Client,
  ClientHealthSummary,
  ClientNote,
  ClientNoteCategory,
  ClientImportBatch,
  ClientOnboardingDetail,
  ClientOnboardingStep,
  ClientOnboardingSummaryItem,
  ClientOverview360,
  ClientPartner,
  ClientPermissions,
  ClientStatus,
  CompanySize,
  CsvImportResult,
  DocumentCategory,
  DocumentItem,
  DocumentPendency,
  DocumentPendencyStatus,
  OnboardingHubResponse,
  OnboardingStepCategory,
  OnboardingStepStatus,
  DocumentReviewStatus,
  DocumentShare,
  DocumentShareDetail,
  DocumentShareEvent,
  DocumentShareEventType,
  DocumentSharePreview,
  DocumentType,
  FiscalTask,
  FiscalTaskPriority,
  FiscalTaskStatus,
  Obligation,
  ObligationStatus,
  RequestPriority,
  RequestStatus,
  ServiceRequest,
  TaxCalendarScope,
  TaxRegime,
} from '../../src/types/crm';

export const clientsRouter = Router();

function loadClientAssignments(clientId: string): Assignment[] {
  const rows = db
    .prepare(
      `SELECT ca.department_id, d.name as department_name,
              ca.employee_id, e1.name as employee_name,
              ca.backup_employee_id, e2.name as backup_employee_name
       FROM client_assignments ca
       JOIN departments d ON d.id = ca.department_id
       JOIN employees e1 ON e1.id = ca.employee_id
       LEFT JOIN employees e2 ON e2.id = ca.backup_employee_id
       WHERE ca.client_id = ? AND ca.ends_at IS NULL
       ORDER BY d.name ASC`,
    )
    .all(clientId) as Record<string, unknown>[];

  return rows.map((r) => ({
    department_id: String(r.department_id),
    department_name: String(r.department_name),
    employee_id: String(r.employee_id),
    employee_name: String(r.employee_name),
    backup_employee_id: r.backup_employee_id ? String(r.backup_employee_id) : null,
    backup_employee_name: r.backup_employee_name ? String(r.backup_employee_name) : null,
  }));
}

function loadClientAssignmentsMap(): Map<string, Assignment[]> {
  const rows = db
    .prepare(
      `SELECT ca.client_id, ca.department_id, d.name as department_name,
              ca.employee_id, e1.name as employee_name,
              ca.backup_employee_id, e2.name as backup_employee_name
       FROM client_assignments ca
       JOIN departments d ON d.id = ca.department_id
       JOIN employees e1 ON e1.id = ca.employee_id
       LEFT JOIN employees e2 ON e2.id = ca.backup_employee_id
       WHERE ca.ends_at IS NULL
       ORDER BY d.name ASC`,
    )
    .all() as Record<string, unknown>[];

  const byClient = new Map<string, Assignment[]>();
  for (const r of rows) {
    const cid = String(r.client_id);
    let list = byClient.get(cid);
    if (!list) {
      list = [];
      byClient.set(cid, list);
    }
    list.push({
      department_id: String(r.department_id),
      department_name: String(r.department_name),
      employee_id: String(r.employee_id),
      employee_name: String(r.employee_name),
      backup_employee_id: r.backup_employee_id ? String(r.backup_employee_id) : null,
      backup_employee_name: r.backup_employee_name ? String(r.backup_employee_name) : null,
    });
  }
  return byClient;
}

function mapClientRow(
  row: Record<string, unknown>,
  temporaryAccess = false,
  preloadedAssignments?: Map<string, Assignment[]>,
): Client {
  let secondary: string[] = [];
  let address: Record<string, unknown> = {};
  try {
    secondary = JSON.parse(String(row.secondary_cnaes || '[]'));
  } catch {
    secondary = [];
  }
  try {
    address = JSON.parse(String(row.address_json || '{}'));
  } catch {
    address = {};
  }

  const id = String(row.id);
  return {
    id,
    document_type: row.document_type as DocumentType,
    document: String(row.document),
    legal_name: String(row.legal_name),
    trade_name: String(row.trade_name || ''),
    tax_regime: row.tax_regime as TaxRegime,
    company_size: (row.company_size as CompanySize) || 'ME',
    legal_nature: String(row.legal_nature || ''),
    main_cnae: String(row.main_cnae || ''),
    secondary_cnaes: secondary,
    state_registration: String(row.state_registration || ''),
    municipal_registration: String(row.municipal_registration || ''),
    opened_at: String(row.opened_at || ''),
    email: String(row.email || ''),
    phone: String(row.phone || ''),
    notify_whatsapp_guides: Boolean(row.notify_whatsapp_guides),
    address,
    notes: String(row.notes || ''),
    status: (row.status as ClientStatus) || 'active',
    assignments: preloadedAssignments ? preloadedAssignments.get(id) ?? [] : loadClientAssignments(id),
    temporary_access: temporaryAccess,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function syncClientPortalUserAccount(params: {
  clientId: string;
  email: string;
  displayName: string;
  phone?: string;
  active: boolean;
  initialPassword?: string;
}): void {
  const normalizedEmail = params.email.trim().toLowerCase();
  if (!normalizedEmail) return;

  const iso = new Date().toISOString();
  const desiredStatus = params.active ? 'active' : 'inactive';

  const linkRow = db
    .prepare(`SELECT id, user_id FROM client_users WHERE client_id = ? AND is_primary = 1 LIMIT 1`)
    .get(params.clientId) as { id: string; user_id: string } | undefined;

  if (linkRow) {
    const emailConflict = db
      .prepare(`SELECT id FROM users WHERE lower(email) = ? AND id != ? LIMIT 1`)
      .get(normalizedEmail, linkRow.user_id) as { id: string } | undefined;

    if (!emailConflict) {
      db.prepare(
        `UPDATE users SET email = ?, name = ?, status = ?, updated_at = ? WHERE id = ?`,
      ).run(normalizedEmail, params.displayName, desiredStatus, iso, linkRow.user_id);
    } else {
      db.prepare(
        `UPDATE users SET name = ?, status = ?, updated_at = ? WHERE id = ?`,
      ).run(params.displayName, desiredStatus, iso, linkRow.user_id);
    }

    db.prepare(`UPDATE client_users SET name = ?, phone = ? WHERE id = ?`).run(
      params.displayName,
      params.phone || '',
      linkRow.id,
    );

    if (!params.active) {
      db.prepare(`UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ?`).run(linkRow.user_id);
    }
    return;
  }

  let existingUser = db
    .prepare(`SELECT id, role FROM users WHERE lower(email) = ? LIMIT 1`)
    .get(normalizedEmail) as { id: string; role: string } | undefined;

  let userId: string;
  if (existingUser) {
    if (existingUser.role !== 'client_user') {
      return;
    }
    userId = existingUser.id;
    db.prepare(
      `UPDATE users SET name = ?, status = ?, updated_at = ? WHERE id = ?`,
    ).run(params.displayName, desiredStatus, iso, userId);
  } else {
    userId = newId();
    const passHash = hashPassword(params.initialPassword || DEMO_DEFAULT_PASSWORD);
    db.prepare(
      `INSERT INTO users (id, email, name, password_hash, role, totp_enabled, totp_secret, ical_token, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'client_user', 1, ?, ?, ?, ?, ?)`,
    ).run(
      userId,
      normalizedEmail,
      params.displayName,
      passHash,
      encryptSecret(generateTotpSecret()),
      newSecureToken(18),
      desiredStatus,
      iso,
      iso,
    );
  }

  db.prepare(
    `INSERT INTO client_users (id, client_id, user_id, name, phone, is_primary)
     VALUES (?, ?, ?, ?, ?, 1)`,
  ).run(newId(), params.clientId, userId, params.displayName, params.phone || '');
}

clientsRouter.get('/clients', requireAuth, (req: AuthedRequest, res) => {
  const ctx = req.auth!;
  const scope = getAccessibleClientsScope(ctx);
  const q = String(req.query.q || '').trim().toLowerCase();
  const statusFilter = String(req.query.status || 'active');
  const regimeFilter = String(req.query.tax_regime || '');

  const officeId = resolveOfficeId(ctx);
  const rows = db
    .prepare(`SELECT * FROM clients WHERE COALESCE(office_id, 'default') = ? ORDER BY legal_name ASC`)
    .all(officeId) as Record<string, unknown>[];

  const assignmentsMap = loadClientAssignmentsMap();
  const filtered = rows
    .filter((r) => {
      const id = String(r.id);
      if (!scope.unrestricted && !scope.allIds.has(id)) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (regimeFilter && r.tax_regime !== regimeFilter) return false;
      if (q) {
        const hay = `${r.legal_name} ${r.trade_name} ${r.document} ${r.email}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .map((r) => mapClientRow(r, scope.temporaryIds.has(String(r.id)), assignmentsMap));

  const total = filtered.length;
  const rawPerPage = Number(req.query.per_page ?? req.query.page_size);
  const rawPage = Number(req.query.page);
  const hasPagination =
    (Number.isFinite(rawPerPage) && rawPerPage > 0) || (Number.isFinite(rawPage) && rawPage > 0);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.trunc(rawPage) : 1;
  const perPage = hasPagination
    ? Math.max(1, Math.min(200, Number.isFinite(rawPerPage) && rawPerPage > 0 ? Math.trunc(rawPerPage) : 25))
    : total;
  const pagedData = hasPagination
    ? filtered.slice((page - 1) * perPage, page * perPage)
    : filtered;

  res.json({
    data: pagedData,
    page,
    page_size: perPage,
    total,
    meta: {
      total,
      page,
      per_page: perPage,
      total_pages: perPage > 0 ? Math.max(1, Math.ceil(total / perPage)) : 1,
    },
  });
});

function mapClientNoteRow(row: Record<string, unknown>): ClientNote {
  return {
    id: String(row.id),
    client_id: String(row.client_id),
    author_user_id: String(row.author_user_id),
    author_name: String(row.author_name),
    category: (isValidClientNoteCategory(row.category) ? row.category : 'geral') as ClientNoteCategory,
    content: String(row.content),
    pinned: Boolean(row.pinned),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function buildClientHealthSummary(
  clientId: string,
  auth: AuthContext,
  scope: { unrestricted: boolean; allIds: Set<string> },
  activeDepartmentsCount: number,
  todayIso: string,
  sevenDaysIso: string,
): ClientHealthSummary {
  const reqRows = db
    .prepare(
      `SELECT id, client_id, department_id, assignee_id, status, due_at
       FROM requests
       WHERE client_id = ? AND status NOT IN ('DONE', 'CANCELLED')`,
    )
    .all(clientId) as {
    id: string;
    client_id: string;
    department_id: string;
    assignee_id: string | null;
    status: RequestStatus;
    due_at: string;
  }[];

  let openRequests = 0;
  let lateRequests = 0;
  let atRiskRequests = 0;
  let waitingClientRequests = 0;

  for (const r of reqRows) {
    if (!canAccessRequest(auth, r, scope)) continue;
    openRequests += 1;
    const sla = computeSlaStatus(r.status, r.due_at);
    if (sla === 'late') lateRequests += 1;
    else if (sla === 'at_risk') atRiskRequests += 1;
    if (r.status === 'WAITING_CLIENT') waitingClientRequests += 1;
  }

  const obRows = db
    .prepare(
      `SELECT o.id, o.client_id, o.due_date, o.status, t.department_id
       FROM client_obligations o
       JOIN obligation_templates t ON t.id = o.template_id
       WHERE o.client_id = ? AND o.status != 'done'`,
    )
    .all(clientId) as {
    id: string;
    client_id: string;
    due_date: string;
    status: ObligationStatus;
    department_id: string | null;
  }[];

  let pendingObligations = 0;
  let lateObligations = 0;
  let upcomingObligations7d = 0;

  for (const ob of obRows) {
    if (!canAccessObligation(auth, ob, scope)) continue;
    const isLate = ob.status === 'late' || ob.due_date < todayIso;
    if (isLate) {
      lateObligations += 1;
    } else {
      pendingObligations += 1;
      if (ob.due_date >= todayIso && ob.due_date <= sevenDaysIso) {
        upcomingObligations7d += 1;
      }
    }
  }

  const taskRows = db
    .prepare(
      `SELECT id, client_id, department_id, assignee_id, due_date, priority, status
       FROM fiscal_tasks
       WHERE client_id = ? AND status != 'DONE'`,
    )
    .all(clientId) as {
    id: string;
    client_id: string;
    department_id: string;
    assignee_id: string | null;
    due_date: string;
    priority: FiscalTaskPriority;
    status: FiscalTaskStatus;
  }[];

  let openFiscalTasks = 0;
  let urgentFiscalTasks = 0;
  for (const ft of taskRows) {
    if (!canAccessFiscalTask(auth, ft, scope)) continue;
    openFiscalTasks += 1;
    if (ft.priority === 'URGENT' || ft.due_date < todayIso) {
      urgentFiscalTasks += 1;
    }
  }

  const docVisibilityClause = auth.role === 'client_user' ? 'AND client_visible = 1' : '';
  const docsCountRow = db
    .prepare(
      `SELECT COUNT(*) as c FROM documents WHERE client_id = ? AND is_folder = 0 ${docVisibilityClause}`,
    )
    .get(clientId) as { c: number };

  const activeSharesRow = db
    .prepare(`SELECT COUNT(*) as c FROM document_shares WHERE client_id = ? AND revoked = 0`)
    .get(clientId) as { c: number };

  const assignedDeptsRow = db
    .prepare(
      `SELECT COUNT(DISTINCT department_id) as c FROM client_assignments WHERE client_id = ? AND ends_at IS NULL`,
    )
    .get(clientId) as { c: number };

  const notesCountRow =
    auth.role === 'client_user'
      ? { c: 0 }
      : (db
          .prepare(`SELECT COUNT(*) as c FROM client_notes WHERE client_id = ?`)
          .get(clientId) as { c: number });

  const lastActRow = db
    .prepare(
      `SELECT MAX(created_at) as last_at FROM audit_logs
       WHERE (entity_type = 'client' AND entity_id = ?)
          OR (entity_type = 'request' AND entity_id IN (SELECT id FROM requests WHERE client_id = ?))`,
    )
    .get(clientId, clientId) as { last_at: string | null } | undefined;

  return evaluateClientHealth(clientId, {
    open_requests: openRequests,
    late_requests: lateRequests,
    at_risk_requests: atRiskRequests,
    waiting_client_requests: waitingClientRequests,
    pending_obligations: pendingObligations,
    late_obligations: lateObligations,
    upcoming_obligations_7d: upcomingObligations7d,
    open_fiscal_tasks: openFiscalTasks,
    urgent_fiscal_tasks: urgentFiscalTasks,
    documents_count: Number(docsCountRow?.c || 0),
    active_shares_count: Number(activeSharesRow?.c || 0),
    missing_departments_count: Math.max(
      0,
      activeDepartmentsCount - Number(assignedDeptsRow?.c || 0),
    ),
    notes_count: Number(notesCountRow?.c || 0),
    last_activity_at: lastActRow?.last_at ?? null,
  });
}

clientsRouter.get(
  '/clients/lookup-cnpj/:cnpj',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  async (req: AuthedRequest, res) => {
    const result = await lookupCnpj(String(req.params.cnpj || ''));
    if (!result.ok) {
      sendProblem(res, result.status, 'Consulta CNPJ', result.detail);
      return;
    }
    res.json(result.data);
  },
);

clientsRouter.get('/clients/portfolio-health', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const scope = getAccessibleClientsScope(auth);
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const sevenDaysIso = new Date(now.getTime() + 7 * 86_400_000).toISOString().slice(0, 10);

  const activeDeptRow = db
    .prepare(`SELECT COUNT(*) as c FROM departments WHERE active = 1`)
    .get() as { c: number };
  const activeDepartmentsCount = Number(activeDeptRow?.c || 0);

  const clientRows = db
    .prepare(`SELECT id FROM clients WHERE status = 'active' ORDER BY legal_name ASC`)
    .all() as { id: string }[];

  const summaries: ClientHealthSummary[] = [];
  for (const c of clientRows) {
    if (!scope.unrestricted && !scope.allIds.has(c.id)) continue;
    summaries.push(
      buildClientHealthSummary(
        c.id,
        auth,
        scope,
        activeDepartmentsCount,
        todayIso,
        sevenDaysIso,
      ),
    );
  }

  res.json({ data: summaries });
});

clientsRouter.post(
  '/clients',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const body = req.body || {};
    const docType: DocumentType = body.document_type === 'CPF' ? 'CPF' : 'CNPJ';
    const validation = validateDocument(docType, String(body.document || ''));

    if (!validation.valid) {
      sendProblem(res, 422, 'Documento inválido', validation.error || 'CNPJ/CPF inválido.', [
        { field: 'document', message: validation.error || 'Documento inválido.' },
      ]);
      return;
    }

    const legalName = String(body.legal_name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    if (!legalName || !email) {
      sendProblem(res, 422, 'Campos obrigatórios', 'Razão social e e-mail são obrigatórios.');
      return;
    }

    const exists = db
      .prepare(`SELECT id FROM clients WHERE document = ?`)
      .get(validation.normalized);
    if (exists) {
      sendProblem(res, 409, 'Conflito', 'Já existe um cliente cadastrado com este CNPJ/CPF.');
      return;
    }

    const id = newId();
    const now = new Date();
    const iso = now.toISOString();
    const taxRegime: TaxRegime = body.tax_regime || 'SIMPLES';
    const companySize: CompanySize = body.company_size || 'ME';
    const tradeName = String(body.trade_name || '').trim();
    const phone = String(body.phone || '').trim();
    const notifyWhatsappGuides = body.notify_whatsapp_guides ? 1 : 0;

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO clients (
          id, office_id, document_type, document, legal_name, trade_name, tax_regime, company_size,
          legal_nature, main_cnae, secondary_cnaes, state_registration, municipal_registration,
          opened_at, email, phone, notify_whatsapp_guides, address_json, notes, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
      ).run(
        id,
        resolveOfficeId(auth),
        docType,
        validation.normalized,
        legalName,
        tradeName,
        taxRegime,
        companySize,
        String(body.legal_nature || '').trim(),
        String(body.main_cnae || '').trim(),
        JSON.stringify(Array.isArray(body.secondary_cnaes) ? body.secondary_cnaes : []),
        String(body.state_registration || '').trim(),
        String(body.municipal_registration || '').trim(),
        String(body.opened_at || '').trim(),
        email,
        phone,
        notifyWhatsappGuides,
        JSON.stringify(body.address || {}),
        String(body.notes || '').trim(),
        iso,
        iso,
      );

      db.prepare(
        `INSERT INTO client_permissions (client_id, can_view, can_upload, can_create_folder, can_delete)
         VALUES (?, 1, 1, 0, 0)`,
      ).run(id);

      if (auth.employee_id) {
        const emp = db
          .prepare(`SELECT department_id FROM employees WHERE id = ?`)
          .get(auth.employee_id) as { department_id: string } | undefined;
        if (emp) {
          db.prepare(
            `INSERT OR IGNORE INTO client_assignments (id, client_id, department_id, employee_id, backup_employee_id, starts_at, ends_at)
             VALUES (?, ?, ?, ?, NULL, ?, NULL)`,
          ).run(newId(), id, emp.department_id, auth.employee_id, iso);
        }
      }

      syncClientPortalUserAccount({
        clientId: id,
        email,
        displayName: tradeName || legalName,
        phone,
        active: true,
        initialPassword: body.initial_password ? String(body.initial_password) : undefined,
      });

      writeAuditLog({
        actorUserId: auth.user_id,
        actorName: auth.name,
        action: 'client.created',
        entityType: 'client',
        entityId: id,
        after: { document: validation.normalized, legal_name: legalName, tax_regime: taxRegime, email },
      });
    });

    tx();
    seedOnboardingStepsForClient(id, taxRegime, now);
    syncObligationsForClients(now.getFullYear(), now.getMonth() + 1, id);

    const created = db.prepare(`SELECT * FROM clients WHERE id = ?`).get(id) as Record<
      string,
      unknown
    >;
    res.status(201).json(mapClientRow(created));
  },
);

clientsRouter.get('/clients/:id', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const id = req.params.id;
  if (!canAccessClient(auth, id)) {
    sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
    return;
  }

  const row = db.prepare(`SELECT * FROM clients WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    sendProblem(res, 404, 'Não encontrado', 'Cliente não localizado.');
    return;
  }

  const scope = getAccessibleClientsScope(auth);
  res.json(mapClientRow(row, scope.temporaryIds.has(id)));
});

clientsRouter.get('/clients/:id/overview', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const clientId = req.params.id;
  if (!canAccessClient(auth, clientId)) {
    sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
    return;
  }

  const clientRow = db.prepare(`SELECT * FROM clients WHERE id = ?`).get(clientId) as
    | Record<string, unknown>
    | undefined;
  if (!clientRow) {
    sendProblem(res, 404, 'Não encontrado', 'Cliente não localizado.');
    return;
  }

  const scope = getAccessibleClientsScope(auth);
  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const sevenDaysIso = new Date(now.getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
  const activeDeptRow = db
    .prepare(`SELECT COUNT(*) as c FROM departments WHERE active = 1`)
    .get() as { c: number };
  const activeDepartmentsCount = Number(activeDeptRow?.c || 0);

  const health = buildClientHealthSummary(
    clientId,
    auth,
    scope,
    activeDepartmentsCount,
    todayIso,
    sevenDaysIso,
  );

  const partnerRows = db
    .prepare(`SELECT * FROM client_partners WHERE client_id = ? ORDER BY share_pct DESC`)
    .all(clientId) as Record<string, unknown>[];
  const partners: ClientPartner[] = partnerRows.map((r) => ({
    id: String(r.id),
    client_id: String(r.client_id),
    name: String(r.name),
    cpf: String(r.cpf),
    cpf_masked: maskCpf(String(r.cpf)),
    role: String(r.role),
    share_pct: Number(r.share_pct),
  }));

  const permissions = getClientPermissions(clientId);

  const reqRows = db
    .prepare(
      `SELECT r.*,
              COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
              c.legal_name as client_legal_name,
              rt.name as request_type_name,
              d.name as department_name,
              e.name as assignee_name,
              (SELECT COUNT(*) FROM messages m WHERE m.request_id = r.id ${auth.role === 'client_user' ? 'AND m.is_internal = 0' : ''}) as messages_count
       FROM requests r
       JOIN clients c ON c.id = r.client_id
       JOIN request_types rt ON rt.id = r.request_type_id
       JOIN departments d ON d.id = r.department_id
       LEFT JOIN employees e ON e.id = r.assignee_id
       WHERE r.client_id = ? AND r.status NOT IN ('DONE', 'CANCELLED')
       ORDER BY r.due_at ASC
       LIMIT 25`,
    )
    .all(clientId) as Record<string, unknown>[];

  const openRequests: ServiceRequest[] = reqRows
    .filter((r) =>
      canAccessRequest(
        auth,
        {
          client_id: String(r.client_id),
          department_id: String(r.department_id),
          assignee_id: r.assignee_id ? String(r.assignee_id) : null,
        },
        scope,
      ),
    )
    .map((r) => {
      const status = r.status as RequestStatus;
      const dueAt = String(r.due_at);
      let dataObj: Record<string, unknown> = {};
      let snapshotObj: ServiceRequest['type_snapshot'] = {
        name: String(r.request_type_name || ''),
        sla_days: 3,
        fields: [],
      };
      try {
        dataObj = JSON.parse(String(r.data_json || '{}'));
      } catch {
        dataObj = {};
      }
      try {
        snapshotObj = JSON.parse(String(r.type_snapshot_json || '{}'));
      } catch {
        // keep default
      }
      return {
        id: String(r.id),
        protocol: String(r.protocol),
        client_id: String(r.client_id),
        client_name: String(r.client_name || ''),
        client_legal_name: String(r.client_legal_name || ''),
        request_type_id: String(r.request_type_id),
        request_type_name: String(r.request_type_name || snapshotObj.name || ''),
        department_id: String(r.department_id),
        department_name: String(r.department_name || ''),
        assignee_id: r.assignee_id ? String(r.assignee_id) : null,
        assignee_name: r.assignee_name ? String(r.assignee_name) : null,
        status,
        priority: (r.priority as RequestPriority) || 'NORMAL',
        due_at: dueAt,
        sla_status: computeSlaStatus(status, dueAt),
        data: dataObj,
        type_snapshot: snapshotObj,
        messages_count: Number(r.messages_count || 0),
        created_by: String(r.created_by),
        created_at: String(r.created_at),
        closed_at: r.closed_at ? String(r.closed_at) : null,
      };
    });

  const obRows = db
    .prepare(
      `SELECT o.*, t.code, t.name, t.scope, t.jurisdiction, t.department_id
       FROM client_obligations o
       JOIN obligation_templates t ON t.id = o.template_id
       WHERE o.client_id = ?
       ORDER BY CASE WHEN o.status = 'done' THEN 1 ELSE 0 END ASC, o.due_date ASC
       LIMIT 30`,
    )
    .all(clientId) as Record<string, unknown>[];

  const obligations: Obligation[] = obRows
    .filter((o) =>
      canAccessObligation(
        auth,
        {
          client_id: String(o.client_id),
          department_id: o.department_id ? String(o.department_id) : null,
        },
        scope,
      ),
    )
    .map((o) => {
      const dueDate = String(o.due_date);
      const rawStatus = o.status as ObligationStatus;
      const effectiveStatus: ObligationStatus =
        rawStatus === 'done' ? 'done' : rawStatus === 'late' || dueDate < todayIso ? 'late' : 'pending';
      return {
        id: String(o.id),
        client_id: String(o.client_id),
        template_id: String(o.template_id),
        code: String(o.code),
        name: String(o.name),
        scope: (o.scope as TaxCalendarScope) || 'FEDERAL',
        jurisdiction: String(o.jurisdiction || 'Nacional'),
        department_id: o.department_id ? String(o.department_id) : null,
        competence: String(o.competence),
        due_date: dueDate,
        status: effectiveStatus,
        done_at: o.done_at ? String(o.done_at) : null,
        done_by: o.done_by ? String(o.done_by) : null,
      };
    });

  const taskRows = db
    .prepare(
      `SELECT ft.*, d.name as department_name, e.name as assignee_name,
              t.code as obligation_code, o.competence
       FROM fiscal_tasks ft
       JOIN departments d ON d.id = ft.department_id
       LEFT JOIN employees e ON e.id = ft.assignee_id
       LEFT JOIN client_obligations o ON o.id = ft.obligation_id
       LEFT JOIN obligation_templates t ON t.id = o.template_id
       WHERE ft.client_id = ? AND ft.status != 'DONE'
       ORDER BY ft.due_date ASC
       LIMIT 20`,
    )
    .all(clientId) as Record<string, unknown>[];

  const fiscalTasks: FiscalTask[] = taskRows
    .filter((ft) =>
      canAccessFiscalTask(
        auth,
        {
          client_id: String(ft.client_id),
          department_id: String(ft.department_id),
          assignee_id: ft.assignee_id ? String(ft.assignee_id) : null,
        },
        scope,
      ),
    )
    .map((ft) => ({
      id: String(ft.id),
      obligation_id: ft.obligation_id ? String(ft.obligation_id) : null,
      obligation_code: ft.obligation_code ? String(ft.obligation_code) : null,
      competence: ft.competence ? String(ft.competence) : null,
      client_id: String(ft.client_id),
      department_id: String(ft.department_id),
      department_name: String(ft.department_name || ''),
      assignee_id: ft.assignee_id ? String(ft.assignee_id) : null,
      assignee_name: ft.assignee_name ? String(ft.assignee_name) : null,
      title: String(ft.title),
      description: String(ft.description || ''),
      due_date: String(ft.due_date),
      status: ft.status as FiscalTaskStatus,
      priority: ft.priority as FiscalTaskPriority,
      auto_generated: Boolean(ft.auto_generated),
      routing_reason: String(ft.routing_reason || 'portfolio_primary'),
      created_at: String(ft.created_at),
      completed_at: ft.completed_at ? String(ft.completed_at) : null,
      completed_by: ft.completed_by ? String(ft.completed_by) : null,
    }));

  const docVisibilityClause = auth.role === 'client_user' ? 'AND client_visible = 1' : '';
  const docRows = db
    .prepare(
      `SELECT * FROM documents
       WHERE client_id = ? AND is_folder = 0 ${docVisibilityClause}
       ORDER BY modified_at DESC
       LIMIT 10`,
    )
    .all(clientId) as Record<string, unknown>[];
  const recentDocuments: DocumentItem[] = docRows.map((r) => ({
    id: String(r.id),
    client_id: String(r.client_id),
    parent_folder_id: r.parent_folder_id ? String(r.parent_folder_id) : null,
    name: String(r.name),
    mime_type: String(r.mime_type),
    size: Number(r.size),
    is_folder: false,
    client_visible: r.client_visible === undefined ? true : Boolean(r.client_visible),
    modified_at: String(r.modified_at),
    uploaded_by: String(r.uploaded_by),
    uploaded_by_name: String(r.uploaded_by_name || ''),
    has_binary: Boolean(r.storage_name),
  }));

  const shareRows = db
    .prepare(
      `SELECT s.*, d.name as folder_name
       FROM document_shares s
       LEFT JOIN documents d ON d.id = s.folder_id
       WHERE s.client_id = ? AND s.revoked = 0
       ORDER BY s.created_at DESC
       LIMIT 10`,
    )
    .all(clientId) as Record<string, unknown>[];
  const activeShares: DocumentShare[] = shareRows.map(mapShareRow);

  // Internal office notes are strictly hidden from client_user accounts
  const notes: ClientNote[] =
    auth.role === 'client_user'
      ? []
      : (
          db
            .prepare(
              `SELECT * FROM client_notes
               WHERE client_id = ?
               ORDER BY pinned DESC, created_at DESC
               LIMIT 50`,
            )
            .all(clientId) as Record<string, unknown>[]
        ).map(mapClientNoteRow);

  const auditRows = db
    .prepare(
      `SELECT * FROM audit_logs
       WHERE (entity_type = 'client' AND entity_id = ?)
          OR (entity_type = 'request' AND entity_id IN (SELECT id FROM requests WHERE client_id = ?))
       ORDER BY created_at DESC
       LIMIT 12`,
    )
    .all(clientId, clientId) as Record<string, unknown>[];
  const recentActivity: AuditLog[] = auditRows.map((r) => {
    let before: Record<string, unknown> | null = null;
    let after: Record<string, unknown> | null = null;
    try {
      before = r.before_json ? JSON.parse(String(r.before_json)) : null;
    } catch {
      before = null;
    }
    try {
      after = r.after_json ? JSON.parse(String(r.after_json)) : null;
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
  });

  const payload: ClientOverview360 = {
    client: mapClientRow(clientRow, scope.temporaryIds.has(clientId)),
    health,
    partners,
    permissions,
    open_requests: openRequests,
    obligations,
    fiscal_tasks: fiscalTasks,
    recent_documents: recentDocuments,
    active_shares: activeShares,
    notes,
    recent_activity: recentActivity,
  };

  res.json(payload);
});

/* ---- INTERNAL CLIENT NOTES (OFFICE STAFF ONLY) ---- */

clientsRouter.get(
  '/clients/:id/notes',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const clientId = req.params.id;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const rows = db
      .prepare(
        `SELECT * FROM client_notes
         WHERE client_id = ?
         ORDER BY pinned DESC, created_at DESC
         LIMIT 100`,
      )
      .all(clientId) as Record<string, unknown>[];

    res.json({ data: rows.map(mapClientNoteRow) });
  },
);

clientsRouter.post(
  '/clients/:id/notes',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const clientId = req.params.id;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const clientExists = db.prepare(`SELECT id FROM clients WHERE id = ?`).get(clientId);
    if (!clientExists) {
      sendProblem(res, 404, 'Não encontrado', 'Cliente não localizado.');
      return;
    }

    const rawContent = String(req.body?.content || '').trim();
    if (!rawContent || rawContent.length > 1500) {
      sendProblem(
        res,
        422,
        'Conteúdo inválido',
        'A anotação interna deve conter entre 1 e 1500 caracteres.',
      );
      return;
    }

    const rawCategory = req.body?.category ?? 'geral';
    if (!isValidClientNoteCategory(rawCategory)) {
      sendProblem(res, 422, 'Categoria inválida', 'Categoria de anotação não permitida.');
      return;
    }

    const pinned = Boolean(req.body?.pinned);
    const id = newId();
    const iso = new Date().toISOString();

    db.prepare(
      `INSERT INTO client_notes (id, client_id, author_user_id, author_name, category, content, pinned, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, clientId, auth.user_id, auth.name, rawCategory, rawContent, pinned ? 1 : 0, iso, iso);

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'client.note_created',
      entityType: 'client',
      entityId: clientId,
      after: { note_id: id, category: rawCategory, pinned },
    });

    const created = db.prepare(`SELECT * FROM client_notes WHERE id = ?`).get(id) as Record<
      string,
      unknown
    >;
    res.status(201).json(mapClientNoteRow(created));
  },
);

clientsRouter.patch(
  '/clients/:id/notes/:noteId',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const { id: clientId, noteId } = req.params;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const existing = db
      .prepare(`SELECT * FROM client_notes WHERE id = ? AND client_id = ?`)
      .get(noteId, clientId) as Record<string, unknown> | undefined;
    if (!existing) {
      sendProblem(res, 404, 'Não encontrado', 'Anotação não localizada.');
      return;
    }

    const isOwnerOrLeader =
      String(existing.author_user_id) === auth.user_id || auth.role === 'admin' || auth.is_manager;
    if (!isOwnerOrLeader) {
      sendProblem(
        res,
        403,
        'Sem permissão',
        'Apenas o autor, gerente ou administrador pode alterar esta anotação.',
      );
      return;
    }

    const nextPinned =
      req.body?.pinned !== undefined ? Boolean(req.body.pinned) : Boolean(existing.pinned);
    const nextCategory =
      req.body?.category !== undefined ? req.body.category : existing.category;
    if (!isValidClientNoteCategory(nextCategory)) {
      sendProblem(res, 422, 'Categoria inválida', 'Categoria de anotação não permitida.');
      return;
    }
    const nextContent =
      req.body?.content !== undefined ? String(req.body.content).trim() : String(existing.content);
    if (!nextContent || nextContent.length > 1500) {
      sendProblem(
        res,
        422,
        'Conteúdo inválido',
        'A anotação interna deve conter entre 1 e 1500 caracteres.',
      );
      return;
    }

    const iso = new Date().toISOString();
    db.prepare(
      `UPDATE client_notes SET category = ?, content = ?, pinned = ?, updated_at = ?
       WHERE id = ? AND client_id = ?`,
    ).run(nextCategory, nextContent, nextPinned ? 1 : 0, iso, noteId, clientId);

    const updated = db.prepare(`SELECT * FROM client_notes WHERE id = ?`).get(noteId) as Record<
      string,
      unknown
    >;
    res.json(mapClientNoteRow(updated));
  },
);

clientsRouter.delete(
  '/clients/:id/notes/:noteId',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const { id: clientId, noteId } = req.params;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const existing = db
      .prepare(`SELECT id, author_user_id, category FROM client_notes WHERE id = ? AND client_id = ?`)
      .get(noteId, clientId) as
      | { id: string; author_user_id: string; category: string }
      | undefined;
    if (!existing) {
      sendProblem(res, 404, 'Não encontrado', 'Anotação não localizada.');
      return;
    }

    const isOwnerOrLeader =
      existing.author_user_id === auth.user_id || auth.role === 'admin' || auth.is_manager;
    if (!isOwnerOrLeader) {
      sendProblem(
        res,
        403,
        'Sem permissão',
        'Apenas o autor, gerente ou administrador pode excluir esta anotação.',
      );
      return;
    }

    db.prepare(`DELETE FROM client_notes WHERE id = ? AND client_id = ?`).run(noteId, clientId);

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'client.note_deleted',
      entityType: 'client',
      entityId: clientId,
      before: { note_id: noteId, category: existing.category },
    });

    res.status(204).end();
  },
);

clientsRouter.put(
  '/clients/:id',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const id = req.params.id;
    if (!canAccessClient(auth, id)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const existing = db.prepare(`SELECT * FROM clients WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      sendProblem(res, 404, 'Não encontrado', 'Cliente não localizado.');
      return;
    }

    const body = req.body || {};
    const docType: DocumentType =
      body.document_type || (existing.document_type as DocumentType) || 'CNPJ';
    const rawDoc = body.document !== undefined ? String(body.document) : String(existing.document);
    const validation = validateDocument(docType, rawDoc);
    if (!validation.valid) {
      sendProblem(res, 422, 'Documento inválido', validation.error || 'CNPJ/CPF inválido.');
      return;
    }

    const dup = db
      .prepare(`SELECT id FROM clients WHERE document = ? AND id != ?`)
      .get(validation.normalized, id);
    if (dup) {
      sendProblem(res, 409, 'Conflito', 'Outro cliente já utiliza este CNPJ/CPF.');
      return;
    }

    const iso = new Date().toISOString();
    const legalName = String(body.legal_name ?? existing.legal_name).trim();
    const tradeName = String(body.trade_name ?? existing.trade_name).trim();
    const taxRegime = (body.tax_regime ?? existing.tax_regime) as TaxRegime;
    const companySize = (body.company_size ?? existing.company_size) as CompanySize;
    const nextEmail = String(body.email ?? existing.email).trim().toLowerCase();
    const nextPhone = String(body.phone ?? existing.phone).trim();
    const nextNotifyWhatsapp =
      body.notify_whatsapp_guides !== undefined
        ? body.notify_whatsapp_guides
          ? 1
          : 0
        : Number(existing.notify_whatsapp_guides || 0);
    const nextStatus = (body.status ?? existing.status) as ClientStatus;

    db.prepare(
      `UPDATE clients SET
        document_type = ?, document = ?, legal_name = ?, trade_name = ?,
        tax_regime = ?, company_size = ?, legal_nature = ?, main_cnae = ?,
        secondary_cnaes = ?, state_registration = ?, municipal_registration = ?,
        opened_at = ?, email = ?, phone = ?, notify_whatsapp_guides = ?, address_json = ?, notes = ?,
        status = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      docType,
      validation.normalized,
      legalName,
      tradeName,
      taxRegime,
      companySize,
      String(body.legal_nature ?? existing.legal_nature).trim(),
      String(body.main_cnae ?? existing.main_cnae).trim(),
      JSON.stringify(
        body.secondary_cnaes !== undefined
          ? body.secondary_cnaes
          : JSON.parse(String(existing.secondary_cnaes || '[]')),
      ),
      String(body.state_registration ?? existing.state_registration).trim(),
      String(body.municipal_registration ?? existing.municipal_registration).trim(),
      String(body.opened_at ?? existing.opened_at).trim(),
      nextEmail,
      nextPhone,
      nextNotifyWhatsapp,
      JSON.stringify(
        body.address !== undefined
          ? body.address
          : JSON.parse(String(existing.address_json || '{}')),
      ),
      String(body.notes ?? existing.notes).trim(),
      nextStatus,
      iso,
      id,
    );

    syncClientPortalUserAccount({
      clientId: id,
      email: nextEmail,
      displayName: tradeName || legalName,
      phone: nextPhone,
      active: nextStatus === 'active',
    });

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'client.updated',
      entityType: 'client',
      entityId: id,
      before: { legal_name: existing.legal_name, tax_regime: existing.tax_regime, email: existing.email },
      after: { legal_name: legalName, tax_regime: taxRegime, email: nextEmail },
    });

    const now = new Date();
    syncObligationsForClients(now.getFullYear(), now.getMonth() + 1, id);

    const updated = db.prepare(`SELECT * FROM clients WHERE id = ?`).get(id) as Record<
      string,
      unknown
    >;
    res.json(mapClientRow(updated));
  },
);

clientsRouter.delete(
  '/clients/:id',
  requireAuth,
  requireRoles('admin', 'manager'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const id = req.params.id;
    const existing = db.prepare(`SELECT id, legal_name, trade_name, email FROM clients WHERE id = ?`).get(id) as
      | { id: string; legal_name: string; trade_name: string; email: string }
      | undefined;

    if (!existing) {
      sendProblem(res, 404, 'Não encontrado', 'Cliente não localizado.');
      return;
    }

    db.prepare(`UPDATE clients SET status = 'inactive', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      id,
    );

    syncClientPortalUserAccount({
      clientId: id,
      email: existing.email,
      displayName: existing.trade_name || existing.legal_name,
      active: false,
    });

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'client.inactivated',
      entityType: 'client',
      entityId: id,
      after: { status: 'inactive' },
    });

    res.status(204).end();
  },
);

/* ---- PARTNERS (QSA) ---- */

clientsRouter.get('/clients/:id/partners', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const clientId = req.params.id;
  if (!canAccessClient(auth, clientId)) {
    sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
    return;
  }

  const rows = db
    .prepare(`SELECT * FROM client_partners WHERE client_id = ? ORDER BY share_pct DESC`)
    .all(clientId) as Record<string, unknown>[];

  const data: ClientPartner[] = rows.map((r) => ({
    id: String(r.id),
    client_id: String(r.client_id),
    name: String(r.name),
    cpf: String(r.cpf),
    cpf_masked: maskCpf(String(r.cpf)),
    role: String(r.role),
    share_pct: Number(r.share_pct),
  }));

  res.json(data);
});

clientsRouter.post(
  '/clients/:id/partners',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const clientId = req.params.id;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const name = String(req.body?.name || '').trim();
    const cpfRaw = String(req.body?.cpf || '');
    const role = String(req.body?.role || 'Sócio-Administrador').trim();
    const sharePct = Number(req.body?.share_pct ?? 0);

    if (!name || !validateCPF(cpfRaw)) {
      sendProblem(res, 422, 'Dados inválidos', 'Informe nome completo e um CPF válido para o sócio.');
      return;
    }

    const cleanCpf = cpfRaw.replace(/\D/g, '');
    const id = newId();
    db.prepare(
      `INSERT INTO client_partners (id, client_id, name, cpf, role, share_pct, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, clientId, name, cleanCpf, role, sharePct, new Date().toISOString());

    res.status(201).json({
      id,
      client_id: clientId,
      name,
      cpf: cleanCpf,
      cpf_masked: maskCpf(cleanCpf),
      role,
      share_pct: sharePct,
    });
  },
);

clientsRouter.delete(
  '/clients/:id/partners/:partnerId',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const { id: clientId, partnerId } = req.params;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    db.prepare(`DELETE FROM client_partners WHERE id = ? AND client_id = ?`).run(
      partnerId,
      clientId,
    );
    res.status(204).end();
  },
);

/* ---- ASSIGNMENTS (CARTEIRA POR DEPARTAMENTO) ---- */

clientsRouter.put(
  '/clients/:id/assignments',
  requireAuth,
  requireRoles('admin', 'manager'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const clientId = req.params.id;
    const items: Assignment[] = Array.isArray(req.body?.assignments) ? req.body.assignments : [];
    const iso = new Date().toISOString();

    const tx = db.transaction(() => {
      db.prepare(`DELETE FROM client_assignments WHERE client_id = ?`).run(clientId);
      const ins = db.prepare(
        `INSERT INTO client_assignments (id, client_id, department_id, employee_id, backup_employee_id, starts_at, ends_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      );
      for (const item of items) {
        if (!item.department_id || !item.employee_id) continue;
        ins.run(
          newId(),
          clientId,
          item.department_id,
          item.employee_id,
          item.backup_employee_id || null,
          iso,
        );
      }

      writeAuditLog({
        actorUserId: auth.user_id,
        actorName: auth.name,
        action: 'client.assignments_updated',
        entityType: 'client',
        entityId: clientId,
        after: { count: items.length },
      });
    });

    tx();
    res.json(loadClientAssignments(clientId));
  },
);

/* ---- NATIVE VAULT DOCUMENTS, FOLDERS, VISIBILITY & RBAC ---- */

clientsRouter.get('/clients/:id/permissions', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const clientId = req.params.id;
  if (!canAccessClient(auth, clientId)) {
    sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
    return;
  }
  res.json(getClientPermissions(clientId));
});

clientsRouter.put(
  '/clients/:id/permissions',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const clientId = req.params.id;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const before = getClientPermissions(clientId);
    const next: ClientPermissions = {
      can_view: Boolean(req.body?.can_view ?? before.can_view),
      can_upload: Boolean(req.body?.can_upload ?? before.can_upload),
      can_create_folder: Boolean(req.body?.can_create_folder ?? before.can_create_folder),
      can_delete: Boolean(req.body?.can_delete ?? before.can_delete),
    };

    db.prepare(
      `INSERT INTO client_permissions (client_id, can_view, can_upload, can_create_folder, can_delete)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(client_id) DO UPDATE SET
         can_view = excluded.can_view,
         can_upload = excluded.can_upload,
         can_create_folder = excluded.can_create_folder,
         can_delete = excluded.can_delete`,
    ).run(
      clientId,
      next.can_view ? 1 : 0,
      next.can_upload ? 1 : 0,
      next.can_create_folder ? 1 : 0,
      next.can_delete ? 1 : 0,
    );

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'client.permissions_updated',
      entityType: 'client',
      entityId: clientId,
      before: { ...before },
      after: { ...next },
    });

    res.json(next);
  },
);

const VALID_DOCUMENT_REVIEW_STATUSES: readonly DocumentReviewStatus[] = [
  'PENDING_REVIEW',
  'APPROVED',
  'REJECTED',
];

const VALID_DOCUMENT_CATEGORIES: readonly DocumentCategory[] = [
  'FISCAL',
  'CONTABIL',
  'DP',
  'SOCIETARIO',
  'FINANCEIRO',
  'GERAL',
];

const VALID_PENDENCY_STATUSES: readonly DocumentPendencyStatus[] = [
  'OPEN',
  'SUBMITTED',
  'RESOLVED',
];

function sanitizeDocCategory(raw: unknown): DocumentCategory {
  const val = String(raw || '').trim().toUpperCase();
  return (VALID_DOCUMENT_CATEGORIES as readonly string[]).includes(val)
    ? (val as DocumentCategory)
    : 'GERAL';
}

function sanitizeCompetence(raw: unknown): string | null {
  const val = String(raw || '').trim();
  if (!val) return null;
  return /^\d{4}-\d{2}$/.test(val) ? val : null;
}

function sanitizeIsoDate(raw: unknown): string | null {
  const val = String(raw || '').trim();
  if (!val) return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(val) ? val : null;
}

function mapDocumentRow(r: Record<string, unknown>): DocumentItem {
  const rawStatus = String(r.review_status || 'APPROVED');
  const reviewStatus: DocumentReviewStatus = (
    VALID_DOCUMENT_REVIEW_STATUSES as readonly string[]
  ).includes(rawStatus)
    ? (rawStatus as DocumentReviewStatus)
    : 'APPROVED';

  return {
    id: String(r.id),
    client_id: String(r.client_id),
    client_name: r.client_name ? String(r.client_name) : undefined,
    client_document: r.client_document ? String(r.client_document) : undefined,
    parent_folder_id: r.parent_folder_id ? String(r.parent_folder_id) : null,
    folder_name: r.folder_name ? String(r.folder_name) : null,
    name: String(r.name),
    mime_type: String(r.mime_type),
    size: Number(r.size),
    is_folder: Boolean(r.is_folder),
    client_visible: r.client_visible === undefined ? true : Boolean(r.client_visible),
    review_status: reviewStatus,
    review_note: r.review_note ? String(r.review_note) : null,
    reviewed_by: r.reviewed_by ? String(r.reviewed_by) : null,
    reviewed_by_name: r.reviewed_by_name ? String(r.reviewed_by_name) : null,
    reviewed_at: r.reviewed_at ? String(r.reviewed_at) : null,
    category: sanitizeDocCategory(r.category),
    competence: r.competence ? String(r.competence) : null,
    modified_at: String(r.modified_at),
    uploaded_by: String(r.uploaded_by),
    uploaded_by_name: String(r.uploaded_by_name || ''),
    uploaded_by_role: r.uploaded_by_role ? String(r.uploaded_by_role) : undefined,
    has_binary: Boolean(r.storage_name),
  };
}

function mapPendencyRow(r: Record<string, unknown>): DocumentPendency {
  const rawStatus = String(r.status || 'OPEN');
  const status: DocumentPendencyStatus = (
    VALID_PENDENCY_STATUSES as readonly string[]
  ).includes(rawStatus)
    ? (rawStatus as DocumentPendencyStatus)
    : 'OPEN';

  return {
    id: String(r.id),
    client_id: String(r.client_id),
    client_name: r.client_name ? String(r.client_name) : undefined,
    title: String(r.title),
    category: sanitizeDocCategory(r.category),
    competence: r.competence ? String(r.competence) : null,
    due_date: r.due_date ? String(r.due_date) : null,
    status,
    note: r.note ? String(r.note) : null,
    linked_document_id: r.linked_document_id ? String(r.linked_document_id) : null,
    linked_document_name: r.linked_document_name ? String(r.linked_document_name) : null,
    requested_by: String(r.requested_by),
    requested_by_name: String(r.requested_by_name || ''),
    created_at: String(r.created_at),
    resolved_at: r.resolved_at ? String(r.resolved_at) : null,
    resolved_by_name: r.resolved_by_name ? String(r.resolved_by_name) : null,
  };
}

function notifyClientUsersOfDocumentEvent(params: {
  clientId: string;
  type: string;
  title: string;
  body: string;
  entityId: string;
}): void {
  const clientUsers = db
    .prepare(`SELECT user_id FROM client_users WHERE client_id = ?`)
    .all(params.clientId) as { user_id: string }[];
  for (const cu of clientUsers) {
    createNotification({
      userId: cu.user_id,
      type: params.type,
      title: params.title,
      body: params.body,
      entityType: 'document',
      entityId: params.entityId,
    });
  }
}

clientsRouter.get('/documents/triage', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const requestedClientId = req.query.client_id ? String(req.query.client_id).trim() : null;
  const requestedStatus = req.query.review_status ? String(req.query.review_status).trim() : null;
  const requestedCategory = req.query.category ? String(req.query.category).trim().toUpperCase() : null;

  if (requestedClientId && !canAccessClient(auth, requestedClientId)) {
    sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
    return;
  }

  const conditions: string[] = ['d.is_folder = 0'];
  const params: unknown[] = [];

  if (auth.role === 'client_user') {
    if (!auth.client_id) {
      res.json({ data: [] });
      return;
    }
    const perms = getClientPermissions(auth.client_id);
    if (!perms.can_view) {
      res.json({ data: [] });
      return;
    }
    conditions.push('d.client_id = ?');
    conditions.push('d.client_visible = 1');
    params.push(auth.client_id);
  } else {
    const scope = getAccessibleClientsScope(auth);
    if (!scope.unrestricted) {
      const allowedIds = Array.from(scope.allIds);
      if (allowedIds.length === 0) {
        res.json({ data: [] });
        return;
      }
      conditions.push(`d.client_id IN (${allowedIds.map(() => '?').join(',')})`);
      params.push(...allowedIds);
    }
    if (requestedClientId) {
      conditions.push('d.client_id = ?');
      params.push(requestedClientId);
    }
  }

  if (
    requestedStatus &&
    (VALID_DOCUMENT_REVIEW_STATUSES as readonly string[]).includes(requestedStatus)
  ) {
    conditions.push('d.review_status = ?');
    params.push(requestedStatus);
  }

  if (
    requestedCategory &&
    (VALID_DOCUMENT_CATEGORIES as readonly string[]).includes(requestedCategory)
  ) {
    conditions.push('d.category = ?');
    params.push(requestedCategory);
  }

  const rows = db
    .prepare(
      `SELECT d.*,
              COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
              c.document as client_document,
              pf.name as folder_name,
              u.role as uploaded_by_role
       FROM documents d
       INNER JOIN clients c ON c.id = d.client_id
       LEFT JOIN documents pf ON pf.id = d.parent_folder_id
       LEFT JOIN users u ON u.id = d.uploaded_by
       WHERE ${conditions.join(' AND ')}
       ORDER BY
         CASE d.review_status
           WHEN 'PENDING_REVIEW' THEN 0
           WHEN 'REJECTED' THEN 1
           ELSE 2
         END ASC,
         d.modified_at DESC`,
    )
    .all(...params) as Record<string, unknown>[];

  res.json({ data: rows.map(mapDocumentRow) });
});

clientsRouter.patch(
  '/documents/:docId/review',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const docId = req.params.docId;
    const row = db
      .prepare(
        `SELECT d.*, COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name, c.document as client_document, pf.name as folder_name
         FROM documents d
         INNER JOIN clients c ON c.id = d.client_id
         LEFT JOIN documents pf ON pf.id = d.parent_folder_id
         WHERE d.id = ?`,
      )
      .get(docId) as Record<string, unknown> | undefined;

    if (!row || row.is_folder) {
      sendProblem(res, 404, 'Não encontrado', 'Documento não localizado para triagem.');
      return;
    }

    const clientId = String(row.client_id);
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Documento fora da sua carteira.');
      return;
    }

    const rawStatus = String(req.body?.review_status || '').trim();
    if (!(VALID_DOCUMENT_REVIEW_STATUSES as readonly string[]).includes(rawStatus)) {
      sendProblem(
        res,
        422,
        'Status de revisão inválido',
        'Informe PENDING_REVIEW, APPROVED ou REJECTED.',
      );
      return;
    }
    const reviewStatus = rawStatus as DocumentReviewStatus;

    const rawNote = req.body?.review_note !== undefined ? String(req.body.review_note || '').trim() : null;
    if (reviewStatus === 'REJECTED' && (!rawNote || rawNote.length < 3)) {
      sendProblem(
        res,
        422,
        'Motivo obrigatório',
        'Informe o motivo da recusa (mínimo de 3 caracteres) para orientar o reenvio do cliente.',
      );
      return;
    }
    if (rawNote && rawNote.length > 500) {
      sendProblem(res, 422, 'Observação extensa', 'A observação deve ter no máximo 500 caracteres.');
      return;
    }

    const nextCategory =
      req.body?.category !== undefined
        ? sanitizeDocCategory(req.body.category)
        : sanitizeDocCategory(row.category);
    const nextCompetence =
      req.body?.competence !== undefined
        ? sanitizeCompetence(req.body.competence)
        : row.competence
          ? String(row.competence)
          : null;

    const iso = new Date().toISOString();
    const reviewedBy = reviewStatus === 'PENDING_REVIEW' ? null : auth.user_id;
    const reviewedByName = reviewStatus === 'PENDING_REVIEW' ? null : auth.name;
    const reviewedAt = reviewStatus === 'PENDING_REVIEW' ? null : iso;

    db.prepare(
      `UPDATE documents
       SET review_status = ?, review_note = ?, reviewed_by = ?, reviewed_by_name = ?, reviewed_at = ?,
           category = ?, competence = ?, modified_at = ?
       WHERE id = ?`,
    ).run(
      reviewStatus,
      rawNote,
      reviewedBy,
      reviewedByName,
      reviewedAt,
      nextCategory,
      nextCompetence,
      iso,
      docId,
    );

    // Sync any linked client pendency automatically
    if (reviewStatus === 'APPROVED') {
      db.prepare(
        `UPDATE document_pendencies
         SET status = 'RESOLVED', resolved_at = ?, resolved_by_name = ?
         WHERE linked_document_id = ? AND status != 'RESOLVED'`,
      ).run(iso, auth.name, docId);
    } else if (reviewStatus === 'REJECTED') {
      db.prepare(
        `UPDATE document_pendencies
         SET status = 'OPEN', resolved_at = NULL, resolved_by_name = NULL
         WHERE linked_document_id = ?`,
      ).run(docId);
    }

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'document.reviewed',
      entityType: 'client',
      entityId: clientId,
      before: { document_id: docId, name: row.name, review_status: row.review_status },
      after: {
        document_id: docId,
        name: row.name,
        review_status: reviewStatus,
        review_note: rawNote,
        category: nextCategory,
        competence: nextCompetence,
      },
    });

    if (Boolean(row.client_visible) && (reviewStatus === 'APPROVED' || reviewStatus === 'REJECTED')) {
      notifyClientUsersOfDocumentEvent({
        clientId,
        type: reviewStatus === 'APPROVED' ? 'document.approved' : 'document.rejected',
        title:
          reviewStatus === 'APPROVED'
            ? `Documento aprovado: ${row.name}`
            : `Reenvio solicitado: ${row.name}`,
        body:
          reviewStatus === 'APPROVED'
            ? rawNote || `Validado por ${auth.name} no Cofre de Documentos.`
            : rawNote || 'Verifique as orientações da equipe contábil e envie uma nova versão.',
        entityId: docId,
      });
    }

    const fresh = db
      .prepare(
        `SELECT d.*, COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name, c.document as client_document, pf.name as folder_name, u.role as uploaded_by_role
         FROM documents d
         INNER JOIN clients c ON c.id = d.client_id
         LEFT JOIN documents pf ON pf.id = d.parent_folder_id
         LEFT JOIN users u ON u.id = d.uploaded_by
         WHERE d.id = ?`,
      )
      .get(docId) as Record<string, unknown>;

    res.json(mapDocumentRow(fresh));
  },
);

clientsRouter.post(
  '/documents/bulk-review',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const rawIds = req.body?.document_ids;
    const rawStatus = String(req.body?.review_status || '').trim();
    const rawNote = req.body?.review_note !== undefined ? String(req.body.review_note || '').trim() : null;

    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      sendProblem(res, 422, 'Seleção obrigatória', 'Selecione ao menos um documento para revisar em lote.');
      return;
    }

    const uniqueIds = Array.from(
      new Set(rawIds.map((v) => String(v || '').trim()).filter(Boolean)),
    );
    if (uniqueIds.length === 0 || uniqueIds.length > 100) {
      sendProblem(res, 422, 'Quantidade inválida', 'Informe entre 1 e 100 documentos por operação em lote.');
      return;
    }

    if (!(VALID_DOCUMENT_REVIEW_STATUSES as readonly string[]).includes(rawStatus)) {
      sendProblem(res, 422, 'Status inválido', 'Status de revisão deve ser PENDING_REVIEW, APPROVED ou REJECTED.');
      return;
    }
    const reviewStatus = rawStatus as DocumentReviewStatus;

    if (reviewStatus === 'REJECTED' && (!rawNote || rawNote.length < 3)) {
      sendProblem(res, 422, 'Motivo obrigatório', 'Informe o motivo da recusa em lote (mínimo de 3 caracteres).');
      return;
    }
    if (rawNote && rawNote.length > 500) {
      sendProblem(res, 422, 'Observação extensa', 'A observação deve ter no máximo 500 caracteres.');
      return;
    }

    const iso = new Date().toISOString();
    const updated: DocumentItem[] = [];
    const skipped: BulkDocumentReviewSkippedItem[] = [];

    const tx = db.transaction(() => {
      for (const docId of uniqueIds) {
        const row = db
          .prepare(`SELECT * FROM documents WHERE id = ?`)
          .get(docId) as Record<string, unknown> | undefined;

        if (!row || row.is_folder) {
          skipped.push({ id: docId, reason: 'Documento não encontrado ou é uma pasta.' });
          continue;
        }

        const clientId = String(row.client_id);
        if (!canAccessClient(auth, clientId)) {
          skipped.push({
            id: docId,
            name: String(row.name),
            reason: 'Sem permissão para revisar documento fora da sua carteira.',
          });
          continue;
        }

        if (String(row.review_status || 'APPROVED') === reviewStatus && reviewStatus !== 'REJECTED') {
          skipped.push({
            id: docId,
            name: String(row.name),
            reason: 'Documento já está neste status.',
          });
          continue;
        }

        const reviewedBy = reviewStatus === 'PENDING_REVIEW' ? null : auth.user_id;
        const reviewedByName = reviewStatus === 'PENDING_REVIEW' ? null : auth.name;
        const reviewedAt = reviewStatus === 'PENDING_REVIEW' ? null : iso;

        db.prepare(
          `UPDATE documents
           SET review_status = ?, review_note = ?, reviewed_by = ?, reviewed_by_name = ?, reviewed_at = ?, modified_at = ?
           WHERE id = ?`,
        ).run(reviewStatus, rawNote, reviewedBy, reviewedByName, reviewedAt, iso, docId);

        if (reviewStatus === 'APPROVED') {
          db.prepare(
            `UPDATE document_pendencies
             SET status = 'RESOLVED', resolved_at = ?, resolved_by_name = ?
             WHERE linked_document_id = ? AND status != 'RESOLVED'`,
          ).run(iso, auth.name, docId);
        } else if (reviewStatus === 'REJECTED') {
          db.prepare(
            `UPDATE document_pendencies
             SET status = 'OPEN', resolved_at = NULL, resolved_by_name = NULL
             WHERE linked_document_id = ?`,
          ).run(docId);
        }

        writeAuditLog({
          actorUserId: auth.user_id,
          actorName: auth.name,
          action: 'document.bulk_reviewed',
          entityType: 'client',
          entityId: clientId,
          before: { document_id: docId, name: row.name, review_status: row.review_status },
          after: { document_id: docId, name: row.name, review_status: reviewStatus, review_note: rawNote, bulk: true },
        });

        if (Boolean(row.client_visible) && (reviewStatus === 'APPROVED' || reviewStatus === 'REJECTED')) {
          notifyClientUsersOfDocumentEvent({
            clientId,
            type: reviewStatus === 'APPROVED' ? 'document.approved' : 'document.rejected',
            title:
              reviewStatus === 'APPROVED'
                ? `Documento aprovado: ${row.name}`
                : `Reenvio solicitado: ${row.name}`,
            body:
              reviewStatus === 'APPROVED'
                ? rawNote || `Validado em lote por ${auth.name}.`
                : rawNote || 'Verifique as orientações da equipe contábil.',
            entityId: docId,
          });
        }

        const fresh = db
          .prepare(
            `SELECT d.*, COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name, c.document as client_document, pf.name as folder_name, u.role as uploaded_by_role
             FROM documents d
             INNER JOIN clients c ON c.id = d.client_id
             LEFT JOIN documents pf ON pf.id = d.parent_folder_id
             LEFT JOIN users u ON u.id = d.uploaded_by
             WHERE d.id = ?`,
          )
          .get(docId) as Record<string, unknown>;
        updated.push(mapDocumentRow(fresh));
      }
    });

    tx();

    res.json({
      review_status: reviewStatus,
      updated_count: updated.length,
      skipped_count: skipped.length,
      updated,
      skipped,
    });
  },
);

clientsRouter.get('/document-pendencies', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const requestedClientId = req.query.client_id ? String(req.query.client_id).trim() : null;
  const requestedStatus = req.query.status ? String(req.query.status).trim() : null;

  if (requestedClientId && !canAccessClient(auth, requestedClientId)) {
    sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
    return;
  }

  const conditions: string[] = ['1=1'];
  const params: unknown[] = [];

  if (auth.role === 'client_user') {
    if (!auth.client_id) {
      res.json({ data: [] });
      return;
    }
    conditions.push('p.client_id = ?');
    params.push(auth.client_id);
  } else {
    const scope = getAccessibleClientsScope(auth);
    if (!scope.unrestricted) {
      const allowedIds = Array.from(scope.allIds);
      if (allowedIds.length === 0) {
        res.json({ data: [] });
        return;
      }
      conditions.push(`p.client_id IN (${allowedIds.map(() => '?').join(',')})`);
      params.push(...allowedIds);
    }
    if (requestedClientId) {
      conditions.push('p.client_id = ?');
      params.push(requestedClientId);
    }
  }

  if (
    requestedStatus &&
    (VALID_PENDENCY_STATUSES as readonly string[]).includes(requestedStatus)
  ) {
    conditions.push('p.status = ?');
    params.push(requestedStatus);
  }

  const rows = db
    .prepare(
      `SELECT p.*,
              COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
              d.name as linked_document_name
       FROM document_pendencies p
       INNER JOIN clients c ON c.id = p.client_id
       LEFT JOIN documents d ON d.id = p.linked_document_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY
         CASE p.status
           WHEN 'OPEN' THEN 0
           WHEN 'SUBMITTED' THEN 1
           ELSE 2
         END ASC,
         COALESCE(p.due_date, '9999-12-31') ASC,
         p.created_at DESC`,
    )
    .all(...params) as Record<string, unknown>[];

  res.json({ data: rows.map(mapPendencyRow) });
});

clientsRouter.post(
  '/document-pendencies',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const clientId = String(req.body?.client_id || '').trim();
    const title = String(req.body?.title || '').trim();
    const category = sanitizeDocCategory(req.body?.category);
    const competence = sanitizeCompetence(req.body?.competence);
    const dueDate = sanitizeIsoDate(req.body?.due_date);
    const note = req.body?.note ? String(req.body.note).trim().slice(0, 500) : null;

    if (!clientId || !canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Informe um cliente válido dentro da sua carteira.');
      return;
    }

    const clientRow = db.prepare(`SELECT id FROM clients WHERE id = ?`).get(clientId);
    if (!clientRow) {
      sendProblem(res, 404, 'Cliente não encontrado', 'Cliente não localizado.');
      return;
    }

    if (title.length < 3 || title.length > 180) {
      sendProblem(res, 422, 'Título inválido', 'Informe o nome do documento solicitado (entre 3 e 180 caracteres).');
      return;
    }

    const id = newId();
    const iso = new Date().toISOString();

    db.prepare(
      `INSERT INTO document_pendencies (
         id, client_id, title, category, competence, due_date, status, note,
         linked_document_id, requested_by, requested_by_name, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'OPEN', ?, NULL, ?, ?, ?)`,
    ).run(id, clientId, title, category, competence, dueDate, note, auth.user_id, auth.name, iso);

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'document.pendency_created',
      entityType: 'client',
      entityId: clientId,
      after: { pendency_id: id, title, category, competence, due_date: dueDate },
    });

    notifyClientUsersOfDocumentEvent({
      clientId,
      type: 'document.requested',
      title: `Documento solicitado: ${title}`,
      body: dueDate
        ? `Prazo de envio: ${dueDate}. ${note || 'Envie o arquivo diretamente no Cofre de Documentos.'}`
        : note || 'Envie o arquivo diretamente no Cofre de Documentos.',
      entityId: id,
    });

    const fresh = db
      .prepare(
        `SELECT p.*, COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name, d.name as linked_document_name
         FROM document_pendencies p
         INNER JOIN clients c ON c.id = p.client_id
         LEFT JOIN documents d ON d.id = p.linked_document_id
         WHERE p.id = ?`,
      )
      .get(id) as Record<string, unknown>;

    res.status(201).json(mapPendencyRow(fresh));
  },
);

clientsRouter.patch(
  '/document-pendencies/:id',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const pendencyId = req.params.id;
    const row = db
      .prepare(`SELECT * FROM document_pendencies WHERE id = ?`)
      .get(pendencyId) as Record<string, unknown> | undefined;

    if (!row) {
      sendProblem(res, 404, 'Não encontrado', 'Pendência documental não localizada.');
      return;
    }

    const clientId = String(row.client_id);
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Pendência fora da sua carteira.');
      return;
    }

    const nextStatusRaw = req.body?.status ? String(req.body.status).trim() : String(row.status);
    if (!(VALID_PENDENCY_STATUSES as readonly string[]).includes(nextStatusRaw)) {
      sendProblem(res, 422, 'Status inválido', 'Status da pendência deve ser OPEN, SUBMITTED ou RESOLVED.');
      return;
    }
    const nextStatus = nextStatusRaw as DocumentPendencyStatus;

    let linkedDocId: string | null = row.linked_document_id ? String(row.linked_document_id) : null;
    if (req.body?.linked_document_id !== undefined) {
      if (req.body.linked_document_id === null || req.body.linked_document_id === '') {
        linkedDocId = null;
      } else {
        const candidateId = String(req.body.linked_document_id);
        const docCheck = db
          .prepare(`SELECT id FROM documents WHERE id = ? AND client_id = ? AND is_folder = 0`)
          .get(candidateId, clientId);
        if (!docCheck) {
          sendProblem(res, 422, 'Documento inválido', 'O documento vinculado não pertence a este cliente.');
          return;
        }
        linkedDocId = candidateId;
      }
    }

    const nextNote =
      req.body?.note !== undefined
        ? req.body.note
          ? String(req.body.note).trim().slice(0, 500)
          : null
        : row.note
          ? String(row.note)
          : null;

    const iso = new Date().toISOString();
    const resolvedAt = nextStatus === 'RESOLVED' ? iso : null;
    const resolvedByName = nextStatus === 'RESOLVED' ? auth.name : null;

    db.prepare(
      `UPDATE document_pendencies
       SET status = ?, note = ?, linked_document_id = ?, resolved_at = ?, resolved_by_name = ?
       WHERE id = ?`,
    ).run(nextStatus, nextNote, linkedDocId, resolvedAt, resolvedByName, pendencyId);

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'document.pendency_updated',
      entityType: 'client',
      entityId: clientId,
      before: { pendency_id: pendencyId, status: row.status },
      after: { pendency_id: pendencyId, status: nextStatus, linked_document_id: linkedDocId },
    });

    const fresh = db
      .prepare(
        `SELECT p.*, COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name, d.name as linked_document_name
         FROM document_pendencies p
         INNER JOIN clients c ON c.id = p.client_id
         LEFT JOIN documents d ON d.id = p.linked_document_id
         WHERE p.id = ?`,
      )
      .get(pendencyId) as Record<string, unknown>;

    res.json(mapPendencyRow(fresh));
  },
);

clientsRouter.delete(
  '/document-pendencies/:id',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const pendencyId = req.params.id;
    const row = db
      .prepare(`SELECT * FROM document_pendencies WHERE id = ?`)
      .get(pendencyId) as Record<string, unknown> | undefined;

    if (!row) {
      sendProblem(res, 404, 'Não encontrado', 'Pendência documental não localizada.');
      return;
    }

    const clientId = String(row.client_id);
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Pendência fora da sua carteira.');
      return;
    }

    db.prepare(`DELETE FROM document_pendencies WHERE id = ?`).run(pendencyId);

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'document.pendency_deleted',
      entityType: 'client',
      entityId: clientId,
      before: { pendency_id: pendencyId, title: row.title },
    });

    res.status(204).send();
  },
);

clientsRouter.get('/clients/:id/documents', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const clientId = req.params.id;
  if (!canAccessClient(auth, clientId)) {
    sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
    return;
  }

  const perms = getClientPermissions(clientId);
  if (auth.role === 'client_user' && !perms.can_view) {
    sendProblem(res, 403, 'Permissão revogada', 'A visualização de documentos está desabilitada para sua conta.');
    return;
  }

  const rawFolder = req.query.folder_id || req.query.parent_folder_id;
  const folderId = rawFolder ? String(rawFolder) : null;

  if (auth.role === 'client_user' && folderId) {
    const parentFolder = db
      .prepare(`SELECT client_visible FROM documents WHERE id = ? AND client_id = ?`)
      .get(folderId, clientId) as { client_visible: number } | undefined;
    if (!parentFolder || !parentFolder.client_visible) {
      sendProblem(res, 403, 'Pasta restrita', 'Esta pasta é de uso interno do escritório.');
      return;
    }
  }

  const visibilityClause = auth.role === 'client_user' ? 'AND d.client_visible = 1' : '';
  const rows = folderId
    ? (db
        .prepare(
          `SELECT d.*, COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name, c.document as client_document, pf.name as folder_name, u.role as uploaded_by_role
           FROM documents d
           INNER JOIN clients c ON c.id = d.client_id
           LEFT JOIN documents pf ON pf.id = d.parent_folder_id
           LEFT JOIN users u ON u.id = d.uploaded_by
           WHERE d.client_id = ? AND d.parent_folder_id = ? ${visibilityClause}
           ORDER BY d.is_folder DESC, d.name ASC`,
        )
        .all(clientId, folderId) as Record<string, unknown>[])
    : (db
        .prepare(
          `SELECT d.*, COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name, c.document as client_document, pf.name as folder_name, u.role as uploaded_by_role
           FROM documents d
           INNER JOIN clients c ON c.id = d.client_id
           LEFT JOIN documents pf ON pf.id = d.parent_folder_id
           LEFT JOIN users u ON u.id = d.uploaded_by
           WHERE d.client_id = ? AND d.parent_folder_id IS NULL ${visibilityClause}
           ORDER BY d.is_folder DESC, d.name ASC`,
        )
        .all(clientId) as Record<string, unknown>[]);

  res.json({ data: rows.map(mapDocumentRow) });
});

clientsRouter.post('/clients/:id/folders', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const clientId = req.params.id;
  if (!canAccessClient(auth, clientId)) {
    sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
    return;
  }

  const perms = getClientPermissions(clientId);
  if (auth.role === 'client_user' && !perms.can_create_folder) {
    sendProblem(res, 403, 'Operação não permitida', 'Sua conta não possui permissão para criar subpastas.');
    return;
  }

  const name = String(req.body?.name || '').trim();
  const parentFolderId = req.body?.parent_folder_id ? String(req.body.parent_folder_id) : null;
  const clientVisible =
    auth.role === 'client_user'
      ? true
      : req.body?.client_visible !== undefined
        ? Boolean(req.body.client_visible)
        : true;

  if (!name) {
    sendProblem(res, 422, 'Nome inválido', 'Informe o nome da pasta.');
    return;
  }

  const id = newId();
  const iso = new Date().toISOString();
  db.prepare(
    `INSERT INTO documents (id, client_id, parent_folder_id, name, mime_type, size, is_folder, client_visible, storage_name, uploaded_by, uploaded_by_name, modified_at)
     VALUES (?, ?, ?, ?, 'inode/directory', 0, 1, ?, NULL, ?, ?, ?)`,
  ).run(id, clientId, parentFolderId, name, clientVisible ? 1 : 0, auth.user_id, auth.name, iso);

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'document.folder_created',
    entityType: 'client',
    entityId: clientId,
    after: { folder_id: id, name, parent_folder_id: parentFolderId, client_visible: clientVisible },
  });

  res.status(201).json({
    id,
    client_id: clientId,
    parent_folder_id: parentFolderId,
    name,
    mime_type: 'inode/directory',
    size: 0,
    is_folder: true,
    client_visible: clientVisible,
    modified_at: iso,
    uploaded_by: auth.user_id,
    uploaded_by_name: auth.name,
  });
});

clientsRouter.post(
  '/clients/:id/folders/bootstrap',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const clientId = req.params.id;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const standardFolders: { name: string; client_visible: boolean }[] = [
      { name: '01 - Guias e Impostos', client_visible: true },
      { name: '02 - Contratos e Societário', client_visible: true },
      { name: '03 - Folha e Departamento Pessoal', client_visible: true },
      { name: '04 - Balancetes e Contábil', client_visible: true },
      { name: '05 - Papéis de Trabalho (Interno)', client_visible: false },
    ];

    const existingRows = db
      .prepare(
        `SELECT lower(name) as lname FROM documents
         WHERE client_id = ? AND parent_folder_id IS NULL AND is_folder = 1`,
      )
      .all(clientId) as { lname: string }[];
    const existingNames = new Set(existingRows.map((r) => r.lname));

    const iso = new Date().toISOString();
    const ins = db.prepare(
      `INSERT INTO documents (id, client_id, parent_folder_id, name, mime_type, size, is_folder, client_visible, storage_name, uploaded_by, uploaded_by_name, modified_at)
       VALUES (?, ?, NULL, ?, 'inode/directory', 0, 1, ?, NULL, ?, ?, ?)`,
    );

    const created: string[] = [];
    const tx = db.transaction(() => {
      for (const f of standardFolders) {
        if (!existingNames.has(f.name.toLowerCase())) {
          ins.run(newId(), clientId, f.name, f.client_visible ? 1 : 0, auth.user_id, auth.name, iso);
          created.push(f.name);
        }
      }
      if (created.length > 0) {
        writeAuditLog({
          actorUserId: auth.user_id,
          actorName: auth.name,
          action: 'document.folders_bootstrapped',
          entityType: 'client',
          entityId: clientId,
          after: { created },
        });
      }
    });
    tx();

    res.status(201).json({ created: created.length, folders: created });
  },
);

const handleClientDocumentUpload = (req: AuthedRequest, res: any) => {
  const auth = req.auth!;
  const clientId = req.params.id;
  if (!canAccessClient(auth, clientId)) {
    sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
    return;
  }

  const perms = getClientPermissions(clientId);
  if (auth.role === 'client_user' && !perms.can_upload) {
    sendProblem(res, 403, 'Upload bloqueado', 'Sua conta não possui permissão para enviar arquivos.');
    return;
  }

  const file = req.file;
  const parentFolderId = req.body?.parent_folder_id
    ? String(req.body.parent_folder_id)
    : req.body?.parent_id
      ? String(req.body.parent_id)
      : null;

  let defaultVisible = true;
  if (parentFolderId) {
    const parentRow = db
      .prepare(`SELECT client_visible FROM documents WHERE id = ? AND client_id = ?`)
      .get(parentFolderId, clientId) as { client_visible: number } | undefined;
    if (parentRow && !parentRow.client_visible) {
      defaultVisible = false;
    }
  }

  const clientVisible =
    auth.role === 'client_user'
      ? true
      : req.body?.client_visible !== undefined
        ? String(req.body.client_visible) !== 'false' && String(req.body.client_visible) !== '0'
        : defaultVisible;

  if (!file) {
    sendProblem(res, 422, 'Arquivo ausente', 'Selecione um arquivo para upload.');
    return;
  }

  const category = sanitizeDocCategory(req.body?.category);
  const competence = sanitizeCompetence(req.body?.competence);
  const pendencyId = req.body?.pendency_id ? String(req.body.pendency_id).trim() : null;
  const reviewStatus: DocumentReviewStatus =
    auth.role === 'client_user'
      ? 'PENDING_REVIEW'
      : req.body?.review_status === 'PENDING_REVIEW'
        ? 'PENDING_REVIEW'
        : 'APPROVED';

  const id = newId();
  const iso = new Date().toISOString();
  const cleanName = path.basename(file.originalname || 'documento');

  db.prepare(
    `INSERT INTO documents (
       id, client_id, parent_folder_id, name, mime_type, size, is_folder, client_visible,
       review_status, reviewed_by, reviewed_by_name, reviewed_at, category, competence,
       storage_name, uploaded_by, uploaded_by_name, modified_at
     ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    clientId,
    parentFolderId,
    cleanName,
    file.mimetype || 'application/octet-stream',
    file.size,
    clientVisible ? 1 : 0,
    reviewStatus,
    reviewStatus === 'APPROVED' ? auth.user_id : null,
    reviewStatus === 'APPROVED' ? auth.name : null,
    reviewStatus === 'APPROVED' ? iso : null,
    category,
    competence,
    file.filename,
    auth.user_id,
    auth.name,
    iso,
  );

  if (pendencyId) {
    const pendRow = db
      .prepare(`SELECT id FROM document_pendencies WHERE id = ? AND client_id = ?`)
      .get(pendencyId, clientId);
    if (pendRow) {
      if (auth.role === 'client_user') {
        db.prepare(
          `UPDATE document_pendencies SET status = 'SUBMITTED', linked_document_id = ? WHERE id = ?`,
        ).run(id, pendencyId);
      } else {
        db.prepare(
          `UPDATE document_pendencies
           SET status = 'RESOLVED', linked_document_id = ?, resolved_at = ?, resolved_by_name = ?
           WHERE id = ?`,
        ).run(id, iso, auth.name, pendencyId);
      }
    }
  }

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'document.upload',
    entityType: 'client',
    entityId: clientId,
    after: {
      document_id: id,
      name: cleanName,
      size: file.size,
      parent_folder_id: parentFolderId,
      client_visible: clientVisible,
      review_status: reviewStatus,
      category,
      competence,
      pendency_id: pendencyId,
    },
  });

  const fresh = db
    .prepare(
      `SELECT d.*, COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name, c.document as client_document, pf.name as folder_name, u.role as uploaded_by_role
       FROM documents d
       INNER JOIN clients c ON c.id = d.client_id
       LEFT JOIN documents pf ON pf.id = d.parent_folder_id
       LEFT JOIN users u ON u.id = d.uploaded_by
       WHERE d.id = ?`,
    )
    .get(id) as Record<string, unknown>;

  res.status(201).json(mapDocumentRow(fresh));
};

clientsRouter.post(
  '/clients/:id/documents/upload',
  requireAuth,
  singleSafeUpload('file'),
  handleClientDocumentUpload,
);

clientsRouter.post(
  '/clients/:id/documents',
  requireAuth,
  singleSafeUpload('file'),
  handleClientDocumentUpload,
);

clientsRouter.patch(
  '/documents/:docId/visibility',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const docId = req.params.docId;
    const row = db.prepare(`SELECT * FROM documents WHERE id = ?`).get(docId) as
      | Record<string, unknown>
      | undefined;

    if (!row) {
      sendProblem(res, 404, 'Não encontrado', 'Documento ou pasta não localizado.');
      return;
    }

    const clientId = String(row.client_id);
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Documento fora da sua carteira.');
      return;
    }

    const nextVisible = Boolean(req.body?.client_visible);
    const iso = new Date().toISOString();

    if (row.is_folder) {
      db.prepare(
        `WITH RECURSIVE subtree(id) AS (
           SELECT id FROM documents WHERE id = ?
           UNION ALL
           SELECT d.id FROM documents d
           INNER JOIN subtree s ON d.parent_folder_id = s.id
         )
         UPDATE documents
         SET client_visible = ?, modified_at = ?
         WHERE id IN (SELECT id FROM subtree)`,
      ).run(docId, nextVisible ? 1 : 0, iso);
    } else {
      db.prepare(`UPDATE documents SET client_visible = ?, modified_at = ? WHERE id = ?`).run(
        nextVisible ? 1 : 0,
        iso,
        docId,
      );
    }

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'document.visibility_changed',
      entityType: 'client',
      entityId: clientId,
      before: { document_id: docId, name: row.name, client_visible: Boolean(row.client_visible) },
      after: { document_id: docId, name: row.name, client_visible: nextVisible },
    });

    res.json({
      id: docId,
      client_visible: nextVisible,
      modified_at: iso,
    });
  },
);

async function streamDocumentBinary(res: any, row: Record<string, unknown>) {
  const storageName = row.storage_name ? path.basename(String(row.storage_name)) : null;
  if (storageName) {
    try {
      const streamed = await streamStoredDownload(
        res,
        storageName,
        String(row.name),
        String(row.mime_type || 'application/octet-stream'),
      );
      if (streamed) return;
    } catch {
      if (res.headersSent) return;
    }
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${encodeURIComponent(String(row.name))}"`,
  );
  res.send(
    `ContaCRM — Documento do Cofre Digital Nativo\nArquivo: ${row.name}\nGerado em: ${row.modified_at}\n`,
  );
}

clientsRouter.get(
  '/documents/:docId/download',
  requireAuthOrDownloadTicket('document', (req) => String(req.params.docId || '')),
  (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const docId = req.params.docId;
  const row = db.prepare(`SELECT * FROM documents WHERE id = ?`).get(docId) as
    | Record<string, unknown>
    | undefined;

  if (!row || row.is_folder) {
    sendProblem(res, 404, 'Não encontrado', 'Documento não localizado.');
    return;
  }

  const clientId = String(row.client_id);
  if (!canAccessClient(auth, clientId)) {
    sendProblem(res, 403, 'Acesso negado', 'Sem permissão para acessar este documento.');
    return;
  }

  const perms = getClientPermissions(clientId);
  if (auth.role === 'client_user' && (!perms.can_view || !row.client_visible)) {
    sendProblem(res, 403, 'Acesso negado', 'Este documento é restrito ou a visualização está desabilitada.');
    return;
  }

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'document.download',
    entityType: 'client',
    entityId: clientId,
    after: { document_id: docId, name: row.name, role: auth.role },
  });

  streamDocumentBinary(res, row);
});

clientsRouter.delete('/documents/:docId', requireAuth, async (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const docId = req.params.docId;
  const row = db.prepare(`SELECT * FROM documents WHERE id = ?`).get(docId) as
    | Record<string, unknown>
    | undefined;

  if (!row) {
    sendProblem(res, 404, 'Não encontrado', 'Documento não localizado.');
    return;
  }

  const clientId = String(row.client_id);
  if (!canAccessClient(auth, clientId)) {
    sendProblem(res, 403, 'Acesso negado', 'Sem permissão para este cliente.');
    return;
  }

  const perms = getClientPermissions(clientId);
  if (auth.role === 'client_user' && (!perms.can_delete || !row.client_visible)) {
    sendProblem(res, 403, 'Exclusão bloqueada', 'Sua conta não possui permissão para excluir documentos.');
    return;
  }

  const subtreeRows = db
    .prepare(
      `WITH RECURSIVE subtree(id, storage_name) AS (
         SELECT id, storage_name FROM documents WHERE id = ?
         UNION ALL
         SELECT d.id, d.storage_name FROM documents d
         INNER JOIN subtree s ON d.parent_folder_id = s.id
       )
       SELECT id, storage_name FROM subtree`,
    )
    .all(docId) as { id: string; storage_name: string | null }[];

  db.prepare(`DELETE FROM documents WHERE id = ?`).run(docId);

  let unlinkedCount = 0;
  for (const item of subtreeRows) {
    if (!item.storage_name) continue;
    try {
      const deleted = await storageProvider.deleteObject(String(item.storage_name));
      if (deleted) unlinkedCount += 1;
    } catch {
      // ignore storage cleanup error
    }
  }

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'document.deleted',
    entityType: 'client',
    entityId: clientId,
    before: {
      document_id: docId,
      name: row.name,
      is_folder: Boolean(row.is_folder),
      deleted_nodes_count: subtreeRows.length,
      deleted_files_count: unlinkedCount,
    },
  });

  res.status(204).end();
});

clientsRouter.get('/clients/:id/document-audit', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const clientId = req.params.id;
  if (!canAccessClient(auth, clientId)) {
    sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
    return;
  }

  const rows = db
    .prepare(
      `SELECT * FROM audit_logs
       WHERE (entity_type = 'client' AND entity_id = ? AND (action LIKE 'document.%' OR action LIKE 'share.%' OR action = 'client.permissions_updated'))
          OR (entity_type = 'document' AND entity_id IN (SELECT id FROM documents WHERE client_id = ?))
       ORDER BY created_at DESC LIMIT 100`,
    )
    .all(clientId, clientId) as Record<string, unknown>[];

  const data = rows.map((r) => ({
    id: String(r.id),
    actor_user_id: String(r.actor_user_id),
    actor_name: String(r.actor_name),
    action: String(r.action),
    entity_type: String(r.entity_type),
    entity_id: String(r.entity_id),
    before: r.before_json ? JSON.parse(String(r.before_json)) : null,
    after: r.after_json ? JSON.parse(String(r.after_json)) : null,
    ip: String(r.ip || ''),
    user_agent: String(r.user_agent || ''),
    created_at: String(r.created_at),
  }));

  res.json({ data });
});

/* ---- NATIVE TOKENIZED DOCUMENT SHARES (100% OPEN STANDARD) ---- */

function extractRequestIp(req: any): string {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return String(req.ip || req.socket?.remoteAddress || '');
}

function recordShareEvent(params: {
  shareId: string;
  clientId: string;
  eventType: DocumentShareEventType;
  actorLabel: string;
  detail?: string | null;
  ip?: string;
  userAgent?: string;
}) {
  db.prepare(
    `INSERT INTO document_share_events (
       id, share_id, client_id, event_type, actor_label, detail, ip_address, user_agent, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    newId(),
    params.shareId,
    params.clientId,
    params.eventType,
    params.actorLabel,
    params.detail ?? null,
    params.ip ?? '',
    params.userAgent ? String(params.userAgent).slice(0, 240) : '',
    new Date().toISOString(),
  );
}

function mapShareRow(r: Record<string, unknown>): DocumentShare {
  const token = String(r.token);
  const maxAccesses =
    r.max_accesses !== null && r.max_accesses !== undefined && Number(r.max_accesses) > 0
      ? Number(r.max_accesses)
      : null;
  const share: DocumentShare = {
    id: String(r.id),
    client_id: String(r.client_id),
    client_name: r.client_name ? String(r.client_name) : undefined,
    folder_id: r.folder_id ? String(r.folder_id) : null,
    folder_name: r.folder_name ? String(r.folder_name) : null,
    token,
    share_path: `/s/${token}`,
    recipient_email: r.recipient_email ? String(r.recipient_email) : null,
    role: r.role === 'writer' ? 'writer' : 'reader',
    label: String(r.label || 'Link seguro do cofre'),
    expires_at: r.expires_at ? String(r.expires_at) : null,
    revoked: Boolean(r.revoked),
    revoked_at: r.revoked_at ? String(r.revoked_at) : null,
    revoked_by_name: r.revoked_by_name ? String(r.revoked_by_name) : null,
    has_passcode: Boolean(r.passcode_hash),
    max_accesses: maxAccesses,
    note: r.note ? String(r.note) : null,
    views_count: Number(r.views_count || 0),
    downloads_count: Number(r.downloads_count || 0),
    uploads_count: Number(r.uploads_count || 0),
    created_by: String(r.created_by || ''),
    created_at: String(r.created_at),
    updated_at: r.updated_at ? String(r.updated_at) : null,
    access_count: Number(r.access_count || 0),
    last_accessed_at: r.last_accessed_at ? String(r.last_accessed_at) : null,
  };
  share.status = computeShareStatus(share);
  return share;
}

const ENRICHED_SHARE_SELECT = `
  SELECT s.*,
         COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
         d.name as folder_name,
         (SELECT COUNT(*) FROM document_share_events ev WHERE ev.share_id = s.id AND ev.event_type = 'VIEW') as views_count,
         (SELECT COUNT(*) FROM document_share_events ev WHERE ev.share_id = s.id AND ev.event_type = 'DOWNLOAD') as downloads_count,
         (SELECT COUNT(*) FROM document_share_events ev WHERE ev.share_id = s.id AND ev.event_type = 'UPLOAD') as uploads_count
  FROM document_shares s
  JOIN clients c ON c.id = s.client_id
  LEFT JOIN documents d ON d.id = s.folder_id
`;

function mapShareEventRow(r: Record<string, unknown>): DocumentShareEvent {
  return {
    id: String(r.id),
    share_id: String(r.share_id),
    client_id: String(r.client_id),
    event_type: String(r.event_type) as DocumentShareEventType,
    actor_label: String(r.actor_label || ''),
    detail: r.detail ? String(r.detail) : null,
    ip_masked: formatMaskIp(r.ip_address ? String(r.ip_address) : ''),
    user_agent: r.user_agent ? String(r.user_agent) : null,
    created_at: String(r.created_at),
  };
}

function getAccessibleShareRow(auth: AuthContext, shareId: string): Record<string, unknown> | null {
  const row = db
    .prepare(`${ENRICHED_SHARE_SELECT} WHERE s.id = ?`)
    .get(shareId) as Record<string, unknown> | undefined;
  if (!row) return null;
  if (!canAccessClient(auth, String(row.client_id))) return null;
  return row;
}

/* Global Shares Hub listing (wallet-scoped) */
clientsRouter.get(
  '/shares',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const rows = db
      .prepare(`${ENRICHED_SHARE_SELECT} ORDER BY s.revoked ASC, s.created_at DESC`)
      .all() as Record<string, unknown>[];

    const accessible = rows
      .filter((r) => canAccessClient(auth, String(r.client_id)))
      .map(mapShareRow);

    const clientIdParam =
      typeof req.query.client_id === 'string' && req.query.client_id.trim()
        ? req.query.client_id.trim()
        : undefined;
    const statusParam =
      typeof req.query.status === 'string' && req.query.status.trim()
        ? (req.query.status.trim().toUpperCase() as SharesStatusFilter)
        : 'ALL';
    const roleParam =
      req.query.role === 'reader' || req.query.role === 'writer' ? req.query.role : 'ALL';
    const protectedOnly = req.query.protected === 'true' || req.query.protected === '1';
    const q = typeof req.query.q === 'string' ? req.query.q : '';

    const summary = summarizeSharesHub(accessible);
    const filtered = filterShares(accessible, {
      clientId: clientIdParam,
      status: statusParam,
      role: roleParam,
      protectedOnly,
      query: q,
    });

    res.json({ data: filtered, summary });
  },
);

clientsRouter.get(
  '/shares/:shareId',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const row = getAccessibleShareRow(auth, req.params.shareId);
    if (!row) {
      sendProblem(res, 404, 'Não encontrado', 'Link de compartilhamento não localizado ou fora da sua carteira.');
      return;
    }

    const eventRows = db
      .prepare(
        `SELECT * FROM document_share_events
         WHERE share_id = ?
         ORDER BY created_at DESC LIMIT 60`,
      )
      .all(req.params.shareId) as Record<string, unknown>[];

    const detail: DocumentShareDetail = {
      ...mapShareRow(row),
      events: eventRows.map(mapShareEventRow),
    };
    res.json(detail);
  },
);

clientsRouter.patch(
  '/shares/:shareId',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const shareId = req.params.shareId;
    const existing = getAccessibleShareRow(auth, shareId);
    if (!existing) {
      sendProblem(res, 404, 'Não encontrado', 'Link de compartilhamento não localizado ou fora da sua carteira.');
      return;
    }

    const body = req.body || {};
    const passCheck = validateSharePasscode(body.passcode);
    if (!passCheck.valid) {
      sendProblem(res, 422, 'Código inválido', passCheck.error || 'Código inválido.');
      return;
    }
    const maxCheck = validateMaxAccesses(body.max_accesses);
    if (!maxCheck.valid) {
      sendProblem(res, 422, 'Limite inválido', maxCheck.error || 'Limite inválido.');
      return;
    }

    const label =
      body.label !== undefined ? String(body.label).trim() || String(existing.label) : String(existing.label);
    const recipientEmail =
      body.recipient_email !== undefined
        ? String(body.recipient_email || '').trim() || null
        : existing.recipient_email
          ? String(existing.recipient_email)
          : null;
    const role: 'reader' | 'writer' =
      body.role === 'writer' || body.role === 'reader'
        ? body.role
        : existing.role === 'writer'
          ? 'writer'
          : 'reader';
    const note =
      body.note !== undefined
        ? String(body.note || '').trim() || null
        : existing.note
          ? String(existing.note)
          : null;
    const maxAccesses =
      body.max_accesses === undefined
        ? existing.max_accesses !== null && existing.max_accesses !== undefined
          ? Number(existing.max_accesses)
          : null
        : body.max_accesses === null || body.max_accesses === ''
          ? null
          : Number(body.max_accesses);

    let expiresAt: string | null = existing.expires_at ? String(existing.expires_at) : null;
    let renewed = false;
    if (body.expires_days !== undefined && body.expires_days !== null && body.expires_days !== '') {
      const days = Math.min(365, Math.max(1, Number(body.expires_days)));
      expiresAt = new Date(Date.now() + days * 86_400_000).toISOString();
      renewed = true;
    } else if (body.clear_expiry === true) {
      expiresAt = null;
      renewed = true;
    } else if (typeof body.expires_at === 'string' && body.expires_at.trim()) {
      const parsed = Date.parse(body.expires_at);
      if (Number.isNaN(parsed)) {
        sendProblem(res, 422, 'Data inválida', 'Informe uma data de expiração válida.');
        return;
      }
      expiresAt = new Date(parsed).toISOString();
      renewed = true;
    }

    let passcodeHash: string | null = existing.passcode_hash ? String(existing.passcode_hash) : null;
    if (body.remove_passcode === true) {
      passcodeHash = null;
    } else if (typeof body.passcode === 'string' && body.passcode.trim()) {
      passcodeHash = hashPassword(body.passcode.trim());
    }

    const iso = new Date().toISOString();
    db.prepare(
      `UPDATE document_shares
       SET label = ?, recipient_email = ?, role = ?, note = ?, max_accesses = ?,
           expires_at = ?, passcode_hash = ?, updated_at = ?
       WHERE id = ?`,
    ).run(label, recipientEmail, role, note, maxAccesses, expiresAt, passcodeHash, iso, shareId);

    const clientId = String(existing.client_id);
    recordShareEvent({
      shareId,
      clientId,
      eventType: renewed ? 'RENEWED' : 'UPDATED',
      actorLabel: auth.name,
      detail: renewed && expiresAt
        ? `Validade atualizada para ${expiresAt.slice(0, 10)}`
        : `Permissão: ${role === 'writer' ? 'Leitura e upload' : 'Somente leitura'}`,
      ip: extractRequestIp(req),
      userAgent: req.headers['user-agent'],
    });

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: renewed ? 'share.renewed' : 'share.updated',
      entityType: 'client',
      entityId: clientId,
      after: {
        share_id: shareId,
        role,
        expires_at: expiresAt,
        has_passcode: Boolean(passcodeHash),
        max_accesses: maxAccesses,
      },
    });

    const fresh = getAccessibleShareRow(auth, shareId)!;
    const eventRows = db
      .prepare(`SELECT * FROM document_share_events WHERE share_id = ? ORDER BY created_at DESC LIMIT 60`)
      .all(shareId) as Record<string, unknown>[];

    res.json({
      ...mapShareRow(fresh),
      events: eventRows.map(mapShareEventRow),
    });
  },
);

clientsRouter.post(
  '/shares/:shareId/revoke',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const shareId = req.params.shareId;
    const existing = getAccessibleShareRow(auth, shareId);
    if (!existing) {
      sendProblem(res, 404, 'Não encontrado', 'Link de compartilhamento não localizado ou fora da sua carteira.');
      return;
    }

    const iso = new Date().toISOString();
    const clientId = String(existing.client_id);
    db.prepare(
      `UPDATE document_shares SET revoked = 1, revoked_at = ?, revoked_by_name = ?, updated_at = ? WHERE id = ?`,
    ).run(iso, auth.name, iso, shareId);

    recordShareEvent({
      shareId,
      clientId,
      eventType: 'REVOKED',
      actorLabel: auth.name,
      detail: 'Acesso externo encerrado imediatamente.',
      ip: extractRequestIp(req),
      userAgent: req.headers['user-agent'],
    });

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'share.revoked',
      entityType: 'client',
      entityId: clientId,
      after: { share_id: shareId, recipient_email: existing.recipient_email },
    });

    const fresh = getAccessibleShareRow(auth, shareId)!;
    res.json(mapShareRow(fresh));
  },
);

clientsRouter.post(
  '/shares/:shareId/reactivate',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const shareId = req.params.shareId;
    const existing = getAccessibleShareRow(auth, shareId);
    if (!existing) {
      sendProblem(res, 404, 'Não encontrado', 'Link de compartilhamento não localizado ou fora da sua carteira.');
      return;
    }

    const expiresDays =
      req.body?.expires_days !== undefined && Number(req.body.expires_days) > 0
        ? Math.min(365, Math.max(1, Number(req.body.expires_days)))
        : null;
    const currentExp = existing.expires_at ? Date.parse(String(existing.expires_at)) : null;
    const nextExp = expiresDays
      ? new Date(Date.now() + expiresDays * 86_400_000).toISOString()
      : currentExp !== null && currentExp <= Date.now()
        ? new Date(Date.now() + 30 * 86_400_000).toISOString()
        : existing.expires_at
          ? String(existing.expires_at)
          : null;

    const iso = new Date().toISOString();
    const clientId = String(existing.client_id);
    db.prepare(
      `UPDATE document_shares
       SET revoked = 0, revoked_at = NULL, revoked_by_name = NULL, expires_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(nextExp, iso, shareId);

    recordShareEvent({
      shareId,
      clientId,
      eventType: 'REACTIVATED',
      actorLabel: auth.name,
      detail: nextExp ? `Reativado com validade até ${nextExp.slice(0, 10)}` : 'Reativado sem expiração.',
      ip: extractRequestIp(req),
      userAgent: req.headers['user-agent'],
    });

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'share.reactivated',
      entityType: 'client',
      entityId: clientId,
      after: { share_id: shareId, expires_at: nextExp },
    });

    const fresh = getAccessibleShareRow(auth, shareId)!;
    res.json(mapShareRow(fresh));
  },
);

clientsRouter.post(
  '/shares/bulk-revoke',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const rawIds = Array.isArray(req.body?.share_ids) ? req.body.share_ids : [];
    const ids: string[] = Array.from(
      new Set<string>(rawIds.map((v: unknown) => String(v || '').trim()).filter(Boolean)),
    );
    if (ids.length === 0) {
      sendProblem(res, 422, 'Nenhum link selecionado', 'Selecione ao menos um link para revogar.');
      return;
    }

    const iso = new Date().toISOString();
    let revokedCount = 0;
    let skippedCount = 0;

    const tx = db.transaction(() => {
      for (const shareId of ids) {
        const existing = getAccessibleShareRow(auth, shareId);
        if (!existing || Boolean(existing.revoked)) {
          skippedCount += 1;
          continue;
        }
        const clientId = String(existing.client_id);
        db.prepare(
          `UPDATE document_shares SET revoked = 1, revoked_at = ?, revoked_by_name = ?, updated_at = ? WHERE id = ?`,
        ).run(iso, auth.name, iso, shareId);
        recordShareEvent({
          shareId,
          clientId,
          eventType: 'REVOKED',
          actorLabel: auth.name,
          detail: 'Revogação em lote pela Central de Links.',
          ip: extractRequestIp(req),
          userAgent: req.headers['user-agent'],
        });
        writeAuditLog({
          actorUserId: auth.user_id,
          actorName: auth.name,
          action: 'share.revoked',
          entityType: 'client',
          entityId: clientId,
          after: { share_id: shareId, bulk: true },
        });
        revokedCount += 1;
      }
    });
    tx();

    res.json({ revoked_count: revokedCount, skipped_count: skippedCount });
  },
);

clientsRouter.get('/clients/:id/shares', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const clientId = req.params.id;
  if (!canAccessClient(auth, clientId)) {
    sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
    return;
  }

  const rows = db
    .prepare(`${ENRICHED_SHARE_SELECT} WHERE s.client_id = ? ORDER BY s.revoked ASC, s.created_at DESC`)
    .all(clientId) as Record<string, unknown>[];

  res.json({ data: rows.map(mapShareRow) });
});

clientsRouter.post(
  '/clients/:id/shares/preview',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const clientId = req.params.id;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const client = db
      .prepare(`SELECT id, legal_name, trade_name, email FROM clients WHERE id = ?`)
      .get(clientId) as
      | { id: string; legal_name: string; trade_name: string; email: string }
      | undefined;

    if (!client) {
      sendProblem(res, 404, 'Não encontrado', 'Cliente não localizado.');
      return;
    }

    const perms = getClientPermissions(clientId);
    const proposedRole = deriveShareRoleFromPermissions(perms);
    const activeShares = db
      .prepare(`SELECT COUNT(*) as c FROM document_shares WHERE client_id = ? AND revoked = 0`)
      .get(clientId) as { c: number };

    const preview: DocumentSharePreview = {
      client_id: clientId,
      client_name: client.trade_name || client.legal_name,
      recipient_email: client.email,
      proposed_role: proposedRole,
      active_shares_count: activeShares.c,
      permissions: perms,
    };

    res.json(preview);
  },
);

clientsRouter.post(
  '/clients/:id/shares',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const clientId = req.params.id;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const client = db
      .prepare(`SELECT id, legal_name, trade_name, email FROM clients WHERE id = ?`)
      .get(clientId) as
      | { id: string; legal_name: string; trade_name: string; email: string }
      | undefined;

    if (!client) {
      sendProblem(res, 404, 'Não encontrado', 'Cliente não localizado.');
      return;
    }

    const passCheck = validateSharePasscode(req.body?.passcode);
    if (!passCheck.valid) {
      sendProblem(res, 422, 'Código inválido', passCheck.error || 'Código inválido.');
      return;
    }
    const maxCheck = validateMaxAccesses(req.body?.max_accesses);
    if (!maxCheck.valid) {
      sendProblem(res, 422, 'Limite inválido', maxCheck.error || 'Limite inválido.');
      return;
    }

    const perms = getClientPermissions(clientId);
    const derivedRole = deriveShareRoleFromPermissions(perms);
    const requestedRole = req.body?.role;
    const role: 'reader' | 'writer' =
      requestedRole === 'writer' || requestedRole === 'reader'
        ? requestedRole
        : derivedRole === 'writer'
          ? 'writer'
          : 'reader';

    const folderId = req.body?.folder_id ? String(req.body.folder_id) : null;
    const expiresDays =
      req.body?.clear_expiry === true
        ? null
        : Math.min(365, Math.max(1, Number(req.body?.expires_days || 30)));
    const expiresAt = expiresDays
      ? new Date(Date.now() + expiresDays * 86_400_000).toISOString()
      : null;
    const label = req.body?.label
      ? String(req.body.label).trim()
      : `Cofre Digital — ${client.trade_name || client.legal_name}`;
    const recipientEmail = req.body?.recipient_email
      ? String(req.body.recipient_email).trim()
      : client.email;
    const note = req.body?.note ? String(req.body.note).trim() || null : null;
    const maxAccesses =
      req.body?.max_accesses !== undefined &&
      req.body?.max_accesses !== null &&
      req.body?.max_accesses !== ''
        ? Number(req.body.max_accesses)
        : null;
    const passcodeHash =
      typeof req.body?.passcode === 'string' && req.body.passcode.trim()
        ? hashPassword(req.body.passcode.trim())
        : null;

    const id = newId();
    const token = newSecureToken(16);
    const iso = new Date().toISOString();

    db.prepare(
      `INSERT INTO document_shares (
        id, client_id, folder_id, token, recipient_email, role, label,
        expires_at, revoked, passcode_hash, max_accesses, note, created_by, created_at, updated_at, access_count, last_accessed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 0, NULL)`,
    ).run(
      id,
      clientId,
      folderId,
      token,
      recipientEmail,
      role,
      label,
      expiresAt,
      passcodeHash,
      maxAccesses,
      note,
      auth.name,
      iso,
      iso,
    );

    recordShareEvent({
      shareId: id,
      clientId,
      eventType: 'CREATED',
      actorLabel: auth.name,
      detail: `${role === 'writer' ? 'Leitura e upload' : 'Somente leitura'}${passcodeHash ? ' • Protegido por código' : ''}`,
      ip: extractRequestIp(req),
      userAgent: req.headers['user-agent'],
    });

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'share.created',
      entityType: 'client',
      entityId: clientId,
      after: {
        share_id: id,
        recipient_email: recipientEmail,
        role,
        expires_at: expiresAt,
        has_passcode: Boolean(passcodeHash),
        max_accesses: maxAccesses,
      },
    });

    const created = db
      .prepare(`${ENRICHED_SHARE_SELECT} WHERE s.id = ?`)
      .get(id) as Record<string, unknown>;

    res.status(201).json(mapShareRow(created));
  },
);

clientsRouter.delete(
  '/clients/:id/shares/:shareId',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const { id: clientId, shareId } = req.params;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const row = db
      .prepare(`SELECT id, token, recipient_email FROM document_shares WHERE id = ? AND client_id = ?`)
      .get(shareId, clientId) as { id: string; token: string; recipient_email: string | null } | undefined;

    if (!row) {
      sendProblem(res, 404, 'Não encontrado', 'Link de compartilhamento não localizado.');
      return;
    }

    const iso = new Date().toISOString();
    db.prepare(
      `UPDATE document_shares SET revoked = 1, revoked_at = ?, revoked_by_name = ?, updated_at = ? WHERE id = ?`,
    ).run(iso, auth.name, iso, shareId);

    recordShareEvent({
      shareId,
      clientId,
      eventType: 'REVOKED',
      actorLabel: auth.name,
      detail: 'Acesso externo encerrado.',
      ip: extractRequestIp(req),
      userAgent: req.headers['user-agent'],
    });

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'share.revoked',
      entityType: 'client',
      entityId: clientId,
      after: { share_id: shareId, recipient_email: row.recipient_email },
    });

    res.json({ id: shareId, revoked: true });
  },
);

/* ---- PUBLIC TOKENIZED SHARE ROOM (NO AUTH REQUIRED) ---- */

function readSharePasscodeFromReq(req: any): string {
  const hdr = req.headers?.['x-share-passcode'];
  if (typeof hdr === 'string' && hdr.trim()) return hdr.trim();
  const q = req.query?.passcode;
  if (typeof q === 'string' && q.trim()) return q.trim();
  return '';
}

function resolveActivePublicShare(
  token: string,
  req: any,
): { status: number; detail: string } | { share: Record<string, unknown> } {
  const row = db
    .prepare(
      `SELECT s.*, COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name, d.name as folder_name
       FROM document_shares s
       JOIN clients c ON c.id = s.client_id
       LEFT JOIN documents d ON d.id = s.folder_id
       WHERE s.token = ?`,
    )
    .get(token) as Record<string, unknown> | undefined;

  if (!row || Boolean(row.revoked)) {
    return { status: 404, detail: 'Link de compartilhamento inválido ou revogado.' };
  }
  if (row.expires_at && new Date(String(row.expires_at)).getTime() < Date.now()) {
    recordShareEvent({
      shareId: String(row.id),
      clientId: String(row.client_id),
      eventType: 'EXPIRED_ATTEMPT',
      actorLabel: String(row.recipient_email || 'Acesso externo'),
      detail: 'Tentativa de acesso após vencimento do link.',
      ip: extractRequestIp(req),
      userAgent: req.headers?.['user-agent'],
    });
    return { status: 410, detail: 'Este link de compartilhamento expirou.' };
  }
  const maxAccesses =
    row.max_accesses !== null && row.max_accesses !== undefined && Number(row.max_accesses) > 0
      ? Number(row.max_accesses)
      : null;
  if (maxAccesses !== null && Number(row.access_count || 0) >= maxAccesses) {
    recordShareEvent({
      shareId: String(row.id),
      clientId: String(row.client_id),
      eventType: 'EXPIRED_ATTEMPT',
      actorLabel: String(row.recipient_email || 'Acesso externo'),
      detail: `Limite máximo de ${maxAccesses} acessos atingido.`,
      ip: extractRequestIp(req),
      userAgent: req.headers?.['user-agent'],
    });
    return { status: 410, detail: 'Este link atingiu o limite máximo de acessos configurado.' };
  }
  return { share: row };
}

clientsRouter.get('/public/shares/:token', (req, res) => {
  const resolved = resolveActivePublicShare(String(req.params.token), req);
  if ('detail' in resolved) {
    sendProblem(res, resolved.status, 'Link indisponível', resolved.detail);
    return;
  }

  const { share } = resolved;
  const passcodeHash = share.passcode_hash ? String(share.passcode_hash) : null;
  if (passcodeHash) {
    const provided = readSharePasscodeFromReq(req);
    if (!provided) {
      res.json({
        token: String(share.token),
        label: String(share.label),
        role: share.role === 'writer' ? 'writer' : 'reader',
        client_name: String(share.client_name),
        folder_name: share.folder_name ? String(share.folder_name) : null,
        expires_at: share.expires_at ? String(share.expires_at) : null,
        requires_passcode: true,
        documents: [],
      });
      return;
    }
    if (!verifyPassword(provided, passcodeHash)) {
      recordShareEvent({
        shareId: String(share.id),
        clientId: String(share.client_id),
        eventType: 'DENIED_PIN',
        actorLabel: String(share.recipient_email || 'Acesso externo'),
        detail: 'Código de acesso incorreto informado na sala pública.',
        ip: extractRequestIp(req),
        userAgent: req.headers['user-agent'],
      });
      sendProblem(res, 401, 'Código incorreto', 'O código de acesso informado não confere.');
      return;
    }
  }

  const iso = new Date().toISOString();
  db.prepare(
    `UPDATE document_shares SET access_count = access_count + 1, last_accessed_at = ? WHERE id = ?`,
  ).run(iso, share.id);

  recordShareEvent({
    shareId: String(share.id),
    clientId: String(share.client_id),
    eventType: 'VIEW',
    actorLabel: String(share.recipient_email || 'Acesso externo'),
    detail: 'Visualização da sala de documentos.',
    ip: extractRequestIp(req),
    userAgent: req.headers['user-agent'],
  });

  const clientId = String(share.client_id);
  const folderId = share.folder_id ? String(share.folder_id) : null;

  const docsRaw = folderId
    ? (db
        .prepare(
          `SELECT * FROM documents
           WHERE client_id = ? AND parent_folder_id = ? AND client_visible = 1 AND is_folder = 0
           ORDER BY name ASC`,
        )
        .all(clientId, folderId) as Record<string, unknown>[])
    : (db
        .prepare(
          `SELECT * FROM documents
           WHERE client_id = ? AND client_visible = 1 AND is_folder = 0
           ORDER BY modified_at DESC`,
        )
        .all(clientId) as Record<string, unknown>[]);

  const documents: DocumentItem[] = docsRaw.map((r) => ({
    id: String(r.id),
    client_id: String(r.client_id),
    parent_folder_id: r.parent_folder_id ? String(r.parent_folder_id) : null,
    name: String(r.name),
    mime_type: String(r.mime_type),
    size: Number(r.size),
    is_folder: false,
    client_visible: true,
    modified_at: String(r.modified_at),
    uploaded_by: String(r.uploaded_by),
    uploaded_by_name: String(r.uploaded_by_name || ''),
    has_binary: Boolean(r.storage_name),
  }));

  res.json({
    token: String(share.token),
    label: String(share.label),
    role: share.role === 'writer' ? 'writer' : 'reader',
    client_name: String(share.client_name),
    folder_name: share.folder_name ? String(share.folder_name) : null,
    expires_at: share.expires_at ? String(share.expires_at) : null,
    requires_passcode: false,
    max_accesses: share.max_accesses ? Number(share.max_accesses) : null,
    access_count: Number(share.access_count || 0) + 1,
    documents,
  });
});

clientsRouter.get('/public/shares/:token/documents/:docId/download', (req, res) => {
  const resolved = resolveActivePublicShare(String(req.params.token), req);
  if ('detail' in resolved) {
    sendProblem(res, resolved.status, 'Link indisponível', resolved.detail);
    return;
  }

  const { share } = resolved;
  const passcodeHash = share.passcode_hash ? String(share.passcode_hash) : null;
  if (passcodeHash && !verifyPassword(readSharePasscodeFromReq(req), passcodeHash)) {
    sendProblem(res, 401, 'Código obrigatório', 'Informe o código de acesso válido para baixar arquivos.');
    return;
  }

  const row = db
    .prepare(
      `SELECT * FROM documents
       WHERE id = ? AND client_id = ? AND client_visible = 1 AND is_folder = 0`,
    )
    .get(req.params.docId, share.client_id) as Record<string, unknown> | undefined;

  if (!row || (share.folder_id && row.parent_folder_id !== share.folder_id)) {
    sendProblem(res, 404, 'Não encontrado', 'Documento não disponível neste compartilhamento.');
    return;
  }

  recordShareEvent({
    shareId: String(share.id),
    clientId: String(share.client_id),
    eventType: 'DOWNLOAD',
    actorLabel: String(share.recipient_email || 'Acesso externo'),
    detail: `Download: ${row.name}`,
    ip: extractRequestIp(req),
    userAgent: req.headers['user-agent'],
  });

  writeAuditLog({
    actorUserId: 'public_share',
    actorName: `Link Externo (${share.recipient_email || share.token})`,
    action: 'document.public_download',
    entityType: 'client',
    entityId: String(share.client_id),
    after: { document_id: row.id, name: row.name, share_id: share.id },
  });

  streamDocumentBinary(res, row);
});

clientsRouter.post(
  '/public/shares/:token/upload',
  singleSafeUpload('file'),
  (req, res) => {
    const resolved = resolveActivePublicShare(String(req.params.token), req);
    if ('detail' in resolved) {
      sendProblem(res, resolved.status, 'Link indisponível', resolved.detail);
      return;
    }

    const { share } = resolved;
    const passcodeHash = share.passcode_hash ? String(share.passcode_hash) : null;
    if (passcodeHash && !verifyPassword(readSharePasscodeFromReq(req), passcodeHash)) {
      sendProblem(res, 401, 'Código obrigatório', 'Informe o código de acesso válido para enviar arquivos.');
      return;
    }

    if (share.role !== 'writer') {
      sendProblem(
        res,
        403,
        'Somente leitura',
        'Este link de compartilhamento permite apenas visualização e download.',
      );
      return;
    }

    const file = req.file;
    if (!file) {
      sendProblem(res, 422, 'Arquivo ausente', 'Selecione um arquivo para enviar.');
      return;
    }

    const id = newId();
    const iso = new Date().toISOString();
    const cleanName = path.basename(file.originalname || 'documento');
    const uploaderLabel = String(share.recipient_email || 'Link Externo');

    db.prepare(
      `INSERT INTO documents (id, client_id, parent_folder_id, name, mime_type, size, is_folder, client_visible, review_status, storage_name, uploaded_by, uploaded_by_name, modified_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 1, 'PENDING_REVIEW', ?, 'public_share', ?, ?)`,
    ).run(
      id,
      share.client_id,
      share.folder_id || null,
      cleanName,
      file.mimetype || 'application/octet-stream',
      file.size,
      file.filename,
      uploaderLabel,
      iso,
    );

    recordShareEvent({
      shareId: String(share.id),
      clientId: String(share.client_id),
      eventType: 'UPLOAD',
      actorLabel: uploaderLabel,
      detail: `Upload: ${cleanName}`,
      ip: extractRequestIp(req),
      userAgent: req.headers['user-agent'],
    });

    writeAuditLog({
      actorUserId: 'public_share',
      actorName: `Link Externo (${uploaderLabel})`,
      action: 'document.public_upload',
      entityType: 'client',
      entityId: String(share.client_id),
      after: { document_id: id, name: cleanName, size: file.size, share_id: share.id, review_status: 'PENDING_REVIEW' },
    });

    res.status(201).json({
      id,
      client_id: String(share.client_id),
      parent_folder_id: share.folder_id ? String(share.folder_id) : null,
      name: cleanName,
      mime_type: file.mimetype || 'application/octet-stream',
      size: file.size,
      is_folder: false,
      client_visible: true,
      review_status: 'PENDING_REVIEW',
      modified_at: iso,
      uploaded_by: 'public_share',
      uploaded_by_name: uploaderLabel,
      has_binary: true,
    });
  },
);

/* ============================================================================
 * CLIENT ONBOARDING CHECKLISTS & CSV BATCH IMPORT
 * ============================================================================ */

const VALID_ONBOARDING_CATEGORIES = new Set<OnboardingStepCategory>([
  'DOCUMENTOS',
  'ACESSOS',
  'FISCAL',
  'CONTRATO',
  'PORTAL',
]);

const VALID_ONBOARDING_STEP_STATUS = new Set<OnboardingStepStatus>([
  'PENDING',
  'DONE',
  'SKIPPED',
]);

function addCalendarDaysIso(base: Date, days: number): string {
  const d = new Date(base.getTime());
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function getDefaultDeptForCategory(category: OnboardingStepCategory): string | null {
  const rows = db
    .prepare(`SELECT id, code, name FROM departments WHERE active = 1`)
    .all() as Array<{ id: string; code: string; name: string }>;
  const find = (re: RegExp) =>
    rows.find((r) => re.test(String(r.code || '')) || re.test(String(r.name || '')))?.id || null;
  if (category === 'FISCAL' || category === 'ACESSOS') return find(/^FIS$|fiscal/i);
  if (category === 'DOCUMENTOS') return find(/^CONT$|cont[aá]bil/i);
  return find(/^FIS$|fiscal/i) || rows[0]?.id || null;
}

function seedOnboardingStepsForClient(
  clientId: string,
  taxRegime: TaxRegime,
  baseDate: Date = new Date(),
  onlyMissing = false,
): number {
  const existingCodes = new Set<string>(
    (
      db
        .prepare(`SELECT code FROM client_onboarding_steps WHERE client_id = ?`)
        .all(clientId) as Array<{ code: string }>
    )
      .map((r) => String(r.code || ''))
      .filter(Boolean),
  );
  if (!onlyMissing && existingCodes.size > 0) return 0;

  const existingCountRow = db
    .prepare(`SELECT COUNT(*) as cnt FROM client_onboarding_steps WHERE client_id = ?`)
    .get(clientId) as { cnt: number };
  if (!onlyMissing && existingCountRow.cnt > 0) return 0;

  const template = buildDefaultOnboardingTemplate(taxRegime);
  const iso = baseDate.toISOString();
  const ins = db.prepare(
    `INSERT INTO client_onboarding_steps (
      id, client_id, code, title, description, category, required, status,
      owner_department_id, due_date, note, completed_by_name, completed_at,
      sort_order, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, NULL, NULL, NULL, ?, ?, ?)`,
  );

  let added = 0;
  for (const tpl of template) {
    if (onlyMissing && existingCodes.has(tpl.code)) continue;
    ins.run(
      newId(),
      clientId,
      tpl.code,
      tpl.title,
      tpl.description,
      tpl.category,
      tpl.required ? 1 : 0,
      getDefaultDeptForCategory(tpl.category),
      addCalendarDaysIso(baseDate, tpl.due_offset_days),
      tpl.sort_order,
      iso,
      iso,
    );
    added += 1;
  }
  return added;
}

function mapOnboardingStepRow(r: Record<string, unknown>): ClientOnboardingStep {
  return {
    id: String(r.id),
    client_id: String(r.client_id),
    code: String(r.code || ''),
    title: String(r.title),
    description: String(r.description || ''),
    category: (String(r.category || 'DOCUMENTOS') as OnboardingStepCategory),
    required: Boolean(r.required),
    status: (String(r.status || 'PENDING') as OnboardingStepStatus),
    owner_department_id: r.owner_department_id ? String(r.owner_department_id) : null,
    owner_department_name: r.owner_department_name ? String(r.owner_department_name) : null,
    due_date: r.due_date ? String(r.due_date) : null,
    note: r.note ? String(r.note) : null,
    completed_by_name: r.completed_by_name ? String(r.completed_by_name) : null,
    completed_at: r.completed_at ? String(r.completed_at) : null,
    sort_order: Number(r.sort_order ?? 100),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

function buildClientOnboardingSummaryItem(
  clientRow: Record<string, unknown>,
  steps: ClientOnboardingStep[],
): ClientOnboardingSummaryItem {
  const stats = computeOnboardingProgress(steps);
  return {
    client_id: String(clientRow.id),
    legal_name: String(clientRow.legal_name),
    trade_name: String(clientRow.trade_name || ''),
    document: String(clientRow.document),
    document_type: (String(clientRow.document_type || 'CNPJ') as DocumentType),
    tax_regime: (String(clientRow.tax_regime || 'SIMPLES') as TaxRegime),
    email: String(clientRow.email || ''),
    status: (String(clientRow.status || 'active') as ClientStatus),
    created_at: String(clientRow.created_at),
    ...stats,
  };
}

clientsRouter.get(
  '/onboarding/clients',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const scope = getAccessibleClientsScope(auth);
    const clientRows = db
      .prepare(`SELECT * FROM clients ORDER BY created_at DESC`)
      .all() as Record<string, unknown>[];

    const accessibleClients = scope.unrestricted
      ? clientRows
      : clientRows.filter((c) => scope.allIds.has(String(c.id)));

    const stepRows = db
      .prepare(
        `SELECT s.*, d.name as owner_department_name
         FROM client_onboarding_steps s
         LEFT JOIN departments d ON d.id = s.owner_department_id
         ORDER BY s.sort_order ASC, s.created_at ASC`,
      )
      .all() as Record<string, unknown>[];

    const stepsByClient = new Map<string, ClientOnboardingStep[]>();
    for (const r of stepRows) {
      const cid = String(r.client_id);
      if (!stepsByClient.has(cid)) stepsByClient.set(cid, []);
      stepsByClient.get(cid)!.push(mapOnboardingStepRow(r));
    }

    const items: ClientOnboardingSummaryItem[] = accessibleClients.map((c) => {
      const cid = String(c.id);
      let steps = stepsByClient.get(cid) || [];
      if (steps.length === 0) {
        seedOnboardingStepsForClient(cid, String(c.tax_regime || 'SIMPLES') as TaxRegime);
        const seeded = db
          .prepare(
            `SELECT s.*, d.name as owner_department_name
             FROM client_onboarding_steps s
             LEFT JOIN departments d ON d.id = s.owner_department_id
             WHERE s.client_id = ?
             ORDER BY s.sort_order ASC, s.created_at ASC`,
          )
          .all(cid) as Record<string, unknown>[];
        steps = seeded.map(mapOnboardingStepRow);
      }
      return buildClientOnboardingSummaryItem(c, steps);
    });

    const summary = summarizeOnboardingHub(items);
    const payload: OnboardingHubResponse = { data: items, summary };
    res.json(payload);
  },
);

clientsRouter.get(
  '/clients/:id/onboarding',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const clientId = req.params.id;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const clientRow = db
      .prepare(`SELECT * FROM clients WHERE id = ?`)
      .get(clientId) as Record<string, unknown> | undefined;
    if (!clientRow) {
      sendProblem(res, 404, 'Não encontrado', 'Cliente não encontrado.');
      return;
    }

    const countRow = db
      .prepare(`SELECT COUNT(*) as cnt FROM client_onboarding_steps WHERE client_id = ?`)
      .get(clientId) as { cnt: number };
    if (countRow.cnt === 0) {
      seedOnboardingStepsForClient(
        clientId,
        String(clientRow.tax_regime || 'SIMPLES') as TaxRegime,
      );
    }

    const stepRows = db
      .prepare(
        `SELECT s.*, d.name as owner_department_name
         FROM client_onboarding_steps s
         LEFT JOIN departments d ON d.id = s.owner_department_id
         WHERE s.client_id = ?
         ORDER BY s.sort_order ASC, s.created_at ASC`,
      )
      .all(clientId) as Record<string, unknown>[];

    const steps = stepRows.map(mapOnboardingStepRow);
    const detail: ClientOnboardingDetail = {
      client: buildClientOnboardingSummaryItem(clientRow, steps),
      steps,
    };
    res.json(detail);
  },
);

clientsRouter.patch(
  '/clients/:id/onboarding/steps/:stepId',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const { id: clientId, stepId } = req.params;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const existing = db
      .prepare(`SELECT * FROM client_onboarding_steps WHERE id = ? AND client_id = ?`)
      .get(stepId, clientId) as Record<string, unknown> | undefined;
    if (!existing) {
      sendProblem(res, 404, 'Não encontrado', 'Etapa de onboarding não encontrada.');
      return;
    }

    const body = req.body || {};
    let nextStatus = String(existing.status) as OnboardingStepStatus;
    if (body.status !== undefined) {
      const candidate = String(body.status).toUpperCase() as OnboardingStepStatus;
      if (!VALID_ONBOARDING_STEP_STATUS.has(candidate)) {
        sendProblem(res, 422, 'Status inválido', 'Use PENDING, DONE ou SKIPPED.');
        return;
      }
      nextStatus = candidate;
    }

    const nextDueDate =
      body.due_date === undefined
        ? existing.due_date
          ? String(existing.due_date)
          : null
        : body.due_date === null || String(body.due_date).trim() === ''
          ? null
          : String(body.due_date).trim().slice(0, 10);

    const nextNote =
      body.note === undefined
        ? existing.note
          ? String(existing.note)
          : null
        : String(body.note || '').trim().slice(0, 600) || null;

    const nextOwnerDeptId =
      body.owner_department_id === undefined
        ? existing.owner_department_id
          ? String(existing.owner_department_id)
          : null
        : body.owner_department_id
          ? String(body.owner_department_id)
          : null;

    const iso = new Date().toISOString();
    const isResolved = nextStatus === 'DONE' || nextStatus === 'SKIPPED';
    const completedBy = isResolved
      ? existing.completed_by_name && existing.status === nextStatus
        ? String(existing.completed_by_name)
        : auth.name
      : null;
    const completedAt = isResolved
      ? existing.completed_at && existing.status === nextStatus
        ? String(existing.completed_at)
        : iso
      : null;

    db.prepare(
      `UPDATE client_onboarding_steps
       SET status = ?, due_date = ?, note = ?, owner_department_id = ?,
           completed_by_name = ?, completed_at = ?, updated_at = ?
       WHERE id = ? AND client_id = ?`,
    ).run(
      nextStatus,
      nextDueDate,
      nextNote,
      nextOwnerDeptId,
      completedBy,
      completedAt,
      iso,
      stepId,
      clientId,
    );

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'onboarding.step_updated',
      entityType: 'client',
      entityId: clientId,
      after: { step_id: stepId, title: String(existing.title), status: nextStatus, due_date: nextDueDate },
    });

    const updated = db
      .prepare(
        `SELECT s.*, d.name as owner_department_name
         FROM client_onboarding_steps s
         LEFT JOIN departments d ON d.id = s.owner_department_id
         WHERE s.id = ?`,
      )
      .get(stepId) as Record<string, unknown>;
    res.json(mapOnboardingStepRow(updated));
  },
);

clientsRouter.post(
  '/clients/:id/onboarding/steps',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const clientId = req.params.id;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const clientRow = db.prepare(`SELECT id FROM clients WHERE id = ?`).get(clientId);
    if (!clientRow) {
      sendProblem(res, 404, 'Não encontrado', 'Cliente não encontrado.');
      return;
    }

    const body = req.body || {};
    const title = String(body.title || '').trim();
    if (title.length < 3 || title.length > 160) {
      sendProblem(res, 422, 'Título inválido', 'Informe um título entre 3 e 160 caracteres.');
      return;
    }

    const rawCat = String(body.category || 'DOCUMENTOS').toUpperCase() as OnboardingStepCategory;
    const category: OnboardingStepCategory = VALID_ONBOARDING_CATEGORIES.has(rawCat)
      ? rawCat
      : 'DOCUMENTOS';
    const description = String(body.description || '').trim().slice(0, 500);
    const required = body.required !== false;
    const dueDate = body.due_date ? String(body.due_date).trim().slice(0, 10) : null;
    const ownerDeptId = body.owner_department_id
      ? String(body.owner_department_id)
      : getDefaultDeptForCategory(category);

    const maxSort = db
      .prepare(`SELECT COALESCE(MAX(sort_order), 100) as m FROM client_onboarding_steps WHERE client_id = ?`)
      .get(clientId) as { m: number };

    const id = newId();
    const iso = new Date().toISOString();
    db.prepare(
      `INSERT INTO client_onboarding_steps (
        id, client_id, code, title, description, category, required, status,
        owner_department_id, due_date, note, completed_by_name, completed_at,
        sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, NULL, NULL, NULL, ?, ?, ?)`,
    ).run(
      id,
      clientId,
      `CUSTOM_${Date.now()}`,
      title,
      description,
      category,
      required ? 1 : 0,
      ownerDeptId,
      dueDate,
      Number(maxSort.m) + 10,
      iso,
      iso,
    );

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'onboarding.step_created',
      entityType: 'client',
      entityId: clientId,
      after: { step_id: id, title, category, required },
    });

    const created = db
      .prepare(
        `SELECT s.*, d.name as owner_department_name
         FROM client_onboarding_steps s
         LEFT JOIN departments d ON d.id = s.owner_department_id
         WHERE s.id = ?`,
      )
      .get(id) as Record<string, unknown>;
    res.status(201).json(mapOnboardingStepRow(created));
  },
);

clientsRouter.delete(
  '/clients/:id/onboarding/steps/:stepId',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const { id: clientId, stepId } = req.params;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const existing = db
      .prepare(`SELECT title FROM client_onboarding_steps WHERE id = ? AND client_id = ?`)
      .get(stepId, clientId) as { title: string } | undefined;
    if (!existing) {
      sendProblem(res, 404, 'Não encontrado', 'Etapa de onboarding não encontrada.');
      return;
    }

    db.prepare(`DELETE FROM client_onboarding_steps WHERE id = ? AND client_id = ?`).run(
      stepId,
      clientId,
    );

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'onboarding.step_deleted',
      entityType: 'client',
      entityId: clientId,
      after: { step_id: stepId, title: existing.title },
    });

    res.status(204).end();
  },
);

clientsRouter.post(
  '/clients/:id/onboarding/apply-template',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const clientId = req.params.id;
    if (!canAccessClient(auth, clientId)) {
      sendProblem(res, 403, 'Acesso negado', 'Cliente fora da sua carteira.');
      return;
    }

    const clientRow = db
      .prepare(`SELECT tax_regime FROM clients WHERE id = ?`)
      .get(clientId) as { tax_regime: TaxRegime } | undefined;
    if (!clientRow) {
      sendProblem(res, 404, 'Não encontrado', 'Cliente não encontrado.');
      return;
    }

    const addedCount = seedOnboardingStepsForClient(
      clientId,
      clientRow.tax_regime,
      new Date(),
      true,
    );

    res.json({ ok: true, added_count: addedCount });
  },
);

/* ---- CSV BATCH IMPORT (ADMIN / MANAGER ONLY) ---- */

clientsRouter.post(
  '/clients/import/preview',
  requireAuth,
  requireRoles('admin', 'manager'),
  (req: AuthedRequest, res) => {
    const csvText = String(req.body?.csv_text || '');
    if (!csvText.trim()) {
      sendProblem(res, 422, 'CSV vazio', 'Envie ou cole o conteúdo CSV antes de pré-visualizar.');
      return;
    }
    if (csvText.length > 512_000) {
      sendProblem(res, 413, 'Arquivo muito grande', 'O CSV deve ter no máximo 512 KB.');
      return;
    }

    const existingDocs = (
      db.prepare(`SELECT document FROM clients`).all() as Array<{ document: string }>
    ).map((r) => String(r.document));

    const preview = parseClientCsv(csvText, existingDocs);
    res.json(preview);
  },
);

clientsRouter.post(
  '/clients/import',
  requireAuth,
  requireRoles('admin', 'manager'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const csvText = String(req.body?.csv_text || '');
    const filename = String(req.body?.filename || 'importacao-clientes.csv')
      .replace(/[\\/:*?"<>|]/g, '_')
      .slice(0, 120);
    const generateOnboarding = req.body?.generate_onboarding !== false;
    const syncObligations = req.body?.sync_obligations !== false;

    if (!csvText.trim()) {
      sendProblem(res, 422, 'CSV vazio', 'Envie ou cole o conteúdo CSV antes de importar.');
      return;
    }
    if (csvText.length > 512_000) {
      sendProblem(res, 413, 'Arquivo muito grande', 'O CSV deve ter no máximo 512 KB.');
      return;
    }

    const existingDocs = (
      db.prepare(`SELECT document FROM clients`).all() as Array<{ document: string }>
    ).map((r) => String(r.document));
    const preview = parseClientCsv(csvText, existingDocs);

    const now = new Date();
    const iso = now.toISOString();
    const createdClients: CsvImportResult['created_clients'] = [];
    const errors: CsvImportResult['errors'] = [];
    let skippedCount = 0;

    const actorDept = auth.employee_id
      ? (
          db
            .prepare(`SELECT department_id FROM employees WHERE id = ?`)
            .get(auth.employee_id) as { department_id: string } | undefined
        )?.department_id
      : undefined;

    const insertTx = db.transaction(() => {
      for (const row of preview.rows) {
        if (row.status === 'DUPLICATE') {
          skippedCount += 1;
          continue;
        }
        if (row.status === 'ERROR') {
          errors.push({
            row_number: row.row_number,
            document: row.document,
            message: row.errors.join(' '),
          });
          continue;
        }

        const alreadyExists = db
          .prepare(`SELECT id FROM clients WHERE document = ?`)
          .get(row.document);
        if (alreadyExists) {
          skippedCount += 1;
          continue;
        }

        const clientId = newId();
        db.prepare(
          `INSERT INTO clients (
            id, document_type, document, legal_name, trade_name, tax_regime, company_size,
            legal_nature, main_cnae, secondary_cnaes, state_registration, municipal_registration,
            opened_at, email, phone, address_json, notes, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, '[]', '', '', '', ?, ?, ?, ?, 'active', ?, ?)`,
        ).run(
          clientId,
          row.document_type,
          row.document,
          row.legal_name,
          row.trade_name,
          row.tax_regime,
          row.company_size,
          row.main_cnae,
          row.email,
          row.phone,
          JSON.stringify({ cidade: row.cidade, uf: row.uf }),
          row.notes,
          iso,
          iso,
        );

        db.prepare(
          `INSERT INTO client_permissions (client_id, can_view, can_upload, can_create_folder, can_delete)
           VALUES (?, 1, 1, 0, 0)`,
        ).run(clientId);

        if (auth.employee_id && actorDept) {
          db.prepare(
            `INSERT OR IGNORE INTO client_assignments (id, client_id, department_id, employee_id, backup_employee_id, starts_at, ends_at)
             VALUES (?, ?, ?, ?, NULL, ?, NULL)`,
          ).run(newId(), clientId, actorDept, auth.employee_id, iso);
        }

        syncClientPortalUserAccount({
          clientId,
          email: row.email,
          displayName: row.trade_name || row.legal_name,
          phone: row.phone,
          active: true,
        });

        if (generateOnboarding) {
          seedOnboardingStepsForClient(clientId, row.tax_regime, now);
        }

        createdClients.push({
          id: clientId,
          legal_name: row.legal_name,
          document: row.document,
          tax_regime: row.tax_regime,
        });
      }

      const batchId = newId();
      db.prepare(
        `INSERT INTO client_import_batches (
          id, filename, total_rows, created_count, skipped_count, error_count,
          imported_by_id, imported_by_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        batchId,
        filename,
        preview.summary.total_rows,
        createdClients.length,
        skippedCount,
        errors.length,
        auth.user_id,
        auth.name,
        iso,
      );

      writeAuditLog({
        actorUserId: auth.user_id,
        actorName: auth.name,
        action: 'client.bulk_imported',
        entityType: 'client',
        entityId: batchId,
        after: {
          filename,
          total_rows: preview.summary.total_rows,
          created_count: createdClients.length,
          skipped_count: skippedCount,
          error_count: errors.length,
        },
      });

      return batchId;
    });

    const batchId = insertTx();

    if (syncObligations) {
      for (const c of createdClients) {
        syncObligationsForClients(now.getFullYear(), now.getMonth() + 1, c.id);
      }
    }

    const result: CsvImportResult = {
      batch_id: batchId,
      filename,
      total_rows: preview.summary.total_rows,
      created_count: createdClients.length,
      skipped_count: skippedCount,
      error_count: errors.length,
      created_clients: createdClients,
      errors,
    };

    res.status(201).json(result);
  },
);

clientsRouter.get(
  '/clients/import/batches',
  requireAuth,
  requireRoles('admin', 'manager'),
  (_req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT id, filename, total_rows, created_count, skipped_count, error_count,
                imported_by_name, created_at
         FROM client_import_batches
         ORDER BY created_at DESC
         LIMIT 20`,
      )
      .all() as Record<string, unknown>[];

    const data: ClientImportBatch[] = rows.map((r) => ({
      id: String(r.id),
      filename: String(r.filename),
      total_rows: Number(r.total_rows),
      created_count: Number(r.created_count),
      skipped_count: Number(r.skipped_count),
      error_count: Number(r.error_count),
      imported_by_name: String(r.imported_by_name),
      created_at: String(r.created_at),
    }));

    res.json({ data });
  },
);

