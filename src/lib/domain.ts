import type {
  BusinessDayAdjust,
  DocumentType,
  FormSubmissionAnswer,
  NativeFormQuestion,
  ObligationDeliveryMode,
  ObligationFrequency,
  ObligationStatus,
  ObligationTargetScope,
  RequestStatus,
  RequestTypeField,
  SlaStatus,
  TaxRegime,
  UserRole,
} from '../types/crm';

/**
 * Strips punctuation/whitespace and uppercases alphanumeric characters.
 * Preserves letters for RFB alphanumeric CNPJ (12 alphanumeric + 2 check digits).
 */
export function normalizeDocument(raw: string): string {
  return (raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Validates Brazilian CPF (11 numeric digits with Modulo 11 check digits).
 */
export function validateCPF(raw: string): boolean {
  const doc = normalizeDocument(raw);
  if (!/^\d{11}$/.test(doc)) return false;
  if (/^(\d)\1{10}$/.test(doc)) return false;

  const digits = doc.split('').map(Number);

  let sum1 = 0;
  for (let i = 0; i < 9; i++) {
    sum1 += digits[i] * (10 - i);
  }
  const rem1 = sum1 % 11;
  const check1 = rem1 < 2 ? 0 : 11 - rem1;
  if (digits[9] !== check1) return false;

  let sum2 = 0;
  for (let i = 0; i < 10; i++) {
    sum2 += digits[i] * (11 - i);
  }
  const rem2 = sum2 % 11;
  const check2 = rem2 < 2 ? 0 : 11 - rem2;
  return digits[10] === check2;
}

function cnpjCharValue(ch: string): number {
  return ch.charCodeAt(0) - 48;
}

export function computeCNPJCheckDigits(base12: string): string {
  const clean = normalizeDocument(base12);
  if (!/^[A-Z0-9]{12}$/.test(clean)) {
    throw new Error('Base do CNPJ deve conter exatamente 12 caracteres alfanuméricos.');
  }

  const weights1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  let sum1 = 0;
  for (let i = 0; i < 12; i++) {
    sum1 += cnpjCharValue(clean[i]) * weights1[i];
  }
  const rem1 = sum1 % 11;
  const d1 = rem1 < 2 ? 0 : 11 - rem1;

  const weights2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  let sum2 = 0;
  for (let i = 0; i < 12; i++) {
    sum2 += cnpjCharValue(clean[i]) * weights2[i];
  }
  sum2 += d1 * weights2[12];
  const rem2 = sum2 % 11;
  const d2 = rem2 < 2 ? 0 : 11 - rem2;

  return `${d1}${d2}`;
}

export function validateCNPJ(raw: string): boolean {
  const doc = normalizeDocument(raw);
  if (!/^[A-Z0-9]{12}\d{2}$/.test(doc)) return false;
  if (/^([A-Z0-9])\1{13}$/.test(doc)) return false;

  const expected = computeCNPJCheckDigits(doc.slice(0, 12));
  return doc.slice(12) === expected;
}

export function validateDocument(
  type: DocumentType,
  raw: string,
): { valid: boolean; normalized: string; error?: string } {
  const normalized = normalizeDocument(raw);
  if (type === 'CPF') {
    if (normalized.length !== 11 || !/^\d{11}$/.test(normalized)) {
      return { valid: false, normalized, error: 'CPF deve conter 11 dígitos numéricos.' };
    }
    if (!validateCPF(normalized)) {
      return { valid: false, normalized, error: 'CPF com dígito verificador inválido.' };
    }
    return { valid: true, normalized };
  }

  if (normalized.length !== 14 || !/^[A-Z0-9]{12}\d{2}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'CNPJ deve conter 14 caracteres (12 alfanuméricos + 2 dígitos verificadores).',
    };
  }
  if (!validateCNPJ(normalized)) {
    return { valid: false, normalized, error: 'CNPJ com dígito verificador inválido.' };
  }
  return { valid: true, normalized };
}

export function formatDocument(raw: string): string {
  const doc = normalizeDocument(raw);
  if (doc.length === 14) {
    return `${doc.slice(0, 2)}.${doc.slice(2, 5)}.${doc.slice(5, 8)}/${doc.slice(8, 12)}-${doc.slice(12, 14)}`;
  }
  if (doc.length === 11) {
    return `${doc.slice(0, 3)}.${doc.slice(3, 6)}.${doc.slice(6, 9)}-${doc.slice(9, 11)}`;
  }
  return raw;
}

export function maskCpf(raw: string): string {
  const digits = normalizeDocument(raw);
  if (digits.length !== 11) return '***.***.***-**';
  return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
}

export function validateSafeHttpUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Computes Easter Sunday (UTC) for a given Gregorian year via Anonymous Gregorian algorithm.
 */
function computeEasterUtc(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3=March, 4=April
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function addUtcDaysYmd(base: Date, offsetDays: number): string {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

const holidayCache = new Map<number, ReadonlySet<string>>();

/**
 * Returns Brazilian national holidays (YYYY-MM-DD) for a given year,
 * including Sexta-Feira Santa, Corpus Christi, and Consciência Negra (Lei 14.759/2023).
 */
export function getBrazilianNationalHolidays(year: number): ReadonlySet<string> {
  const cached = holidayCache.get(year);
  if (cached) return cached;

  const easter = computeEasterUtc(year);
  const set = new Set<string>([
    `${year}-01-01`, // Confraternização Universal
    addUtcDaysYmd(easter, -2), // Sexta-Feira Santa
    `${year}-04-21`, // Tiradentes
    `${year}-05-01`, // Dia do Trabalho
    addUtcDaysYmd(easter, 60), // Corpus Christi
    `${year}-09-07`, // Independência do Brasil
    `${year}-10-12`, // Nossa Senhora Aparecida
    `${year}-11-02`, // Finados
    `${year}-11-15`, // Proclamação da República
    `${year}-11-20`, // Dia Nacional de Zumbi e da Consciência Negra
    `${year}-12-25`, // Natal
  ]);
  holidayCache.set(year, set);
  return set;
}

export function isNonBusinessDay(
  date: Date,
  extraHolidays?: ReadonlySet<string>,
): boolean {
  const dow = date.getUTCDay();
  if (dow === 0 || dow === 6) return true;
  const ymd = date.toISOString().slice(0, 10);
  if (getBrazilianNationalHolidays(date.getUTCFullYear()).has(ymd)) return true;
  if (extraHolidays && extraHolidays.has(ymd)) return true;
  return false;
}

export function addBusinessDays(
  start: Date,
  businessDays: number,
  extraHolidays?: ReadonlySet<string>,
): Date {
  const result = new Date(start.getTime());
  const days = Math.max(0, Math.floor(businessDays));
  let added = 0;
  while (added < days) {
    result.setUTCDate(result.getUTCDate() + 1);
    if (!isNonBusinessDay(result, extraHolidays)) {
      added++;
    }
  }
  return result;
}

export interface SlaTransitionResult {
  due_at: string;
  sla_paused_at: string | null;
  sla_paused_total_ms: number;
  paused_delta_ms: number;
}

/**
 * Computes real SLA due_at extension when transitioning into or out of WAITING_CLIENT.
 * Entering WAITING_CLIENT records sla_paused_at; leaving it extends due_at by the exact paused duration.
 */
export function computeSlaTransition(params: {
  currentStatus: RequestStatus;
  nextStatus: RequestStatus;
  currentDueAt: string;
  currentPausedAt: string | null;
  currentPausedTotalMs: number;
  now?: Date;
}): SlaTransitionResult {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const baseTotal = Math.max(0, Number(params.currentPausedTotalMs || 0));

  if (params.currentStatus === params.nextStatus) {
    return {
      due_at: params.currentDueAt,
      sla_paused_at: params.currentPausedAt,
      sla_paused_total_ms: baseTotal,
      paused_delta_ms: 0,
    };
  }

  // Entering WAITING_CLIENT -> start pause clock
  if (params.nextStatus === 'WAITING_CLIENT') {
    return {
      due_at: params.currentDueAt,
      sla_paused_at: params.currentPausedAt || nowIso,
      sla_paused_total_ms: baseTotal,
      paused_delta_ms: 0,
    };
  }

  // Leaving WAITING_CLIENT -> extend due_at by paused duration
  if (params.currentStatus === 'WAITING_CLIENT' && params.currentPausedAt) {
    const pausedMs = Date.parse(params.currentPausedAt);
    const dueMs = Date.parse(params.currentDueAt);
    const deltaMs =
      Number.isFinite(pausedMs) && now.getTime() > pausedMs ? now.getTime() - pausedMs : 0;
    const extendedDueAt = Number.isFinite(dueMs)
      ? new Date(dueMs + deltaMs).toISOString()
      : params.currentDueAt;

    return {
      due_at: extendedDueAt,
      sla_paused_at: null,
      sla_paused_total_ms: baseTotal + deltaMs,
      paused_delta_ms: deltaMs,
    };
  }

  return {
    due_at: params.currentDueAt,
    sla_paused_at: null,
    sla_paused_total_ms: baseTotal,
    paused_delta_ms: 0,
  };
}

export function computeSlaStatus(
  status: RequestStatus,
  dueAtIso: string,
  now: Date = new Date(),
): SlaStatus {
  if (status === 'WAITING_CLIENT') return 'paused';
  if (status === 'DONE' || status === 'CANCELLED') return 'on_time';

  const dueMs = new Date(dueAtIso).getTime();
  const diffMs = dueMs - now.getTime();
  if (diffMs < 0) return 'late';
  if (diffMs <= 24 * 60 * 60 * 1000) return 'at_risk';
  return 'on_time';
}

export function isSlaExpiringWithinHours(
  status: RequestStatus,
  dueAtIso: string,
  maxHours = 4,
  now: Date = new Date(),
): boolean {
  if (status === 'WAITING_CLIENT' || status === 'DONE' || status === 'CANCELLED') {
    return false;
  }
  const dueMs = new Date(dueAtIso).getTime();
  if (Number.isNaN(dueMs)) return false;
  const diffMs = dueMs - now.getTime();
  return diffMs > 0 && diffMs <= maxHours * 60 * 60 * 1000;
}

export function formatRemainingSlaHours(
  dueAtIso: string,
  now: Date = new Date(),
): string {
  const diffMs = Math.max(0, new Date(dueAtIso).getTime() - now.getTime());
  const totalMinutes = Math.ceil(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) return `${mins}min`;
  return mins > 0 ? `${hours}h ${mins}min` : `${hours}h`;
}

const ALLOWED_TRANSITIONS: Record<RequestStatus, RequestStatus[]> = {
  OPEN: ['IN_PROGRESS', 'WAITING_CLIENT', 'DONE', 'CANCELLED'],
  IN_PROGRESS: ['WAITING_CLIENT', 'DONE', 'CANCELLED', 'OPEN'],
  WAITING_CLIENT: ['IN_PROGRESS', 'DONE', 'CANCELLED'],
  DONE: ['IN_PROGRESS'],
  CANCELLED: [],
};

export function isValidStatusTransition(from: RequestStatus, to: RequestStatus): boolean {
  if (from === to) return true;
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export interface RoutingEmployee {
  id: string;
  department_id: string;
  active: boolean;
  absent: boolean;
  max_concurrent: number | null;
  open_requests: number;
  last_assigned_at: string | null;
}

export interface RoutingAssignment {
  client_id: string;
  department_id: string;
  employee_id: string;
  backup_employee_id: string | null;
}

export interface RoutingResult {
  assignee_id: string | null;
  reason: 'portfolio_primary' | 'portfolio_backup' | 'department_least_loaded' | 'department_manager' | 'unassigned';
}

export function routeRequestAssignee(params: {
  clientId: string;
  departmentId: string;
  departmentManagerId: string | null;
  assignments: RoutingAssignment[];
  employees: RoutingEmployee[];
}): RoutingResult {
  const { clientId, departmentId, departmentManagerId, assignments, employees } = params;
  const byId = new Map(employees.map((e) => [e.id, e]));
  const isAvailable = (emp: RoutingEmployee | undefined): emp is RoutingEmployee =>
    Boolean(emp && emp.active && !emp.absent);

  const assignment = assignments.find(
    (a) => a.client_id === clientId && a.department_id === departmentId,
  );

  if (assignment) {
    const primary = byId.get(assignment.employee_id);
    if (isAvailable(primary)) {
      return { assignee_id: primary.id, reason: 'portfolio_primary' };
    }
    if (assignment.backup_employee_id) {
      const backup = byId.get(assignment.backup_employee_id);
      if (isAvailable(backup)) {
        return { assignee_id: backup.id, reason: 'portfolio_backup' };
      }
    }
  }

  const candidates = employees.filter(
    (e) =>
      e.department_id === departmentId &&
      e.active &&
      !e.absent &&
      (e.max_concurrent === null || e.open_requests < e.max_concurrent),
  );

  if (candidates.length > 0) {
    candidates.sort((a, b) => {
      if (a.open_requests !== b.open_requests) {
        return a.open_requests - b.open_requests;
      }
      const timeA = a.last_assigned_at ? new Date(a.last_assigned_at).getTime() : 0;
      const timeB = b.last_assigned_at ? new Date(b.last_assigned_at).getTime() : 0;
      return timeA - timeB;
    });
    return { assignee_id: candidates[0].id, reason: 'department_least_loaded' };
  }

  if (departmentManagerId) {
    const manager = byId.get(departmentManagerId);
    if (manager && manager.active) {
      return { assignee_id: manager.id, reason: 'department_manager' };
    }
  }

  return { assignee_id: null, reason: 'unassigned' };
}

export function adjustToBusinessDay(
  date: Date,
  mode: BusinessDayAdjust,
  extraHolidays?: ReadonlySet<string>,
): Date {
  const result = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  if (mode === 'none') return result;

  const step = mode === 'previous' ? -1 : 1;
  let guard = 0;
  while (isNonBusinessDay(result, extraHolidays) && guard < 15) {
    result.setUTCDate(result.getUTCDate() + step);
    guard += 1;
  }
  return result;
}

export function computeObligationDueDate(
  year: number,
  month1Based: number,
  day: number,
  adjust: BusinessDayAdjust,
  extraHolidays?: ReadonlySet<string>,
): string {
  const lastDay = new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
  const clampedDay = Math.min(Math.max(1, day), lastDay);
  const base = new Date(Date.UTC(year, month1Based - 1, clampedDay));
  const adjusted = adjustToBusinessDay(base, adjust, extraHolidays);
  return adjusted.toISOString().slice(0, 10);
}

export function computeObligationStatus(
  storedStatus: ObligationStatus,
  dueDateIso: string,
  todayIso: string,
): ObligationStatus {
  if (storedStatus === 'done') return 'done';
  return dueDateIso < todayIso ? 'late' : 'pending';
}

export function daysUntilDate(dueDateIso: string, todayIso: string): number {
  const due = new Date(`${dueDateIso}T00:00:00Z`).getTime();
  const today = new Date(`${todayIso}T00:00:00Z`).getTime();
  return Math.round((due - today) / (24 * 60 * 60 * 1000));
}

export interface ObligationTemplateRule {
  id: string;
  code: string;
  name: string;
  day: number;
  frequency?: ObligationFrequency;
  due_months?: number[];
  competence_offset?: number;
  business_day_adjust: BusinessDayAdjust;
  regimes: TaxRegime[];
  target_scope?: ObligationTargetScope;
  target_client_ids?: string[];
  active: boolean;
}

export function computeCompetenceForDueMonth(
  year: number,
  month1Based: number,
  competenceOffset = 0,
): string {
  if (competenceOffset === -12) {
    return `${year - 1}`;
  }
  if (competenceOffset === -1) {
    const prevMonth = month1Based === 1 ? 12 : month1Based - 1;
    const prevYear = month1Based === 1 ? year - 1 : year;
    return `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
  }
  return `${year}-${String(month1Based).padStart(2, '0')}`;
}

export function isObligationDueInMonth(
  tpl: Pick<ObligationTemplateRule, 'frequency' | 'due_months'>,
  month1Based: number,
): boolean {
  if (tpl.frequency === 'once') return false;
  if (Array.isArray(tpl.due_months) && tpl.due_months.length > 0) {
    return tpl.due_months.includes(month1Based);
  }
  const freq = tpl.frequency || 'monthly';
  if (freq === 'quarterly') {
    return month1Based === 1 || month1Based === 4 || month1Based === 7 || month1Based === 10;
  }
  if (freq === 'yearly') {
    return month1Based === 5;
  }
  return true;
}

export function doesTemplateApplyToClient(
  tpl: Pick<ObligationTemplateRule, 'regimes' | 'target_scope' | 'target_client_ids'>,
  clientId: string,
  taxRegime: TaxRegime,
): boolean {
  if (tpl.target_scope === 'selected_clients') {
    return Array.isArray(tpl.target_client_ids) && tpl.target_client_ids.includes(clientId);
  }
  return tpl.regimes.includes(taxRegime);
}

export function generateObligationsForClient(params: {
  clientId: string;
  taxRegime: TaxRegime;
  templates: ObligationTemplateRule[];
  year: number;
  month1Based: number;
  extraHolidays?: ReadonlySet<string>;
}): { template_id: string; code: string; name: string; competence: string; due_date: string }[] {
  const { clientId, taxRegime, templates, year, month1Based, extraHolidays } = params;

  return templates
    .filter(
      (tpl) =>
        tpl.active &&
        doesTemplateApplyToClient(tpl, clientId, taxRegime) &&
        isObligationDueInMonth(tpl, month1Based),
    )
    .map((tpl) => ({
      template_id: tpl.id,
      code: tpl.code,
      name: tpl.name,
      competence: computeCompetenceForDueMonth(year, month1Based, tpl.competence_offset ?? 0),
      due_date: computeObligationDueDate(
        year,
        month1Based,
        tpl.day,
        tpl.business_day_adjust,
        extraHolidays,
      ),
    }));
}

export function validateRequestFormData(
  fields: RequestTypeField[],
  data: Record<string, unknown>,
): { field: string; message: string }[] {
  const errors: { field: string; message: string }[] = [];

  for (const f of fields) {
    const val = data[f.key];
    const empty =
      val === undefined ||
      val === null ||
      (typeof val === 'string' && val.trim() === '');

    if (f.required && empty) {
      errors.push({ field: f.key, message: `O campo "${f.label}" é obrigatório.` });
      continue;
    }

    if (empty) continue;

    if (f.field_type === 'number') {
      const num = Number(val);
      if (Number.isNaN(num)) {
        errors.push({ field: f.key, message: `O campo "${f.label}" deve ser um número válido.` });
      }
    } else if (f.field_type === 'select' && f.options && f.options.length > 0) {
      if (!f.options.includes(String(val))) {
        errors.push({ field: f.key, message: `Opção inválida para "${f.label}".` });
      }
    }
  }

  return errors;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatIsoDateBr(isoDate: string): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-');
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}/${y}`;
}

export function buildReminderMessage(params: {
  channel: 'email' | 'whatsapp';
  clientName: string;
  obligationCode: string;
  obligationName: string;
  competence: string;
  dueDateIso: string;
  daysRemaining: number;
}): string {
  const dueBr = formatIsoDateBr(params.dueDateIso);
  const urgency =
    params.daysRemaining < 0
      ? `venceu há ${Math.abs(params.daysRemaining)} dia(s)`
      : params.daysRemaining === 0
        ? 'vence hoje'
        : params.daysRemaining === 1
          ? 'vence amanhã'
          : `vence em ${params.daysRemaining} dias`;

  if (params.channel === 'whatsapp') {
    return `Olá, ${params.clientName}! Lembrete ContaCRM: a obrigação fiscal ${params.obligationCode} (${params.obligationName} — comp. ${params.competence}) ${urgency} (${dueBr}). Acesse o Portal do Cliente para consultar a guia e enviar comprovantes.`;
  }

  return `Prezado(a) ${params.clientName}, informamos que a obrigação tributária ${params.obligationCode} (${params.obligationName}, competência ${params.competence}) ${urgency}, com data limite em ${dueBr}. As guias e documentos estão disponíveis no seu Portal do Cliente ContaCRM.`;
}

export interface AutomationObligationInput {
  id: string;
  client_id: string;
  client_name: string;
  client_email: string;
  client_phone: string;
  template_id: string;
  code: string;
  name: string;
  competence: string;
  due_date: string;
  status: ObligationStatus;
  department_id: string;
  department_manager_id: string | null;
  reminder_days_before: number;
  reminder_channels: ('email' | 'whatsapp')[];
  auto_task_days_before: number;
  delivery_mode?: ObligationDeliveryMode;
  published_to_client_at?: string | null;
  client_paid_at?: string | null;
  client_reminder_days_before?: number;
}

export interface PlannedReminder {
  obligation_id: string;
  client_id: string;
  channel: 'email' | 'whatsapp';
  recipient: string;
  message: string;
  trigger_days_before: number;
}

export interface PlannedFiscalTask {
  obligation_id: string;
  client_id: string;
  department_id: string;
  assignee_id: string | null;
  routing_reason: RoutingResult['reason'];
  title: string;
  description: string;
  due_date: string;
  priority: 'NORMAL' | 'HIGH' | 'URGENT';
}

export function evaluateDeadlineAutomations(params: {
  obligations: AutomationObligationInput[];
  todayIso: string;
  existingReminderKeys: Set<string>;
  existingTaskObligationIds: Set<string>;
  assignments: RoutingAssignment[];
  employees: RoutingEmployee[];
}): { reminders: PlannedReminder[]; tasks: PlannedFiscalTask[] } {
  const {
    obligations,
    todayIso,
    existingReminderKeys,
    existingTaskObligationIds,
    assignments,
    employees,
  } = params;

  const reminders: PlannedReminder[] = [];
  const tasks: PlannedFiscalTask[] = [];
  const seenRem = new Set(existingReminderKeys);
  const seenTask = new Set(existingTaskObligationIds);

  for (const ob of obligations) {
    const daysRemaining = daysUntilDate(ob.due_date, todayIso);

    // Stage 2 (Client Reminder):
    // - Legacy (delivery_mode undefined): keep existing behavior for pending obligations.
    // - 'internal' / 'client_doc': never send overdue payment reminders to clients.
    // - 'client_tax': only remind client after guide is published and while unpaid.
    let shouldRemindClient = false;
    let effectiveTriggerDays = ob.reminder_days_before;
    if (ob.delivery_mode === undefined) {
      shouldRemindClient = ob.status !== 'done' && daysRemaining <= ob.reminder_days_before;
    } else if (ob.delivery_mode === 'client_tax') {
      effectiveTriggerDays = ob.client_reminder_days_before ?? ob.reminder_days_before;
      shouldRemindClient =
        Boolean(ob.published_to_client_at) &&
        !ob.client_paid_at &&
        daysRemaining <= effectiveTriggerDays;
    }

    if (shouldRemindClient) {
      for (const channel of ob.reminder_channels) {
        const key = `${ob.id}:${channel}`;
        if (seenRem.has(key)) continue;
        const recipient = channel === 'email' ? ob.client_email.trim() : ob.client_phone.trim();
        if (!recipient) continue;

        seenRem.add(key);
        reminders.push({
          obligation_id: ob.id,
          client_id: ob.client_id,
          channel,
          recipient,
          message: buildReminderMessage({
            channel,
            clientName: ob.client_name,
            obligationCode: ob.code,
            obligationName: ob.name,
            competence: ob.competence,
            dueDateIso: ob.due_date,
            daysRemaining,
          }),
          trigger_days_before: effectiveTriggerDays,
        });
      }
    }

    // Stage 1 (Internal Production Task): only for obligations not yet completed by office
    if (ob.status === 'done') continue;

    if (daysRemaining <= ob.auto_task_days_before && !seenTask.has(ob.id)) {
      seenTask.add(ob.id);
      const routing = routeRequestAssignee({
        clientId: ob.client_id,
        departmentId: ob.department_id,
        departmentManagerId: ob.department_manager_id,
        assignments,
        employees,
      });
      const priority: 'NORMAL' | 'HIGH' | 'URGENT' =
        daysRemaining <= 1 ? 'URGENT' : daysRemaining <= 3 ? 'HIGH' : 'NORMAL';

      tasks.push({
        obligation_id: ob.id,
        client_id: ob.client_id,
        department_id: ob.department_id,
        assignee_id: routing.assignee_id,
        routing_reason: routing.reason,
        title: `Apurar e entregar ${ob.code} — ${ob.client_name}`,
        description: `Tarefa gerada automaticamente para ${ob.name} (competência ${ob.competence}) com vencimento em ${formatIsoDateBr(ob.due_date)}. Conferir documentos do cliente no portal, gerar guia e registrar conclusão.`,
        due_date: ob.due_date,
        priority,
      });
    }
  }

  return { reminders, tasks };
}

/* ---- NATIVE EMAIL, SHARE ROLE & FORMS HELPERS ---- */

const SIMPLE_EMAIL_RE = /^[^\s@<>()[\]\\,;:"\r\n]+@[^\s@<>()[\]\\,;:"\r\n]+\.[^\s@<>()[\]\\,;:"\r\n]{2,}$/;

export function isValidEmail(raw: string): boolean {
  const email = (raw || '').trim();
  if (!email || email.length > 254) return false;
  if (/[\r\n]/.test(email)) return false;
  return SIMPLE_EMAIL_RE.test(email);
}

export function sanitizeEmailHeader(value: string): string {
  return (value || '').replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Derives native share link permission role ('none' | 'reader' | 'writer') from client RBAC.
 */
export function deriveShareRoleFromPermissions(perms: {
  can_view: boolean;
  can_upload: boolean;
  can_create_folder: boolean;
}): 'none' | 'reader' | 'writer' {
  if (!perms.can_view) return 'none';
  if (perms.can_upload || perms.can_create_folder) return 'writer';
  return 'reader';
}

export function addCalendarDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

export function slugifyFormTitle(title: string): string {
  const base = (title || 'formulario')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || 'formulario';
}

/**
 * Validates answers submitted for a NativeFormQuestion[] schema and returns normalized structured answers.
 */
export function validateNativeFormSubmission(
  questions: NativeFormQuestion[],
  rawAnswers: Record<string, unknown>,
): { valid: boolean; errors: { field: string; message: string }[]; normalized: FormSubmissionAnswer[] } {
  const errors: { field: string; message: string }[] = [];
  const normalized: FormSubmissionAnswer[] = [];

  for (const q of questions) {
    const val = rawAnswers[q.id];
    const qTitle = q.title || (q as any).label || q.id;
    let formatted = '';
    let isEmpty = false;

    if (q.type === 'CHECKBOX' || (q.type as string) === 'checkbox') {
      const arr = Array.isArray(val)
        ? val.map((v) => String(v).trim()).filter(Boolean)
        : typeof val === 'string' && val.trim()
          ? [val.trim()]
          : [];
      isEmpty = arr.length === 0;
      formatted = arr.join(', ');
    } else {
      formatted = val === undefined || val === null ? '' : String(val).trim();
      isEmpty = formatted === '';
    }

    if (q.required && isEmpty) {
      errors.push({ field: q.id, message: `A pergunta "${qTitle}" é obrigatória.` });
      continue;
    }

    if (
      !isEmpty &&
      (q.type === 'MULTIPLE_CHOICE' || q.type === 'DROPDOWN' || (q.type as string) === 'select') &&
      Array.isArray(q.options) &&
      q.options.length > 0
    ) {
      if (!q.options.includes(formatted)) {
        errors.push({ field: q.id, message: `Opção inválida selecionada em "${qTitle}".` });
        continue;
      }
    }

    normalized.push({
      question_id: q.id,
      question_title: qTitle,
      answer: formatted || '—',
    });
  }

  return { valid: errors.length === 0, errors, normalized };
}

export const formatBrazilianDocument = formatDocument;
export const validateCpf = validateCPF;
export const validateAlphanumericCnpj = validateCNPJ;

export function validateBrazilianDocument(
  raw: string,
  expectedType?: 'PF' | 'PJ' | DocumentType,
): { valid: boolean; type?: 'PF' | 'PJ'; normalized: string; formatted: string; error?: string } {
  const normalized = normalizeDocument(raw);
  const inferredType: DocumentType =
    expectedType === 'PF' || expectedType === 'CPF'
      ? 'CPF'
      : expectedType === 'PJ' || expectedType === 'CNPJ'
        ? 'CNPJ'
        : normalized.length <= 11
          ? 'CPF'
          : 'CNPJ';

  const res = validateDocument(inferredType, raw);
  return {
    valid: res.valid,
    type: inferredType === 'CPF' ? 'PF' : 'PJ',
    normalized: res.normalized,
    formatted: res.valid ? formatDocument(res.normalized) : raw,
    error: res.error,
  };
}

export function shouldDispatchReminder(dueDateYmd: string, triggerDays: number[], now = new Date()): number | null {
  const todayIso = now.toISOString().slice(0, 10);
  const diffDays = daysUntilDate(dueDateYmd, todayIso);
  if (triggerDays.includes(diffDays)) return diffDays;
  return null;
}

export type ThemePreference = 'light' | 'dark' | 'auto_time';

export function isNightHour(
  date: Date = new Date(),
  nightStartHour = 18,
  dayStartHour = 6,
): boolean {
  const hour = date.getHours();
  return hour >= nightStartHour || hour < dayStartHour;
}

export function resolveThemeIsDark(
  preference: ThemePreference,
  date: Date = new Date(),
): boolean {
  if (preference === 'dark') return true;
  if (preference === 'light') return false;
  return isNightHour(date);
}

export interface ResolutionReportInputRequest {
  department_id: string;
  status: RequestStatus;
  created_at: string;
  closed_at: string | null;
  due_at: string;
  sla_days?: number;
}

export interface DepartmentResolutionSummary {
  department_id: string;
  department_name: string;
  completed_count: number;
  open_count: number;
  overdue_count: number;
  avg_resolution_hours: number;
  min_resolution_hours: number;
  max_resolution_hours: number;
  sla_target_hours: number;
  sla_compliance_pct: number;
  bottleneck_level: 'normal' | 'attention' | 'critical';
}

export function computeDepartmentResolutionMetrics(
  departments: { department_id: string; name: string }[],
  requests: ResolutionReportInputRequest[],
  now: Date = new Date(),
): {
  overall_avg_resolution_hours: number;
  by_department: DepartmentResolutionSummary[];
} {
  const allCompletedDurations: number[] = [];

  const byDepartment: DepartmentResolutionSummary[] = departments.map((dept) => {
    const deptReqs = requests.filter((r) => r.department_id === dept.department_id);
    const completed = deptReqs.filter((r) => r.status === 'DONE' && r.closed_at);
    const open = deptReqs.filter((r) => r.status !== 'DONE' && r.status !== 'CANCELLED');
    const overdue = open.filter(
      (r) => computeSlaStatus(r.status, r.due_at, now) === 'late',
    );

    const durations: number[] = [];
    let onTimeCount = 0;
    let totalSlaHours = 0;

    for (const r of completed) {
      const createdMs = new Date(r.created_at).getTime();
      const closedMs = new Date(r.closed_at!).getTime();
      if (!Number.isNaN(createdMs) && !Number.isNaN(closedMs) && closedMs >= createdMs) {
        const hours = (closedMs - createdMs) / 3_600_000;
        durations.push(hours);
        allCompletedDurations.push(hours);
      }
      const dueMs = new Date(r.due_at).getTime();
      if (!Number.isNaN(dueMs) && !Number.isNaN(closedMs) && closedMs <= dueMs) {
        onTimeCount += 1;
      }
      totalSlaHours += Math.max(1, Number(r.sla_days || 3)) * 24;
    }

    const avgHours =
      durations.length > 0
        ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 10) / 10
        : 0;
    const minHours =
      durations.length > 0 ? Math.round(Math.min(...durations) * 10) / 10 : 0;
    const maxHours =
      durations.length > 0 ? Math.round(Math.max(...durations) * 10) / 10 : 0;
    const slaTargetHours =
      completed.length > 0 ? Math.round(totalSlaHours / completed.length) : 72;
    const slaCompliancePct =
      completed.length > 0 ? Math.round((onTimeCount / completed.length) * 100) : 100;

    let bottleneckLevel: 'normal' | 'attention' | 'critical' = 'normal';
    if (
      overdue.length > 0 ||
      (completed.length > 0 && (avgHours > slaTargetHours || slaCompliancePct < 75))
    ) {
      bottleneckLevel = 'critical';
    } else if (
      completed.length > 0 &&
      (avgHours >= slaTargetHours * 0.75 || slaCompliancePct < 90)
    ) {
      bottleneckLevel = 'attention';
    }

    return {
      department_id: dept.department_id,
      department_name: dept.name,
      completed_count: completed.length,
      open_count: open.length,
      overdue_count: overdue.length,
      avg_resolution_hours: avgHours,
      min_resolution_hours: minHours,
      max_resolution_hours: maxHours,
      sla_target_hours: slaTargetHours,
      sla_compliance_pct: slaCompliancePct,
      bottleneck_level: bottleneckLevel,
    };
  });

  byDepartment.sort((a, b) => {
    if (b.avg_resolution_hours !== a.avg_resolution_hours) {
      return b.avg_resolution_hours - a.avg_resolution_hours;
    }
    return b.overdue_count - a.overdue_count;
  });

  const overallAvg =
    allCompletedDurations.length > 0
      ? Math.round(
          (allCompletedDurations.reduce((a, b) => a + b, 0) / allCompletedDurations.length) * 10,
        ) / 10
      : 0;

  return {
    overall_avg_resolution_hours: overallAvg,
    by_department: byDepartment,
  };
}

export function formatResolutionDuration(hours: number): string {
  if (!Number.isFinite(hours) || hours <= 0) return '—';
  if (hours < 24) {
    return `${hours.toFixed(1).replace('.', ',')}h`;
  }
  const days = Math.floor(hours / 24);
  const remHours = Math.round(hours % 24);
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

export function getInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatMessageTimestampBr(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return formatIsoDateBr(iso);
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${day}/${month} às ${hours}:${minutes}`;
}

export type ChatMessageFilter = 'all' | 'public' | 'internal';

export function filterRequestMessages<T extends { is_internal: boolean }>(
  messages: T[],
  filter: ChatMessageFilter,
): T[] {
  if (filter === 'public') return messages.filter((m) => !m.is_internal);
  if (filter === 'internal') return messages.filter((m) => m.is_internal);
  return messages;
}

export interface RequestQueueFilterInput {
  statusFilter: string;
  departmentFilter: string;
  expiring4hOnly: boolean;
  searchQuery?: string;
}

export function filterServiceRequests<
  T extends {
    protocol: string;
    status: RequestStatus;
    department_id: string;
    due_at: string;
    request_type_name?: string;
    client_name?: string;
    department_name?: string;
    assignee_name?: string | null;
  },
>(requests: T[], filters: RequestQueueFilterInput, now = new Date()): T[] {
  const q = String(filters.searchQuery || '')
    .trim()
    .toLowerCase();

  return requests.filter((r) => {
    if (filters.statusFilter !== 'ALL' && r.status !== filters.statusFilter) {
      return false;
    }
    if (filters.departmentFilter !== 'ALL' && r.department_id !== filters.departmentFilter) {
      return false;
    }
    if (filters.expiring4hOnly && !isSlaExpiringWithinHours(r.status, r.due_at, 4, now)) {
      return false;
    }
    if (q) {
      const haystack = [
        r.protocol,
        r.request_type_name,
        r.client_name,
        r.department_name,
        r.assignee_name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

export interface EmployeeScopeActor {
  user_id: string;
  role: UserRole;
  is_manager: boolean;
  view_all_scope?: boolean;
  employee_id: string | null;
  department_id?: string | null;
  client_id?: string | null;
}

export interface RequestScopeTarget {
  client_id: string;
  department_id?: string | null;
  assignee_id?: string | null;
  created_by?: string | null;
}

export interface FiscalTaskScopeTarget {
  client_id?: string | null;
  department_id?: string | null;
  assignee_id?: string | null;
}

export interface ObligationScopeTarget {
  client_id: string;
  department_id?: string | null;
}

/**
 * Returns true if the user can view records across the entire office without
 * employee-level filtering: Administrators, Department Managers, or employees
 * with explicit `view_all_scope` configured.
 */
export function hasUnrestrictedEmployeeScope(
  actor: Pick<EmployeeScopeActor, 'role' | 'is_manager' | 'view_all_scope'>,
): boolean {
  if (actor.role === 'admin') return true;
  if (actor.role === 'client_user') return false;
  return Boolean(actor.is_manager || actor.view_all_scope);
}

/**
 * Returns true if the user is a standard internal employee whose screens and
 * API responses must be strictly filtered to records related to their registration.
 */
export function isScopedEmployee(
  actor: Pick<EmployeeScopeActor, 'role' | 'is_manager' | 'view_all_scope'>,
): boolean {
  return actor.role === 'employee' && !hasUnrestrictedEmployeeScope(actor);
}

export function canEmployeeAccessRequestRecord(
  actor: EmployeeScopeActor,
  record: RequestScopeTarget,
  accessibleClientIds: ReadonlySet<string>,
): boolean {
  if (hasUnrestrictedEmployeeScope(actor)) return true;
  if (actor.role === 'client_user') {
    return Boolean(actor.client_id && record.client_id === actor.client_id);
  }
  if (actor.employee_id && record.assignee_id && record.assignee_id === actor.employee_id) {
    return true;
  }
  if (record.created_by && record.created_by === actor.user_id) {
    return true;
  }
  if (
    !record.assignee_id &&
    actor.department_id &&
    record.department_id === actor.department_id &&
    accessibleClientIds.has(record.client_id)
  ) {
    return true;
  }
  return false;
}

export function canEmployeeAccessFiscalTaskRecord(
  actor: EmployeeScopeActor,
  task: FiscalTaskScopeTarget,
  accessibleClientIds: ReadonlySet<string>,
): boolean {
  if (hasUnrestrictedEmployeeScope(actor)) return true;
  if (actor.role === 'client_user') {
    return Boolean(actor.client_id && task.client_id === actor.client_id);
  }
  if (actor.employee_id && task.assignee_id && task.assignee_id === actor.employee_id) {
    return true;
  }
  if (
    !task.assignee_id &&
    actor.department_id &&
    task.department_id === actor.department_id &&
    task.client_id &&
    accessibleClientIds.has(task.client_id)
  ) {
    return true;
  }
  return false;
}

export function canEmployeeAccessObligationRecord(
  actor: EmployeeScopeActor,
  obligation: ObligationScopeTarget,
  accessibleClientIds: ReadonlySet<string>,
): boolean {
  if (hasUnrestrictedEmployeeScope(actor)) return true;
  if (actor.role === 'client_user') {
    return Boolean(actor.client_id && obligation.client_id === actor.client_id);
  }
  if (!accessibleClientIds.has(obligation.client_id)) {
    return false;
  }
  if (obligation.department_id && actor.department_id) {
    return obligation.department_id === actor.department_id;
  }
  return true;
}

/**
 * Resolves the default department filter for an active user.
 * Internal employees automatically default to their own registered department
 * when available; client portal users or users without a department default to 'ALL'.
 */
export function getDefaultDepartmentFilter(
  actor: Pick<EmployeeScopeActor, 'role' | 'department_id'> | null | undefined,
  availableDepartmentIds?: Iterable<string>,
): string {
  if (!actor || actor.role === 'client_user' || !actor.department_id) {
    return 'ALL';
  }
  if (availableDepartmentIds) {
    const allowed = new Set(availableDepartmentIds);
    if (allowed.size > 0 && !allowed.has(actor.department_id)) {
      return 'ALL';
    }
  }
  return actor.department_id;
}

/**
 * Filters a list of records by department_id.
 * When `includeUnassigned` is true, records with null/empty department_id are preserved.
 */
export function filterByDepartment<T extends { department_id?: string | null }>(
  items: T[],
  departmentFilter: string,
  includeUnassigned = false,
): T[] {
  if (!departmentFilter || departmentFilter === 'ALL') return items;
  return items.filter((item) => {
    if (!item.department_id) return includeUnassigned;
    return item.department_id === departmentFilter;
  });
}

/**
 * Filters clients to those assigned to the selected department.
 */
export function filterClientsByDepartment<
  T extends { assignments?: { department_id: string }[] },
>(clients: T[], departmentFilter: string): T[] {
  if (!departmentFilter || departmentFilter === 'ALL') return clients;
  return clients.filter((c) =>
    Array.isArray(c.assignments) &&
    c.assignments.some((a) => a.department_id === departmentFilter),
  );
}

/**
 * Resolves the default landing screen for a user on login / root visit.
 * - Client users always land on the unified Client Portal ('dash').
 * - Office users respect explicit `default_start_view` if configured.
 * - Under 'auto': admins and department managers land on 'dash' (Painel Operacional),
 *   while analysts ('employee' without manager role) land directly on 'cal' (Agenda Fiscal).
 */
export function resolveDefaultStartView(user: {
  role?: string;
  is_manager?: boolean;
  default_start_view?: string | null;
}): 'dash' | 'cal' | 'reqs' | 'docs' | 'clients' {
  if (user.role === 'client_user') return 'dash';
  const pref = user.default_start_view;
  if (pref === 'dash' || pref === 'cal' || pref === 'reqs' || pref === 'docs' || pref === 'clients') {
    return pref;
  }
  if (user.role === 'employee' && !user.is_manager) {
    return 'cal';
  }
  return 'dash';
}

/**
 * Resolves the default view mode inside Agenda Fiscal ('calendar' | 'matrix' | 'list').
 * - Respects explicit `default_fiscal_view` when configured.
 * - Under 'auto': analysts default to 'calendar' (daily/weekly due-date focus),
 *   while admins/managers default to 'matrix'.
 */
export function resolveDefaultFiscalView(user: {
  role?: string;
  is_manager?: boolean;
  default_fiscal_view?: string | null;
}): 'calendar' | 'matrix' | 'list' {
  const pref = user.default_fiscal_view;
  if (pref === 'calendar' || pref === 'matrix' || pref === 'list') {
    return pref;
  }
  if (user.role === 'employee' && !user.is_manager) {
    return 'calendar';
  }
  return 'matrix';
}
