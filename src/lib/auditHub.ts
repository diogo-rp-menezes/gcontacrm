import type {
  AuditActionCategory,
  AuditLog,
  AuditLogsQueryParams,
  AuditLogSummary,
  AuditSeverity,
} from '../types/crm';

export const AUDIT_CATEGORIES: AuditActionCategory[] = [
  'SEGURANCA',
  'CLIENTES',
  'SOLICITACOES',
  'DOCUMENTOS',
  'OBRIGACOES',
  'COMUNICACAO',
  'FORMULARIOS',
  'SISTEMA',
];

export const AUDIT_CATEGORY_LABELS: Record<AuditActionCategory, string> = {
  SEGURANCA: 'Segurança',
  CLIENTES: 'Clientes',
  SOLICITACOES: 'Solicitações',
  DOCUMENTOS: 'Documentos',
  OBRIGACOES: 'Obrigações',
  COMUNICACAO: 'Comunicação',
  FORMULARIOS: 'Formulários',
  SISTEMA: 'Sistema',
};

export const AUDIT_SEVERITY_LABELS: Record<AuditSeverity, string> = {
  critical: 'Crítico',
  warning: 'Atenção',
  info: 'Informativo',
};

const SENSITIVE_KEY_PATTERN =
  /(password|password_hash|smtp_pass|totp_secret|secret|access_token|refresh_token|mfa_token|api_key|private_key)/i;

export function redactSensitiveAuditData(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => redactSensitiveAuditData(item));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[OCULTADO]';
      } else {
        out[k] = redactSensitiveAuditData(v);
      }
    }
    return out;
  }
  return value;
}

export function categorizeAuditAction(action: string, entityType = ''): AuditActionCategory {
  const a = String(action || '').toLowerCase();
  const e = String(entityType || '').toLowerCase();

  if (
    a.startsWith('auth.') ||
    a.startsWith('user.') ||
    a.startsWith('totp.') ||
    a.startsWith('mfa.') ||
    a.startsWith('audit.') ||
    e === 'auth' ||
    e === 'user' ||
    e === 'audit_log'
  ) {
    return 'SEGURANCA';
  }
  if (a.startsWith('client.') || a.startsWith('client_note.') || e === 'client' || e === 'client_note') {
    return 'CLIENTES';
  }
  if (a.startsWith('request.') || a.startsWith('meeting.') || e === 'request' || e === 'meeting') {
    return 'SOLICITACOES';
  }
  if (
    a.startsWith('document.') ||
    a.startsWith('share.') ||
    a.startsWith('folder.') ||
    a.startsWith('pendency.') ||
    a.startsWith('vault.') ||
    e === 'document' ||
    e === 'document_share' ||
    e === 'document_pendency'
  ) {
    return 'DOCUMENTOS';
  }
  if (
    a.startsWith('obligation.') ||
    a.startsWith('fiscal_task.') ||
    e === 'obligation' ||
    e === 'fiscal_task'
  ) {
    return 'OBRIGACOES';
  }
  if (
    a.startsWith('outbox.') ||
    a.startsWith('email_template.') ||
    a.startsWith('email.') ||
    e === 'outbox_email' ||
    e === 'email_template'
  ) {
    return 'COMUNICACAO';
  }
  if (a.startsWith('form.') || a.startsWith('form_submission.') || e === 'native_form' || e === 'form_submission') {
    return 'FORMULARIOS';
  }
  return 'SISTEMA';
}

export function classifyAuditSeverity(action: string): AuditSeverity {
  const a = String(action || '').toLowerCase();
  if (
    a.includes('delete') ||
    a.includes('revoke') ||
    a.includes('reset') ||
    a.includes('failed') ||
    a.includes('denied') ||
    a.includes('bulk_') ||
    a.includes('config') ||
    a.includes('exported') ||
    a.includes('totp_disabled') ||
    a.includes('password')
  ) {
    return 'critical';
  }
  if (
    a.includes('update') ||
    a.includes('status_changed') ||
    a.includes('reject') ||
    a.includes('reopen') ||
    a.includes('resend') ||
    a.includes('cancel') ||
    a.includes('reassign') ||
    a.includes('triage') ||
    a.includes('review') ||
    a.includes('convert')
  ) {
    return 'warning';
  }
  return 'info';
}

const ACTION_LABELS: Record<string, string> = {
  'auth.login': 'Login realizado',
  'auth.login_2fa': 'Login com verificação 2FA',
  'auth.logout': 'Sessão encerrada',
  'auth.login_failed': 'Tentativa de login negada',
  'auth.totp_enabled': '2FA ativado',
  'auth.totp_disabled': '2FA desativado',
  'audit.exported': 'Auditoria exportada',
  'client.created': 'Cliente cadastrado',
  'client.updated': 'Cliente atualizado',
  'client.permissions_updated': 'Permissões do cliente alteradas',
  'client_note.created': 'Nota interna criada',
  'client_note.updated': 'Nota interna atualizada',
  'client_note.deleted': 'Nota interna excluída',
  'request.created': 'Solicitação aberta',
  'request.updated': 'Solicitação atualizada',
  'request.status_changed': 'Status da solicitação alterado',
  'request.bulk_updated': 'Solicitações atualizadas em lote',
  'meeting.scheduled': 'Reunião agendada',
  'meeting.cancelled': 'Reunião cancelada',
  'document.upload': 'Documento enviado',
  'document.reviewed': 'Documento revisado',
  'document.bulk_reviewed': 'Documentos revisados em lote',
  'document.deleted': 'Documento excluído',
  'document.folder_created': 'Pasta criada no cofre',
  'share.created': 'Link de compartilhamento criado',
  'share.revoked': 'Link de compartilhamento revogado',
  'obligation.created': 'Obrigação criada',
  'obligation.completed': 'Obrigação concluída',
  'obligation.reopened': 'Obrigação reaberta',
  'obligation.reminder_sent': 'Lembrete de obrigação enviado',
  'obligation.bulk_completed': 'Obrigações concluídas em lote',
  'obligation.bulk_reopened': 'Obrigações reabertas em lote',
  'fiscal_task.created': 'Tarefa fiscal criada',
  'fiscal_task.auto_created': 'Tarefa fiscal gerada automaticamente',
  'fiscal_task.updated': 'Tarefa fiscal atualizada',
  'outbox.sent': 'Comunicado enviado',
  'outbox.resent': 'Comunicado reenviado',
  'outbox.bulk_sent': 'Comunicados disparados em lote',
  'outbox.bulk_resent': 'Comunicados reenviados em lote',
  'email_template.created': 'Modelo de e-mail criado',
  'email_template.updated': 'Modelo de e-mail atualizado',
  'email_template.deleted': 'Modelo de e-mail excluído',
  'form.created': 'Formulário criado',
  'form.updated': 'Formulário atualizado',
  'form_submission.triaged': 'Resposta triada',
  'form_submission.bulk_triaged': 'Respostas triadas em lote',
  'form_submission.converted': 'Resposta convertida em solicitação',
  'employee.created': 'Colaborador cadastrado',
  'employee.updated': 'Cadastro de colaborador atualizado',
  'employee.deleted': 'Colaborador removido',
  'employee.workload_reassigned': 'Carga de trabalho redistribuída',
  'employee.password_reset': 'Senha temporária redefinida',
  'request_type.created': 'Tipo de serviço criado',
  'request_type.updated': 'Tipo de serviço atualizado',
  'request_type.duplicated': 'Tipo de serviço duplicado',
  'request_type.inactivated': 'Tipo de serviço arquivado',
  'request_type.deleted': 'Tipo de serviço excluído',
  'department.created': 'Departamento criado',
  'department.updated': 'Departamento atualizado',
  'department.inactivated': 'Departamento arquivado',
  'department.deleted': 'Departamento excluído',
  'office.config_updated': 'Configurações do escritório alteradas',
  'office.vault_provisioned': 'Pastas padrão provisionadas',
  'system.demo_reset': 'Dados de exemplo restaurados',
};

export function formatAuditActionLabel(action: string): string {
  const key = String(action || '').toLowerCase();
  if (ACTION_LABELS[key]) return ACTION_LABELS[key];
  return String(action || 'Evento')
    .replace(/[._]/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

const ENTITY_LABELS: Record<string, string> = {
  client: 'Cliente',
  client_note: 'Nota Interna',
  request: 'Solicitação',
  document: 'Documento',
  document_share: 'Compartilhamento',
  document_pendency: 'Pendência Doc.',
  obligation: 'Obrigação',
  fiscal_task: 'Tarefa Fiscal',
  outbox_email: 'E-mail / Saída',
  email_template: 'Modelo de E-mail',
  native_form: 'Formulário',
  form_submission: 'Resposta',
  employee: 'Colaborador',
  department: 'Departamento',
  request_type: 'Tipo de Serviço',
  office_config: 'Configuração',
  audit_log: 'Auditoria',
  user: 'Usuário',
  system: 'Sistema',
};

export function formatEntityTypeLabel(entityType: string): string {
  const key = String(entityType || '').toLowerCase();
  if (ENTITY_LABELS[key]) return ENTITY_LABELS[key];
  return String(entityType || 'Registro')
    .replace(/[._]/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export interface AuditDiffEntry {
  field: string;
  before: string;
  after: string;
  changeType: 'added' | 'removed' | 'modified';
}

function formatDiffValue(val: unknown): string {
  if (val === undefined) return '—';
  if (val === null) return 'Nulo';
  if (typeof val === 'boolean') return val ? 'Sim' : 'Não';
  if (typeof val === 'string') return val.length > 0 ? val : '(vazio)';
  if (typeof val === 'number') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

export function computeAuditDiff(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
): AuditDiffEntry[] {
  const safeBefore = (before ? redactSensitiveAuditData(before) : {}) as Record<string, unknown>;
  const safeAfter = (after ? redactSensitiveAuditData(after) : {}) as Record<string, unknown>;

  const keys = Array.from(new Set([...Object.keys(safeBefore), ...Object.keys(safeAfter)])).sort();
  const diffs: AuditDiffEntry[] = [];

  for (const field of keys) {
    const hasBefore = Object.prototype.hasOwnProperty.call(safeBefore, field);
    const hasAfter = Object.prototype.hasOwnProperty.call(safeAfter, field);
    const bVal = hasBefore ? safeBefore[field] : undefined;
    const aVal = hasAfter ? safeAfter[field] : undefined;

    if (!hasBefore && hasAfter) {
      diffs.push({
        field,
        before: '—',
        after: formatDiffValue(aVal),
        changeType: 'added',
      });
    } else if (hasBefore && !hasAfter) {
      diffs.push({
        field,
        before: formatDiffValue(bVal),
        after: '—',
        changeType: 'removed',
      });
    } else {
      const bStr = JSON.stringify(bVal);
      const aStr = JSON.stringify(aVal);
      if (bStr !== aStr) {
        diffs.push({
          field,
          before: formatDiffValue(bVal),
          after: formatDiffValue(aVal),
          changeType: 'modified',
        });
      }
    }
  }
  return diffs;
}

export function summarizeAuditLogs(logs: AuditLog[], now: Date = new Date()): AuditLogSummary {
  const todayIso = now.toISOString().slice(0, 10);
  const actors = new Set<string>();
  let todayCount = 0;
  let withChangesCount = 0;
  let criticalCount = 0;

  for (const log of logs) {
    if (log.actor_user_id) actors.add(log.actor_user_id);
    if (String(log.created_at || '').slice(0, 10) === todayIso) todayCount++;
    if (log.before || log.after) withChangesCount++;
    if (classifyAuditSeverity(log.action) === 'critical') criticalCount++;
  }

  return {
    total: logs.length,
    today_count: todayCount,
    with_changes_count: withChangesCount,
    unique_actors: actors.size,
    critical_count: criticalCount,
  };
}

export function filterAuditLogs(logs: AuditLog[], filters: AuditLogsQueryParams): AuditLog[] {
  const q = (filters.search || '').trim().toLowerCase();
  const actorFilter = (filters.actor_user_id || '').trim();
  const catFilter = filters.category && filters.category !== 'ALL' ? filters.category : null;
  const entityFilter = (filters.entity_type || '').trim().toLowerCase();
  const actionFilter = (filters.action || '').trim().toLowerCase();
  const severityFilter = filters.severity && filters.severity !== 'ALL' ? filters.severity : null;
  const dateFrom = (filters.date_from || '').trim().slice(0, 10);
  const dateTo = (filters.date_to || '').trim().slice(0, 10);

  return logs.filter((log) => {
    if (actorFilter && log.actor_user_id !== actorFilter) return false;
    if (catFilter && categorizeAuditAction(log.action, log.entity_type) !== catFilter) return false;
    if (entityFilter && entityFilter !== 'all' && log.entity_type.toLowerCase() !== entityFilter) {
      return false;
    }
    if (actionFilter && actionFilter !== 'all' && log.action.toLowerCase() !== actionFilter) {
      return false;
    }
    if (severityFilter && classifyAuditSeverity(log.action) !== severityFilter) return false;

    const logDate = String(log.created_at || '').slice(0, 10);
    if (dateFrom && logDate < dateFrom) return false;
    if (dateTo && logDate > dateTo) return false;

    if (q) {
      const hay = [
        log.actor_name,
        log.action,
        formatAuditActionLabel(log.action),
        log.entity_type,
        formatEntityTypeLabel(log.entity_type),
        log.entity_id,
        log.ip,
        log.before ? JSON.stringify(log.before) : '',
        log.after ? JSON.stringify(log.after) : '',
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // Neutralize spreadsheet formula injection (=, +, -, @, TAB, CR)
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  const escaped = neutralized.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function buildAuditLogsCsv(logs: AuditLog[]): string {
  const headers = [
    'Data/Hora (ISO)',
    'Responsável',
    'Categoria',
    'Severidade',
    'Ação',
    'Código da Ação',
    'Entidade',
    'ID da Entidade',
    'IP',
    'Antes (JSON)',
    'Depois (JSON)',
  ];
  const lines: string[] = [headers.map((h) => sanitizeCsvCell(h)).join(',')];

  for (const log of logs) {
    const safeBefore = log.before ? JSON.stringify(redactSensitiveAuditData(log.before)) : '';
    const safeAfter = log.after ? JSON.stringify(redactSensitiveAuditData(log.after)) : '';
    const row = [
      log.created_at,
      log.actor_name,
      AUDIT_CATEGORY_LABELS[categorizeAuditAction(log.action, log.entity_type)],
      AUDIT_SEVERITY_LABELS[classifyAuditSeverity(log.action)],
      formatAuditActionLabel(log.action),
      log.action,
      formatEntityTypeLabel(log.entity_type),
      log.entity_id,
      log.ip || '',
      safeBefore,
      safeAfter,
    ];
    lines.push(row.map((cell) => sanitizeCsvCell(cell)).join(','));
  }

  return `\uFEFF${lines.join('\r\n')}`;
}
