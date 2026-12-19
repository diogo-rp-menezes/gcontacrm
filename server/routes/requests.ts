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
import { singleSafeUpload } from '../upload';
import { streamStoredDownload } from '../storage';
import { bulkRequestsSchema, patchRequestSchema, validateBody } from '../validation';
import {
  canAccessClient,
  canAccessRequest,
  createNotification,
  db,
  getAccessibleClientsScope,
  hasUnrestrictedAccess,
  newId,
  nextProtocol,
  resolveOfficeId,
  UPLOADS_DIR,
  writeAuditLog,
} from '../db';
import {
  buildMeetingIcs,
  buildRequestsReportPdfBuffer,
  getWebRtcIceServers,
  type PdfRequestReportItem,
} from '../nativeServices';
import { broadcastRequestMessage, broadcastRequestUpdated } from '../realtime';
import {
  addBusinessDays,
  computeSlaStatus,
  computeSlaTransition,
  isValidStatusTransition,
  routeRequestAssignee,
  validateNativeFormSubmission,
  validateRequestFormData,
  validateSafeHttpUrl,
  type RoutingAssignment,
  type RoutingEmployee,
} from '../../src/lib/domain';
import {
  canUserManageMeeting,
  evaluateMeetingAvailability,
} from '../../src/lib/meetingSchedule';
import {
  computeSlaHealth,
  generateUniqueDuplicateCode,
  normalizeServiceCode,
  validateRequestTypeInput,
} from '../../src/lib/requestCatalog';
import { redactSensitiveAuditData } from '../../src/lib/auditHub';
import type {
  AuditLog,
  FieldType,
  FormSubmission,
  Message,
  NativeFormQuestion,
  RequestAttachment,
  RequestEvent,
  RequestMeeting,
  RequestPriority,
  RequestStatus,
  RequestType,
  RequestTypeField,
  RequestTypeFieldUsage,
  RequestTypeOverview,
  ServiceRequest,
  UserRole,
} from '../../src/types/crm';

export const requestsRouter = Router();

function loadFieldsForType(typeId: string): RequestTypeField[] {
  const rows = db
    .prepare(`SELECT * FROM request_type_fields WHERE request_type_id = ? ORDER BY position ASC`)
    .all(typeId) as Record<string, unknown>[];

  return rows.map((r) => {
    let options: string[] = [];
    let validation: Record<string, unknown> = {};
    try {
      options = JSON.parse(String(r.options_json || '[]'));
    } catch {
      options = [];
    }
    try {
      validation = JSON.parse(String(r.validation_json || '{}'));
    } catch {
      validation = {};
    }
    return {
      key: String(r.key),
      label: String(r.label),
      field_type: r.field_type as FieldType,
      options,
      required: Boolean(r.required),
      position: Number(r.position),
      validation,
    };
  });
}

function loadNativeFormSummary(nativeFormId: string | null | undefined) {
  if (!nativeFormId) return null;
  const row = db
    .prepare(`SELECT id, slug, title, description, questions_json FROM native_forms WHERE id = ?`)
    .get(nativeFormId) as
    | {
        id: string;
        slug: string;
        title: string;
        description: string;
        questions_json: string;
      }
    | undefined;
  if (!row) return null;
  let questions: NativeFormQuestion[] = [];
  try {
    questions = JSON.parse(row.questions_json || '[]');
  } catch {
    questions = [];
  }
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    share_path: `/f/${row.slug}`,
    questions_count: questions.length,
    questions,
  };
}

function loadRequestSubmissions(requestId: string): FormSubmission[] {
  const rows = db
    .prepare(
      `SELECT id, form_id, request_id, client_id, respondent_name, respondent_email, answers_json, submitted_at
       FROM form_submissions
       WHERE request_id = ?
       ORDER BY submitted_at DESC`,
    )
    .all(requestId) as Record<string, unknown>[];

  return rows.map((r) => {
    let answers = [];
    try {
      answers = JSON.parse(String(r.answers_json || '[]'));
    } catch {
      answers = [];
    }
    return {
      id: String(r.id),
      form_id: String(r.form_id),
      request_id: r.request_id ? String(r.request_id) : null,
      client_id: r.client_id ? String(r.client_id) : null,
      respondent_name: String(r.respondent_name || 'Cliente'),
      respondent_email: r.respondent_email ? String(r.respondent_email) : null,
      answers,
      submitted_at: String(r.submitted_at),
    };
  });
}

function loadRequestSubmissionsMap(): Map<string, FormSubmission[]> {
  const rows = db
    .prepare(
      `SELECT id, form_id, request_id, client_id, respondent_name, respondent_email, answers_json, submitted_at
       FROM form_submissions
       WHERE request_id IS NOT NULL
       ORDER BY submitted_at DESC`,
    )
    .all() as Record<string, unknown>[];

  const byReq = new Map<string, FormSubmission[]>();
  for (const r of rows) {
    const reqId = String(r.request_id);
    let answers = [];
    try {
      answers = JSON.parse(String(r.answers_json || '[]'));
    } catch {
      answers = [];
    }
    let list = byReq.get(reqId);
    if (!list) {
      list = [];
      byReq.set(reqId, list);
    }
    list.push({
      id: String(r.id),
      form_id: String(r.form_id),
      request_id: reqId,
      client_id: r.client_id ? String(r.client_id) : null,
      respondent_name: String(r.respondent_name || 'Cliente'),
      respondent_email: r.respondent_email ? String(r.respondent_email) : null,
      answers,
      submitted_at: String(r.submitted_at),
    });
  }
  return byReq;
}

function mapRequestRow(
  row: Record<string, unknown>,
  includeDetails = false,
  preloadedSubmissions?: Map<string, FormSubmission[]>,
): ServiceRequest {
  const id = String(row.id);
  const status = row.status as RequestStatus;
  const dueAt = String(row.due_at);
  let data: Record<string, unknown> = {};
  let snapshot: ServiceRequest['type_snapshot'] = {
    name: String(row.request_type_name || ''),
    sla_days: 3,
    fields: [],
    native_form: null,
  };

  try {
    data = JSON.parse(String(row.data_json || '{}'));
  } catch {
    data = {};
  }
  try {
    snapshot = JSON.parse(String(row.type_snapshot_json || '{}'));
  } catch {
    // keep default
  }

  // Hydrate live native form if linked on the request_type
  if (!snapshot.native_form && row.type_native_form_id) {
    const liveForm = loadNativeFormSummary(String(row.type_native_form_id));
    if (liveForm) {
      snapshot = {
        ...snapshot,
        native_form: liveForm,
      };
    }
  }

  const meeting: RequestMeeting | null = row.meeting_room_code
    ? {
        room_code: String(row.meeting_room_code),
        title: String(row.meeting_title || `Reunião #${row.protocol}`),
        starts_at: String(row.meeting_starts_at || row.created_at),
        duration_min: Number(row.meeting_duration_min || 45),
        external_url: row.meeting_external_url ? String(row.meeting_external_url) : null,
        created_by: row.meeting_created_by ? String(row.meeting_created_by) : null,
        ics_path: `/api/v1/requests/${id}/meeting.ics`,
      }
    : null;

  const base: ServiceRequest = {
    id,
    protocol: String(row.protocol),
    client_id: String(row.client_id),
    client_name: String(row.client_trade_name || row.client_legal_name || ''),
    client_legal_name: String(row.client_legal_name || ''),
    request_type_id: String(row.request_type_id),
    request_type_name: String(row.request_type_name || snapshot.name || ''),
    department_id: String(row.department_id),
    department_name: String(row.department_name || ''),
    assignee_id: row.assignee_id ? String(row.assignee_id) : null,
    assignee_name: row.assignee_name ? String(row.assignee_name) : null,
    status,
    priority: row.priority as RequestPriority,
    due_at: dueAt,
    sla_status: computeSlaStatus(status, dueAt),
    data,
    type_snapshot: snapshot,
    meeting_room_code: meeting?.room_code ?? null,
    meeting_external_url: meeting?.external_url ?? null,
    meeting,
    form_submissions: preloadedSubmissions
      ? preloadedSubmissions.get(id) ?? []
      : loadRequestSubmissions(id),
    messages_count: Number(row.messages_count ?? 0),
    created_by: String(row.created_by),
    created_at: String(row.created_at),
    closed_at: row.closed_at ? String(row.closed_at) : null,
  };

  if (includeDetails) {
    const evRows = db
      .prepare(`SELECT * FROM request_events WHERE request_id = ? ORDER BY created_at ASC`)
      .all(id) as Record<string, unknown>[];
    base.events = evRows.map(
      (e): RequestEvent => ({
        id: String(e.id),
        request_id: String(e.request_id),
        type: e.type as RequestEvent['type'],
        actor_user_id: String(e.actor_user_id),
        actor_name: String(e.actor_name),
        payload: JSON.parse(String(e.payload_json || '{}')),
        created_at: String(e.created_at),
      }),
    );

    const attRows = db
      .prepare(`SELECT * FROM request_attachments WHERE request_id = ? ORDER BY created_at ASC`)
      .all(id) as Record<string, unknown>[];
    base.attachments = attRows.map(
      (a): RequestAttachment => ({
        id: String(a.id),
        request_id: String(a.request_id),
        document_id: String(a.document_id || ''),
        name: String(a.name),
        mime: String(a.mime),
        size: Number(a.size),
        uploaded_by: String(a.uploaded_by),
        uploaded_by_name: String(a.uploaded_by_name),
        created_at: String(a.created_at),
      }),
    );
  }

  return base;
}

/* ---- REQUEST TYPES ---- */

interface RequestTypeMetrics {
  total_requests: number;
  open_requests: number;
  completed_requests: number;
  late_requests: number;
  at_risk_requests: number;
  sla_compliance_pct: number | null;
  avg_resolution_hours: number | null;
  last_request_at: string | null;
}

function computeRequestTypeMetricsMap(departmentIdFilter?: string | null): Map<string, RequestTypeMetrics> {
  const rows = db
    .prepare(
      `SELECT request_type_id, status, due_at, created_at, closed_at
       FROM requests
       ${departmentIdFilter ? 'WHERE department_id = ?' : ''}`,
    )
    .all(...(departmentIdFilter ? [departmentIdFilter] : [])) as {
    request_type_id: string;
    status: RequestStatus;
    due_at: string;
    created_at: string;
    closed_at: string | null;
  }[];

  const accum = new Map<
    string,
    {
      total: number;
      open: number;
      completed: number;
      late: number;
      atRisk: number;
      slaEvalTotal: number;
      slaEvalOnTime: number;
      resolutionHoursSum: number;
      resolutionCount: number;
      lastAt: string | null;
    }
  >();

  for (const r of rows) {
    let entry = accum.get(r.request_type_id);
    if (!entry) {
      entry = {
        total: 0,
        open: 0,
        completed: 0,
        late: 0,
        atRisk: 0,
        slaEvalTotal: 0,
        slaEvalOnTime: 0,
        resolutionHoursSum: 0,
        resolutionCount: 0,
        lastAt: null,
      };
      accum.set(r.request_type_id, entry);
    }

    entry.total += 1;
    if (!entry.lastAt || r.created_at > entry.lastAt) {
      entry.lastAt = r.created_at;
    }

    const isOpen = r.status !== 'DONE' && r.status !== 'CANCELLED';
    if (isOpen) {
      entry.open += 1;
      const sla = computeSlaStatus(r.status, r.due_at);
      if (sla === 'late') {
        entry.late += 1;
        entry.slaEvalTotal += 1;
      } else if (sla === 'at_risk') {
        entry.atRisk += 1;
      }
    } else if (r.status === 'DONE') {
      entry.completed += 1;
      if (r.closed_at && r.due_at) {
        entry.slaEvalTotal += 1;
        if (new Date(r.closed_at).getTime() <= new Date(r.due_at).getTime()) {
          entry.slaEvalOnTime += 1;
        }
      }
      if (r.closed_at && r.created_at) {
        const diffMs = new Date(r.closed_at).getTime() - new Date(r.created_at).getTime();
        if (Number.isFinite(diffMs) && diffMs >= 0) {
          entry.resolutionHoursSum += diffMs / (1000 * 60 * 60);
          entry.resolutionCount += 1;
        }
      }
    }
  }

  const out = new Map<string, RequestTypeMetrics>();
  for (const [typeId, e] of accum.entries()) {
    out.set(typeId, {
      total_requests: e.total,
      open_requests: e.open,
      completed_requests: e.completed,
      late_requests: e.late,
      at_risk_requests: e.atRisk,
      sla_compliance_pct:
        e.slaEvalTotal > 0 ? Math.round((e.slaEvalOnTime / e.slaEvalTotal) * 100) : null,
      avg_resolution_hours:
        e.resolutionCount > 0
          ? Math.round((e.resolutionHoursSum / e.resolutionCount) * 10) / 10
          : null,
      last_request_at: e.lastAt,
    });
  }
  return out;
}

function mapRequestTypeRow(
  r: Record<string, unknown>,
  metricsMap?: Map<string, RequestTypeMetrics>,
  redactInternal = false,
): RequestType {
  const id = String(r.id);
  const nativeFormId = r.native_form_id ? String(r.native_form_id) : null;
  const rawPriority = String(r.default_priority || 'NORMAL').toUpperCase();
  const defaultPriority: RequestPriority =
    rawPriority === 'LOW' || rawPriority === 'HIGH' ? rawPriority : 'NORMAL';
  const base: RequestType = {
    id,
    code: String(r.code || ''),
    name: String(r.name),
    description: String(r.description || ''),
    instructions: String(r.instructions || ''),
    department_id: String(r.department_id),
    department_name: String(r.department_name || ''),
    sla_days: Number(r.sla_days),
    default_priority: defaultPriority,
    client_visible: r.client_visible === undefined ? true : Boolean(r.client_visible),
    active: Boolean(r.active),
    native_form_id: nativeFormId,
    native_form: loadNativeFormSummary(nativeFormId),
    fields: loadFieldsForType(id),
    created_at: r.created_at ? String(r.created_at) : undefined,
    updated_at: r.updated_at ? String(r.updated_at) : undefined,
  };

  if (!redactInternal && metricsMap) {
    const m = metricsMap.get(id);
    base.total_requests = m?.total_requests ?? 0;
    base.open_requests = m?.open_requests ?? 0;
    base.completed_requests = m?.completed_requests ?? 0;
    base.late_requests = m?.late_requests ?? 0;
    base.at_risk_requests = m?.at_risk_requests ?? 0;
    base.sla_compliance_pct = m?.sla_compliance_pct ?? null;
    base.avg_resolution_hours = m?.avg_resolution_hours ?? null;
    base.last_request_at = m?.last_request_at ?? null;
  }

  return base;
}

function loadRequestTypeWithDept(id: string): Record<string, unknown> | undefined {
  return db
    .prepare(
      `SELECT rt.*, d.name as department_name
       FROM request_types rt
       JOIN departments d ON d.id = rt.department_id
       WHERE rt.id = ?`,
    )
    .get(id) as Record<string, unknown> | undefined;
}

requestsRouter.get('/request-types', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const isClient = auth.role === 'client_user';
  const onlyActive = req.query.active === 'true' || isClient;
  const rows = db
    .prepare(
      `SELECT rt.*, d.name as department_name
       FROM request_types rt
       JOIN departments d ON d.id = rt.department_id
       ${
         isClient
           ? 'WHERE rt.active = 1 AND COALESCE(rt.client_visible, 1) = 1'
           : onlyActive
             ? 'WHERE rt.active = 1'
             : ''
       }
       ORDER BY rt.name ASC`,
    )
    .all() as Record<string, unknown>[];

  const scopedDeptId =
    auth.role === 'employee' && !hasUnrestrictedAccess(auth) && auth.department_id
      ? auth.department_id
      : null;

  const scopedRows = scopedDeptId
    ? rows.filter((r) => String(r.department_id) === scopedDeptId)
    : rows;

  const metricsMap = isClient ? undefined : computeRequestTypeMetricsMap(scopedDeptId);
  const data: RequestType[] = scopedRows.map((r) => mapRequestTypeRow(r, metricsMap, isClient));

  res.json(data);
});

requestsRouter.get('/request-types/:id/overview', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (auth.role === 'client_user') {
    sendProblem(res, 403, 'Acesso negado', 'Clientes não possuem acesso às métricas internas do catálogo.');
    return;
  }

  const id = req.params.id;
  const row = loadRequestTypeWithDept(id);
  if (!row) {
    sendProblem(res, 404, 'Não encontrado', 'Tipo de solicitação não localizado.');
    return;
  }

  if (
    auth.role === 'employee' &&
    !hasUnrestrictedAccess(auth) &&
    auth.department_id &&
    String(row.department_id) !== auth.department_id
  ) {
    sendProblem(res, 403, 'Acesso negado', 'Você não tem permissão para consultar serviços de outro departamento.');
    return;
  }

  const metricsMap = computeRequestTypeMetricsMap();
  const rt = mapRequestTypeRow(row, metricsMap, false);

  const reqRows = db
    .prepare(
      `SELECT r.id, r.protocol, r.client_id, c.trade_name as client_trade, c.legal_name as client_legal,
              e.name as assignee_name, r.status, r.priority, r.due_at, r.created_at, r.closed_at
       FROM requests r
       JOIN clients c ON c.id = r.client_id
       LEFT JOIN employees e ON e.id = r.assignee_id
       WHERE r.request_type_id = ?
       ORDER BY r.created_at DESC
       LIMIT 12`,
    )
    .all(id) as Record<string, unknown>[];

  const recentRequests = reqRows.map((r) => {
    const status = String(r.status) as RequestStatus;
    const dueAt = String(r.due_at);
    return {
      id: String(r.id),
      protocol: String(r.protocol),
      client_id: String(r.client_id),
      client_name: String(r.client_trade || r.client_legal || ''),
      assignee_name: r.assignee_name ? String(r.assignee_name) : null,
      status,
      priority: String(r.priority || 'NORMAL') as RequestPriority,
      due_at: dueAt,
      created_at: String(r.created_at),
      closed_at: r.closed_at ? String(r.closed_at) : null,
      sla_status: computeSlaStatus(status, dueAt),
    };
  });

  const dataRows = db
    .prepare(`SELECT data_json FROM requests WHERE request_type_id = ?`)
    .all(id) as { data_json: string }[];
  const totalForFields = dataRows.length;
  const parsedPayloads = dataRows.map((d) => {
    try {
      return JSON.parse(d.data_json || '{}') as Record<string, unknown>;
    } catch {
      return {};
    }
  });

  const fieldUsage: RequestTypeFieldUsage[] = rt.fields.map((f) => {
    let filled = 0;
    for (const payload of parsedPayloads) {
      const val = payload[f.key];
      if (val !== undefined && val !== null && String(val).trim() !== '' && val !== false) {
        filled += 1;
      }
    }
    return {
      key: f.key,
      label: f.label,
      field_type: f.field_type,
      required: f.required,
      filled_count: filled,
      total_requests: totalForFields,
      fill_rate_pct: totalForFields > 0 ? Math.round((filled / totalForFields) * 100) : 0,
    };
  });

  const auditRows = db
    .prepare(
      `SELECT id, actor_user_id, actor_name, action, entity_type, entity_id, before_json, after_json, ip, user_agent, created_at
       FROM audit_logs
       WHERE entity_type = 'request_type' AND entity_id = ?
       ORDER BY created_at DESC
       LIMIT 12`,
    )
    .all(id) as Record<string, unknown>[];

  const recentActivity: AuditLog[] = auditRows.map((a) => {
    let before: Record<string, unknown> | null = null;
    let after: Record<string, unknown> | null = null;
    try {
      before = a.before_json
        ? (redactSensitiveAuditData(JSON.parse(String(a.before_json))) as Record<string, unknown>)
        : null;
    } catch {
      before = null;
    }
    try {
      after = a.after_json
        ? (redactSensitiveAuditData(JSON.parse(String(a.after_json))) as Record<string, unknown>)
        : null;
    } catch {
      after = null;
    }
    return {
      id: String(a.id),
      actor_user_id: String(a.actor_user_id),
      actor_name: String(a.actor_name),
      action: String(a.action),
      entity_type: String(a.entity_type),
      entity_id: String(a.entity_id),
      before,
      after,
      ip: String(a.ip || ''),
      user_agent: String(a.user_agent || ''),
      created_at: String(a.created_at),
    };
  });

  const overview: RequestTypeOverview = {
    request_type: rt,
    sla_health: computeSlaHealth(rt),
    recent_requests: recentRequests,
    field_usage: fieldUsage,
    recent_activity: recentActivity,
  };

  res.json(overview);
});

requestsRouter.post(
  '/request-types',
  requireAuth,
  requireRoles('admin'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const rawCode = req.body?.code !== undefined ? String(req.body.code) : '';
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    const instructions = String(req.body?.instructions || '').trim();
    const departmentId = String(req.body?.department_id || '').trim();
    const slaDays = Number(req.body?.sla_days ?? 3);
    const defaultPriority: RequestPriority =
      req.body?.default_priority && ['LOW', 'NORMAL', 'HIGH'].includes(String(req.body.default_priority).toUpperCase())
        ? (String(req.body.default_priority).toUpperCase() as RequestPriority)
        : 'NORMAL';
    const clientVisible = req.body?.client_visible !== undefined ? Boolean(req.body.client_visible) : true;
    const active = req.body?.active !== undefined ? Boolean(req.body.active) : true;
    const nativeFormId = req.body?.native_form_id ? String(req.body.native_form_id).trim() : null;
    const rawFields: Partial<RequestTypeField>[] = Array.isArray(req.body?.fields) ? req.body.fields : [];

    const validation = validateRequestTypeInput({
      code: rawCode,
      name,
      description,
      instructions,
      department_id: departmentId,
      sla_days: slaDays,
      default_priority: defaultPriority,
      client_visible: clientVisible,
      fields: rawFields,
    });
    if (!validation.valid) {
      sendProblem(res, 422, 'Dados inválidos', validation.error || 'Revise os campos do serviço.');
      return;
    }

    const deptExists = db.prepare(`SELECT id FROM departments WHERE id = ?`).get(departmentId);
    if (!deptExists) {
      sendProblem(res, 422, 'Departamento inválido', 'O departamento selecionado não existe.');
      return;
    }

    if (nativeFormId) {
      const formExists = db.prepare(`SELECT id FROM native_forms WHERE id = ?`).get(nativeFormId);
      if (!formExists) {
        sendProblem(res, 422, 'Formulário inválido', 'O formulário nativo selecionado não existe.');
        return;
      }
    }

    const code = validation.normalizedCode;
    if (code) {
      const dupCode = db
        .prepare(`SELECT id FROM request_types WHERE UPPER(code) = UPPER(?) LIMIT 1`)
        .get(code);
      if (dupCode) {
        sendProblem(res, 409, 'Código duplicado', `Já existe um tipo de serviço com o código "${code}".`);
        return;
      }
    }

    const id = newId();
    const iso = new Date().toISOString();

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO request_types (id, code, name, description, instructions, department_id, sla_days, default_priority, client_visible, active, native_form_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        code,
        name,
        description,
        instructions,
        departmentId,
        slaDays,
        defaultPriority,
        clientVisible ? 1 : 0,
        active ? 1 : 0,
        nativeFormId,
        iso,
        iso,
      );

      const insField = db.prepare(
        `INSERT INTO request_type_fields (id, request_type_id, key, label, field_type, options_json, required, position, validation_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      validation.normalizedFields.forEach((f, idx) => {
        insField.run(
          newId(),
          id,
          f.key,
          f.label,
          f.field_type,
          JSON.stringify(f.options || []),
          f.required ? 1 : 0,
          idx + 1,
          JSON.stringify(f.validation || {}),
        );
      });

      writeAuditLog({
        actorUserId: auth.user_id,
        actorName: auth.name,
        action: 'request_type.created',
        entityType: 'request_type',
        entityId: id,
        after: {
          code,
          name,
          department_id: departmentId,
          sla_days: slaDays,
          default_priority: defaultPriority,
          client_visible: clientVisible,
          active,
          native_form_id: nativeFormId,
          fields_count: validation.normalizedFields.length,
        },
      });
    });

    tx.immediate();
    const createdRow = loadRequestTypeWithDept(id)!;
    res.status(201).json(mapRequestTypeRow(createdRow, computeRequestTypeMetricsMap(), false));
  },
);

requestsRouter.put(
  '/request-types/:id',
  requireAuth,
  requireRoles('admin'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const id = req.params.id;
    const existing = db.prepare(`SELECT * FROM request_types WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;

    if (!existing) {
      sendProblem(res, 404, 'Não encontrado', 'Tipo de solicitação não localizado.');
      return;
    }

    const rawCode =
      req.body?.code !== undefined ? String(req.body.code) : String(existing.code || '');
    const name = String(req.body?.name ?? existing.name).trim();
    const description = String(req.body?.description ?? existing.description).trim();
    const instructions = String(req.body?.instructions ?? existing.instructions ?? '').trim();
    const departmentId = String(req.body?.department_id ?? existing.department_id).trim();
    const slaDays = Number(req.body?.sla_days ?? existing.sla_days);
    const defaultPriorityRaw = String(
      req.body?.default_priority ?? existing.default_priority ?? 'NORMAL',
    ).toUpperCase();
    const defaultPriority: RequestPriority =
      defaultPriorityRaw === 'LOW' || defaultPriorityRaw === 'HIGH'
        ? (defaultPriorityRaw as RequestPriority)
        : 'NORMAL';
    const clientVisible =
      req.body?.client_visible !== undefined
        ? Boolean(req.body.client_visible)
        : existing.client_visible === undefined
          ? true
          : Boolean(existing.client_visible);
    const active = req.body?.active !== undefined ? Boolean(req.body.active) : Boolean(existing.active);
    const nativeFormId =
      req.body?.native_form_id !== undefined
        ? req.body.native_form_id
          ? String(req.body.native_form_id).trim()
          : null
        : existing.native_form_id
          ? String(existing.native_form_id)
          : null;
    const fieldsProvided = Array.isArray(req.body?.fields);
    const rawFields: Partial<RequestTypeField>[] = fieldsProvided
      ? req.body.fields
      : loadFieldsForType(id);

    const validation = validateRequestTypeInput({
      code: rawCode,
      name,
      description,
      instructions,
      department_id: departmentId,
      sla_days: slaDays,
      default_priority: defaultPriority,
      client_visible: clientVisible,
      fields: rawFields,
    });
    if (!validation.valid) {
      sendProblem(res, 422, 'Dados inválidos', validation.error || 'Revise os campos do serviço.');
      return;
    }

    const deptExists = db.prepare(`SELECT id FROM departments WHERE id = ?`).get(departmentId);
    if (!deptExists) {
      sendProblem(res, 422, 'Departamento inválido', 'O departamento selecionado não existe.');
      return;
    }

    if (nativeFormId) {
      const formExists = db.prepare(`SELECT id FROM native_forms WHERE id = ?`).get(nativeFormId);
      if (!formExists) {
        sendProblem(res, 422, 'Formulário inválido', 'O formulário nativo selecionado não existe.');
        return;
      }
    }

    const code = validation.normalizedCode;
    if (code) {
      const dupCode = db
        .prepare(`SELECT id FROM request_types WHERE UPPER(code) = UPPER(?) AND id != ? LIMIT 1`)
        .get(code, id);
      if (dupCode) {
        sendProblem(res, 409, 'Código duplicado', `Já existe outro tipo de serviço com o código "${code}".`);
        return;
      }
    }

    const iso = new Date().toISOString();
    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE request_types
         SET code = ?, name = ?, description = ?, instructions = ?, department_id = ?, sla_days = ?, default_priority = ?, client_visible = ?, active = ?, native_form_id = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        code,
        name,
        description,
        instructions,
        departmentId,
        slaDays,
        defaultPriority,
        clientVisible ? 1 : 0,
        active ? 1 : 0,
        nativeFormId,
        iso,
        id,
      );

      if (fieldsProvided) {
        db.prepare(`DELETE FROM request_type_fields WHERE request_type_id = ?`).run(id);
        const insField = db.prepare(
          `INSERT INTO request_type_fields (id, request_type_id, key, label, field_type, options_json, required, position, validation_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        validation.normalizedFields.forEach((f, idx) => {
          insField.run(
            newId(),
            id,
            f.key,
            f.label,
            f.field_type,
            JSON.stringify(f.options || []),
            f.required ? 1 : 0,
            idx + 1,
            JSON.stringify(f.validation || {}),
          );
        });
      }

      writeAuditLog({
        actorUserId: auth.user_id,
        actorName: auth.name,
        action: 'request_type.updated',
        entityType: 'request_type',
        entityId: id,
        before: {
          code: String(existing.code || ''),
          name: String(existing.name),
          sla_days: Number(existing.sla_days),
          default_priority: String(existing.default_priority || 'NORMAL'),
          client_visible: existing.client_visible === undefined ? true : Boolean(existing.client_visible),
          active: Boolean(existing.active),
          native_form_id: existing.native_form_id ? String(existing.native_form_id) : null,
        },
        after: {
          code,
          name,
          sla_days: slaDays,
          default_priority: defaultPriority,
          client_visible: clientVisible,
          active,
          native_form_id: nativeFormId,
          fields_count: validation.normalizedFields.length,
        },
      });
    });

    tx.immediate();
    const updatedRow = loadRequestTypeWithDept(id)!;
    res.json(mapRequestTypeRow(updatedRow, computeRequestTypeMetricsMap(), false));
  },
);

requestsRouter.post(
  '/request-types/:id/duplicate',
  requireAuth,
  requireRoles('admin'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const sourceId = req.params.id;
    const source = db.prepare(`SELECT * FROM request_types WHERE id = ?`).get(sourceId) as
      | Record<string, unknown>
      | undefined;

    if (!source) {
      sendProblem(res, 404, 'Não encontrado', 'Tipo de solicitação de origem não localizado.');
      return;
    }

    const existingCodes = (
      db.prepare(`SELECT code FROM request_types WHERE code != ''`).all() as { code: string }[]
    ).map((r) => r.code);

    const baseCode = String(source.code || '') || normalizeServiceCode('', String(source.name));
    const newCode = generateUniqueDuplicateCode(baseCode, existingCodes);
    const newName = `${String(source.name)} (Cópia)`;
    const fields = loadFieldsForType(sourceId);
    const id = newId();
    const iso = new Date().toISOString();

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO request_types (id, code, name, description, instructions, department_id, sla_days, default_priority, client_visible, active, native_form_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      ).run(
        id,
        newCode,
        newName,
        String(source.description || ''),
        String(source.instructions || ''),
        String(source.department_id),
        Number(source.sla_days || 3),
        String(source.default_priority || 'NORMAL'),
        source.client_visible === undefined ? 1 : Number(source.client_visible),
        source.native_form_id ? String(source.native_form_id) : null,
        iso,
        iso,
      );

      const insField = db.prepare(
        `INSERT INTO request_type_fields (id, request_type_id, key, label, field_type, options_json, required, position, validation_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      fields.forEach((f, idx) => {
        insField.run(
          newId(),
          id,
          f.key,
          f.label,
          f.field_type,
          JSON.stringify(f.options || []),
          f.required ? 1 : 0,
          idx + 1,
          JSON.stringify(f.validation || {}),
        );
      });

      writeAuditLog({
        actorUserId: auth.user_id,
        actorName: auth.name,
        action: 'request_type.duplicated',
        entityType: 'request_type',
        entityId: id,
        after: {
          source_id: sourceId,
          code: newCode,
          name: newName,
          active: false,
          fields_count: fields.length,
        },
      });
    });

    tx.immediate();
    const row = loadRequestTypeWithDept(id)!;
    res.status(201).json(mapRequestTypeRow(row, computeRequestTypeMetricsMap(), false));
  },
);

requestsRouter.delete(
  '/request-types/:id',
  requireAuth,
  requireRoles('admin'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const id = req.params.id;
    const existing = db.prepare(`SELECT id, name, code FROM request_types WHERE id = ?`).get(id) as
      | { id: string; name: string; code: string }
      | undefined;

    if (!existing) {
      sendProblem(res, 404, 'Não encontrado', 'Tipo de solicitação não localizado.');
      return;
    }

    const usedCount = db
      .prepare(`SELECT COUNT(*) as c FROM requests WHERE request_type_id = ?`)
      .get(id) as { c: number };

    if (usedCount.c > 0) {
      db.prepare(`UPDATE request_types SET active = 0, updated_at = ? WHERE id = ?`).run(
        new Date().toISOString(),
        id,
      );
      writeAuditLog({
        actorUserId: auth.user_id,
        actorName: auth.name,
        action: 'request_type.inactivated',
        entityType: 'request_type',
        entityId: id,
        before: { name: existing.name, code: existing.code, active: true },
        after: { active: false },
      });
      res.status(204).end();
      return;
    }

    db.prepare(`DELETE FROM request_types WHERE id = ?`).run(id);
    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'request_type.deleted',
      entityType: 'request_type',
      entityId: id,
      before: { name: existing.name, code: existing.code },
    });
    res.status(204).end();
  },
);

/* ---- REQUESTS & SLA ROUTING ---- */

requestsRouter.get('/requests', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const statusFilter = String(req.query.status || '');
  const deptFilter = String(req.query.department_id || '');
  const assigneeFilter = String(req.query.assignee_id || '');
  const clientFilter = String(req.query.client_id || '');
  const q = String(req.query.q || '').trim().toLowerCase();

  const officeId = resolveOfficeId(auth);
  const rows = db
    .prepare(
      `SELECT r.*,
              c.legal_name as client_legal_name,
              c.trade_name as client_trade_name,
              rt.name as request_type_name,
              rt.native_form_id as type_native_form_id,
              d.name as department_name,
              e.name as assignee_name,
              (SELECT COUNT(*) FROM messages m WHERE m.request_id = r.id ${auth.role === 'client_user' ? 'AND m.is_internal = 0' : ''}) as messages_count
       FROM requests r
       JOIN clients c ON c.id = r.client_id
       JOIN request_types rt ON rt.id = r.request_type_id
       JOIN departments d ON d.id = r.department_id
       LEFT JOIN employees e ON e.id = r.assignee_id
       WHERE COALESCE(r.office_id, 'default') = ?
       ORDER BY r.created_at DESC`,
    )
    .all(officeId) as Record<string, unknown>[];

  const scope = getAccessibleClientsScope(auth);
  const submissionsMap = loadRequestSubmissionsMap();
  const filtered = rows
    .filter((r) => {
      const clientId = String(r.client_id);
      if (
        !canAccessRequest(
          auth,
          {
            client_id: clientId,
            department_id: String(r.department_id),
            assignee_id: r.assignee_id ? String(r.assignee_id) : null,
            created_by: r.created_by ? String(r.created_by) : null,
          },
          scope,
        )
      ) {
        return false;
      }

      if (statusFilter && r.status !== statusFilter) return false;
      if (deptFilter && r.department_id !== deptFilter) return false;
      if (assigneeFilter && r.assignee_id !== assigneeFilter) return false;
      if (clientFilter && clientId !== clientFilter) return false;
      if (q) {
        const hay = `${r.protocol} ${r.client_legal_name} ${r.client_trade_name} ${r.request_type_name} ${r.assignee_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .map((r) => mapRequestRow(r, false, submissionsMap));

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

const REPORT_STATUS_LABELS: Record<string, string> = {
  ALL: 'Todos os Status',
  OPEN: 'Aberta',
  IN_PROGRESS: 'Em Atendimento',
  WAITING_CLIENT: 'Aguardando Cliente',
  DONE: 'Concluída',
  CANCELLED: 'Cancelada',
};

const REPORT_PRIORITY_LABELS: Record<string, string> = {
  LOW: 'Baixa',
  NORMAL: 'Normal',
  HIGH: 'Alta / Urgente',
};

requestsRouter.get('/requests/report.pdf', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const rawStatus = String(req.query.status || '').trim();
  const statusFilter = rawStatus && rawStatus !== 'ALL' ? rawStatus : '';
  const rawDept = String(req.query.department_id || '').trim();
  const deptFilter = rawDept && rawDept !== 'ALL' ? rawDept : '';
  const clientFilter = String(req.query.client_id || '').trim();
  const q = String(req.query.q || '').trim().toLowerCase();

  const officeId = resolveOfficeId(auth);
  const rows = db
    .prepare(
      `SELECT r.*,
              c.legal_name as client_legal_name,
              c.trade_name as client_trade_name,
              rt.name as request_type_name,
              rt.native_form_id as type_native_form_id,
              d.name as department_name,
              e.name as assignee_name,
              (SELECT COUNT(*) FROM messages m WHERE m.request_id = r.id ${auth.role === 'client_user' ? 'AND m.is_internal = 0' : ''}) as messages_count
       FROM requests r
       JOIN clients c ON c.id = r.client_id
       JOIN request_types rt ON rt.id = r.request_type_id
       JOIN departments d ON d.id = r.department_id
       LEFT JOIN employees e ON e.id = r.assignee_id
       WHERE COALESCE(r.office_id, 'default') = ?
       ORDER BY r.created_at DESC`,
    )
    .all(officeId) as Record<string, unknown>[];

  const scope = getAccessibleClientsScope(auth);
  const filtered = rows
    .filter((r) => {
      const clientId = String(r.client_id);
      if (
        !canAccessRequest(
          auth,
          {
            client_id: clientId,
            department_id: String(r.department_id),
            assignee_id: r.assignee_id ? String(r.assignee_id) : null,
            created_by: r.created_by ? String(r.created_by) : null,
          },
          scope,
        )
      ) {
        return false;
      }

      if (statusFilter && r.status !== statusFilter) return false;
      if (deptFilter && r.department_id !== deptFilter) return false;
      if (clientFilter && clientId !== clientFilter) return false;
      if (q) {
        const hay = `${r.protocol} ${r.client_legal_name} ${r.client_trade_name} ${r.request_type_name} ${r.assignee_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .map((r) => mapRequestRow(r, false));

  const cfgRow = db
    .prepare(`SELECT office_name FROM office_config WHERE id = 'default'`)
    .get() as { office_name: string } | undefined;
  const officeName = cfgRow?.office_name || 'ContaCRM Escritório Contábil';

  let departmentFilterLabel = 'Todos os Departamentos';
  if (deptFilter) {
    const deptRow = db
      .prepare(`SELECT name FROM departments WHERE id = ?`)
      .get(deptFilter) as { name: string } | undefined;
    departmentFilterLabel = deptRow?.name || deptFilter;
  }

  const statusFilterLabel = statusFilter
    ? REPORT_STATUS_LABELS[statusFilter] || statusFilter
    : 'Todos os Status';

  const items: PdfRequestReportItem[] = filtered.map((r) => ({
    protocol: r.protocol,
    client_name: r.client_name || r.client_legal_name || '',
    request_type_name: r.request_type_name || '',
    department_name: r.department_name || '',
    assignee_name: r.assignee_name ?? null,
    status: r.status,
    status_label: REPORT_STATUS_LABELS[r.status] || r.status,
    priority_label: REPORT_PRIORITY_LABELS[r.priority] || r.priority,
    due_at: r.due_at,
    sla_status: r.sla_status || 'on_time',
    created_at: r.created_at,
  }));

  const pdfBuffer = buildRequestsReportPdfBuffer({
    officeName,
    generatedBy: auth.name,
    generatedAtIso: new Date().toISOString(),
    statusFilterLabel,
    departmentFilterLabel,
    items,
  });

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'request.report_pdf_exported',
    entityType: 'request',
    entityId: 'report.pdf',
    after: {
      status_filter: statusFilter || 'ALL',
      department_filter: deptFilter || 'ALL',
      exported_count: items.length,
    },
  });

  const dateSlug = new Date().toISOString().slice(0, 10);
  res
    .status(200)
    .setHeader('Content-Type', 'application/pdf')
    .setHeader(
      'Content-Disposition',
      `attachment; filename="relatorio-solicitacoes-${dateSlug}.pdf"`,
    )
    .send(pdfBuffer);
});

requestsRouter.post('/requests', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const idempotencyKey = req.header('Idempotency-Key');
  if (idempotencyKey) {
    const cached = db
      .prepare(`SELECT response_status, response_body FROM idempotency_keys WHERE key = ?`)
      .get(idempotencyKey) as { response_status: number; response_body: string } | undefined;
    if (cached) {
      res.status(cached.response_status).json(JSON.parse(cached.response_body));
      return;
    }
  }

  const clientId =
    auth.role === 'client_user' ? auth.client_id || '' : String(req.body?.client_id || '');
  const requestTypeId = String(req.body?.request_type_id || '');
  const priority: RequestPriority = ['LOW', 'NORMAL', 'HIGH'].includes(req.body?.priority)
    ? req.body.priority
    : 'NORMAL';
  const formData: Record<string, unknown> =
    req.body?.data && typeof req.body.data === 'object' ? req.body.data : {};

  if (!clientId || !requestTypeId) {
    sendProblem(res, 422, 'Dados incompletos', 'Selecione o cliente e o tipo de solicitação.');
    return;
  }

  if (!canAccessClient(auth, clientId)) {
    sendProblem(res, 403, 'Acesso negado', 'Você não possui permissão para abrir solicitações para este cliente.');
    return;
  }

  const reqType = db
    .prepare(`SELECT * FROM request_types WHERE id = ? AND active = 1`)
    .get(requestTypeId) as Record<string, unknown> | undefined;

  if (!reqType) {
    sendProblem(res, 404, 'Tipo inválido', 'Tipo de solicitação inexistente ou inativo.');
    return;
  }

  const fields = loadFieldsForType(requestTypeId);
  const fieldErrors = validateRequestFormData(fields, formData);
  if (fieldErrors.length > 0) {
    sendProblem(
      res,
      422,
      'Erro de validação no formulário',
      fieldErrors[0].message,
      fieldErrors,
    );
    return;
  }

  const departmentId = String(reqType.department_id);
  const dept = db
    .prepare(`SELECT id, name, manager_id FROM departments WHERE id = ?`)
    .get(departmentId) as { id: string; name: string; manager_id: string | null } | undefined;

  const assignments = db
    .prepare(
      `SELECT client_id, department_id, employee_id, backup_employee_id
       FROM client_assignments WHERE client_id = ? AND ends_at IS NULL`,
    )
    .all(clientId) as RoutingAssignment[];

  const empRows = db
    .prepare(
      `SELECT e.id, e.department_id, e.active, e.absent, e.max_concurrent, e.last_assigned_at,
              (SELECT COUNT(*) FROM requests r WHERE r.assignee_id = e.id AND r.status NOT IN ('DONE', 'CANCELLED')) as open_requests
       FROM employees e WHERE e.department_id = ?`,
    )
    .all(departmentId) as Record<string, unknown>[];

  const routingEmployees: RoutingEmployee[] = empRows.map((e) => ({
    id: String(e.id),
    department_id: String(e.department_id),
    active: Boolean(e.active),
    absent: Boolean(e.absent),
    max_concurrent: e.max_concurrent !== null ? Number(e.max_concurrent) : null,
    open_requests: Number(e.open_requests),
    last_assigned_at: e.last_assigned_at ? String(e.last_assigned_at) : null,
  }));

  const routed = routeRequestAssignee({
    clientId,
    departmentId,
    departmentManagerId: dept?.manager_id ?? null,
    assignments,
    employees: routingEmployees,
  });

  const now = new Date();
  const iso = now.toISOString();
  const slaDays = Number(reqType.sla_days || 3);
  const dueAt = addBusinessDays(now, slaDays).toISOString();
  const id = newId();

  const nativeFormSummary = loadNativeFormSummary(
    reqType.native_form_id ? String(reqType.native_form_id) : null,
  );
  const snapshot = {
    name: String(reqType.name),
    sla_days: slaDays,
    fields,
    native_form: nativeFormSummary,
  };

  let protocol = '';
  const tx = db.transaction(() => {
    protocol = nextProtocol();
    db.prepare(
      `INSERT INTO requests (
        id, office_id, protocol, client_id, request_type_id, department_id, assignee_id,
        status, priority, due_at, data_json, type_snapshot_json,
        created_by, created_at, closed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?, ?, ?, NULL)`,
    ).run(
      id,
      resolveOfficeId(auth),
      protocol,
      clientId,
      requestTypeId,
      departmentId,
      routed.assignee_id,
      priority,
      dueAt,
      JSON.stringify(formData),
      JSON.stringify(snapshot),
      auth.user_id,
      iso,
    );

    if (routed.assignee_id) {
      db.prepare(`UPDATE employees SET last_assigned_at = ? WHERE id = ?`).run(
        iso,
        routed.assignee_id,
      );
    }

    db.prepare(
      `INSERT INTO request_events (id, request_id, type, actor_user_id, actor_name, payload_json, created_at)
       VALUES (?, ?, 'created', ?, ?, ?, ?)`,
    ).run(newId(), id, auth.user_id, auth.name, JSON.stringify({ protocol, priority }), iso);

    if (routed.assignee_id) {
      const emp = db
        .prepare(`SELECT user_id, name FROM employees WHERE id = ?`)
        .get(routed.assignee_id) as { user_id: string; name: string } | undefined;

      db.prepare(
        `INSERT INTO request_events (id, request_id, type, actor_user_id, actor_name, payload_json, created_at)
         VALUES (?, ?, 'assigned', ?, 'Sistema (Roteamento)', ?, ?)`,
      ).run(
        newId(),
        id,
        auth.user_id,
        JSON.stringify({ assignee_id: routed.assignee_id, assignee: emp?.name, reason: routed.reason }),
        iso,
      );

      if (emp) {
        createNotification({
          userId: emp.user_id,
          type: 'request_assigned',
          title: `Nova solicitação #${protocol}`,
          body: `${reqType.name} atribuída a você (${routed.reason}).`,
          entityType: 'request',
          entityId: id,
        });
      }
    }

    // Notify department manager for visibility on new requests when distinct from assignee and creator
    if (dept?.manager_id && dept.manager_id !== routed.assignee_id) {
      const mgr = db
        .prepare(`SELECT user_id FROM employees WHERE id = ? AND active = 1`)
        .get(dept.manager_id) as { user_id: string } | undefined;
      if (mgr && mgr.user_id !== auth.user_id) {
        createNotification({
          userId: mgr.user_id,
          type: 'new_request',
          title: `Nova solicitação #${protocol} (${dept.name})`,
          body: `${reqType.name} aberta no departamento ${dept.name}.`,
          entityType: 'request',
          entityId: id,
        });
      }
    }

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'request.created',
      entityType: 'request',
      entityId: id,
      after: { protocol, client_id: clientId, request_type_id: requestTypeId, assignee_id: routed.assignee_id },
    });
  });

  tx.immediate();

  const createdRow = db
    .prepare(
      `SELECT r.*, c.legal_name as client_legal_name, c.trade_name as client_trade_name,
              rt.name as request_type_name, rt.native_form_id as type_native_form_id,
              d.name as department_name, e.name as assignee_name
       FROM requests r
       JOIN clients c ON c.id = r.client_id
       JOIN request_types rt ON rt.id = r.request_type_id
       JOIN departments d ON d.id = r.department_id
       LEFT JOIN employees e ON e.id = r.assignee_id
       WHERE r.id = ?`,
    )
    .get(id) as Record<string, unknown>;

  const payload = mapRequestRow(createdRow, true);
  if (idempotencyKey) {
    db.prepare(
      `INSERT OR REPLACE INTO idempotency_keys (key, response_status, response_body, created_at)
       VALUES (?, 201, ?, ?)`,
    ).run(idempotencyKey, JSON.stringify(payload), iso);
  }

  res.status(201).json(payload);
});

const VALID_REQUEST_STATUSES: RequestStatus[] = [
  'OPEN',
  'IN_PROGRESS',
  'WAITING_CLIENT',
  'DONE',
  'CANCELLED',
];
const VALID_REQUEST_PRIORITIES: RequestPriority[] = ['LOW', 'NORMAL', 'HIGH'];

requestsRouter.post('/requests/bulk', requireAuth, validateBody(bulkRequestsSchema), (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (auth.role === 'client_user') {
    sendProblem(
      res,
      403,
      'Acesso restrito',
      'Ações em massa na fila de solicitações são exclusivas da equipe interna.',
    );
    return;
  }

  const rawIds: unknown = req.body?.request_ids;
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    sendProblem(
      res,
      422,
      'Seleção vazia',
      'Selecione ao menos uma solicitação para executar a ação em massa.',
    );
    return;
  }

  const uniqueIds = Array.from(
    new Set(
      rawIds
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim()),
    ),
  );

  if (uniqueIds.length === 0 || uniqueIds.length > 100) {
    sendProblem(
      res,
      422,
      'Lote inválido',
      'Informe entre 1 e 100 solicitações por ação em massa.',
    );
    return;
  }

  const hasStatusUpdate = req.body?.status !== undefined && req.body?.status !== '';
  const hasPriorityUpdate = req.body?.priority !== undefined && req.body?.priority !== '';
  const hasAssigneeUpdate = req.body?.assignee_id !== undefined;

  if (!hasStatusUpdate && !hasPriorityUpdate && !hasAssigneeUpdate) {
    sendProblem(
      res,
      422,
      'Nenhuma alteração informada',
      'Escolha ao menos um campo (status, responsável ou prioridade) para atualizar em massa.',
    );
    return;
  }

  const requestedStatus = hasStatusUpdate ? (String(req.body.status) as RequestStatus) : undefined;
  if (requestedStatus && !VALID_REQUEST_STATUSES.includes(requestedStatus)) {
    sendProblem(res, 422, 'Status inválido', 'O status informado para a ação em massa não é válido.');
    return;
  }

  const requestedPriority = hasPriorityUpdate
    ? (String(req.body.priority) as RequestPriority)
    : undefined;
  if (requestedPriority && !VALID_REQUEST_PRIORITIES.includes(requestedPriority)) {
    sendProblem(
      res,
      422,
      'Prioridade inválida',
      'A prioridade informada para a ação em massa não é válida.',
    );
    return;
  }

  let requestedAssigneeId: string | null | undefined = undefined;
  let targetEmployee: { id: string; user_id: string; name: string; department_id: string } | undefined;
  if (hasAssigneeUpdate) {
    requestedAssigneeId = req.body.assignee_id ? String(req.body.assignee_id).trim() : null;
    if (requestedAssigneeId) {
      targetEmployee = db
        .prepare(
          `SELECT id, user_id, name, department_id FROM employees WHERE id = ? AND active = 1`,
        )
        .get(requestedAssigneeId) as
        | { id: string; user_id: string; name: string; department_id: string }
        | undefined;
      if (!targetEmployee) {
        sendProblem(
          res,
          422,
          'Responsável inválido',
          'O colaborador selecionado não existe ou está inativo.',
        );
        return;
      }
    }
  }

  const scope = getAccessibleClientsScope(auth);
  const iso = new Date().toISOString();
  const updatedIds: string[] = [];
  const skipped: { id: string; protocol?: string; reason: string }[] = [];

  const selectReqStmt = db.prepare(`SELECT * FROM requests WHERE id = ?`);
  const updateReqStmt = db.prepare(
    `UPDATE requests SET status = ?, priority = ?, assignee_id = ?, due_at = ?, sla_paused_at = ?, sla_paused_total_ms = ?, closed_at = ? WHERE id = ?`,
  );
  const insertEventStmt = db.prepare(
    `INSERT INTO request_events (id, request_id, type, actor_user_id, actor_name, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const selectClientUsersStmt = db.prepare(
    `SELECT user_id FROM client_users WHERE client_id = ?`,
  );

  const tx = db.transaction(() => {
    for (const id of uniqueIds) {
      const existing = selectReqStmt.get(id) as Record<string, unknown> | undefined;
      if (!existing) {
        skipped.push({ id, reason: 'Solicitação não localizada' });
        continue;
      }

      const protocol = String(existing.protocol);
      const clientId = String(existing.client_id);
      if (
        !canAccessRequest(
          auth,
          {
            client_id: clientId,
            department_id: String(existing.department_id),
            assignee_id: existing.assignee_id ? String(existing.assignee_id) : null,
            created_by: existing.created_by ? String(existing.created_by) : null,
          },
          scope,
        )
      ) {
        skipped.push({ id, protocol, reason: 'Sem permissão para alterar esta solicitação' });
        continue;
      }

      const currentStatus = existing.status as RequestStatus;
      const currentPriority = existing.priority as RequestPriority;
      const currentAssigneeId = existing.assignee_id ? String(existing.assignee_id) : null;

      const nextStatus = requestedStatus ?? currentStatus;
      const nextPriority = requestedPriority ?? currentPriority;
      const nextAssigneeId =
        requestedAssigneeId !== undefined ? requestedAssigneeId : currentAssigneeId;

      if (nextStatus !== currentStatus && !isValidStatusTransition(currentStatus, nextStatus)) {
        skipped.push({
          id,
          protocol,
          reason: `Transição inválida de ${currentStatus} para ${nextStatus}`,
        });
        continue;
      }

      const changedStatus = nextStatus !== currentStatus;
      const changedPriority = nextPriority !== currentPriority;
      const changedAssignee = nextAssigneeId !== currentAssigneeId;

      if (!changedStatus && !changedPriority && !changedAssignee) {
        skipped.push({ id, protocol, reason: 'Nenhuma alteração necessária' });
        continue;
      }

      const closedAt =
        nextStatus === 'DONE' || nextStatus === 'CANCELLED'
          ? existing.closed_at
            ? String(existing.closed_at)
            : iso
          : null;

      const slaNext = computeSlaTransition({
        currentStatus,
        nextStatus,
        currentDueAt: String(existing.due_at),
        currentPausedAt: existing.sla_paused_at ? String(existing.sla_paused_at) : null,
        currentPausedTotalMs: Number(existing.sla_paused_total_ms || 0),
        now: new Date(iso),
      });

      updateReqStmt.run(
        nextStatus,
        nextPriority,
        nextAssigneeId,
        slaNext.due_at,
        slaNext.sla_paused_at,
        slaNext.sla_paused_total_ms,
        closedAt,
        id,
      );

      if (changedStatus) {
        insertEventStmt.run(
          newId(),
          id,
          'status_changed',
          auth.user_id,
          auth.name,
          JSON.stringify({ from: currentStatus, to: nextStatus, bulk: true }),
          iso,
        );

        writeAuditLog({
          actorUserId: auth.user_id,
          actorName: auth.name,
          action: 'request.status_changed',
          entityType: 'request',
          entityId: id,
          before: { status: currentStatus },
          after: { status: nextStatus, bulk: true },
        });

        const clientUsers = selectClientUsersStmt.all(clientId) as { user_id: string }[];
        for (const cu of clientUsers) {
          if (cu.user_id !== auth.user_id) {
            createNotification({
              userId: cu.user_id,
              type: 'request_status',
              title: `Solicitação #${protocol} atualizada`,
              body: `Novo status: ${nextStatus}.`,
              entityType: 'request',
              entityId: id,
            });
          }
        }
      }

      if (changedAssignee) {
        insertEventStmt.run(
          newId(),
          id,
          'reassigned',
          auth.user_id,
          auth.name,
          JSON.stringify({
            assignee_id: nextAssigneeId,
            assignee: targetEmployee?.name || 'Não atribuído',
            bulk: true,
          }),
          iso,
        );

        writeAuditLog({
          actorUserId: auth.user_id,
          actorName: auth.name,
          action: 'request.reassigned',
          entityType: 'request',
          entityId: id,
          before: { assignee_id: currentAssigneeId },
          after: { assignee_id: nextAssigneeId, assignee: targetEmployee?.name || null, bulk: true },
        });

        if (targetEmployee && targetEmployee.user_id !== auth.user_id) {
          createNotification({
            userId: targetEmployee.user_id,
            type: 'request_assigned',
            title: `Solicitação #${protocol} reatribuída`,
            body: `${auth.name} encaminhou esta solicitação para você.`,
            entityType: 'request',
            entityId: id,
          });
        }
      }

      if (changedPriority && !changedStatus && !changedAssignee) {
        writeAuditLog({
          actorUserId: auth.user_id,
          actorName: auth.name,
          action: 'request.priority_changed',
          entityType: 'request',
          entityId: id,
          before: { priority: currentPriority },
          after: { priority: nextPriority, bulk: true },
        });
      }

      updatedIds.push(id);
    }
  });

  tx.immediate();

  const fetchUpdatedStmt = db.prepare(
    `SELECT r.*, c.legal_name as client_legal_name, c.trade_name as client_trade_name,
            rt.name as request_type_name, rt.native_form_id as type_native_form_id,
            d.name as department_name, e.name as assignee_name,
            (SELECT COUNT(*) FROM messages m WHERE m.request_id = r.id) as messages_count
     FROM requests r
     JOIN clients c ON c.id = r.client_id
     JOIN request_types rt ON rt.id = r.request_type_id
     JOIN departments d ON d.id = r.department_id
     LEFT JOIN employees e ON e.id = r.assignee_id
     WHERE r.id = ?`,
  );

  const updatedRequests: ServiceRequest[] = [];
  for (const id of updatedIds) {
    const row = fetchUpdatedStmt.get(id) as Record<string, unknown> | undefined;
    if (row) {
      const mapped = mapRequestRow(row, false);
      updatedRequests.push(mapped);
      broadcastRequestUpdated(id, mapped as unknown as Record<string, unknown>);
    }
  }

  res.json({
    updated_count: updatedRequests.length,
    skipped_count: skipped.length,
    updated: updatedRequests,
    skipped,
  });
});

requestsRouter.get('/requests/:id', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const id = req.params.id;

  const row = db
    .prepare(
      `SELECT r.*, c.legal_name as client_legal_name, c.trade_name as client_trade_name,
              rt.name as request_type_name, rt.native_form_id as type_native_form_id,
              d.name as department_name, e.name as assignee_name,
              (SELECT COUNT(*) FROM messages m WHERE m.request_id = r.id ${auth.role === 'client_user' ? 'AND m.is_internal = 0' : ''}) as messages_count
       FROM requests r
       JOIN clients c ON c.id = r.client_id
       JOIN request_types rt ON rt.id = r.request_type_id
       JOIN departments d ON d.id = r.department_id
       LEFT JOIN employees e ON e.id = r.assignee_id
       WHERE r.id = ?`,
    )
    .get(id) as Record<string, unknown> | undefined;

  if (!row) {
    sendProblem(res, 404, 'Não encontrado', 'Solicitação não localizada.');
    return;
  }

  if (
    !canAccessRequest(auth, {
      client_id: String(row.client_id),
      department_id: String(row.department_id),
      assignee_id: row.assignee_id ? String(row.assignee_id) : null,
      created_by: row.created_by ? String(row.created_by) : null,
    })
  ) {
    sendProblem(res, 403, 'Acesso negado', 'Você não tem permissão para visualizar esta solicitação.');
    return;
  }

  res.json(mapRequestRow(row, true));
});

requestsRouter.patch('/requests/:id', requireAuth, validateBody(patchRequestSchema), (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const id = req.params.id;
  const existing = db.prepare(`SELECT * FROM requests WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;

  if (!existing) {
    sendProblem(res, 404, 'Não encontrado', 'Solicitação não localizada.');
    return;
  }

  const clientId = String(existing.client_id);
  if (
    !canAccessRequest(auth, {
      client_id: clientId,
      department_id: String(existing.department_id),
      assignee_id: existing.assignee_id ? String(existing.assignee_id) : null,
      created_by: existing.created_by ? String(existing.created_by) : null,
    })
  ) {
    sendProblem(res, 403, 'Acesso negado', 'Sem permissão para alterar esta solicitação.');
    return;
  }

  const currentStatus = existing.status as RequestStatus;
  const nextStatus = (req.body?.status ?? currentStatus) as RequestStatus;
  const nextPriority = (req.body?.priority ?? existing.priority) as RequestPriority;
  const nextAssigneeId =
    req.body?.assignee_id !== undefined
      ? req.body.assignee_id
        ? String(req.body.assignee_id)
        : null
      : existing.assignee_id
        ? String(existing.assignee_id)
        : null;

  if (auth.role === 'client_user') {
    if (nextStatus !== currentStatus && nextStatus !== 'CANCELLED') {
      sendProblem(
        res,
        403,
        'Operação restrita',
        'Clientes podem apenas cancelar solicitações pelo portal.',
      );
      return;
    }
  }

  if (!isValidStatusTransition(currentStatus, nextStatus)) {
    sendProblem(
      res,
      422,
      'Transição de status inválida',
      `Não é permitido alterar o status de ${currentStatus} para ${nextStatus}.`,
    );
    return;
  }

  const iso = new Date().toISOString();
  const closedAt =
    nextStatus === 'DONE' || nextStatus === 'CANCELLED'
      ? existing.closed_at
        ? String(existing.closed_at)
        : iso
      : null;

  const slaNext = computeSlaTransition({
    currentStatus,
    nextStatus,
    currentDueAt: String(existing.due_at),
    currentPausedAt: existing.sla_paused_at ? String(existing.sla_paused_at) : null,
    currentPausedTotalMs: Number(existing.sla_paused_total_ms || 0),
    now: new Date(iso),
  });

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE requests
       SET status = ?, priority = ?, assignee_id = ?, due_at = ?, sla_paused_at = ?, sla_paused_total_ms = ?, closed_at = ?
       WHERE id = ?`,
    ).run(
      nextStatus,
      nextPriority,
      nextAssigneeId,
      slaNext.due_at,
      slaNext.sla_paused_at,
      slaNext.sla_paused_total_ms,
      closedAt,
      id,
    );

    if (nextStatus !== currentStatus) {
      db.prepare(
        `INSERT INTO request_events (id, request_id, type, actor_user_id, actor_name, payload_json, created_at)
         VALUES (?, ?, 'status_changed', ?, ?, ?, ?)`,
      ).run(
        newId(),
        id,
        auth.user_id,
        auth.name,
        JSON.stringify({ from: currentStatus, to: nextStatus }),
        iso,
      );

      writeAuditLog({
        actorUserId: auth.user_id,
        actorName: auth.name,
        action: 'request.status_changed',
        entityType: 'request',
        entityId: id,
        before: { status: currentStatus },
        after: { status: nextStatus },
      });

      const clientUsers = db
        .prepare(`SELECT user_id FROM client_users WHERE client_id = ?`)
        .all(clientId) as { user_id: string }[];
      for (const cu of clientUsers) {
        if (cu.user_id !== auth.user_id) {
          createNotification({
            userId: cu.user_id,
            type: 'request_status',
            title: `Solicitação #${existing.protocol} atualizada`,
            body: `Novo status: ${nextStatus}.`,
            entityType: 'request',
            entityId: id,
          });
        }
      }
    }

    if (nextAssigneeId !== existing.assignee_id) {
      const emp = nextAssigneeId
        ? (db
            .prepare(`SELECT user_id, name FROM employees WHERE id = ?`)
            .get(nextAssigneeId) as { user_id: string; name: string } | undefined)
        : undefined;

      db.prepare(
        `INSERT INTO request_events (id, request_id, type, actor_user_id, actor_name, payload_json, created_at)
         VALUES (?, ?, 'reassigned', ?, ?, ?, ?)`,
      ).run(
        newId(),
        id,
        auth.user_id,
        auth.name,
        JSON.stringify({ assignee_id: nextAssigneeId, assignee: emp?.name || 'Não atribuído' }),
        iso,
      );

      if (emp && emp.user_id !== auth.user_id) {
        createNotification({
          userId: emp.user_id,
          type: 'request_assigned',
          title: `Solicitação #${existing.protocol} reatribuída`,
          body: `${auth.name} encaminhou esta solicitação para você.`,
          entityType: 'request',
          entityId: id,
        });
      }
    }
  });

  tx.immediate();

  const updatedRow = db
    .prepare(
      `SELECT r.*, c.legal_name as client_legal_name, c.trade_name as client_trade_name,
              rt.name as request_type_name, rt.native_form_id as type_native_form_id,
              d.name as department_name, e.name as assignee_name,
              (SELECT COUNT(*) FROM messages m WHERE m.request_id = r.id ${auth.role === 'client_user' ? 'AND m.is_internal = 0' : ''}) as messages_count
       FROM requests r
       JOIN clients c ON c.id = r.client_id
       JOIN request_types rt ON rt.id = r.request_type_id
       JOIN departments d ON d.id = r.department_id
       LEFT JOIN employees e ON e.id = r.assignee_id
       WHERE r.id = ?`,
    )
    .get(id) as Record<string, unknown>;

  const mapped = mapRequestRow(updatedRow, true);
  broadcastRequestUpdated(id, mapped as unknown as Record<string, unknown>);
  res.json(mapped);
});

/* ---- ATTACHMENTS ---- */

requestsRouter.post(
  '/requests/:id/attachments',
  requireAuth,
  singleSafeUpload('file'),
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const requestId = req.params.id;
    const reqRow = db.prepare(`SELECT * FROM requests WHERE id = ?`).get(requestId) as
      | Record<string, unknown>
      | undefined;

    if (!reqRow) {
      sendProblem(res, 404, 'Não encontrado', 'Solicitação não localizada.');
      return;
    }

    const clientId = String(reqRow.client_id);
    if (
      !canAccessRequest(auth, {
        client_id: clientId,
        department_id: String(reqRow.department_id),
        assignee_id: reqRow.assignee_id ? String(reqRow.assignee_id) : null,
        created_by: reqRow.created_by ? String(reqRow.created_by) : null,
      })
    ) {
      sendProblem(res, 403, 'Acesso negado', 'Sem permissão para anexar arquivos nesta solicitação.');
      return;
    }

    const file = req.file;
    if (!file) {
      sendProblem(res, 422, 'Arquivo ausente', 'Selecione um arquivo para anexar.');
      return;
    }

    const id = newId();
    const docId = newId();
    const iso = new Date().toISOString();
    const cleanName = path.basename(file.originalname || 'anexo');

    db.prepare(
      `INSERT INTO documents (id, client_id, parent_folder_id, name, mime_type, size, is_folder, client_visible, storage_name, uploaded_by, uploaded_by_name, modified_at)
       VALUES (?, ?, NULL, ?, ?, ?, 0, 1, ?, ?, ?, ?)`,
    ).run(
      docId,
      clientId,
      cleanName,
      file.mimetype || 'application/octet-stream',
      file.size,
      file.filename,
      auth.user_id,
      auth.name,
      iso,
    );

    db.prepare(
      `INSERT INTO request_attachments (id, request_id, document_id, name, mime, size, storage_name, uploaded_by, uploaded_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      requestId,
      docId,
      cleanName,
      file.mimetype || 'application/octet-stream',
      file.size,
      file.filename,
      auth.user_id,
      auth.name,
      iso,
    );

    db.prepare(
      `INSERT INTO request_events (id, request_id, type, actor_user_id, actor_name, payload_json, created_at)
       VALUES (?, ?, 'attachment', ?, ?, ?, ?)`,
    ).run(
      newId(),
      requestId,
      auth.user_id,
      auth.name,
      JSON.stringify({ attachment_id: id, document_id: docId, name: cleanName, size: file.size }),
      iso,
    );

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'request.attachment_uploaded',
      entityType: 'request',
      entityId: requestId,
      after: { attachment_id: id, document_id: docId, name: cleanName, size: file.size },
    });

    broadcastRequestUpdated(requestId, { attachment_id: id });

    res.status(201).json({
      id,
      request_id: requestId,
      document_id: docId,
      name: cleanName,
      mime: file.mimetype || 'application/octet-stream',
      size: file.size,
      uploaded_by: auth.user_id,
      uploaded_by_name: auth.name,
      created_at: iso,
    });
  },
);

requestsRouter.get(
  '/requests/:id/attachments/:attId/download',
  requireAuthOrDownloadTicket('request_attachment', (req) => String(req.params.attId || '')),
  async (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const { id: requestId, attId } = req.params;
    const reqRow = db
      .prepare(`SELECT client_id, department_id, assignee_id, created_by FROM requests WHERE id = ?`)
      .get(requestId) as
      | { client_id: string; department_id: string; assignee_id: string | null; created_by: string }
      | undefined;

    if (!reqRow) {
      sendProblem(res, 404, 'Não encontrado', 'Solicitação não localizada.');
      return;
    }

    if (!canAccessRequest(auth, reqRow)) {
      sendProblem(res, 403, 'Acesso negado', 'Sem permissão para baixar anexos desta solicitação.');
      return;
    }

    const att = db
      .prepare(`SELECT * FROM request_attachments WHERE id = ? AND request_id = ?`)
      .get(attId, requestId) as Record<string, unknown> | undefined;

    if (!att) {
      sendProblem(res, 404, 'Não encontrado', 'Anexo não localizado.');
      return;
    }

    if (att.storage_name) {
      try {
        const streamed = await streamStoredDownload(
          res,
          String(att.storage_name),
          String(att.name),
          String(att.mime_type || 'application/octet-stream'),
        );
        if (streamed) return;
      } catch {
        if (res.headersSent) return;
      }
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(`Anexo ContaCRM: ${att.name}`);
  },
);

/* ---- REAL-TIME MESSAGES & INTERNAL OFFICE NOTES ---- */

requestsRouter.get('/requests/:id/messages', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const requestId = req.params.id;
  const reqRow = db
    .prepare(`SELECT client_id, department_id, assignee_id, created_by FROM requests WHERE id = ?`)
    .get(requestId) as
    | { client_id: string; department_id: string; assignee_id: string | null; created_by: string }
    | undefined;

  if (!reqRow) {
    sendProblem(res, 404, 'Não encontrado', 'Solicitação não localizada.');
    return;
  }

  if (!canAccessRequest(auth, reqRow)) {
    sendProblem(res, 403, 'Acesso negado', 'Sem permissão para visualizar o chat desta solicitação.');
    return;
  }

  const isClient = auth.role === 'client_user';
  const rows = db
    .prepare(
      `SELECT * FROM messages
       WHERE request_id = ? ${isClient ? 'AND is_internal = 0' : ''}
       ORDER BY created_at ASC`,
    )
    .all(requestId) as Record<string, unknown>[];

  const data: Message[] = rows.map((m) => ({
    id: String(m.id),
    request_id: String(m.request_id),
    sender_user_id: String(m.sender_user_id),
    sender_name: String(m.sender_name),
    sender_role: m.sender_role as UserRole,
    body: String(m.body),
    is_internal: Boolean(m.is_internal),
    created_at: String(m.created_at),
    read_at: m.read_at ? String(m.read_at) : null,
  }));

  res.json({ data });
});

requestsRouter.post('/requests/:id/messages', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const requestId = req.params.id;
  const reqRow = db.prepare(`SELECT * FROM requests WHERE id = ?`).get(requestId) as
    | Record<string, unknown>
    | undefined;

  if (!reqRow) {
    sendProblem(res, 404, 'Não encontrado', 'Solicitação não localizada.');
    return;
  }

  const clientId = String(reqRow.client_id);
  if (
    !canAccessRequest(auth, {
      client_id: clientId,
      department_id: String(reqRow.department_id),
      assignee_id: reqRow.assignee_id ? String(reqRow.assignee_id) : null,
      created_by: reqRow.created_by ? String(reqRow.created_by) : null,
    })
  ) {
    sendProblem(res, 403, 'Acesso negado', 'Sem permissão para enviar mensagens nesta solicitação.');
    return;
  }

  const body = String(req.body?.body || '').trim();
  if (!body) {
    sendProblem(res, 422, 'Mensagem vazia', 'Digite uma mensagem antes de enviar.');
    return;
  }

  const isInternal = auth.role !== 'client_user' && Boolean(req.body?.is_internal);

  const id = newId();
  const iso = new Date().toISOString();

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO messages (id, request_id, sender_user_id, sender_name, sender_role, body, is_internal, created_at, read_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    ).run(id, requestId, auth.user_id, auth.name, auth.role, body, isInternal ? 1 : 0, iso);

    // If client replies while status is WAITING_CLIENT, resume SLA automatically and extend due_at
    if (auth.role === 'client_user' && reqRow.status === 'WAITING_CLIENT') {
      const slaNext = computeSlaTransition({
        currentStatus: 'WAITING_CLIENT',
        nextStatus: 'IN_PROGRESS',
        currentDueAt: String(reqRow.due_at),
        currentPausedAt: reqRow.sla_paused_at ? String(reqRow.sla_paused_at) : null,
        currentPausedTotalMs: Number(reqRow.sla_paused_total_ms || 0),
        now: new Date(iso),
      });
      db.prepare(
        `UPDATE requests SET status = 'IN_PROGRESS', due_at = ?, sla_paused_at = ?, sla_paused_total_ms = ? WHERE id = ?`,
      ).run(slaNext.due_at, slaNext.sla_paused_at, slaNext.sla_paused_total_ms, requestId);
      db.prepare(
        `INSERT INTO request_events (id, request_id, type, actor_user_id, actor_name, payload_json, created_at)
         VALUES (?, ?, 'status_changed', ?, ?, ?, ?)`,
      ).run(
        newId(),
        requestId,
        auth.user_id,
        auth.name,
        JSON.stringify({ from: 'WAITING_CLIENT', to: 'IN_PROGRESS', trigger: 'client_reply' }),
        iso,
      );
    }

    if (auth.role === 'client_user') {
      if (reqRow.assignee_id) {
        const emp = db
          .prepare(`SELECT user_id FROM employees WHERE id = ?`)
          .get(reqRow.assignee_id) as { user_id: string } | undefined;
        if (emp) {
          createNotification({
            userId: emp.user_id,
            type: 'new_message',
            title: `Nova mensagem do cliente (#${reqRow.protocol})`,
            body: `${auth.name}: ${body.slice(0, 100)}`,
            entityType: 'request',
            entityId: requestId,
          });
        }
      }
    } else if (!isInternal) {
      const clientUsers = db
        .prepare(`SELECT user_id FROM client_users WHERE client_id = ?`)
        .all(clientId) as { user_id: string }[];
      for (const cu of clientUsers) {
        createNotification({
          userId: cu.user_id,
          type: 'new_message',
          title: `Nova mensagem do escritório (#${reqRow.protocol})`,
          body: `${auth.name}: ${body.slice(0, 100)}`,
          entityType: 'request',
          entityId: requestId,
        });
      }
    }
  });

  tx.immediate();

  const messagePayload: Message = {
    id,
    request_id: requestId,
    sender_user_id: auth.user_id,
    sender_name: auth.name,
    sender_role: auth.role,
    body,
    is_internal: isInternal,
    created_at: iso,
    read_at: null,
  };

  broadcastRequestMessage(requestId, messagePayload as unknown as Record<string, unknown>);
  if (auth.role === 'client_user' && reqRow.status === 'WAITING_CLIENT') {
    broadcastRequestUpdated(requestId, { status: 'IN_PROGRESS' });
  }
  res.status(201).json(messagePayload);
});

/* ---- NATIVE FORM SUBMISSION ON REQUEST ---- */

requestsRouter.post(
  '/requests/:id/form-submissions',
  requireAuth,
  (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const requestId = req.params.id;
    const reqRow = db
      .prepare(
        `SELECT r.*, rt.native_form_id
         FROM requests r
         JOIN request_types rt ON rt.id = r.request_type_id
         WHERE r.id = ?`,
      )
      .get(requestId) as Record<string, unknown> | undefined;

    if (!reqRow) {
      sendProblem(res, 404, 'Não encontrado', 'Solicitação não localizada.');
      return;
    }

    const clientId = String(reqRow.client_id);
    if (
      !canAccessRequest(auth, {
        client_id: clientId,
        department_id: String(reqRow.department_id),
        assignee_id: reqRow.assignee_id ? String(reqRow.assignee_id) : null,
        created_by: reqRow.created_by ? String(reqRow.created_by) : null,
      })
    ) {
      sendProblem(res, 403, 'Acesso negado', 'Sem permissão para enviar formulário nesta solicitação.');
      return;
    }

    let snapshotFormId: string | null = null;
    try {
      const snap = JSON.parse(String(reqRow.type_snapshot_json || '{}'));
      snapshotFormId = snap?.native_form?.id || null;
    } catch {
      snapshotFormId = null;
    }

    const formId = String(req.body?.form_id || reqRow.native_form_id || snapshotFormId || '');
    if (!formId) {
      sendProblem(
        res,
        422,
        'Sem formulário vinculado',
        'Este tipo de solicitação não possui um Formulário Nativo vinculado.',
      );
      return;
    }

    const formRow = db
      .prepare(`SELECT id, title, questions_json FROM native_forms WHERE id = ?`)
      .get(formId) as { id: string; title: string; questions_json: string } | undefined;

    if (!formRow) {
      sendProblem(res, 404, 'Formulário não encontrado', 'O formulário nativo vinculado não existe.');
      return;
    }

    let questions: NativeFormQuestion[] = [];
    try {
      questions = JSON.parse(formRow.questions_json || '[]');
    } catch {
      questions = [];
    }

    const rawAnswers: Record<string, unknown> =
      req.body?.answers && typeof req.body.answers === 'object' ? req.body.answers : {};

    const validation = validateNativeFormSubmission(questions, rawAnswers);
    if (validation.errors.length > 0) {
      sendProblem(
        res,
        422,
        'Respostas inválidas',
        validation.errors[0].message,
        validation.errors,
      );
      return;
    }

    const subId = newId();
    const iso = new Date().toISOString();

    db.prepare(
      `INSERT INTO form_submissions (
        id, form_id, request_id, client_id, respondent_name, respondent_email,
        answers_json, submitted_by_user_id, submitted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      subId,
      formRow.id,
      requestId,
      clientId,
      auth.name,
      auth.email,
      JSON.stringify(validation.normalized),
      auth.user_id,
      iso,
    );

    db.prepare(
      `INSERT INTO request_events (id, request_id, type, actor_user_id, actor_name, payload_json, created_at)
       VALUES (?, ?, 'form_submitted', ?, ?, ?, ?)`,
    ).run(
      newId(),
      requestId,
      auth.user_id,
      auth.name,
      JSON.stringify({ form_id: formRow.id, form_title: formRow.title, submission_id: subId }),
      iso,
    );

    // Post system message in chat
    const msgId = newId();
    const msgBody = `📋 Formulário Nativo "${formRow.title}" respondido com ${validation.normalized.length} item(ns).`;
    db.prepare(
      `INSERT INTO messages (id, request_id, sender_user_id, sender_name, sender_role, body, is_internal, created_at, read_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL)`,
    ).run(msgId, requestId, auth.user_id, auth.name, auth.role, msgBody, iso);

    broadcastRequestMessage(requestId, {
      id: msgId,
      request_id: requestId,
      sender_user_id: auth.user_id,
      sender_name: auth.name,
      sender_role: auth.role,
      body: msgBody,
      is_internal: false,
      created_at: iso,
      read_at: null,
    });

    if (reqRow.assignee_id) {
      const emp = db
        .prepare(`SELECT user_id FROM employees WHERE id = ?`)
        .get(reqRow.assignee_id) as { user_id: string } | undefined;
      if (emp && emp.user_id !== auth.user_id) {
        createNotification({
          userId: emp.user_id,
          type: 'form_submitted',
          title: `Formulário preenchido em #${reqRow.protocol}`,
          body: `${auth.name} enviou respostas em "${formRow.title}".`,
          entityType: 'request',
          entityId: requestId,
        });
      }
    }

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'request.form_submitted',
      entityType: 'request',
      entityId: requestId,
      after: { submission_id: subId, form_id: formRow.id, answers_count: validation.normalized.length },
    });

    const submission: FormSubmission = {
      id: subId,
      form_id: formRow.id,
      request_id: requestId,
      client_id: clientId,
      respondent_name: auth.name,
      respondent_email: auth.email,
      answers: validation.normalized,
      submitted_at: iso,
    };

    res.status(201).json(submission);
  },
);

/* ---- NATIVE WEBRTC MEETING ROOM + RFC 5545 .ICS + OPTIONAL EXTERNAL LINK ---- */

requestsRouter.post('/requests/:id/meeting', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (!canUserManageMeeting(auth.role)) {
    sendProblem(
      res,
      403,
      'Acesso restrito',
      'Apenas funcionários do escritório podem agendar ou reagendar reuniões por vídeo.',
    );
    return;
  }

  const requestId = req.params.id;
  const reqRow = db
    .prepare(
      `SELECT r.*, c.legal_name as client_legal_name, c.trade_name as client_trade_name,
              rt.name as request_type_name
       FROM requests r
       JOIN clients c ON c.id = r.client_id
       JOIN request_types rt ON rt.id = r.request_type_id
       WHERE r.id = ?`,
    )
    .get(requestId) as Record<string, unknown> | undefined;

  if (!reqRow) {
    sendProblem(res, 404, 'Não encontrado', 'Solicitação não localizada.');
    return;
  }

  const clientId = String(reqRow.client_id);
  if (
    !canAccessRequest(auth, {
      client_id: clientId,
      department_id: String(reqRow.department_id),
      assignee_id: reqRow.assignee_id ? String(reqRow.assignee_id) : null,
      created_by: reqRow.created_by ? String(reqRow.created_by) : null,
    })
  ) {
    sendProblem(res, 403, 'Acesso negado', 'Sem permissão para agendar reunião nesta solicitação.');
    return;
  }

  const externalUrlRaw = req.body?.external_url ? String(req.body.external_url).trim() : '';
  if (externalUrlRaw && !validateSafeHttpUrl(externalUrlRaw)) {
    sendProblem(
      res,
      422,
      'URL externa inválida',
      'O link externo opcional deve começar com https:// ou http://.',
    );
    return;
  }

  const startsAtDate = req.body?.starts_at
    ? new Date(String(req.body.starts_at))
    : new Date(Date.now() + 2 * 3600_000);
  if (Number.isNaN(startsAtDate.getTime())) {
    sendProblem(
      res,
      422,
      'Horário inválido',
      'Informe uma data e horário válidos para a reunião por vídeo.',
    );
    return;
  }

  const roomCode = reqRow.meeting_room_code
    ? String(reqRow.meeting_room_code)
    : `sala-${String(reqRow.protocol).toLowerCase()}`;
  const clientName = String(reqRow.client_trade_name || reqRow.client_legal_name);
  const title = req.body?.title
    ? String(req.body.title).trim()
    : `Reunião #${reqRow.protocol} — ${reqRow.request_type_name} (${clientName})`;
  const startsAt = startsAtDate.toISOString();
  const durationMin = Math.min(240, Math.max(15, Number(req.body?.duration_min || 45)));
  const externalUrl = externalUrlRaw || null;
  const iso = new Date().toISOString();

  db.prepare(
    `UPDATE requests SET
      meeting_room_code = ?,
      meeting_title = ?,
      meeting_starts_at = ?,
      meeting_duration_min = ?,
      meeting_external_url = ?,
      meeting_created_by = ?
     WHERE id = ?`,
  ).run(roomCode, title, startsAt, durationMin, externalUrl, auth.name, requestId);

  db.prepare(
    `INSERT INTO request_events (id, request_id, type, actor_user_id, actor_name, payload_json, created_at)
     VALUES (?, ?, 'meeting', ?, ?, ?, ?)`,
  ).run(
    newId(),
    requestId,
    auth.user_id,
    auth.name,
    JSON.stringify({
      room_code: roomCode,
      title,
      starts_at: startsAt,
      duration_min: durationMin,
      external_url: externalUrl,
    }),
    iso,
  );

  const formattedDate = new Date(startsAt).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const msgId = newId();
  const msgBody = `📹 Sala de Vídeo WebRTC Nativa agendada para ${formattedDate} (${durationMin} min) — Sala: ${roomCode}.${externalUrl ? ` Link externo opcional: ${externalUrl}` : ''}`;

  db.prepare(
    `INSERT INTO messages (id, request_id, sender_user_id, sender_name, sender_role, body, is_internal, created_at, read_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL)`,
  ).run(msgId, requestId, auth.user_id, auth.name, auth.role, msgBody, iso);

  broadcastRequestMessage(requestId, {
    id: msgId,
    request_id: requestId,
    sender_user_id: auth.user_id,
    sender_name: auth.name,
    sender_role: auth.role,
    body: msgBody,
    is_internal: false,
    created_at: iso,
    read_at: null,
  });

  if (auth.role !== 'client_user') {
    const clientUsers = db
      .prepare(`SELECT user_id FROM client_users WHERE client_id = ?`)
      .all(clientId) as { user_id: string }[];
    for (const cu of clientUsers) {
      createNotification({
        userId: cu.user_id,
        type: 'meeting_scheduled',
        title: `Reunião por vídeo agendada (#${reqRow.protocol})`,
        body: `${title} em ${formattedDate}.`,
        entityType: 'request',
        entityId: requestId,
      });
    }
  } else if (reqRow.assignee_id) {
    const emp = db
      .prepare(`SELECT user_id FROM employees WHERE id = ?`)
      .get(reqRow.assignee_id) as { user_id: string } | undefined;
    if (emp) {
      createNotification({
        userId: emp.user_id,
        type: 'meeting_scheduled',
        title: `Cliente agendou reunião (#${reqRow.protocol})`,
        body: `${title} em ${formattedDate}.`,
        entityType: 'request',
        entityId: requestId,
      });
    }
  }

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'request.meeting_scheduled',
    entityType: 'request',
    entityId: requestId,
    after: { room_code: roomCode, starts_at: startsAt, duration_min: durationMin, external_url: externalUrl },
  });

  const meeting: RequestMeeting = {
    room_code: roomCode,
    title,
    starts_at: startsAt,
    duration_min: durationMin,
    external_url: externalUrl,
    created_by: auth.name,
    ics_path: `/api/v1/requests/${requestId}/meeting.ics`,
  };

  broadcastRequestUpdated(requestId, { meeting });

  res.status(201).json({
    meeting,
    ice_servers: getWebRtcIceServers(),
  });
});

requestsRouter.get('/requests/:id/meeting/ice', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const requestId = req.params.id;
  const reqRow = db
    .prepare(
      `SELECT client_id, department_id, assignee_id, created_by,
              meeting_room_code, meeting_starts_at, meeting_duration_min
       FROM requests WHERE id = ?`,
    )
    .get(requestId) as
    | {
        client_id: string;
        department_id: string;
        assignee_id: string | null;
        created_by: string;
        meeting_room_code: string | null;
        meeting_starts_at: string | null;
        meeting_duration_min: number | null;
      }
    | undefined;

  if (!reqRow) {
    sendProblem(res, 404, 'Não encontrado', 'Solicitação não localizada.');
    return;
  }
  if (!canAccessRequest(auth, reqRow)) {
    sendProblem(res, 403, 'Acesso negado', 'Sem permissão para esta solicitação.');
    return;
  }
  if (!reqRow.meeting_room_code || !reqRow.meeting_starts_at) {
    sendProblem(
      res,
      403,
      'Reunião não agendada',
      'A reunião por vídeo só é liberada quando agendada por um funcionário do escritório.',
    );
    return;
  }

  const availability = evaluateMeetingAvailability({
    starts_at: reqRow.meeting_starts_at,
    duration_min: Number(reqRow.meeting_duration_min || 45),
  });
  if (!availability.isActive) {
    sendProblem(
      res,
      403,
      'Reunião fora do horário agendado',
      `A sala de reunião por vídeo fica disponível apenas no horário agendado (${availability.startsAtFormatted} até ${availability.endsAtTimeFormatted}).`,
    );
    return;
  }

  res.json({ ice_servers: getWebRtcIceServers() });
});

requestsRouter.get('/requests/:id/meeting.ics', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const requestId = req.params.id;
  const reqRow = db
    .prepare(
      `SELECT r.*, c.legal_name as client_legal_name, c.trade_name as client_trade_name, c.email as client_email
       FROM requests r
       JOIN clients c ON c.id = r.client_id
       WHERE r.id = ?`,
    )
    .get(requestId) as Record<string, unknown> | undefined;

  if (!reqRow || !reqRow.meeting_room_code) {
    sendProblem(res, 404, 'Reunião não encontrada', 'Não há sala de reunião agendada nesta solicitação.');
    return;
  }

  if (
    !canAccessRequest(auth, {
      client_id: String(reqRow.client_id),
      department_id: String(reqRow.department_id),
      assignee_id: reqRow.assignee_id ? String(reqRow.assignee_id) : null,
      created_by: reqRow.created_by ? String(reqRow.created_by) : null,
    })
  ) {
    sendProblem(res, 403, 'Acesso negado', 'Sem permissão para esta solicitação.');
    return;
  }

  const officeCfg = db
    .prepare(`SELECT office_name, office_email FROM office_config WHERE id = 'default'`)
    .get() as { office_name: string; office_email: string } | undefined;

  const roomCode = String(reqRow.meeting_room_code);
  const externalUrl = reqRow.meeting_external_url ? String(reqRow.meeting_external_url) : '';
  const locationUrl = externalUrl || `Sala WebRTC Nativa ContaCRM (${roomCode})`;

  const ics = buildMeetingIcs({
    requestId,
    protocol: String(reqRow.protocol),
    title: String(reqRow.meeting_title || `Reunião #${reqRow.protocol}`),
    description: `Atendimento Contábil referente ao protocolo #${reqRow.protocol} (${reqRow.client_trade_name || reqRow.client_legal_name}).`,
    startsAtIso: String(reqRow.meeting_starts_at || new Date().toISOString()),
    durationMin: Number(reqRow.meeting_duration_min || 45),
    locationUrl,
    organizerName: officeCfg?.office_name || 'ContaCRM',
    organizerEmail: officeCfg?.office_email || 'contato@contacrm.com.br',
    attendeeEmails: [String(reqRow.client_email || ''), auth.email].filter(Boolean),
  });

  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="reuniao-${reqRow.protocol}.ics"`,
  );
  res.send(ics);
});

requestsRouter.delete('/requests/:id/meeting', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (!canUserManageMeeting(auth.role)) {
    sendProblem(
      res,
      403,
      'Acesso restrito',
      'Apenas funcionários do escritório podem cancelar reuniões por vídeo.',
    );
    return;
  }

  const requestId = req.params.id;
  const reqRow = db
    .prepare(`SELECT client_id, department_id, assignee_id, created_by, protocol FROM requests WHERE id = ?`)
    .get(requestId) as
    | {
        client_id: string;
        department_id: string;
        assignee_id: string | null;
        created_by: string;
        protocol: string;
      }
    | undefined;

  if (!reqRow) {
    sendProblem(res, 404, 'Não encontrado', 'Solicitação não localizada.');
    return;
  }
  if (!canAccessRequest(auth, reqRow)) {
    sendProblem(res, 403, 'Acesso negado', 'Sem permissão para esta solicitação.');
    return;
  }

  db.prepare(
    `UPDATE requests SET
      meeting_room_code = NULL,
      meeting_title = NULL,
      meeting_starts_at = NULL,
      meeting_duration_min = NULL,
      meeting_external_url = NULL,
      meeting_created_by = NULL
     WHERE id = ?`,
  ).run(requestId);

  db.prepare(
    `INSERT INTO request_events (id, request_id, type, actor_user_id, actor_name, payload_json, created_at)
     VALUES (?, ?, 'meeting_cancelled', ?, ?, ?, ?)`,
  ).run(
    newId(),
    requestId,
    auth.user_id,
    auth.name,
    JSON.stringify({ protocol: reqRow.protocol }),
    new Date().toISOString(),
  );

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'request.meeting_cancelled',
    entityType: 'request',
    entityId: requestId,
    after: { protocol: reqRow.protocol },
  });

  broadcastRequestUpdated(requestId, { meeting: null });

  res.status(204).end();
});
