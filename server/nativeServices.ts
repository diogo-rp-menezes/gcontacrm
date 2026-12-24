import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import QRCode from 'qrcode';
import { decryptSecret } from './crypto';
import { db, newId } from './db';

/* ============================================================================
 * 1. NATIVE PASSWORD HASHING (scrypt + random salt + timingSafeEqual)
 * ============================================================================ */

const SCRYPT_KEYLEN = 64;

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plain: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !plain) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  try {
    const derived = crypto.scryptSync(plain, salt, SCRYPT_KEYLEN);
    const expected = Buffer.from(hashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/* ============================================================================
 * 2. NATIVE TOTP URI & QR CODE DATA URL (RFC 6238, 100% local rendering)
 * ============================================================================ */

export function buildOtpAuthUri(email: string, secretBase32: string, issuer = 'ContaCRM'): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

export async function generateTotpQrDataUrl(otpAuthUri: string): Promise<string> {
  return QRCode.toDataURL(otpAuthUri, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 220,
    color: {
      dark: '#1b2430',
      light: '#ffffff',
    },
  });
}

/* ============================================================================
 * 3. RFC 5545 iCALENDAR (.ics) & CSV GENERATORS (ZERO EXTERNAL PROVIDERS)
 * ============================================================================ */

function escapeIcsText(input: string): string {
  return String(input || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n/g, '\\n')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function formatIcsUtcTimestamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function formatIcsDateOnly(isoYmd: string): string {
  return isoYmd.replace(/-/g, '').slice(0, 8);
}

function nextDayYmd(isoYmd: string): string {
  const [y, m, d] = isoYmd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + 1));
  return dt.toISOString().slice(0, 10);
}

export interface IcsObligationItem {
  id: string;
  code: string;
  name: string;
  client_name: string;
  competence: string;
  due_date: string;
  status: string;
  scope?: string;
}

export function buildObligationsIcs(items: IcsObligationItem[], calendarName = 'ContaCRM — Calendário Fiscal'): string {
  const nowStamp = formatIcsUtcTimestamp(new Date());
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ContaCRM//Calendario Fiscal Nativo//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    'X-WR-TIMEZONE:America/Sao_Paulo',
  ];

  for (const item of items) {
    const dtStart = formatIcsDateOnly(item.due_date);
    const dtEnd = formatIcsDateOnly(nextDayYmd(item.due_date));
    const statusTag = item.status === 'done' ? '[CONCLUÍDA] ' : item.status === 'late' ? '[ATRASADA] ' : '';
    const summary = `${statusTag}[${item.code}] ${item.client_name} — ${item.name} (${item.competence})`;
    const description = [
      `Cliente: ${item.client_name}`,
      `Obrigação: ${item.code} — ${item.name}`,
      `Competência: ${item.competence}`,
      `Status: ${item.status}`,
      item.scope ? `Esfera: ${item.scope}` : '',
      'Gerado nativamente pelo ContaCRM (RFC 5545).',
    ]
      .filter(Boolean)
      .join('\n');

    lines.push(
      'BEGIN:VEVENT',
      `UID:obligation-${item.id}@contacrm.local`,
      `DTSTAMP:${nowStamp}`,
      `DTSTART;VALUE=DATE:${dtStart}`,
      `DTEND;VALUE=DATE:${dtEnd}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      `DESCRIPTION:${escapeIcsText(description)}`,
      `STATUS:${item.status === 'done' ? 'CONFIRMED' : 'TENTATIVE'}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`Prazo fiscal próximo: ${item.code} (${item.client_name})`)}`,
      'TRIGGER:-P2D',
      'END:VALARM',
      'END:VEVENT',
    );
  }

  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

export interface IcsMeetingInput {
  requestId: string;
  protocol: string;
  title: string;
  description: string;
  startsAtIso: string;
  durationMin: number;
  locationUrl: string;
  organizerName: string;
  organizerEmail: string;
  attendeeEmails: string[];
}

export function buildMeetingIcs(input: IcsMeetingInput): string {
  const start = new Date(input.startsAtIso);
  const end = new Date(start.getTime() + Math.max(15, input.durationMin) * 60_000);
  const nowStamp = formatIcsUtcTimestamp(new Date());

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ContaCRM//Reuniao Nativa//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    `UID:meeting-${input.requestId}@contacrm.local`,
    `DTSTAMP:${nowStamp}`,
    `DTSTART:${formatIcsUtcTimestamp(start)}`,
    `DTEND:${formatIcsUtcTimestamp(end)}`,
    `SUMMARY:${escapeIcsText(input.title)}`,
    `DESCRIPTION:${escapeIcsText(`${input.description}\n\nSala de Vídeo: ${input.locationUrl}`)}`,
    `LOCATION:${escapeIcsText(input.locationUrl)}`,
    `URL:${escapeIcsText(input.locationUrl)}`,
    `ORGANIZER;CN=${escapeIcsText(input.organizerName)}:mailto:${input.organizerEmail}`,
  ];

  for (const email of input.attendeeEmails) {
    if (email && email.includes('@')) {
      lines.push(`ATTENDEE;RSVP=TRUE:mailto:${email}`);
    }
  }

  lines.push(
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(`Reunião ContaCRM #${input.protocol} em 15 minutos`)}`,
    'TRIGGER:-PT15M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  );

  return `${lines.join('\r\n')}\r\n`;
}

export interface IcsTaskItem {
  id: string;
  title: string;
  description: string;
  client_name: string;
  assignee_name: string | null;
  due_date: string;
  status: string;
  priority: string;
}

export function buildTasksVtodoIcs(tasks: IcsTaskItem[]): string {
  const nowStamp = formatIcsUtcTimestamp(new Date());
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ContaCRM//Tarefas Fiscais VTODO//PT-BR',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:ContaCRM — Tarefas da Equipe',
  ];

  for (const t of tasks) {
    const icsStatus = t.status === 'DONE' ? 'COMPLETED' : t.status === 'IN_PROGRESS' ? 'IN-PROCESS' : 'NEEDS-ACTION';
    const priorityNum = t.priority === 'URGENT' ? 1 : t.priority === 'HIGH' ? 3 : 5;
    lines.push(
      'BEGIN:VTODO',
      `UID:task-${t.id}@contacrm.local`,
      `DTSTAMP:${nowStamp}`,
      `DUE;VALUE=DATE:${formatIcsDateOnly(t.due_date)}`,
      `SUMMARY:${escapeIcsText(`[${t.client_name}] ${t.title}`)}`,
      `DESCRIPTION:${escapeIcsText(`${t.description || ''}\nResponsável: ${t.assignee_name || 'Não atribuído'}`)}`,
      `STATUS:${icsStatus}`,
      `PRIORITY:${priorityNum}`,
      'END:VTODO',
    );
  }

  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

export function buildTasksCsv(tasks: IcsTaskItem[]): string {
  const esc = (v: unknown) => {
    const s = String(v ?? '').replace(/"/g, '""');
    return `"${s}"`;
  };
  const header = ['ID', 'Título', 'Cliente', 'Responsável', 'Vencimento', 'Status', 'Prioridade', 'Descrição'];
  const rows = tasks.map((t) =>
    [t.id, t.title, t.client_name, t.assignee_name || '', t.due_date, t.status, t.priority, t.description || '']
      .map(esc)
      .join(','),
  );
  return `\uFEFF${header.map(esc).join(',')}\n${rows.join('\n')}\n`;
}

/* ============================================================================
 * 4. NATIVE SMTP + OUTBOX EMAIL ENGINE (nodemailer + SQLite outbox_emails)
 * ============================================================================ */

export interface ResolvedSmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  configured: boolean;
  source: 'env' | 'database' | 'none';
}

function isValidSmtpHost(host: string): boolean {
  const cleaned = host.trim();
  if (!cleaned || cleaned.length < 3) return false;
  if (cleaned === 'localhost') return true;
  // Require a dotted hostname or IPv4 address (rejects placeholder values like "1", "true", "none")
  return /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/.test(cleaned);
}

function resolveSmtpPort(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 25 || n > 65535) return 587;
  return Math.trunc(n);
}

export function resolveSmtpConfig(): ResolvedSmtpConfig {
  const cfg = db
    .prepare(
      `SELECT office_name, office_email, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass, smtp_from
       FROM office_config WHERE id = 'default'`,
    )
    .get() as
    | {
        office_name: string;
        office_email: string | null;
        smtp_host: string | null;
        smtp_port: number | null;
        smtp_secure: number | null;
        smtp_user: string | null;
        smtp_pass: string | null;
        smtp_from: string | null;
      }
    | undefined;

  const envHost = String(process.env.SMTP_HOST || '').trim();
  const dbHost = String(cfg?.smtp_host || '').trim();

  if (isValidSmtpHost(envHost)) {
    const port = resolveSmtpPort(process.env.SMTP_PORT);
    const secure = String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465;
    const user = String(process.env.SMTP_USER || '').trim();
    const pass = String(process.env.SMTP_PASS || '');
    const envFrom = String(process.env.SMTP_FROM || '').trim();
    const from =
      (envFrom.includes('@') ? envFrom : '') ||
      cfg?.smtp_from ||
      cfg?.office_email ||
      (user.includes('@') ? user : '') ||
      'no-reply@contacrm.local';
    return { host: envHost, port, secure, user, pass, from, configured: true, source: 'env' };
  }

  if (isValidSmtpHost(dbHost)) {
    const port = resolveSmtpPort(cfg?.smtp_port);
    const secure = Boolean(cfg?.smtp_secure) || port === 465;
    const user = String(cfg?.smtp_user || '').trim();
    const pass = decryptSecret(cfg?.smtp_pass) || String(process.env.SMTP_PASS || '');
    const from =
      String(cfg?.smtp_from || '').trim() ||
      cfg?.office_email ||
      (user.includes('@') ? user : '') ||
      'no-reply@contacrm.local';
    return { host: dbHost, port, secure, user, pass, from, configured: true, source: 'database' };
  }

  return {
    host: '',
    port: 587,
    secure: false,
    user: '',
    pass: '',
    from: cfg?.office_email || 'contato@contacrm.local',
    configured: false,
    source: 'none',
  };
}

export async function verifySmtpConnection(): Promise<{
  ok: boolean;
  configured: boolean;
  source: 'env' | 'database' | 'none';
  detail: string;
}> {
  const smtp = resolveSmtpConfig();
  if (!smtp.configured) {
    return {
      ok: true,
      configured: false,
      source: 'none',
      detail: 'Caixa de saída do sistema ativa — os comunicados e lembretes ficam registrados no histórico do escritório.',
    };
  }
  try {
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
      connectionTimeout: 5000,
      greetingTimeout: 5000,
    });
    await transporter.verify();
    return {
      ok: true,
      configured: true,
      source: smtp.source,
      detail: `Servidor de e-mail (${smtp.host}) conectado e pronto para envios.`,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      source: smtp.source,
      detail: err instanceof Error ? `Não foi possível conectar ao servidor de e-mail (${smtp.host}): ${err.message}` : 'Falha na conexão com o servidor de e-mail.',
    };
  }
}

export function sanitizeSmtpPassword(rawPass: string, host?: string): string {
  const hostLower = String(host || '').toLowerCase();
  if (hostLower.includes('gmail.com') || hostLower.includes('googlemail.com')) {
    // Google App Passwords are displayed as "xxxx xxxx xxxx xxxx" — strip all spaces automatically
    return String(rawPass || '').replace(/\s+/g, '');
  }
  return String(rawPass || '');
}

export function formatFriendlySmtpError(err: unknown, host: string): string {
  const raw = err instanceof Error ? err.message : String(err || 'Erro desconhecido no SMTP');
  const lower = raw.toLowerCase();
  const isGmail = host.toLowerCase().includes('gmail.com') || host.toLowerCase().includes('googlemail.com');
  if (
    isGmail &&
    (lower.includes('535') ||
      lower.includes('invalid login') ||
      lower.includes('username and password not accepted') ||
      lower.includes('application-specific password'))
  ) {
    return 'Gmail recusou a autenticação: use uma "Senha de App" de 16 letras gerada em Conta Google → Segurança → Verificação em 2 etapas → Senhas de app (não a senha normal do Gmail).';
  }
  if (lower.includes('econnrefused') || lower.includes('etimedout') || lower.includes('enotfound')) {
    return `Não foi possível alcançar o servidor ${host}. Verifique o endereço do servidor, a porta (587 ou 465) e se há firewall bloqueando.`;
  }
  return raw;
}

export async function testSmtpDelivery(params: {
  toEmail: string;
  overrideConfig?: {
    host?: string;
    port?: number;
    secure?: boolean;
    user?: string;
    pass?: string;
    from?: string;
  };
}): Promise<{
  ok: boolean;
  host: string;
  port: number;
  message_id?: string | null;
  detail: string;
}> {
  const saved = resolveSmtpConfig();
  const host = String(params.overrideConfig?.host ?? saved.host).trim();
  const port = resolveSmtpPort(params.overrideConfig?.port ?? saved.port);
  const secure =
    params.overrideConfig?.secure !== undefined
      ? Boolean(params.overrideConfig.secure) || port === 465
      : saved.secure || port === 465;
  const user = String(params.overrideConfig?.user ?? saved.user).trim();
  const rawPass =
    params.overrideConfig?.pass && String(params.overrideConfig.pass).trim() !== ''
      ? String(params.overrideConfig.pass)
      : saved.pass;
  const pass = sanitizeSmtpPassword(rawPass, host);
  const from =
    String(params.overrideConfig?.from ?? saved.from).trim() ||
    (user.includes('@') ? user : 'no-reply@contacrm.local');

  if (!isValidSmtpHost(host)) {
    return {
      ok: false,
      host,
      port,
      detail: 'Informe um servidor SMTP válido (ex.: smtp.gmail.com) antes de testar.',
    };
  }

  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: user ? { user, pass } : undefined,
      connectionTimeout: 8000,
      greetingTimeout: 8000,
    });
    await transporter.verify();
    const info = await transporter.sendMail({
      from,
      to: params.toEmail,
      subject: 'ContaCRM — Teste de Conexão SMTP Confirmado',
      text: [
        'Olá!',
        '',
        'Este é um e-mail de teste disparado diretamente pelo ContaCRM para confirmar que a configuração SMTP do escritório está operacional.',
        '',
        `Servidor: ${host}:${port} (${secure ? 'SSL/TLS' : 'STARTTLS'})`,
        `Remetente: ${from}`,
        `Data/Hora: ${new Date().toLocaleString('pt-BR')}`,
      ].join('\n'),
    });
    return {
      ok: true,
      host,
      port,
      message_id: info.messageId || null,
      detail: `Conexão autenticada em ${host}:${port} e e-mail de teste entregue para ${params.toEmail}!`,
    };
  } catch (err) {
    return {
      ok: false,
      host,
      port,
      detail: formatFriendlySmtpError(err, host),
    };
  }
}

export interface EmailAttachmentInput {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export interface DispatchEmailResult {
  id: string;
  status: 'smtp_sent' | 'outbox_stored' | 'failed';
  provider: 'smtp' | 'outbox';
  message_id: string | null;
  error_message: string | null;
  sent_at: string;
}

export async function dispatchNativeEmail(params: {
  clientId?: string | null;
  obligationId?: string | null;
  templateId?: string | null;
  category?: string;
  toEmail: string;
  subject: string;
  body: string;
  signature?: string;
  attachments?: EmailAttachmentInput[];
  sentBy: string;
}): Promise<DispatchEmailResult> {
  const id = newId();
  const sentAt = new Date().toISOString();
  const smtp = resolveSmtpConfig();
  const safeSubject = params.subject.replace(/[\r\n]+/g, ' ').trim();
  const resolvedSignature =
    params.signature !== undefined
      ? params.signature
      : String(
          (
            db
              .prepare(`SELECT default_email_signature FROM office_config WHERE id = 'default'`)
              .get() as { default_email_signature?: string } | undefined
          )?.default_email_signature || '',
        );
  const fullBody = resolvedSignature
    ? `${params.body.trim()}\n\n--\n${resolvedSignature.trim()}`
    : params.body.trim();
  const category = String(params.category || 'GERAL').toUpperCase();
  const attachmentNames =
    params.attachments && params.attachments.length > 0
      ? params.attachments.map((a) => a.filename).join(', ')
      : null;

  let status: 'smtp_sent' | 'outbox_stored' | 'failed' = 'outbox_stored';
  let provider: 'smtp' | 'outbox' = 'outbox';
  let messageId: string | null = `<outbox-${id}@contacrm.local>`;
  let errorMessage: string | null = null;

  if (smtp.configured) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: smtp.user ? { user: smtp.user, pass: sanitizeSmtpPassword(smtp.pass, smtp.host) } : undefined,
        connectionTimeout: 8000,
        greetingTimeout: 8000,
      });
      const info = await transporter.sendMail({
        from: smtp.from,
        to: params.toEmail,
        subject: safeSubject,
        text: fullBody,
        attachments: params.attachments?.map((a) => ({
          filename: a.filename,
          content: a.content,
          contentType: a.contentType || 'application/pdf',
        })),
      });
      status = 'smtp_sent';
      provider = 'smtp';
      messageId = info.messageId || messageId;
    } catch (err) {
      status = 'failed';
      provider = 'smtp';
      errorMessage = formatFriendlySmtpError(err, smtp.host);
    }
  }

  db.prepare(
    `INSERT INTO outbox_emails (
       id, client_id, obligation_id, template_id, category, channel, attachment_name,
       to_email, subject, body, signature, status, provider, message_id, error_message, sent_by, sent_at
     ) VALUES (?, ?, ?, ?, ?, 'email', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    params.clientId || null,
    params.obligationId || null,
    params.templateId || null,
    category,
    attachmentNames,
    params.toEmail,
    safeSubject,
    params.body.trim(),
    resolvedSignature,
    status,
    provider,
    messageId,
    errorMessage,
    params.sentBy,
    sentAt,
  );

  if (params.templateId) {
    db.prepare(`UPDATE email_templates SET usage_count = usage_count + 1 WHERE id = ?`).run(
      params.templateId,
    );
  }

  return {
    id,
    status,
    provider,
    message_id: messageId,
    error_message: errorMessage,
    sent_at: sentAt,
  };
}

export async function resendOutboxEmail(
  outboxId: string,
  sentBy: string,
): Promise<DispatchEmailResult | null> {
  const existing = db
    .prepare(`SELECT * FROM outbox_emails WHERE id = ?`)
    .get(outboxId) as Record<string, unknown> | undefined;
  if (!existing) return null;

  const smtp = resolveSmtpConfig();
  const sentAt = new Date().toISOString();
  const signature = String(existing.signature || '');
  const body = String(existing.body || '');
  const fullBody = signature ? `${body.trim()}\n\n--\n${signature.trim()}` : body.trim();

  let status: 'smtp_sent' | 'outbox_stored' | 'failed' = 'outbox_stored';
  let provider: 'smtp' | 'outbox' = 'outbox';
  let messageId: string | null = existing.message_id ? String(existing.message_id) : `<outbox-${outboxId}@contacrm.local>`;
  let errorMessage: string | null = null;

  if (smtp.configured) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
        connectionTimeout: 6000,
        greetingTimeout: 6000,
      });
      const info = await transporter.sendMail({
        from: smtp.from,
        to: String(existing.to_email),
        subject: String(existing.subject),
        text: fullBody,
      });
      status = 'smtp_sent';
      provider = 'smtp';
      messageId = info.messageId || messageId;
    } catch (err) {
      status = 'failed';
      provider = 'smtp';
      errorMessage = err instanceof Error ? err.message : 'Erro ao reenviar via SMTP';
    }
  }

  db.prepare(
    `UPDATE outbox_emails
     SET status = ?, provider = ?, message_id = ?, error_message = ?, sent_by = ?, sent_at = ?
     WHERE id = ?`,
  ).run(status, provider, messageId, errorMessage, sentBy, sentAt, outboxId);

  return {
    id: outboxId,
    status,
    provider,
    message_id: messageId,
    error_message: errorMessage,
    sent_at: sentAt,
  };
}

export const buildFiscalCalendarIcs = buildObligationsIcs;
export const buildTasksIcs = (tasks: IcsTaskItem[], _officeName?: string) => buildTasksVtodoIcs(tasks);
export const deliverNativeEmail = dispatchNativeEmail;
export const getOfficeSmtpConfig = resolveSmtpConfig;

export function getWebRtcIceServers(): { urls: string | string[]; username?: string; credential?: string }[] {
  const raw = String(process.env.WEBRTC_ICE_SERVERS || '').trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item) => item && (typeof item.urls === 'string' || Array.isArray(item.urls)),
      );
    }
  } catch {
    // Fallback to direct host/LAN ICE candidates without third-party Google STUN servers
  }
  return [];
}

/* ============================================================================
 * 5. NATIVE PDF 1.4 REPORT GENERATOR (ZERO EXTERNAL DEPENDENCIES)
 * ============================================================================ */

export interface PdfRequestReportItem {
  protocol: string;
  client_name: string;
  request_type_name: string;
  department_name: string;
  assignee_name: string | null;
  status: string;
  status_label: string;
  priority_label: string;
  due_at: string;
  sla_status: string;
  created_at: string;
}

export interface PdfRequestsReportOptions {
  officeName: string;
  generatedBy: string;
  generatedAtIso: string;
  statusFilterLabel: string;
  departmentFilterLabel: string;
  items: PdfRequestReportItem[];
}

function toWinAnsiSafe(input: string): string {
  return String(input || '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

function escapePdfLiteral(input: string): string {
  const clean = toWinAnsiSafe(input);
  return clean
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/\r?\n/g, ' ');
}

function truncateText(input: string, maxChars: number): string {
  const clean = toWinAnsiSafe(input).trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 3))}...`;
}

function formatBrDateShort(iso: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatBrDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

export function buildRequestsReportPdfBuffer(opts: PdfRequestsReportOptions): Buffer {
  // Landscape A4: 842 x 595 pt
  const pageWidth = 842;
  const pageHeight = 595;
  const marginX = 36;
  const contentWidth = pageWidth - marginX * 2;

  const totalCount = opts.items.length;
  const openCount = opts.items.filter(
    (i) => i.status === 'OPEN' || i.status === 'IN_PROGRESS' || i.status === 'WAITING_CLIENT',
  ).length;
  const doneCount = opts.items.filter((i) => i.status === 'DONE').length;
  const lateCount = opts.items.filter((i) => i.sla_status === 'late').length;

  const rowsPerPageFirst = 16;
  const rowsPerPageNext = 21;

  const pagesItems: PdfRequestReportItem[][] = [];
  if (opts.items.length === 0) {
    pagesItems.push([]);
  } else {
    pagesItems.push(opts.items.slice(0, rowsPerPageFirst));
    let offset = rowsPerPageFirst;
    while (offset < opts.items.length) {
      pagesItems.push(opts.items.slice(offset, offset + rowsPerPageNext));
      offset += rowsPerPageNext;
    }
  }

  const totalPages = pagesItems.length;
  const pageStreams: string[] = [];

  for (let pIdx = 0; pIdx < totalPages; pIdx++) {
    const pageRows = pagesItems[pIdx];
    const cmds: string[] = [];

    // Top Header Banner (#0B132B)
    cmds.push('0.043 0.075 0.169 rg');
    cmds.push(`${marginX} ${pageHeight - 82} ${contentWidth} 52 re f`);

    // Accent stripe (#D97706)
    cmds.push('0.851 0.467 0.024 rg');
    cmds.push(`${marginX} ${pageHeight - 82} 6 52 re f`);

    // Title & Subtitle inside banner
    cmds.push('1 1 1 rg');
    cmds.push(
      `BT /F2 15 Tf ${marginX + 18} ${pageHeight - 52} Td (${escapePdfLiteral(
        `${opts.officeName} - Relatório de Solicitações e Atendimento`,
      )}) Tj ET`,
    );
    cmds.push('0.82 0.86 0.92 rg');
    cmds.push(
      `BT /F1 9 Tf ${marginX + 18} ${pageHeight - 69} Td (${escapePdfLiteral(
        `Filtro Status: ${opts.statusFilterLabel}   |   Filtro Departamento: ${opts.departmentFilterLabel}   |   Emitido por: ${opts.generatedBy} em ${formatBrDateTime(opts.generatedAtIso)}`,
      )}) Tj ET`,
    );

    let tableTopY = pageHeight - 100;

    // KPI Summary Cards on Page 1
    if (pIdx === 0) {
      const kpis = [
        { label: 'TOTAL NO RELATÓRIO', value: String(totalCount), r: 0.06, g: 0.09, b: 0.16 },
        { label: 'EM ATENDIMENTO / ABERTO', value: String(openCount), r: 0.02, g: 0.47, b: 0.34 },
        { label: 'CONCLUÍDAS', value: String(doneCount), r: 0.15, g: 0.39, b: 0.72 },
        { label: 'COM SLA VENCIDO', value: String(lateCount), r: 0.78, g: 0.16, b: 0.22 },
      ];
      const cardGap = 12;
      const cardWidth = (contentWidth - cardGap * 3) / 4;
      const cardY = pageHeight - 144;
      const cardH = 48;

      kpis.forEach((k, idx) => {
        const x = marginX + idx * (cardWidth + cardGap);
        cmds.push('0.96 0.97 0.98 rg');
        cmds.push(`${x} ${cardY} ${cardWidth} ${cardH} re f`);
        cmds.push(`${k.r} ${k.g} ${k.b} rg`);
        cmds.push(`${x} ${cardY} 4 ${cardH} re f`);
        cmds.push('0.39 0.45 0.55 rg');
        cmds.push(`BT /F2 8 Tf ${x + 12} ${cardY + 32} Td (${escapePdfLiteral(k.label)}) Tj ET`);
        cmds.push('0.06 0.09 0.16 rg');
        cmds.push(`BT /F2 16 Tf ${x + 12} ${cardY + 11} Td (${escapePdfLiteral(k.value)}) Tj ET`);
      });

      tableTopY = cardY - 16;
    }

    // Table Columns (X offsets relative to marginX)
    const cols = [
      { title: 'PROTOCOLO', x: marginX + 8, maxChars: 14 },
      { title: 'CLIENTE', x: marginX + 95, maxChars: 26 },
      { title: 'TIPO DE SERVIÇO', x: marginX + 255, maxChars: 26 },
      { title: 'DEPARTAMENTO', x: marginX + 415, maxChars: 18 },
      { title: 'RESPONSÁVEL', x: marginX + 525, maxChars: 18 },
      { title: 'STATUS', x: marginX + 635, maxChars: 15 },
      { title: 'PRAZO / SLA', x: marginX + 720, maxChars: 14 },
    ];

    // Table Header Bar
    const headerH = 22;
    const headerY = tableTopY - headerH;
    cmds.push('0.12 0.16 0.23 rg');
    cmds.push(`${marginX} ${headerY} ${contentWidth} ${headerH} re f`);
    cmds.push('1 1 1 rg');
    for (const col of cols) {
      cmds.push(`BT /F2 8 Tf ${col.x} ${headerY + 7} Td (${escapePdfLiteral(col.title)}) Tj ET`);
    }

    const rowH = 20;
    let currentY = headerY;

    if (pageRows.length === 0) {
      currentY -= 32;
      cmds.push('0.96 0.97 0.98 rg');
      cmds.push(`${marginX} ${currentY} ${contentWidth} 28 re f`);
      cmds.push('0.39 0.45 0.55 rg');
      cmds.push(
        `BT /F1 9 Tf ${marginX + 14} ${currentY + 10} Td (${escapePdfLiteral(
          'Nenhuma solicitação encontrada para os filtros selecionados.',
        )}) Tj ET`,
      );
    } else {
      pageRows.forEach((item, rIdx) => {
        currentY -= rowH;
        if (rIdx % 2 === 0) {
          cmds.push('0.98 0.985 0.99 rg');
        } else {
          cmds.push('0.945 0.955 0.97 rg');
        }
        cmds.push(`${marginX} ${currentY} ${contentWidth} ${rowH} re f`);

        const slaTag =
          item.sla_status === 'late'
            ? ' [VENCIDO]'
            : item.sla_status === 'at_risk'
              ? ' [<24h]'
              : '';

        const rowValues = [
          `#${item.protocol}`,
          item.client_name,
          item.request_type_name,
          item.department_name,
          item.assignee_name || 'Não atribuído',
          item.status_label,
          `${formatBrDateShort(item.due_at)}${slaTag}`,
        ];

        cmds.push('0.08 0.11 0.18 rg');
        cols.forEach((col, cIdx) => {
          const val = truncateText(rowValues[cIdx] || '-', col.maxChars);
          const font = cIdx === 0 || cIdx === 5 ? '/F2' : '/F1';
          if (cIdx === 6 && item.sla_status === 'late') {
            cmds.push('0.78 0.14 0.18 rg');
          } else {
            cmds.push('0.08 0.11 0.18 rg');
          }
          cmds.push(`BT ${font} 8 Tf ${col.x} ${currentY + 6} Td (${escapePdfLiteral(val)}) Tj ET`);
        });
      });
    }

    // Footer
    cmds.push('0.45 0.50 0.58 rg');
    cmds.push(
      `BT /F1 8 Tf ${marginX} 20 Td (${escapePdfLiteral(
        `ContaCRM - Relatório Oficial de Atendimento e SLA   |   Página ${pIdx + 1} de ${totalPages}`,
      )}) Tj ET`,
    );

    pageStreams.push(cmds.join('\n'));
  }

  // Assemble PDF 1.4 objects
  // Obj 1: Catalog
  // Obj 2: Pages
  // Obj 3: Font F1 (Helvetica)
  // Obj 4: Font F2 (Helvetica-Bold)
  // Obj 5..(4 + totalPages * 2): Page & Content stream pairs
  const objects: Buffer[] = [];
  const addObject = (id: number, bodyLatin1: string) => {
    objects.push(Buffer.from(`${id} 0 obj\n${bodyLatin1}\nendobj\n`, 'latin1'));
  };

  const pageObjIds: number[] = [];
  for (let i = 0; i < totalPages; i++) {
    pageObjIds.push(5 + i * 2);
  }

  addObject(1, `<< /Type /Catalog /Pages 2 0 R >>`);
  addObject(
    2,
    `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${totalPages} >>`,
  );
  addObject(
    3,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`,
  );
  addObject(
    4,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`,
  );

  for (let i = 0; i < totalPages; i++) {
    const pageObjId = 5 + i * 2;
    const streamObjId = pageObjId + 1;
    const streamBytes = Buffer.from(pageStreams[i], 'latin1');

    addObject(
      pageObjId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamObjId} 0 R >>`,
    );
    addObject(
      streamObjId,
      `<< /Length ${streamBytes.length} >>\nstream\n${pageStreams[i]}\nendstream`,
    );
  }

  const headerBuf = Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1');
  const chunks: Buffer[] = [headerBuf];
  const offsets: number[] = [0];
  let currentOffset = headerBuf.length;

  for (const objBuf of objects) {
    offsets.push(currentOffset);
    chunks.push(objBuf);
    currentOffset += objBuf.length;
  }

  const xrefOffset = currentOffset;
  const totalObjs = objects.length + 1;
  const xrefLines: string[] = [`xref`, `0 ${totalObjs}`, `0000000000 65535 f `];
  for (let i = 1; i < totalObjs; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  }
  const trailer = [
    ...xrefLines,
    `trailer`,
    `<< /Size ${totalObjs} /Root 1 0 R >>`,
    `startxref`,
    `${xrefOffset}`,
    `%%EOF`,
    ``,
  ].join('\n');

  chunks.push(Buffer.from(trailer, 'latin1'));
  return Buffer.concat(chunks);
}

