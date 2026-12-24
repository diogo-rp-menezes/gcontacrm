import { Router } from 'express';
import fs from 'node:fs';
import { requireAuth, requireRoles, sendProblem, type AuthedRequest } from '../auth';
import {
  canAccessClient,
  canAccessFiscalTask,
  canAccessRequest,
  createNotification,
  db,
  getAccessibleClientsScope,
  getClientPermissions,
  hasUnrestrictedAccess,
  newId,
  newSecureToken,
  nextProtocol,
  UPLOADS_DIR,
  writeAuditLog,
  type AuthContext,
} from '../db';
import { encryptSecret } from '../crypto';
import {
  buildRequestsReportPdfBuffer,
  deliverNativeEmail,
  getOfficeSmtpConfig,
  getWebRtcIceServers,
  resendOutboxEmail,
  sanitizeSmtpPassword,
  testSmtpDelivery,
  verifySmtpConnection,
} from '../nativeServices';
import {
  dispatchNativeWhatsApp,
  resolveWhatsAppConfig,
  sendWhatsAppMessage,
} from '../whatsappService';
import { resetAndReseedDatabase } from '../seed';
import {
  addBusinessDays,
  isValidEmail,
  routeRequestAssignee,
  slugifyFormTitle,
  validateNativeFormSubmission,
  type RoutingAssignment,
  type RoutingEmployee,
} from '../../src/lib/domain';
import {
  EMAIL_TEMPLATE_CATEGORIES,
  getDefaultCompetenceLabel,
  renderEmailTemplate,
  sanitizeEmailSubject,
  validateTemplatePayload,
} from '../../src/lib/commsHub';
import type {
  BulkEmailResendResult,
  BulkEmailSendResult,
  BulkEmailSkippedItem,
  BulkFormSubmissionsSkippedItem,
  BulkFormSubmissionsTriageResult,
  EmailTemplate,
  EmailTemplateCategory,
  FormSubmission,
  FormSubmissionTriageStatus,
  NativeDiagnosticsResult,
  NativeFormItem,
  NativeFormQuestion,
  NativeHubClientRow,
  NativeHubEmployeeRow,
  NativeHubOverview,
  OfficeConfig,
  OutboxEmail,
  RequestPriority,
  VaultProvisionPreview,
} from '../../src/types/crm';

export const nativeHubRouter = Router();

function loadOfficeConfig(): OfficeConfig {
  const row = db
    .prepare(`SELECT * FROM office_config WHERE id = 'default'`)
    .get() as Record<string, unknown> | undefined;

  const isProd = process.env.NODE_ENV === 'production';
  const smtp = getOfficeSmtpConfig();
  const wa = resolveWhatsAppConfig();
  const icalToken = String(row?.ical_token || '');
  return {
    office_name: String(row?.office_name || 'ContaCRM Escritório Contábil'),
    office_email: String(row?.office_email || 'matriz@contacrm.com.br'),
    default_email_signature: String(
      row?.default_email_signature || 'Atenciosamente, Equipe Contábil ContaCRM',
    ),
    smtp_host: smtp.host,
    smtp_port: smtp.port,
    smtp_secure: smtp.secure,
    smtp_user: smtp.user,
    smtp_from: smtp.from,
    smtp_password_configured: Boolean(smtp.pass),
    smtp_configured: smtp.configured,
    smtp_source: smtp.source,
    whatsapp_provider: wa.provider,
    whatsapp_base_url: wa.base_url,
    whatsapp_instance: wa.instance,
    whatsapp_api_key_configured: Boolean(wa.api_key),
    whatsapp_phone_number_id: wa.phone_number_id,
    whatsapp_access_token_configured: Boolean(wa.access_token),
    whatsapp_configured: wa.configured,
    whatsapp_source: wa.source,
    ical_token: icalToken,
    ical_feed_path: `/api/v1/public/calendars/${icalToken}.ics`,
    demo_mode: isProd ? false : Boolean(row?.demo_mode ?? 1),
    demo_totp_code: isProd ? null : row?.demo_totp_code ? String(row.demo_totp_code) : '123456',
    updated_at: row?.updated_at ? String(row.updated_at) : null,
    updated_by: row?.updated_by ? String(row.updated_by) : null,
  };
}

function mapNativeFormRow(r: Record<string, unknown>): NativeFormItem {
  let questions: NativeFormQuestion[] = [];
  try {
    questions = JSON.parse(String(r.questions_json || '[]'));
  } catch {
    questions = [];
  }

  const formId = String(r.id);
  const slug = String(r.slug);
  const submissionsCount = (
    db.prepare(`SELECT COUNT(*) as c FROM form_submissions WHERE form_id = ?`).get(formId) as {
      c: number;
    }
  ).c;

  const pendingSubmissionsCount = (
    db
      .prepare(
        `SELECT COUNT(*) as c FROM form_submissions
         WHERE form_id = ?
           AND request_id IS NULL
           AND COALESCE(triage_status, 'NEW') IN ('NEW', 'IN_REVIEW')`,
      )
      .get(formId) as { c: number }
  ).c;

  const linkedType = db
    .prepare(`SELECT id, name FROM request_types WHERE native_form_id = ? LIMIT 1`)
    .get(formId) as { id: string; name: string } | undefined;

  const linkedCount = (
    db.prepare(`SELECT COUNT(*) as c FROM request_types WHERE native_form_id = ?`).get(formId) as {
      c: number;
    }
  ).c;

  return {
    id: formId,
    slug,
    title: String(r.title),
    description: String(r.description || ''),
    questions,
    active: Boolean(r.active),
    share_path: `/f/${slug}`,
    linked_types_count: linkedCount,
    submissions_count: submissionsCount,
    pending_submissions_count: pendingSubmissionsCount,
    linked_request_type_id: linkedType?.id ?? null,
    linked_request_type_name: linkedType?.name ?? null,
    created_by: String(r.created_by || ''),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

function normalizeEmailCategory(raw: unknown): EmailTemplateCategory {
  const upper = String(raw || 'GERAL').trim().toUpperCase();
  return EMAIL_TEMPLATE_CATEGORIES.includes(upper as EmailTemplateCategory)
    ? (upper as EmailTemplateCategory)
    : 'GERAL';
}

function mapEmailTemplateRow(r: Record<string, unknown>): EmailTemplate {
  return {
    id: String(r.id),
    name: String(r.name),
    category: normalizeEmailCategory(r.category),
    subject: String(r.subject),
    body: String(r.body),
    active: Boolean(r.active),
    usage_count: Number(r.usage_count || 0),
    created_by: String(r.created_by || ''),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

function mapOutboxRow(r: Record<string, unknown>): OutboxEmail {
  const rawProvider = String(r.provider || 'outbox');
  const provider: OutboxEmail['provider'] =
    rawProvider === 'smtp' ||
    rawProvider === 'evolution_api' ||
    rawProvider === 'meta_cloud' ||
    rawProvider === 'wa_me'
      ? rawProvider
      : 'outbox';
  return {
    id: String(r.id),
    client_id: r.client_id ? String(r.client_id) : null,
    client_name: r.client_name ? String(r.client_name) : null,
    obligation_id: r.obligation_id ? String(r.obligation_id) : null,
    template_id: r.template_id ? String(r.template_id) : null,
    template_name: r.template_name ? String(r.template_name) : null,
    category: normalizeEmailCategory(r.category),
    channel: r.channel === 'whatsapp' ? 'whatsapp' : 'email',
    attachment_name: r.attachment_name ? String(r.attachment_name) : null,
    to_email: String(r.to_email),
    subject: String(r.subject),
    body: String(r.body),
    signature: String(r.signature || ''),
    status:
      r.status === 'smtp_sent'
        ? 'smtp_sent'
        : r.status === 'failed'
          ? 'failed'
          : 'outbox_stored',
    provider,
    message_id: r.message_id ? String(r.message_id) : null,
    error_message: r.error_message ? String(r.error_message) : null,
    sent_by: String(r.sent_by),
    sent_at: String(r.sent_at),
  };
}

/* ---- NATIVE HUB OVERVIEW & CONFIG ---- */

function canEmployeeAccessOutboxRow(
  auth: AuthContext,
  row: { client_id?: unknown; sent_by?: unknown },
  scope: { unrestricted: boolean; allIds: Set<string> },
): boolean {
  if (scope.unrestricted) return true;
  if (String(row.sent_by || '') === auth.name) return true;
  if (row.client_id && scope.allIds.has(String(row.client_id))) return true;
  return false;
}

function canEmployeeAccessForm(auth: AuthContext, formRow: Record<string, unknown>): boolean {
  if (hasUnrestrictedAccess(auth)) return true;
  if (String(formRow.created_by || '') === auth.name) return true;
  if (auth.department_id) {
    const linkedInDept = db
      .prepare(`SELECT 1 FROM request_types WHERE native_form_id = ? AND department_id = ? LIMIT 1`)
      .get(String(formRow.id), auth.department_id);
    if (linkedInDept) return true;
  }
  return false;
}

function canEmployeeAccessSubmission(
  auth: AuthContext,
  subRow: Record<string, unknown>,
  scope: { unrestricted: boolean; allIds: Set<string> },
): boolean {
  if (scope.unrestricted) return true;
  if (subRow.submitted_by_user_id && String(subRow.submitted_by_user_id) === auth.user_id) {
    return true;
  }
  if (subRow.client_id && scope.allIds.has(String(subRow.client_id))) {
    return true;
  }
  return false;
}

function handleGetOverview(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const unrestricted = hasUnrestrictedAccess(auth);
  const scope = getAccessibleClientsScope(auth);
  const config = loadOfficeConfig();

  const allDocRows = db
    .prepare(`SELECT client_id, is_folder, size FROM documents`)
    .all() as { client_id: string; is_folder: number; size: number }[];
  const scopedDocRows = unrestricted
    ? allDocRows
    : allDocRows.filter((d) => scope.allIds.has(d.client_id));
  const totalFiles = scopedDocRows.filter((d) => !d.is_folder).length;
  const totalFolders = scopedDocRows.filter((d) => Boolean(d.is_folder)).length;
  const totalBytes = scopedDocRows.reduce((acc, d) => acc + (d.is_folder ? 0 : Number(d.size || 0)), 0);

  const allShareRows = db
    .prepare(`SELECT client_id FROM document_shares WHERE revoked = 0`)
    .all() as { client_id: string }[];
  const activeShareLinks = unrestricted
    ? allShareRows.length
    : allShareRows.filter((s) => scope.allIds.has(s.client_id)).length;

  const allActiveForms = db
    .prepare(`SELECT * FROM native_forms WHERE active = 1`)
    .all() as Record<string, unknown>[];
  const scopedForms = unrestricted
    ? allActiveForms
    : allActiveForms.filter((f) => canEmployeeAccessForm(auth, f));
  const activeForms = scopedForms.length;

  const allSubRows = db
    .prepare(`SELECT client_id, submitted_by_user_id FROM form_submissions`)
    .all() as Record<string, unknown>[];
  const formSubmissions = unrestricted
    ? allSubRows.length
    : allSubRows.filter((s) => canEmployeeAccessSubmission(auth, s, scope)).length;

  const allMeetingReqs = db
    .prepare(
      `SELECT client_id, department_id, assignee_id, created_by
       FROM requests WHERE meeting_room_code IS NOT NULL`,
    )
    .all() as { client_id: string; department_id: string; assignee_id: string | null; created_by: string }[];
  const scheduledMeetings = unrestricted
    ? allMeetingReqs.length
    : allMeetingReqs.filter((r) => canAccessRequest(auth, r, scope)).length;

  const allOutboxRows = db
    .prepare(`SELECT client_id, status, sent_by FROM outbox_emails`)
    .all() as { client_id: string | null; status: string; sent_by: string }[];
  const scopedOutboxRows = unrestricted
    ? allOutboxRows
    : allOutboxRows.filter((o) => canEmployeeAccessOutboxRow(auth, o, scope));
  const outboxTotal = scopedOutboxRows.length;
  const smtpSentTotal = scopedOutboxRows.filter((o) => o.status === 'smtp_sent').length;

  const allTaskRows = db
    .prepare(`SELECT client_id, department_id, assignee_id, status FROM fiscal_tasks`)
    .all() as { client_id: string | null; department_id: string | null; assignee_id: string | null; status: string }[];
  const scopedTaskRows = unrestricted
    ? allTaskRows
    : allTaskRows.filter((t) => canAccessFiscalTask(auth, t, scope));
  const openFiscalTasks = scopedTaskRows.filter((t) => t.status !== 'DONE').length;
  const completedFiscalTasks = scopedTaskRows.filter((t) => t.status === 'DONE').length;

  const empRows = (
    db
      .prepare(
        `SELECT e.id as employee_id, e.user_id, e.name, e.email, d.name as department_name,
                u.totp_enabled, u.last_login_at,
                EXISTS(SELECT 1 FROM departments dm WHERE dm.manager_id = e.id AND dm.active = 1) as is_manager,
                (SELECT COUNT(*) FROM fiscal_tasks ft WHERE ft.assignee_id = e.id AND ft.status != 'DONE') as open_tasks_count
         FROM employees e
         JOIN departments d ON d.id = e.department_id
         JOIN users u ON u.id = e.user_id
         WHERE e.active = 1
         ORDER BY e.name ASC`,
      )
      .all() as Record<string, unknown>[]
  ).filter((r) => unrestricted || (auth.employee_id && String(r.employee_id) === auth.employee_id));

  const employees: NativeHubEmployeeRow[] = empRows.map((r) => ({
    user_id: String(r.user_id),
    employee_id: String(r.employee_id),
    name: String(r.name),
    email: String(r.email),
    department_name: String(r.department_name),
    is_manager: Boolean(r.is_manager),
    totp_enabled: Boolean(r.totp_enabled),
    open_tasks_count: Number(r.open_tasks_count || 0),
    last_login_at: r.last_login_at ? String(r.last_login_at) : null,
  }));

  const clientRows = (
    db
      .prepare(
        `SELECT c.id as client_id, c.legal_name, c.trade_name, c.email,
                (SELECT COUNT(*) FROM documents d WHERE d.client_id = c.id AND d.is_folder = 0) as documents_count,
                (SELECT COUNT(*) FROM documents d WHERE d.client_id = c.id AND d.is_folder = 1) as folders_count,
                (SELECT COUNT(*) FROM document_shares s WHERE s.client_id = c.id AND s.revoked = 0) as active_shares_count
         FROM clients c
         WHERE c.status = 'active'
         ORDER BY c.legal_name ASC`,
      )
      .all() as Record<string, unknown>[]
  ).filter((r) => unrestricted || scope.allIds.has(String(r.client_id)));

  const clients: NativeHubClientRow[] = clientRows.map((r) => {
    const cid = String(r.client_id);
    return {
      client_id: cid,
      legal_name: String(r.legal_name),
      trade_name: String(r.trade_name || ''),
      email: String(r.email),
      documents_count: Number(r.documents_count || 0),
      folders_count: Number(r.folders_count || 0),
      active_shares_count: Number(r.active_shares_count || 0),
      permissions: getClientPermissions(cid),
    };
  });

  const iceServers = getWebRtcIceServers();

  const overview: NativeHubOverview = {
    config,
    employees,
    clients,
    stats: {
      outbox_total: outboxTotal,
      smtp_sent_total: smtpSentTotal,
      forms_total: activeForms,
      submissions_total: formSubmissions,
      active_shares_total: activeShareLinks,
      total_files: totalFiles,
      total_folders: totalFolders,
      total_bytes: totalBytes,
      scheduled_meetings: scheduledMeetings,
      open_fiscal_tasks: openFiscalTasks,
      completed_fiscal_tasks: completedFiscalTasks,
      webrtc_ice_servers_count: iceServers.length,
    },
    ical_feed_path: unrestricted
      ? `/api/v1/public/calendars/${config.ical_token}.ics`
      : `/api/v1/public/calendars/${auth.ical_token || config.ical_token}.ics`,
    webrtc_ice_servers: iceServers,
  };

  res.json(overview);
}

nativeHubRouter.get('/office/overview', requireAuth, handleGetOverview);
nativeHubRouter.get('/workspace/overview', requireAuth, handleGetOverview);

function handleUpdateConfig(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const current = db.prepare(`SELECT * FROM office_config WHERE id = 'default'`).get() as
    | Record<string, unknown>
    | undefined;

  const officeName = req.body?.office_name
    ? String(req.body.office_name).trim()
    : String(current?.office_name || 'ContaCRM Escritório Contábil');
  const officeEmail = req.body?.office_email
    ? String(req.body.office_email).trim()
    : String(current?.office_email || 'matriz@contacrm.com.br');
  const signature =
    req.body?.default_email_signature !== undefined
      ? String(req.body.default_email_signature).trim()
      : String(current?.default_email_signature || 'Atenciosamente, Equipe Contábil ContaCRM');

  const smtpHost =
    req.body?.smtp_host !== undefined
      ? String(req.body.smtp_host).trim()
      : String(current?.smtp_host || '');
  const smtpPort =
    req.body?.smtp_port !== undefined
      ? Math.max(1, Number(req.body.smtp_port || 587))
      : Number(current?.smtp_port || 587);
  const smtpSecure =
    req.body?.smtp_secure !== undefined
      ? req.body.smtp_secure
        ? 1
        : 0
      : Number(current?.smtp_secure || 0);
  const smtpUser =
    req.body?.smtp_user !== undefined
      ? String(req.body.smtp_user).trim()
      : String(current?.smtp_user || '');
  const smtpPass =
    req.body?.smtp_pass !== undefined && String(req.body.smtp_pass).trim() !== ''
      ? encryptSecret(sanitizeSmtpPassword(String(req.body.smtp_pass), smtpHost))
      : String(current?.smtp_pass || '');
  const smtpFrom =
    req.body?.smtp_from !== undefined
      ? String(req.body.smtp_from).trim()
      : String(current?.smtp_from || officeEmail);

  const rawWaProvider =
    req.body?.whatsapp_provider !== undefined
      ? String(req.body.whatsapp_provider).trim().toLowerCase()
      : String(current?.whatsapp_provider || 'off');
  const waProvider =
    rawWaProvider === 'evolution_api' || rawWaProvider === 'meta_cloud' ? rawWaProvider : 'off';
  const waBaseUrl =
    req.body?.whatsapp_base_url !== undefined
      ? String(req.body.whatsapp_base_url).trim().replace(/\/+$/, '')
      : String(current?.whatsapp_base_url || '');
  const waInstance =
    req.body?.whatsapp_instance !== undefined
      ? String(req.body.whatsapp_instance).trim()
      : String(current?.whatsapp_instance || '');
  const waApiKey =
    req.body?.whatsapp_api_key !== undefined && String(req.body.whatsapp_api_key).trim() !== ''
      ? encryptSecret(String(req.body.whatsapp_api_key).trim())
      : String(current?.whatsapp_api_key || '');
  const waPhoneNumberId =
    req.body?.whatsapp_phone_number_id !== undefined
      ? String(req.body.whatsapp_phone_number_id).trim()
      : String(current?.whatsapp_phone_number_id || '');
  const waAccessToken =
    req.body?.whatsapp_access_token !== undefined &&
    String(req.body.whatsapp_access_token).trim() !== ''
      ? encryptSecret(String(req.body.whatsapp_access_token).trim())
      : String(current?.whatsapp_access_token || '');

  const isProd = process.env.NODE_ENV === 'production';
  const demoMode = isProd
    ? 0
    : req.body?.demo_mode !== undefined
      ? req.body.demo_mode
        ? 1
        : 0
      : Number(current?.demo_mode ?? 1);
  const rotateIcal = Boolean(req.body?.rotate_ical_token);
  const icalToken = rotateIcal
    ? newSecureToken(18)
    : String(current?.ical_token || newSecureToken(18));

  const iso = new Date().toISOString();

  db.prepare(
    `UPDATE office_config SET
       office_name = ?,
       office_email = ?,
       default_email_signature = ?,
       smtp_host = ?,
       smtp_port = ?,
       smtp_secure = ?,
       smtp_user = ?,
       smtp_pass = ?,
       smtp_from = ?,
       whatsapp_provider = ?,
       whatsapp_base_url = ?,
       whatsapp_instance = ?,
       whatsapp_api_key = ?,
       whatsapp_phone_number_id = ?,
       whatsapp_access_token = ?,
       ical_token = ?,
       demo_mode = ?,
       updated_at = ?,
       updated_by = ?
     WHERE id = 'default'`,
  ).run(
    officeName,
    officeEmail,
    signature,
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpUser,
    smtpPass,
    smtpFrom,
    waProvider,
    waBaseUrl,
    waInstance,
    waApiKey,
    waPhoneNumberId,
    waAccessToken,
    icalToken,
    demoMode,
    iso,
    auth.name,
  );

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'office.config_updated',
    entityType: 'office',
    entityId: 'default',
    after: {
      office_name: officeName,
      office_email: officeEmail,
      smtp_host: smtpHost || 'outbox_local',
      whatsapp_provider: waProvider,
      demo_mode: Boolean(demoMode),
    },
  });

  res.json(loadOfficeConfig());
}

nativeHubRouter.put(
  '/office/config',
  requireAuth,
  requireRoles('admin', 'manager'),
  handleUpdateConfig,
);
nativeHubRouter.put(
  '/workspace/config',
  requireAuth,
  requireRoles('admin', 'manager'),
  handleUpdateConfig,
);

nativeHubRouter.post(
  '/office/smtp/test',
  requireAuth,
  requireRoles('admin', 'manager'),
  async (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const toEmail = String(req.body?.to_email || auth.email || '').trim();
    if (!isValidEmail(toEmail)) {
      sendProblem(res, 422, 'E-mail inválido', 'Informe um e-mail de destino válido para o teste.');
      return;
    }

    const overrideConfig =
      req.body?.smtp_host !== undefined ||
      req.body?.smtp_user !== undefined ||
      req.body?.smtp_pass !== undefined
        ? {
            host: req.body?.smtp_host !== undefined ? String(req.body.smtp_host) : undefined,
            port: req.body?.smtp_port !== undefined ? Number(req.body.smtp_port) : undefined,
            secure: req.body?.smtp_secure !== undefined ? Boolean(req.body.smtp_secure) : undefined,
            user: req.body?.smtp_user !== undefined ? String(req.body.smtp_user) : undefined,
            pass: req.body?.smtp_pass !== undefined ? String(req.body.smtp_pass) : undefined,
            from: req.body?.smtp_from !== undefined ? String(req.body.smtp_from) : undefined,
          }
        : undefined;

    const result = await testSmtpDelivery({ toEmail, overrideConfig });
    res.json(result);
  },
);

nativeHubRouter.post(
  '/office/whatsapp/test',
  requireAuth,
  requireRoles('admin', 'manager'),
  async (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const toPhone = String(req.body?.to_phone || '').trim();
    if (!toPhone) {
      sendProblem(
        res,
        422,
        'Telefone obrigatório',
        'Informe um número de WhatsApp com DDD (ex.: 11999998888) para o teste.',
      );
      return;
    }

    const includeTestPdf = Boolean(req.body?.include_test_pdf);
    const officeCfg = loadOfficeConfig();
    const text =
      String(req.body?.message || '').trim() ||
      `Olá! Teste de integração WhatsApp do *${officeCfg.office_name}* (ContaCRM) realizado por ${auth.name}.${includeTestPdf ? '\n\nSegue PDF de teste em anexo.' : ''}`;

    const attachment = includeTestPdf
      ? {
          filename: 'ContaCRM-Teste-WhatsApp.pdf',
          content: buildRequestsReportPdfBuffer({
            officeName: officeCfg.office_name,
            generatedBy: auth.name,
            generatedAtIso: new Date().toISOString(),
            statusFilterLabel: 'Teste de Anexo WhatsApp',
            departmentFilterLabel: 'Integração Evolution / Meta Cloud',
            items: [],
          }),
          mimeType: 'application/pdf',
        }
      : null;

    const overrideConfig =
      req.body?.whatsapp_provider !== undefined
        ? {
            provider: req.body.whatsapp_provider,
            base_url: req.body.whatsapp_base_url,
            instance: req.body.whatsapp_instance,
            api_key: req.body.whatsapp_api_key,
            phone_number_id: req.body.whatsapp_phone_number_id,
            access_token: req.body.whatsapp_access_token,
          }
        : undefined;

    const result = await sendWhatsAppMessage({
      toPhone,
      text,
      attachment,
      overrideConfig,
    });

    res.json({
      ok: result.ok,
      provider: result.provider,
      message_id: result.message_id,
      wa_me_url: result.wa_me_url,
      normalized_phone: result.normalized_phone,
      detail: result.ok
        ? `Mensagem${includeTestPdf ? ' com PDF anexo' : ''} enviada com sucesso via ${result.provider === 'evolution_api' ? 'Evolution API' : 'Meta Cloud API'}!`
        : result.error_message || 'Não foi possível enviar a mensagem de teste.',
    });
  },
);

/* ---- NATIVE DIAGNOSTICS (ZERO GOOGLE TRAFFIC) ---- */

async function handleDiagnostics(_req: AuthedRequest, res: any) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const vaultWritable = (() => {
    try {
      fs.accessSync(UPLOADS_DIR, fs.constants.R_OK | fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  })();

  const smtpCheck = await verifySmtpConnection();
  const activeForms = (
    db.prepare(`SELECT COUNT(*) as c FROM native_forms WHERE active = 1`).get() as { c: number }
  ).c;
  const activeObligations = (
    db.prepare(`SELECT COUNT(*) as c FROM client_obligations`).get() as { c: number }
  ).c;

  const result: NativeDiagnosticsResult = {
    checked_at: new Date().toISOString(),
    overall_ok: vaultWritable,
    services: [
      {
        key: 'storage',
        name: 'Cofre de Documentos e Compartilhamento',
        crm_module: 'Documentos',
        target_view: 'documents',
        status: vaultWritable ? 'ok' : 'error',
        detail: vaultWritable
          ? 'Armazenamento de pastas e arquivos dos clientes disponível com controle de permissões e links com validade.'
          : 'Não foi possível gravar novos arquivos no diretório de documentos.',
      },
      {
        key: 'smtp',
        name: 'Envio de E-mails e Comunicados',
        crm_module: 'Operação Fiscal',
        target_view: 'native-hub',
        status: smtpCheck.ok ? 'ok' : 'warning',
        detail: smtpCheck.detail,
      },
      {
        key: 'realtime',
        name: 'Reuniões por Vídeo e Chat do Atendimento',
        crm_module: 'Solicitações',
        target_view: 'requests',
        status: 'ok',
        detail: 'Salas de reunião por vídeo, áudio, compartilhamento de tela e mensagens instantâneas disponíveis.',
      },
      {
        key: 'ical',
        name: 'Sincronização da Agenda Fiscal',
        crm_module: 'Calendário Fiscal',
        target_view: 'calendar',
        status: 'ok',
        detail: `${activeObligations} obrigações fiscais disponíveis para sincronização com aplicativos de calendário.`,
      },
      {
        key: 'auth',
        name: 'Segurança de Acesso e Verificação em 2 Etapas',
        crm_module: 'Segurança',
        target_view: 'native-hub',
        status: 'ok',
        detail: 'Proteção de acesso com verificação em duas etapas por aplicativo autenticador e QR Code.',
      },
      {
        key: 'forms',
        name: 'Formulários de Coleta do Cliente',
        crm_module: 'Formulários',
        target_view: 'forms',
        status: 'ok',
        detail: `${activeForms} formulário(s) ativo(s) para coleta de dados e integração com solicitações.`,
      },
    ],
  };

  res.json(result);
}

nativeHubRouter.post('/office/diagnostics', requireAuth, handleDiagnostics);
nativeHubRouter.post('/workspace/diagnostics', requireAuth, handleDiagnostics);

/* ---- VAULT STRUCTURE PROVISIONING ---- */

function computeVaultProvisionPreview(auth: AuthContext): VaultProvisionPreview {
  const year = new Date().getFullYear();
  const scope = getAccessibleClientsScope(auth);
  const standardFolders = [
    `Guias Fiscais ${year}`,
    'Contratos e Societário',
    'Papéis de Trabalho (Interno)',
  ];

  const clients = (
    db
      .prepare(
        `SELECT id, COALESCE(NULLIF(trade_name, ''), legal_name) as client_name
         FROM clients WHERE status = 'active' ORDER BY legal_name ASC`,
      )
      .all() as { id: string; client_name: string }[]
  ).filter((c) => scope.unrestricted || scope.allIds.has(c.id));

  const items = clients.map((c) => {
    const existing = db
      .prepare(
        `SELECT name FROM documents WHERE client_id = ? AND is_folder = 1 AND parent_folder_id IS NULL`,
      )
      .all(c.id) as { name: string }[];
    const existingSet = new Set(existing.map((e) => e.name.toLowerCase()));
    const missing = standardFolders.filter((sf) => !existingSet.has(sf.toLowerCase()));
    return {
      client_id: c.id,
      client_name: c.client_name,
      existing_count: existing.length,
      missing_folders: missing,
    };
  });

  const totalToCreate = items.reduce((acc, item) => acc + item.missing_folders.length, 0);

  return {
    standard_folders: standardFolders,
    items,
    total_to_create: totalToCreate,
  };
}

nativeHubRouter.post('/office/vault-provision/preview', requireAuth, (req: AuthedRequest, res) => {
  res.json(computeVaultProvisionPreview(req.auth!));
});
nativeHubRouter.post('/workspace/drive/provision/preview', requireAuth, (req: AuthedRequest, res) => {
  res.json(computeVaultProvisionPreview(req.auth!));
});

function handleVaultProvision(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const scope = getAccessibleClientsScope(auth);
  const year = new Date().getFullYear();
  const standardFolders = [
    { name: `Guias Fiscais ${year}`, client_visible: 1 },
    { name: 'Contratos e Societário', client_visible: 1 },
    { name: 'Papéis de Trabalho (Interno)', client_visible: 0 },
  ];

  const clients = (
    db
      .prepare(`SELECT id FROM clients WHERE status = 'active'`)
      .all() as { id: string }[]
  ).filter((c) => scope.unrestricted || scope.allIds.has(c.id));

  const iso = new Date().toISOString();
  const insFolder = db.prepare(
    `INSERT INTO documents (
      id, client_id, parent_folder_id, name, mime_type, size, is_folder,
      client_visible, storage_name, uploaded_by, uploaded_by_name, modified_at
    ) VALUES (?, ?, NULL, ?, 'inode/directory', 0, 1, ?, NULL, ?, ?, ?)`,
  );

  let createdCount = 0;
  const tx = db.transaction(() => {
    for (const c of clients) {
      const existing = db
        .prepare(
          `SELECT name FROM documents WHERE client_id = ? AND is_folder = 1 AND parent_folder_id IS NULL`,
        )
        .all(c.id) as { name: string }[];
      const existingSet = new Set(existing.map((e) => e.name.toLowerCase()));

      for (const sf of standardFolders) {
        if (!existingSet.has(sf.name.toLowerCase())) {
          insFolder.run(newId(), c.id, sf.name, sf.client_visible, auth.user_id, auth.name, iso);
          createdCount++;
        }
      }
    }
  });
  tx();

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'vault.structure_provisioned',
    entityType: 'office',
    entityId: 'default',
    after: { clients_checked: clients.length, folders_created: createdCount },
  });

  res.json({
    clients_checked: clients.length,
    folders_created: createdCount,
    preview: computeVaultProvisionPreview(auth),
  });
}

nativeHubRouter.post(
  '/office/vault-provision',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleVaultProvision,
);
nativeHubRouter.post(
  '/workspace/drive/provision',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleVaultProvision,
);

/* ---- NATIVE OUTBOX, EMAIL TEMPLATES & BULK DISPATCH ---- */

const OUTBOX_SELECT_SQL = `
  SELECT o.*,
         COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
         et.name as template_name
  FROM outbox_emails o
  LEFT JOIN clients c ON c.id = o.client_id
  LEFT JOIN email_templates et ON et.id = o.template_id
`;

function handleListEmailTemplates(_req: AuthedRequest, res: any) {
  const rows = db
    .prepare(`SELECT * FROM email_templates ORDER BY active DESC, usage_count DESC, updated_at DESC`)
    .all() as Record<string, unknown>[];
  res.json({ data: rows.map(mapEmailTemplateRow) });
}

nativeHubRouter.get(
  '/office/email-templates',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleListEmailTemplates,
);
nativeHubRouter.get(
  '/workspace/email-templates',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleListEmailTemplates,
);

function handleCreateEmailTemplate(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const name = String(req.body?.name || '').trim();
  const category = normalizeEmailCategory(req.body?.category);
  const subject = sanitizeEmailSubject(String(req.body?.subject || ''));
  const body = String(req.body?.body || '').trim();
  const active = req.body?.active !== undefined ? Boolean(req.body.active) : true;

  const check = validateTemplatePayload({ name, category, subject, body, active });
  if (!check.valid) {
    sendProblem(res, 422, 'Modelo inválido', check.error || 'Verifique os campos do modelo.');
    return;
  }

  const id = newId();
  const iso = new Date().toISOString();
  db.prepare(
    `INSERT INTO email_templates (id, name, category, subject, body, active, usage_count, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
  ).run(id, name, category, subject, body, active ? 1 : 0, auth.name, iso, iso);

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'email_template.created',
    entityType: 'email_template',
    entityId: id,
    after: { name, category, active },
  });

  const created = db.prepare(`SELECT * FROM email_templates WHERE id = ?`).get(id) as Record<
    string,
    unknown
  >;
  res.status(201).json(mapEmailTemplateRow(created));
}

nativeHubRouter.post(
  '/office/email-templates',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleCreateEmailTemplate,
);
nativeHubRouter.post(
  '/workspace/email-templates',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleCreateEmailTemplate,
);

function handleUpdateEmailTemplate(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const id = req.params.id;
  const existing = db.prepare(`SELECT * FROM email_templates WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    sendProblem(res, 404, 'Modelo não encontrado', 'Modelo de e-mail não localizado.');
    return;
  }

  const name =
    req.body?.name !== undefined ? String(req.body.name).trim() : String(existing.name);
  const category =
    req.body?.category !== undefined
      ? normalizeEmailCategory(req.body.category)
      : normalizeEmailCategory(existing.category);
  const subject =
    req.body?.subject !== undefined
      ? sanitizeEmailSubject(String(req.body.subject))
      : String(existing.subject);
  const body =
    req.body?.body !== undefined ? String(req.body.body).trim() : String(existing.body);
  const active =
    req.body?.active !== undefined ? Boolean(req.body.active) : Boolean(existing.active);

  const check = validateTemplatePayload({ name, category, subject, body, active });
  if (!check.valid) {
    sendProblem(res, 422, 'Modelo inválido', check.error || 'Verifique os campos do modelo.');
    return;
  }

  const iso = new Date().toISOString();
  db.prepare(
    `UPDATE email_templates
     SET name = ?, category = ?, subject = ?, body = ?, active = ?, updated_at = ?
     WHERE id = ?`,
  ).run(name, category, subject, body, active ? 1 : 0, iso, id);

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'email_template.updated',
    entityType: 'email_template',
    entityId: id,
    before: { name: existing.name, category: existing.category, active: Boolean(existing.active) },
    after: { name, category, active },
  });

  const updated = db.prepare(`SELECT * FROM email_templates WHERE id = ?`).get(id) as Record<
    string,
    unknown
  >;
  res.json(mapEmailTemplateRow(updated));
}

nativeHubRouter.put(
  '/office/email-templates/:id',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleUpdateEmailTemplate,
);
nativeHubRouter.put(
  '/workspace/email-templates/:id',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleUpdateEmailTemplate,
);

function handleDeleteEmailTemplate(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const id = req.params.id;
  const existing = db.prepare(`SELECT * FROM email_templates WHERE id = ?`).get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    sendProblem(res, 404, 'Modelo não encontrado', 'Modelo de e-mail não localizado.');
    return;
  }

  const canDelete =
    auth.role === 'admin' ||
    hasUnrestrictedAccess(auth) ||
    String(existing.created_by || '') === auth.name;
  if (!canDelete) {
    sendProblem(
      res,
      403,
      'Acesso negado',
      'Somente gestores ou o criador podem excluir este modelo de e-mail.',
    );
    return;
  }

  db.prepare(`DELETE FROM email_templates WHERE id = ?`).run(id);
  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'email_template.deleted',
    entityType: 'email_template',
    entityId: id,
    before: { name: existing.name, category: existing.category },
  });

  res.status(204).end();
}

nativeHubRouter.delete(
  '/office/email-templates/:id',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleDeleteEmailTemplate,
);
nativeHubRouter.delete(
  '/workspace/email-templates/:id',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleDeleteEmailTemplate,
);

function handleListOutbox(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const scope = getAccessibleClientsScope(auth);
  const clientIdFilter = req.query.client_id ? String(req.query.client_id) : '';
  const rows = clientIdFilter
    ? (db
        .prepare(`${OUTBOX_SELECT_SQL} WHERE o.client_id = ? ORDER BY o.sent_at DESC LIMIT 200`)
        .all(clientIdFilter) as Record<string, unknown>[])
    : (db
        .prepare(`${OUTBOX_SELECT_SQL} ORDER BY o.sent_at DESC LIMIT 200`)
        .all() as Record<string, unknown>[]);

  const filtered = rows.filter((r) => canEmployeeAccessOutboxRow(auth, r, scope));
  res.json({ data: filtered.map(mapOutboxRow) });
}

nativeHubRouter.get('/office/outbox', requireAuth, handleListOutbox);
nativeHubRouter.get('/workspace/gmail/outbox', requireAuth, handleListOutbox);

async function handleSendEmail(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const channelRaw = String(req.body?.channel || 'email').trim().toLowerCase();
  const channel: 'email' | 'whatsapp' | 'both' =
    channelRaw === 'whatsapp' ? 'whatsapp' : channelRaw === 'both' ? 'both' : 'email';
  const toEmail = String(req.body?.to_email || req.body?.to || '').trim();
  const toPhone = String(req.body?.to_phone || '').trim();
  const rawSubject = String(req.body?.subject || '').trim();
  const rawBody = String(req.body?.body || '').trim();
  const clientId = req.body?.client_id ? String(req.body.client_id) : null;
  const templateId = req.body?.template_id ? String(req.body.template_id).trim() : null;
  const competence = req.body?.competence
    ? String(req.body.competence).trim().slice(0, 20)
    : getDefaultCompetenceLabel();
  let category = normalizeEmailCategory(req.body?.category);

  if (clientId && !canAccessClient(auth, clientId)) {
    sendProblem(res, 403, 'Acesso negado', 'Sem permissão para enviar comunicados para este cliente.');
    return;
  }

  const clientRow = clientId
    ? (db
        .prepare(`SELECT trade_name, legal_name, document, tax_regime, email, phone FROM clients WHERE id = ?`)
        .get(clientId) as
        | { trade_name: string; legal_name: string; document: string; tax_regime: string; email: string; phone: string }
        | undefined)
    : undefined;

  const resolvedEmail = toEmail || String(clientRow?.email || '').trim();
  const resolvedPhone = toPhone || String(clientRow?.phone || '').trim();

  if ((channel === 'email' || channel === 'both') && !isValidEmail(resolvedEmail)) {
    sendProblem(res, 422, 'Destinatário inválido', 'Informe um endereço de e-mail válido.');
    return;
  }
  if ((channel === 'whatsapp' || channel === 'both') && !resolvedPhone) {
    sendProblem(res, 422, 'Telefone obrigatório', 'Informe o WhatsApp do destinatário (com DDD).');
    return;
  }
  if (!rawSubject || !rawBody) {
    sendProblem(res, 422, 'Campos obrigatórios', 'Informe o assunto e a mensagem do comunicado.');
    return;
  }

  let validTemplateId: string | null = null;
  if (templateId) {
    const tpl = db
      .prepare(`SELECT id, category FROM email_templates WHERE id = ?`)
      .get(templateId) as { id: string; category: string } | undefined;
    if (tpl) {
      validTemplateId = tpl.id;
      if (!req.body?.category) category = normalizeEmailCategory(tpl.category);
    }
  }

  const officeCfg = loadOfficeConfig();
  const renderCtx = {
    clientName: clientRow ? clientRow.trade_name || clientRow.legal_name : undefined,
    legalName: clientRow?.legal_name,
    cnpj: clientRow?.document,
    taxRegime: clientRow?.tax_regime,
    competence,
    officeName: officeCfg.office_name,
  };
  const subject = renderEmailTemplate(rawSubject, renderCtx, { singleLine: true });
  const body = renderEmailTemplate(rawBody, renderCtx);

  let primaryId = '';
  let emailDelivered: Awaited<ReturnType<typeof deliverNativeEmail>> | null = null;
  let waDelivered: Awaited<ReturnType<typeof dispatchNativeWhatsApp>> | null = null;

  if (channel === 'email' || channel === 'both') {
    emailDelivered = await deliverNativeEmail({
      clientId,
      templateId: validTemplateId,
      category,
      toEmail: resolvedEmail,
      subject,
      body,
      signature: officeCfg.default_email_signature,
      sentBy: auth.name,
    });
    primaryId = emailDelivered.id;
  }

  if (channel === 'whatsapp' || channel === 'both') {
    waDelivered = await dispatchNativeWhatsApp({
      clientId,
      templateId: validTemplateId,
      category,
      toPhone: resolvedPhone,
      subject,
      body,
      sentBy: auth.name,
    });
    if (!primaryId) primaryId = waDelivered.id;
  }

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'outbox.email_dispatched',
    entityType: 'outbox_email',
    entityId: primaryId,
    after: {
      channel,
      to_email: resolvedEmail || null,
      to_phone: resolvedPhone || null,
      subject,
      category,
      template_id: validTemplateId,
      email_status: emailDelivered?.status || null,
      whatsapp_status: waDelivered?.status || null,
    },
  });

  const row = db
    .prepare(`${OUTBOX_SELECT_SQL} WHERE o.id = ?`)
    .get(primaryId) as Record<string, unknown>;

  res.status(201).json({
    ...mapOutboxRow(row),
    wa_me_url: waDelivered?.wa_me_url || null,
  });
}

nativeHubRouter.post(
  '/office/outbox/send',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleSendEmail,
);
nativeHubRouter.post(
  '/workspace/gmail/send',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleSendEmail,
);

async function handleBulkSendEmails(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const rawClientIds = Array.isArray(req.body?.client_ids) ? req.body.client_ids : [];
  const uniqueClientIds: string[] = Array.from(
    new Set(
      rawClientIds
        .map((id: unknown) => String(id || '').trim())
        .filter((id: string): id is string => id.length > 0),
    ),
  );

  if (uniqueClientIds.length === 0) {
    sendProblem(res, 422, 'Seleção vazia', 'Selecione ao menos um cliente para o disparo em lote.');
    return;
  }
  if (uniqueClientIds.length > 100) {
    sendProblem(
      res,
      422,
      'Limite excedido',
      'É possível disparar comunicados para no máximo 100 clientes por lote.',
    );
    return;
  }

  const rawSubject = sanitizeEmailSubject(String(req.body?.subject || ''));
  const rawBody = String(req.body?.body || '').trim();
  const templateId = req.body?.template_id ? String(req.body.template_id).trim() : null;
  const competence = req.body?.competence
    ? String(req.body.competence).trim().slice(0, 20)
    : getDefaultCompetenceLabel();
  let category = normalizeEmailCategory(req.body?.category);

  if (rawSubject.length < 3 || rawSubject.length > 200) {
    sendProblem(res, 422, 'Assunto inválido', 'Informe um assunto entre 3 e 200 caracteres.');
    return;
  }
  if (rawBody.length < 10 || rawBody.length > 6000) {
    sendProblem(res, 422, 'Mensagem inválida', 'Informe uma mensagem entre 10 e 6000 caracteres.');
    return;
  }

  let validTemplateId: string | null = null;
  if (templateId) {
    const tpl = db
      .prepare(`SELECT id, category FROM email_templates WHERE id = ?`)
      .get(templateId) as { id: string; category: string } | undefined;
    if (!tpl) {
      sendProblem(res, 404, 'Modelo não encontrado', 'O modelo selecionado não foi localizado.');
      return;
    }
    validTemplateId = tpl.id;
    if (!req.body?.category) category = normalizeEmailCategory(tpl.category);
  }

  const channelRaw = String(req.body?.channel || 'email').trim().toLowerCase();
  const channel: 'email' | 'whatsapp' | 'both' =
    channelRaw === 'whatsapp' ? 'whatsapp' : channelRaw === 'both' ? 'both' : 'email';

  const officeCfg = loadOfficeConfig();
  const sent: OutboxEmail[] = [];
  const skipped: BulkEmailSkippedItem[] = [];

  const selectClientStmt = db.prepare(
    `SELECT id, legal_name, trade_name, document, email, phone, tax_regime, status FROM clients WHERE id = ?`,
  );
  const selectOutboxStmt = db.prepare(`${OUTBOX_SELECT_SQL} WHERE o.id = ?`);

  for (const cid of uniqueClientIds) {
    const client = selectClientStmt.get(cid) as
      | {
          id: string;
          legal_name: string;
          trade_name: string;
          document: string;
          email: string;
          phone: string;
          tax_regime: string;
          status: string;
        }
      | undefined;

    if (!client) {
      skipped.push({ client_id: cid, reason: 'Cliente não encontrado' });
      continue;
    }
    const displayName = client.trade_name || client.legal_name;
    if (!canAccessClient(auth, cid)) {
      skipped.push({ client_id: cid, client_name: displayName, reason: 'Sem permissão de acesso' });
      continue;
    }
    if (client.status === 'inactive') {
      skipped.push({ client_id: cid, client_name: displayName, reason: 'Cliente inativo' });
      continue;
    }
    const targetEmail = String(client.email || '').trim();
    const targetPhone = String(client.phone || '').trim();
    const wantsEmail = channel === 'email' || channel === 'both';
    const wantsWa = channel === 'whatsapp' || channel === 'both';

    if (wantsEmail && !wantsWa && !isValidEmail(targetEmail)) {
      skipped.push({
        client_id: cid,
        client_name: displayName,
        email: targetEmail,
        reason: 'E-mail inválido ou ausente',
      });
      continue;
    }
    if (wantsWa && !wantsEmail && !targetPhone) {
      skipped.push({
        client_id: cid,
        client_name: displayName,
        reason: 'Telefone/WhatsApp ausente no cadastro do cliente',
      });
      continue;
    }
    if (wantsEmail && wantsWa && !isValidEmail(targetEmail) && !targetPhone) {
      skipped.push({
        client_id: cid,
        client_name: displayName,
        reason: 'E-mail e WhatsApp ausentes no cadastro',
      });
      continue;
    }

    const renderCtx = {
      clientName: displayName,
      legalName: client.legal_name,
      cnpj: client.document,
      taxRegime: client.tax_regime,
      competence,
      officeName: officeCfg.office_name,
    };

    const renderedSubject = renderEmailTemplate(rawSubject, renderCtx, { singleLine: true });
    const renderedBody = renderEmailTemplate(rawBody, renderCtx);

    if (wantsEmail && isValidEmail(targetEmail)) {
      const delivered = await deliverNativeEmail({
        clientId: cid,
        templateId: validTemplateId,
        category,
        toEmail: targetEmail,
        subject: renderedSubject,
        body: renderedBody,
        signature: officeCfg.default_email_signature,
        sentBy: auth.name,
      });
      const row = selectOutboxStmt.get(delivered.id) as Record<string, unknown> | undefined;
      if (row) sent.push(mapOutboxRow(row));
    }

    if (wantsWa && targetPhone) {
      const waDelivered = await dispatchNativeWhatsApp({
        clientId: cid,
        templateId: validTemplateId,
        category,
        toPhone: targetPhone,
        subject: renderedSubject,
        body: renderedBody,
        sentBy: auth.name,
      });
      const row = selectOutboxStmt.get(waDelivered.id) as Record<string, unknown> | undefined;
      if (row) sent.push(mapOutboxRow(row));
    }
  }

  if (sent.length > 0) {
    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'outbox.bulk_dispatched',
      entityType: 'outbox_email',
      entityId: sent[0].id,
      after: {
        sent_count: sent.length,
        skipped_count: skipped.length,
        category,
        template_id: validTemplateId,
        competence,
      },
    });
  }

  const result: BulkEmailSendResult = {
    sent_count: sent.length,
    skipped_count: skipped.length,
    sent,
    skipped,
  };
  res.status(201).json(result);
}

nativeHubRouter.post(
  '/office/outbox/bulk-send',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleBulkSendEmails,
);
nativeHubRouter.post(
  '/workspace/gmail/outbox/bulk-send',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleBulkSendEmails,
);

async function handleBulkResendEmails(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const scope = getAccessibleClientsScope(auth);
  const rawIds = Array.isArray(req.body?.email_ids) ? req.body.email_ids : [];
  const uniqueIds: string[] = Array.from(
    new Set(
      rawIds
        .map((id: unknown) => String(id || '').trim())
        .filter((id: string): id is string => id.length > 0),
    ),
  );

  if (uniqueIds.length === 0) {
    sendProblem(res, 422, 'Seleção vazia', 'Selecione ao menos um e-mail para reenviar em lote.');
    return;
  }
  if (uniqueIds.length > 100) {
    sendProblem(res, 422, 'Limite excedido', 'É possível reenviar no máximo 100 e-mails por lote.');
    return;
  }

  const resent: OutboxEmail[] = [];
  const skipped: { id: string; reason: string }[] = [];
  const checkStmt = db.prepare(`SELECT client_id, sent_by FROM outbox_emails WHERE id = ?`);
  const selectOutboxStmt = db.prepare(`${OUTBOX_SELECT_SQL} WHERE o.id = ?`);

  for (const id of uniqueIds) {
    const existing = checkStmt.get(id) as
      | { client_id: string | null; sent_by: string }
      | undefined;
    if (!existing) {
      skipped.push({ id, reason: 'Registro não encontrado' });
      continue;
    }
    if (!canEmployeeAccessOutboxRow(auth, existing, scope)) {
      skipped.push({ id, reason: 'Sem permissão de acesso' });
      continue;
    }
    const updated = await resendOutboxEmail(id, auth.name);
    if (!updated) {
      skipped.push({ id, reason: 'Falha ao reprocessar' });
      continue;
    }
    const row = selectOutboxStmt.get(id) as Record<string, unknown> | undefined;
    if (row) resent.push(mapOutboxRow(row));
  }

  if (resent.length > 0) {
    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'outbox.bulk_resent',
      entityType: 'outbox_email',
      entityId: resent[0].id,
      after: { resent_count: resent.length, skipped_count: skipped.length },
    });
  }

  const result: BulkEmailResendResult = {
    resent_count: resent.length,
    skipped_count: skipped.length,
    resent,
    skipped,
  };
  res.json(result);
}

nativeHubRouter.post(
  '/office/outbox/bulk-resend',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleBulkResendEmails,
);
nativeHubRouter.post(
  '/workspace/gmail/outbox/bulk-resend',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleBulkResendEmails,
);

nativeHubRouter.post(
  '/office/outbox/:id/resend',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  async (req: AuthedRequest, res) => {
    const auth = req.auth!;
    const outboxId = req.params.id;
    const existing = db
      .prepare(`SELECT client_id, sent_by FROM outbox_emails WHERE id = ?`)
      .get(outboxId) as { client_id: string | null; sent_by: string } | undefined;
    if (!existing) {
      sendProblem(res, 404, 'E-mail não encontrado', 'Registro não localizado na Caixa de Saída.');
      return;
    }
    const scope = getAccessibleClientsScope(auth);
    if (!canEmployeeAccessOutboxRow(auth, existing, scope)) {
      sendProblem(res, 403, 'Acesso negado', 'Sem permissão para reenviar este e-mail.');
      return;
    }
    const result = await resendOutboxEmail(outboxId, auth.name);
    if (!result) {
      sendProblem(res, 404, 'E-mail não encontrado', 'Registro não localizado na Caixa de Saída.');
      return;
    }

    const row = db
      .prepare(`${OUTBOX_SELECT_SQL} WHERE o.id = ?`)
      .get(outboxId) as Record<string, unknown>;

    res.json(mapOutboxRow(row));
  },
);

/* ---- NATIVE FORMS BUILDER & SUBMISSIONS ---- */

function handleListForms(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const unrestricted = hasUnrestrictedAccess(auth);
  const scope = getAccessibleClientsScope(auth);
  const rows = db
    .prepare(`SELECT * FROM native_forms ORDER BY updated_at DESC`)
    .all() as Record<string, unknown>[];

  const scopedRows = unrestricted ? rows : rows.filter((r) => canEmployeeAccessForm(auth, r));
  const data = scopedRows.map((r) => {
    const mapped = mapNativeFormRow(r);
    if (!unrestricted) {
      const subRows = db
        .prepare(
          `SELECT client_id, submitted_by_user_id, request_id, triage_status
           FROM form_submissions WHERE form_id = ?`,
        )
        .all(mapped.id) as Record<string, unknown>[];
      const accessibleSubs = subRows.filter((s) =>
        canEmployeeAccessSubmission(auth, s, scope),
      );
      mapped.submissions_count = accessibleSubs.length;
      mapped.pending_submissions_count = accessibleSubs.filter((s) => {
        if (s.request_id) return false;
        const st = String(s.triage_status || 'NEW').toUpperCase();
        return st === 'NEW' || st === 'IN_REVIEW';
      }).length;
    }
    return mapped;
  });

  res.json({ data });
}

nativeHubRouter.get('/forms', requireAuth, handleListForms);
nativeHubRouter.get('/workspace/forms', requireAuth, handleListForms);

function handleCreateForm(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const title = String(req.body?.title || '').trim();
  const description = String(req.body?.description || '').trim();
  if (!title) {
    sendProblem(res, 422, 'Título obrigatório', 'Informe o título do formulário nativo.');
    return;
  }

  const rawQuestions = Array.isArray(req.body?.questions) ? req.body.questions : [];
  const questions: NativeFormQuestion[] =
    rawQuestions.length > 0
      ? rawQuestions.map((q: any, idx: number) => ({
          id: q.id ? String(q.id) : `q-${idx + 1}`,
          title: String(q.title || q.label || `Pergunta ${idx + 1}`).trim(),
          description: q.description ? String(q.description).trim() : '',
          type: q.type || 'SHORT_TEXT',
          required: Boolean(q.required),
          options: Array.isArray(q.options) ? q.options.map((o: any) => String(o)) : [],
        }))
      : [
          {
            id: 'q-1',
            title: 'Competência ou período de referência',
            type: 'SHORT_TEXT',
            required: true,
            options: [],
          },
        ];

  let slug = slugifyFormTitle(req.body?.slug ? String(req.body.slug) : title);
  const existingSlug = db.prepare(`SELECT id FROM native_forms WHERE slug = ?`).get(slug);
  if (existingSlug) {
    slug = `${slug}-${Math.floor(100 + Math.random() * 900)}`;
  }

  const id = newId();
  const iso = new Date().toISOString();

  db.prepare(
    `INSERT INTO native_forms (id, slug, title, description, questions_json, active, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
  ).run(id, slug, title, description, JSON.stringify(questions), auth.name, iso, iso);

  if (req.body?.linked_request_type_id) {
    const rtId = String(req.body.linked_request_type_id);
    db.prepare(`UPDATE request_types SET native_form_id = ?, updated_at = ? WHERE id = ?`).run(
      id,
      iso,
      rtId,
    );
  }

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'native_form.created',
    entityType: 'native_form',
    entityId: id,
    after: { title, slug, questions_count: questions.length },
  });

  const row = db.prepare(`SELECT * FROM native_forms WHERE id = ?`).get(id) as Record<
    string,
    unknown
  >;
  res.status(201).json(mapNativeFormRow(row));
}

nativeHubRouter.post(
  '/forms',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleCreateForm,
);
nativeHubRouter.post(
  '/workspace/forms',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleCreateForm,
);

function handleUpdateForm(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const formId = req.params.id;
  const current = db.prepare(`SELECT * FROM native_forms WHERE id = ?`).get(formId) as
    | Record<string, unknown>
    | undefined;

  if (!current) {
    sendProblem(res, 404, 'Não encontrado', 'Formulário nativo não localizado.');
    return;
  }

  const title = req.body?.title ? String(req.body.title).trim() : String(current.title);
  const description =
    req.body?.description !== undefined
      ? String(req.body.description).trim()
      : String(current.description || '');
  const active =
    req.body?.active !== undefined ? (req.body.active ? 1 : 0) : Number(current.active);

  let questionsJson = String(current.questions_json || '[]');
  if (Array.isArray(req.body?.questions)) {
    const normalized: NativeFormQuestion[] = req.body.questions.map((q: any, idx: number) => ({
      id: q.id ? String(q.id) : `q-${idx + 1}`,
      title: String(q.title || q.label || `Pergunta ${idx + 1}`).trim(),
      description: q.description ? String(q.description).trim() : '',
      type: q.type || 'SHORT_TEXT',
      required: Boolean(q.required),
      options: Array.isArray(q.options) ? q.options.map((o: any) => String(o)) : [],
    }));
    questionsJson = JSON.stringify(normalized);
  }

  const iso = new Date().toISOString();
  db.prepare(
    `UPDATE native_forms
     SET title = ?, description = ?, questions_json = ?, active = ?, updated_at = ?
     WHERE id = ?`,
  ).run(title, description, questionsJson, active, iso, formId);

  if (req.body?.linked_request_type_id !== undefined) {
    db.prepare(`UPDATE request_types SET native_form_id = NULL WHERE native_form_id = ?`).run(
      formId,
    );
    if (req.body.linked_request_type_id) {
      db.prepare(`UPDATE request_types SET native_form_id = ?, updated_at = ? WHERE id = ?`).run(
        formId,
        iso,
        String(req.body.linked_request_type_id),
      );
    }
  }

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'native_form.updated',
    entityType: 'native_form',
    entityId: formId,
    after: { title, active: Boolean(active) },
  });

  const row = db.prepare(`SELECT * FROM native_forms WHERE id = ?`).get(formId) as Record<
    string,
    unknown
  >;
  res.json(mapNativeFormRow(row));
}

nativeHubRouter.put(
  '/forms/:id',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleUpdateForm,
);
nativeHubRouter.put(
  '/workspace/forms/:id',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleUpdateForm,
);

function handleDuplicateForm(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const formId = req.params.id;
  const current = db.prepare(`SELECT * FROM native_forms WHERE id = ?`).get(formId) as
    | Record<string, unknown>
    | undefined;

  if (!current) {
    sendProblem(res, 404, 'Não encontrado', 'Formulário nativo não localizado.');
    return;
  }

  const newTitle = `${current.title} (Cópia)`;
  const slug = `${slugifyFormTitle(newTitle)}-${Math.floor(100 + Math.random() * 900)}`;
  const id = newId();
  const iso = new Date().toISOString();

  db.prepare(
    `INSERT INTO native_forms (id, slug, title, description, questions_json, active, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
  ).run(
    id,
    slug,
    newTitle,
    String(current.description || ''),
    String(current.questions_json || '[]'),
    auth.name,
    iso,
    iso,
  );

  const row = db.prepare(`SELECT * FROM native_forms WHERE id = ?`).get(id) as Record<
    string,
    unknown
  >;
  res.status(201).json(mapNativeFormRow(row));
}

nativeHubRouter.post(
  '/forms/:id/duplicate',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleDuplicateForm,
);
nativeHubRouter.post(
  '/workspace/forms/:id/duplicate',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleDuplicateForm,
);

function handleDeleteForm(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const formId = req.params.id;
  const current = db.prepare(`SELECT * FROM native_forms WHERE id = ?`).get(formId) as
    | Record<string, unknown>
    | undefined;

  if (!current) {
    sendProblem(res, 404, 'Não encontrado', 'Formulário nativo não localizado.');
    return;
  }

  const tx = db.transaction(() => {
    db.prepare(`UPDATE request_types SET native_form_id = NULL WHERE native_form_id = ?`).run(
      formId,
    );
    db.prepare(`DELETE FROM native_forms WHERE id = ?`).run(formId);
  });
  tx();

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'native_form.deleted',
    entityType: 'native_form',
    entityId: formId,
    before: { title: current.title },
  });

  res.status(204).end();
}

nativeHubRouter.delete(
  '/forms/:id',
  requireAuth,
  requireRoles('admin', 'manager'),
  handleDeleteForm,
);
nativeHubRouter.delete(
  '/workspace/forms/:id',
  requireAuth,
  requireRoles('admin', 'manager'),
  handleDeleteForm,
);

const SUBMISSION_SELECT_SQL = `
  SELECT fs.*,
         nf.title as form_title,
         nf.slug as form_slug,
         (SELECT rt.id FROM request_types rt WHERE rt.native_form_id = fs.form_id LIMIT 1) as linked_request_type_id,
         COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
         req.protocol as request_protocol
  FROM form_submissions fs
  JOIN native_forms nf ON nf.id = fs.form_id
  LEFT JOIN clients c ON c.id = fs.client_id
  LEFT JOIN requests req ON req.id = fs.request_id
`;

const ALLOWED_TRIAGE_STATUSES = new Set<FormSubmissionTriageStatus>([
  'NEW',
  'IN_REVIEW',
  'CONVERTED',
  'ARCHIVED',
]);

const ALLOWED_BULK_TRIAGE_STATUSES = new Set<Exclude<FormSubmissionTriageStatus, 'CONVERTED'>>([
  'NEW',
  'IN_REVIEW',
  'ARCHIVED',
]);

function mapFormSubmissionRow(r: Record<string, unknown>): FormSubmission {
  let answers = [];
  try {
    answers = JSON.parse(String(r.answers_json || '[]'));
  } catch {
    answers = [];
  }
  const respName = String(r.respondent_name || 'Anônimo');
  const respEmail = r.respondent_email ? String(r.respondent_email) : null;
  const submittedAt = String(r.submitted_at);
  const requestId = r.request_id ? String(r.request_id) : null;
  const rawStatus = String(r.triage_status || 'NEW').toUpperCase();
  const triageStatus: FormSubmissionTriageStatus = requestId
    ? 'CONVERTED'
    : ALLOWED_TRIAGE_STATUSES.has(rawStatus as FormSubmissionTriageStatus)
      ? (rawStatus as FormSubmissionTriageStatus)
      : 'NEW';

  return {
    id: String(r.id),
    form_id: String(r.form_id),
    form_title: r.form_title ? String(r.form_title) : undefined,
    form_slug: r.form_slug ? String(r.form_slug) : undefined,
    linked_request_type_id: r.linked_request_type_id ? String(r.linked_request_type_id) : null,
    request_id: requestId,
    request_protocol: r.request_protocol ? String(r.request_protocol) : null,
    client_id: r.client_id ? String(r.client_id) : null,
    client_name: r.client_name ? String(r.client_name) : null,
    respondent_name: respName,
    respondent_email: respEmail,
    submitted_by_name: respName,
    submitted_by_email: respEmail,
    answers,
    triage_status: triageStatus,
    triage_note: r.triage_note ? String(r.triage_note) : null,
    triaged_by: r.triaged_by ? String(r.triaged_by) : null,
    triaged_by_name: r.triaged_by_name ? String(r.triaged_by_name) : null,
    triaged_at: r.triaged_at ? String(r.triaged_at) : null,
    submitted_at: submittedAt,
    created_at: submittedAt,
  };
}

function loadSubmissionById(submissionId: string): FormSubmission | null {
  const row = db
    .prepare(`${SUBMISSION_SELECT_SQL} WHERE fs.id = ?`)
    .get(submissionId) as Record<string, unknown> | undefined;
  return row ? mapFormSubmissionRow(row) : null;
}

function handleGetFormSubmissions(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const scope = getAccessibleClientsScope(auth);
  const formId = req.params.id;
  const rows = (
    db
      .prepare(`${SUBMISSION_SELECT_SQL} WHERE fs.form_id = ? ORDER BY fs.submitted_at DESC`)
      .all(formId) as Record<string, unknown>[]
  ).filter((r) => canEmployeeAccessSubmission(auth, r, scope));

  res.json({ data: rows.map(mapFormSubmissionRow) });
}

nativeHubRouter.get('/forms/:id/submissions', requireAuth, handleGetFormSubmissions);
nativeHubRouter.get('/workspace/forms/:id/submissions', requireAuth, handleGetFormSubmissions);

function handleListAllFormSubmissions(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const scope = getAccessibleClientsScope(auth);
  const formIdFilter = req.query.form_id ? String(req.query.form_id).trim() : '';
  const statusFilter = req.query.triage_status
    ? String(req.query.triage_status).trim().toUpperCase()
    : '';
  const clientIdFilter = req.query.client_id ? String(req.query.client_id).trim() : '';

  const clauses: string[] = [];
  const params: unknown[] = [];

  if (formIdFilter && formIdFilter !== 'ALL') {
    clauses.push('fs.form_id = ?');
    params.push(formIdFilter);
  }
  if (clientIdFilter === 'UNLINKED') {
    clauses.push('fs.client_id IS NULL');
  } else if (clientIdFilter && clientIdFilter !== 'ALL') {
    clauses.push('fs.client_id = ?');
    params.push(clientIdFilter);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = (
    db
      .prepare(`${SUBMISSION_SELECT_SQL} ${whereSql} ORDER BY fs.submitted_at DESC`)
      .all(...params) as Record<string, unknown>[]
  ).filter((r) => canEmployeeAccessSubmission(auth, r, scope));

  let mapped = rows.map(mapFormSubmissionRow);
  if (statusFilter && statusFilter !== 'ALL') {
    mapped = mapped.filter((s) => s.triage_status === statusFilter);
  }

  res.json({ data: mapped });
}

nativeHubRouter.get(
  '/form-submissions',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleListAllFormSubmissions,
);
nativeHubRouter.get(
  '/workspace/form-submissions',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleListAllFormSubmissions,
);

function handleTriageSubmission(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const scope = getAccessibleClientsScope(auth);
  const submissionId = req.params.id;

  const existing = db
    .prepare(`SELECT * FROM form_submissions WHERE id = ?`)
    .get(submissionId) as Record<string, unknown> | undefined;

  if (!existing) {
    sendProblem(res, 404, 'Resposta não encontrada', 'Submissão de formulário não localizada.');
    return;
  }

  if (!canEmployeeAccessSubmission(auth, existing, scope)) {
    sendProblem(res, 403, 'Acesso negado', 'Sem permissão para revisar esta resposta.');
    return;
  }

  const rawStatus = String(req.body?.triage_status || '').trim().toUpperCase();
  if (!ALLOWED_TRIAGE_STATUSES.has(rawStatus as FormSubmissionTriageStatus)) {
    sendProblem(
      res,
      422,
      'Status inválido',
      'Informe um status de triagem válido (NEW, IN_REVIEW, CONVERTED ou ARCHIVED).',
    );
    return;
  }

  const existingRequestId = existing.request_id ? String(existing.request_id) : null;
  if (rawStatus === 'CONVERTED' && !existingRequestId) {
    sendProblem(
      res,
      422,
      'Conversão obrigatória',
      'Para marcar como convertida, utilize a ação de conversão em solicitação.',
    );
    return;
  }
  if (existingRequestId && rawStatus !== 'CONVERTED') {
    sendProblem(
      res,
      409,
      'Resposta já convertida',
      'Respostas já vinculadas a uma solicitação permanecem com status Convertida.',
    );
    return;
  }

  const rawNote =
    req.body?.triage_note !== undefined
      ? String(req.body.triage_note ?? '').trim()
      : existing.triage_note
        ? String(existing.triage_note)
        : '';
  if (rawNote.length > 1000) {
    sendProblem(res, 422, 'Observação longa demais', 'A nota de triagem deve ter no máximo 1000 caracteres.');
    return;
  }
  const normalizedNote = rawNote.length > 0 ? rawNote : null;

  let nextClientId: string | null = existing.client_id ? String(existing.client_id) : null;
  if (req.body?.client_id !== undefined) {
    const requestedClientId = req.body.client_id ? String(req.body.client_id).trim() : null;
    if (requestedClientId) {
      const clientExists = db
        .prepare(`SELECT id FROM clients WHERE id = ?`)
        .get(requestedClientId);
      if (!clientExists) {
        sendProblem(res, 404, 'Cliente não encontrado', 'O cliente informado não existe.');
        return;
      }
      if (!canAccessClient(auth, requestedClientId)) {
        sendProblem(res, 403, 'Acesso negado', 'Sem permissão para vincular esta resposta ao cliente selecionado.');
        return;
      }
      nextClientId = requestedClientId;
    } else {
      nextClientId = null;
    }
  }

  const iso = new Date().toISOString();
  db.prepare(
    `UPDATE form_submissions
     SET triage_status = ?,
         triage_note = ?,
         client_id = ?,
         triaged_by = ?,
         triaged_by_name = ?,
         triaged_at = ?
     WHERE id = ?`,
  ).run(rawStatus, normalizedNote, nextClientId, auth.user_id, auth.name, iso, submissionId);

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'form_submission.triaged',
    entityType: 'form_submission',
    entityId: submissionId,
    before: {
      triage_status: existing.triage_status || 'NEW',
      client_id: existing.client_id || null,
    },
    after: {
      triage_status: rawStatus,
      client_id: nextClientId,
      has_note: Boolean(normalizedNote),
    },
  });

  const updated = loadSubmissionById(submissionId);
  res.json(updated);
}

nativeHubRouter.patch(
  '/form-submissions/:id/triage',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleTriageSubmission,
);
nativeHubRouter.patch(
  '/workspace/form-submissions/:id/triage',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleTriageSubmission,
);

function handleBulkTriageSubmissions(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const scope = getAccessibleClientsScope(auth);

  const rawIds = Array.isArray(req.body?.submission_ids) ? req.body.submission_ids : [];
  const uniqueIds: string[] = Array.from(
    new Set(
      rawIds
        .map((id: unknown) => String(id || '').trim())
        .filter((id: string): id is string => id.length > 0),
    ),
  );
  if (uniqueIds.length === 0) {
    sendProblem(res, 422, 'Seleção vazia', 'Selecione ao menos uma resposta para atualizar em lote.');
    return;
  }
  if (uniqueIds.length > 100) {
    sendProblem(res, 422, 'Limite excedido', 'É possível atualizar no máximo 100 respostas por operação em lote.');
    return;
  }

  const rawStatus = String(req.body?.triage_status || '').trim().toUpperCase();
  if (!ALLOWED_BULK_TRIAGE_STATUSES.has(rawStatus as Exclude<FormSubmissionTriageStatus, 'CONVERTED'>)) {
    sendProblem(
      res,
      422,
      'Status inválido',
      'Status permitidos em lote: NEW, IN_REVIEW ou ARCHIVED.',
    );
    return;
  }
  const targetStatus = rawStatus as Exclude<FormSubmissionTriageStatus, 'CONVERTED'>;

  const rawNote =
    req.body?.triage_note !== undefined ? String(req.body.triage_note ?? '').trim() : undefined;
  if (rawNote !== undefined && rawNote.length > 1000) {
    sendProblem(res, 422, 'Observação longa demais', 'A nota de triagem deve ter no máximo 1000 caracteres.');
    return;
  }

  const iso = new Date().toISOString();
  const updatedIds: string[] = [];
  const skipped: BulkFormSubmissionsSkippedItem[] = [];

  const selectStmt = db.prepare(`SELECT * FROM form_submissions WHERE id = ?`);
  const updateStmt = db.prepare(
    `UPDATE form_submissions
     SET triage_status = ?,
         triage_note = COALESCE(?, triage_note),
         triaged_by = ?,
         triaged_by_name = ?,
         triaged_at = ?
     WHERE id = ?`,
  );

  const tx = db.transaction(() => {
    for (const id of uniqueIds) {
      const existing = selectStmt.get(id) as Record<string, unknown> | undefined;
      if (!existing) {
        skipped.push({ id, reason: 'Resposta não encontrada' });
        continue;
      }
      const respondentName = String(existing.respondent_name || 'Anônimo');
      if (!canEmployeeAccessSubmission(auth, existing, scope)) {
        skipped.push({ id, respondent_name: respondentName, reason: 'Sem permissão de acesso' });
        continue;
      }
      if (existing.request_id) {
        skipped.push({
          id,
          respondent_name: respondentName,
          reason: 'Já convertida em solicitação',
        });
        continue;
      }
      const currentStatus = String(existing.triage_status || 'NEW').toUpperCase();
      if (currentStatus === targetStatus && rawNote === undefined) {
        skipped.push({
          id,
          respondent_name: respondentName,
          reason: 'Já está no status solicitado',
        });
        continue;
      }

      updateStmt.run(
        targetStatus,
        rawNote !== undefined ? rawNote || null : null,
        auth.user_id,
        auth.name,
        iso,
        id,
      );
      updatedIds.push(id);
    }
  });
  tx();

  if (updatedIds.length > 0) {
    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'form_submission.bulk_triaged',
      entityType: 'form_submission',
      entityId: updatedIds[0],
      after: {
        triage_status: targetStatus,
        updated_count: updatedIds.length,
        skipped_count: skipped.length,
      },
    });
  }

  const updated = updatedIds
    .map((id) => loadSubmissionById(id))
    .filter((s): s is FormSubmission => Boolean(s));

  const result: BulkFormSubmissionsTriageResult = {
    triage_status: targetStatus,
    updated_count: updated.length,
    skipped_count: skipped.length,
    updated,
    skipped,
  };
  res.json(result);
}

nativeHubRouter.post(
  '/form-submissions/bulk-triage',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleBulkTriageSubmissions,
);
nativeHubRouter.post(
  '/workspace/form-submissions/bulk-triage',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleBulkTriageSubmissions,
);

function handleConvertSubmissionToRequest(req: AuthedRequest, res: any) {
  const auth = req.auth!;
  const scope = getAccessibleClientsScope(auth);
  const submissionId = req.params.id;

  const existing = db
    .prepare(
      `SELECT fs.*, nf.title as form_title, nf.slug as form_slug, nf.description as form_description,
              nf.questions_json as form_questions_json
       FROM form_submissions fs
       JOIN native_forms nf ON nf.id = fs.form_id
       WHERE fs.id = ?`,
    )
    .get(submissionId) as Record<string, unknown> | undefined;

  if (!existing) {
    sendProblem(res, 404, 'Resposta não encontrada', 'Submissão de formulário não localizada.');
    return;
  }

  if (!canEmployeeAccessSubmission(auth, existing, scope)) {
    sendProblem(res, 403, 'Acesso negado', 'Sem permissão para converter esta resposta.');
    return;
  }

  if (existing.request_id) {
    sendProblem(
      res,
      409,
      'Resposta já convertida',
      'Esta submissão já possui uma solicitação vinculada.',
    );
    return;
  }

  const clientId = String(req.body?.client_id || existing.client_id || '').trim();
  const requestTypeId = String(req.body?.request_type_id || '').trim();
  const rawPriority = String(req.body?.priority || 'NORMAL').trim().toUpperCase();
  const priority: RequestPriority =
    rawPriority === 'HIGH' || rawPriority === 'LOW' ? rawPriority : 'NORMAL';
  const rawNote =
    req.body?.triage_note !== undefined
      ? String(req.body.triage_note ?? '').trim()
      : existing.triage_note
        ? String(existing.triage_note)
        : '';

  if (!clientId) {
    sendProblem(res, 422, 'Cliente obrigatório', 'Selecione o cliente para abrir a solicitação.');
    return;
  }
  if (!requestTypeId) {
    sendProblem(res, 422, 'Tipo de serviço obrigatório', 'Selecione o tipo de serviço da solicitação.');
    return;
  }
  if (rawNote.length > 1000) {
    sendProblem(res, 422, 'Observação longa demais', 'A nota de triagem deve ter no máximo 1000 caracteres.');
    return;
  }

  const clientRow = db
    .prepare(`SELECT id, legal_name, trade_name FROM clients WHERE id = ?`)
    .get(clientId) as { id: string; legal_name: string; trade_name: string } | undefined;
  if (!clientRow) {
    sendProblem(res, 404, 'Cliente não encontrado', 'O cliente selecionado não foi localizado.');
    return;
  }
  if (!canAccessClient(auth, clientId)) {
    sendProblem(res, 403, 'Acesso negado', 'Sem permissão para abrir solicitações para este cliente.');
    return;
  }

  const reqType = db
    .prepare(`SELECT * FROM request_types WHERE id = ? AND active = 1`)
    .get(requestTypeId) as Record<string, unknown> | undefined;
  if (!reqType) {
    sendProblem(res, 404, 'Tipo de serviço indisponível', 'O tipo de solicitação informado não existe ou está inativo.');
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

  const fieldRows = db
    .prepare(`SELECT * FROM request_type_fields WHERE request_type_id = ? ORDER BY position ASC`)
    .all(requestTypeId) as Record<string, unknown>[];
  const fields = fieldRows.map((f) => ({
    id: String(f.id),
    key: String(f.key),
    label: String(f.label),
    field_type: String(f.field_type),
    options: (() => {
      try {
        return JSON.parse(String(f.options_json || '[]'));
      } catch {
        return [];
      }
    })(),
    required: Boolean(f.required),
    position: Number(f.position || 0),
  }));

  let parsedAnswers: { question_id: string; question_title: string; answer: string }[] = [];
  try {
    parsedAnswers = JSON.parse(String(existing.answers_json || '[]'));
  } catch {
    parsedAnswers = [];
  }

  let parsedFormQuestions: NativeFormQuestion[] = [];
  try {
    parsedFormQuestions = JSON.parse(String(existing.form_questions_json || '[]'));
  } catch {
    parsedFormQuestions = [];
  }

  const formData: Record<string, unknown> = {
    origem_formulario: String(existing.form_title || 'Formulário de Coleta'),
    respondente: String(existing.respondent_name || 'Anônimo'),
  };
  if (existing.respondent_email) {
    formData.email_respondente = String(existing.respondent_email);
  }
  for (const ans of parsedAnswers) {
    const key = String(ans.question_title || ans.question_id).trim();
    if (key) formData[key] = ans.answer;
  }
  if (rawNote) {
    formData.observacoes_triagem = rawNote;
  }

  const now = new Date();
  const iso = now.toISOString();
  const slaDays = Number(reqType.sla_days || 3);
  const dueAt = addBusinessDays(now, slaDays).toISOString();
  const requestId = newId();

  const snapshot = {
    name: String(reqType.name),
    sla_days: slaDays,
    fields,
    native_form: {
      id: String(existing.form_id),
      slug: String(existing.form_slug || ''),
      title: String(existing.form_title || ''),
      description: String(existing.form_description || ''),
      share_path: `/f/${String(existing.form_slug || '')}`,
      questions: parsedFormQuestions,
    },
  };

  let protocol = '';
  const tx = db.transaction(() => {
    // Re-check inside transaction to guarantee no concurrent double-conversion
    const currentCheck = db
      .prepare(`SELECT request_id FROM form_submissions WHERE id = ?`)
      .get(submissionId) as { request_id: string | null } | undefined;
    if (currentCheck?.request_id) {
      throw new Error('ALREADY_CONVERTED');
    }

    protocol = nextProtocol();
    const normalizedNote = rawNote.length > 0 ? rawNote : `Convertido para solicitação #${protocol}`;

    db.prepare(
      `INSERT INTO requests (
        id, protocol, client_id, request_type_id, department_id, assignee_id,
        status, priority, due_at, data_json, type_snapshot_json,
        created_by, created_at, closed_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?, ?, ?, NULL)`,
    ).run(
      requestId,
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
    ).run(
      newId(),
      requestId,
      auth.user_id,
      auth.name,
      JSON.stringify({
        protocol,
        priority,
        source: 'form_submission',
        submission_id: submissionId,
        form_title: existing.form_title,
      }),
      iso,
    );

    if (routed.assignee_id) {
      const emp = db
        .prepare(`SELECT user_id, name FROM employees WHERE id = ?`)
        .get(routed.assignee_id) as { user_id: string; name: string } | undefined;
      if (emp) {
        db.prepare(
          `INSERT INTO request_events (id, request_id, type, actor_user_id, actor_name, payload_json, created_at)
           VALUES (?, ?, 'assigned', ?, ?, ?, ?)`,
        ).run(
          newId(),
          requestId,
          auth.user_id,
          'Sistema (Roteamento)',
          JSON.stringify({ assignee: emp.name, reason: routed.reason }),
          iso,
        );

        createNotification({
          userId: emp.user_id,
          type: 'request_assigned',
          title: `Nova solicitação #${protocol} (via Formulário)`,
          body: `${clientRow.trade_name || clientRow.legal_name} — ${String(reqType.name)} originada do formulário "${String(existing.form_title)}".`,
          entityType: 'request',
          entityId: requestId,
        });
      }
    }

    // Notify client users of the opened request
    const clientUsers = db
      .prepare(`SELECT user_id as id FROM client_users WHERE client_id = ?`)
      .all(clientId) as { id: string }[];
    for (const cu of clientUsers) {
      createNotification({
        userId: cu.id,
        type: 'request_created',
        title: `Solicitação #${protocol} aberta a partir do seu formulário`,
        body: `Sua resposta em "${String(existing.form_title)}" foi triada e convertida em atendimento (${String(reqType.name)}).`,
        entityType: 'request',
        entityId: requestId,
      });
    }

    db.prepare(
      `UPDATE form_submissions
       SET request_id = ?,
           client_id = ?,
           triage_status = 'CONVERTED',
           triage_note = ?,
           triaged_by = ?,
           triaged_by_name = ?,
           triaged_at = ?
       WHERE id = ?`,
    ).run(
      requestId,
      clientId,
      normalizedNote,
      auth.user_id,
      auth.name,
      iso,
      submissionId,
    );

    writeAuditLog({
      actorUserId: auth.user_id,
      actorName: auth.name,
      action: 'form_submission.converted_to_request',
      entityType: 'form_submission',
      entityId: submissionId,
      after: {
        request_id: requestId,
        protocol,
        client_id: clientId,
        request_type_id: requestTypeId,
        priority,
      },
    });
  });

  try {
    tx.immediate();
  } catch (err) {
    if (err instanceof Error && err.message === 'ALREADY_CONVERTED') {
      sendProblem(res, 409, 'Resposta já convertida', 'Esta submissão já possui uma solicitação vinculada.');
      return;
    }
    throw err;
  }

  const updatedSubmission = loadSubmissionById(submissionId);
  res.status(201).json({
    submission: updatedSubmission,
    request: {
      id: requestId,
      protocol,
      client_id: clientId,
      request_type_id: requestTypeId,
      department_id: departmentId,
      assignee_id: routed.assignee_id,
      status: 'OPEN',
      priority,
      due_at: dueAt,
    },
  });
}

nativeHubRouter.post(
  '/form-submissions/:id/convert-to-request',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleConvertSubmissionToRequest,
);
nativeHubRouter.post(
  '/workspace/form-submissions/:id/convert-to-request',
  requireAuth,
  requireRoles('admin', 'manager', 'employee'),
  handleConvertSubmissionToRequest,
);

/* ---- PUBLIC NATIVE FORM RUNNER (NO AUTH REQUIRED) ---- */

nativeHubRouter.get('/public/forms/:slug', (req, res) => {
  const row = db
    .prepare(`SELECT * FROM native_forms WHERE slug = ? AND active = 1`)
    .get(req.params.slug) as Record<string, unknown> | undefined;

  if (!row) {
    sendProblem(res, 404, 'Formulário indisponível', 'Este formulário nativo não existe ou foi desativado.');
    return;
  }

  let questions: NativeFormQuestion[] = [];
  try {
    questions = JSON.parse(String(row.questions_json || '[]'));
  } catch {
    questions = [];
  }

  res.json({
    id: String(row.id),
    slug: String(row.slug),
    title: String(row.title),
    description: String(row.description || ''),
    questions,
  });
});

nativeHubRouter.post('/public/forms/:slug/submit', (req, res) => {
  const row = db
    .prepare(`SELECT * FROM native_forms WHERE slug = ? AND active = 1`)
    .get(req.params.slug) as Record<string, unknown> | undefined;

  if (!row) {
    sendProblem(res, 404, 'Formulário indisponível', 'Este formulário nativo não existe ou foi desativado.');
    return;
  }

  let questions: NativeFormQuestion[] = [];
  try {
    questions = JSON.parse(String(row.questions_json || '[]'));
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
  const respondentName = req.body?.respondent_name
    ? String(req.body.respondent_name).trim().slice(0, 120) || 'Respondente Externo'
    : 'Respondente Externo';
  const respondentEmail = req.body?.respondent_email
    ? String(req.body.respondent_email).trim().slice(0, 160) || null
    : null;

  db.prepare(
    `INSERT INTO form_submissions (
      id, form_id, request_id, client_id, respondent_name, respondent_email,
      answers_json, triage_status, submitted_by_user_id, submitted_at
    ) VALUES (?, ?, NULL, NULL, ?, ?, ?, 'NEW', NULL, ?)`,
  ).run(
    subId,
    row.id,
    respondentName,
    respondentEmail,
    JSON.stringify(validation.normalized),
    iso,
  );

  writeAuditLog({
    actorUserId: 'public_form',
    actorName: respondentName,
    action: 'native_form.public_submitted',
    entityType: 'native_form',
    entityId: String(row.id),
    after: { submission_id: subId, answers_count: validation.normalized.length },
  });

  res.status(201).json({
    id: subId,
    form_id: String(row.id),
    request_id: null,
    client_id: null,
    respondent_name: respondentName,
    respondent_email: respondentEmail,
    triage_status: 'NEW',
    answers: validation.normalized,
    submitted_at: iso,
  });
});

/* ---- DEMO DATABASE RESET ---- */

function handleDemoReset(req: AuthedRequest, res: any) {
  if (process.env.NODE_ENV === 'production') {
    sendProblem(
      res,
      403,
      'Operação bloqueada em produção',
      'O reset de dados de demonstração não é permitido em ambiente de produção.',
    );
    return;
  }
  const auth = req.auth!;
  resetAndReseedDatabase({ user_id: auth.user_id, name: auth.name });
  res.json({ ok: true, restored: true, restored_at: new Date().toISOString() });
}

nativeHubRouter.post('/office/demo/reset', requireAuth, requireRoles('admin'), handleDemoReset);
nativeHubRouter.post('/workspace/demo/reset', requireAuth, requireRoles('admin'), handleDemoReset);
