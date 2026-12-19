import type { TeamActivityCategory, TeamActivityItem } from '../types/crm';

export const TEAM_ACTIVITY_LIMIT = 5;

const EXCLUDED_ACTION_PREFIXES = ['auth.', 'user.', 'system.'];

export function isOperationalTeamAction(action: string): boolean {
  const normalized = String(action || '').trim().toLowerCase();
  if (!normalized) return false;
  return !EXCLUDED_ACTION_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

export interface RawAuditActivityInput {
  id: string;
  actor_user_id: string;
  actor_name: string;
  department_id: string;
  department_name: string;
  action: string;
  entity_type: string;
  entity_id: string;
  entity_label?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  created_at: string;
}

function readStr(obj: Record<string, unknown> | null | undefined, key: string): string {
  if (!obj) return '';
  const val = obj[key];
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number') return String(val);
  return '';
}

function formatProtocolLabel(label: string | null | undefined, after?: Record<string, unknown> | null): string {
  const raw = (label || readStr(after, 'protocol')).trim();
  if (!raw) return 'solicitada';
  return raw.startsWith('#') ? raw : `#${raw}`;
}

export function formatTeamActivitySummary(input: {
  action: string;
  entity_type: string;
  entity_label?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}): { summary: string; category: TeamActivityCategory } {
  const action = String(input.action || '').trim();
  const label = (input.entity_label || '').trim();
  const after = input.after || null;
  const before = input.before || null;

  switch (action) {
    case 'request.status_changed': {
      const nextStatus = readStr(after, 'status').toUpperCase();
      const proto = formatProtocolLabel(label, after);
      if (nextStatus === 'DONE') {
        return { summary: `finalizou a solicitação ${proto}`, category: 'request' };
      }
      if (nextStatus === 'CANCELLED') {
        return { summary: `cancelou a solicitação ${proto}`, category: 'request' };
      }
      if (nextStatus === 'IN_PROGRESS') {
        return { summary: `iniciou o atendimento da solicitação ${proto}`, category: 'request' };
      }
      if (nextStatus === 'WAITING_CLIENT') {
        return { summary: `marcou a solicitação ${proto} como aguardando cliente`, category: 'request' };
      }
      return { summary: `atualizou o status da solicitação ${proto}`, category: 'request' };
    }
    case 'request.created': {
      const proto = formatProtocolLabel(label, after);
      return { summary: `abriu a solicitação ${proto}`, category: 'request' };
    }
    case 'request.attachment_uploaded': {
      const file = readStr(after, 'file') || readStr(after, 'name') || 'um anexo';
      const proto = formatProtocolLabel(label, after);
      return { summary: `enviou o anexo ${file} na solicitação ${proto}`, category: 'document' };
    }
    case 'request.form_submitted': {
      const proto = formatProtocolLabel(label, after);
      return { summary: `preencheu o formulário da solicitação ${proto}`, category: 'request' };
    }
    case 'request.meeting_scheduled': {
      const proto = formatProtocolLabel(label, after);
      return { summary: `agendou reunião na solicitação ${proto}`, category: 'request' };
    }
    case 'request.meeting_cancelled': {
      const proto = formatProtocolLabel(label, after);
      return { summary: `cancelou a reunião da solicitação ${proto}`, category: 'request' };
    }
    case 'request.report_pdf_exported':
      return { summary: 'exportou o relatório PDF de solicitações', category: 'request' };

    case 'document.upload':
    case 'document.public_upload': {
      const file = readStr(after, 'file') || readStr(after, 'name') || label || 'um documento';
      return { summary: `enviou o documento ${file}`, category: 'document' };
    }
    case 'document.folder_created': {
      const folder = readStr(after, 'name') || label || 'nova pasta';
      return { summary: `criou a pasta ${folder}`, category: 'document' };
    }
    case 'document.folders_bootstrapped': {
      const clientText = label ? ` de ${label}` : '';
      return { summary: `estruturou as pastas padrão${clientText}`, category: 'document' };
    }
    case 'document.visibility_changed': {
      const file = readStr(after, 'name') || label || 'um documento';
      return { summary: `alterou a visibilidade de ${file}`, category: 'document' };
    }
    case 'document.download':
    case 'document.public_download': {
      const file = readStr(after, 'name') || label || 'um documento';
      return { summary: `baixou o documento ${file}`, category: 'document' };
    }
    case 'document.deleted': {
      const file = readStr(before, 'name') || label || 'um documento';
      return { summary: `removeu o documento ${file}`, category: 'document' };
    }
    case 'share.created':
      return { summary: 'criou um link de compartilhamento de documentos', category: 'document' };
    case 'share.revoked':
      return { summary: 'revogou um link de compartilhamento', category: 'document' };

    case 'obligation.completed': {
      const ob = label || readStr(after, 'code') || 'fiscal';
      return { summary: `concluiu a obrigação ${ob}`, category: 'obligation' };
    }
    case 'obligation.reopened': {
      const ob = label || readStr(after, 'code') || 'fiscal';
      return { summary: `reabriu a obrigação ${ob}`, category: 'obligation' };
    }
    case 'obligation.reminder_sent': {
      const ob = label ? ` de ${label}` : '';
      return { summary: `enviou lembrete de obrigação${ob}`, category: 'obligation' };
    }
    case 'obligations.generated':
      return { summary: 'gerou as obrigações fiscais do período', category: 'obligation' };

    case 'fiscal_task.created':
    case 'fiscal_task.auto_created': {
      const title = readStr(after, 'title') || label || 'fiscal';
      return { summary: `criou a tarefa ${title}`, category: 'obligation' };
    }
    case 'fiscal_task.updated': {
      const title = readStr(after, 'title') || label || 'fiscal';
      const status = readStr(after, 'status').toUpperCase();
      if (status === 'DONE') {
        return { summary: `finalizou a tarefa ${title}`, category: 'obligation' };
      }
      if (status === 'IN_PROGRESS') {
        return { summary: `iniciou a tarefa ${title}`, category: 'obligation' };
      }
      return { summary: `atualizou a tarefa ${title}`, category: 'obligation' };
    }
    case 'fiscal_task.deleted': {
      const title = readStr(before, 'title') || label || 'fiscal';
      return { summary: `removeu a tarefa ${title}`, category: 'obligation' };
    }

    case 'client.created': {
      const name = readStr(after, 'trade_name') || readStr(after, 'legal_name') || label || 'novo cliente';
      return { summary: `cadastrou o cliente ${name}`, category: 'client' };
    }
    case 'client.updated': {
      const name = readStr(after, 'trade_name') || readStr(after, 'legal_name') || label || 'cliente';
      return { summary: `atualizou o cadastro de ${name}`, category: 'client' };
    }
    case 'client.inactivated': {
      const name = label || 'cliente';
      return { summary: `inativou o cliente ${name}`, category: 'client' };
    }
    case 'client.assignments_updated': {
      const name = label || 'cliente';
      return { summary: `atualizou responsáveis de ${name}`, category: 'client' };
    }
    case 'client.permissions_updated': {
      const name = label ? ` de ${label}` : '';
      return { summary: `atualizou permissões de documentos${name}`, category: 'client' };
    }

    case 'outbox.email_dispatched': {
      const to = readStr(after, 'to_email');
      return { summary: to ? `enviou e-mail para ${to}` : 'enviou um e-mail operacional', category: 'team' };
    }
    case 'native_form.created': {
      const title = readStr(after, 'title') || 'novo formulário';
      return { summary: `criou o formulário ${title}`, category: 'team' };
    }
    case 'native_form.updated': {
      const title = readStr(after, 'title') || 'formulário';
      return { summary: `atualizou o formulário ${title}`, category: 'team' };
    }
    case 'department.created':
    case 'department.updated':
      return { summary: 'atualizou a configuração de departamentos', category: 'team' };
    case 'employee.created':
    case 'employee.updated':
      return { summary: 'atualizou o cadastro de membro da equipe', category: 'team' };
    default: {
      const fallbackCategory: TeamActivityCategory =
        input.entity_type === 'request'
          ? 'request'
          : input.entity_type === 'document'
            ? 'document'
            : input.entity_type === 'obligation' || input.entity_type === 'fiscal_task'
              ? 'obligation'
              : input.entity_type === 'client'
                ? 'client'
                : 'team';
      return {
        summary: `registrou atualização em ${label || input.entity_type || 'registro'}`,
        category: fallbackCategory,
      };
    }
  }
}

export function buildTeamActivityItem(raw: RawAuditActivityInput): TeamActivityItem {
  const { summary, category } = formatTeamActivitySummary({
    action: raw.action,
    entity_type: raw.entity_type,
    entity_label: raw.entity_label,
    before: raw.before,
    after: raw.after,
  });

  return {
    id: raw.id,
    actor_user_id: raw.actor_user_id,
    actor_name: raw.actor_name,
    department_id: raw.department_id,
    department_name: raw.department_name,
    action: raw.action,
    entity_type: raw.entity_type,
    entity_id: raw.entity_id,
    entity_label: raw.entity_label ?? null,
    summary,
    category,
    created_at: raw.created_at,
  };
}

export function filterAndLimitTeamActivity(
  items: TeamActivityItem[],
  departmentFilter: string | null | undefined,
  limit = TEAM_ACTIVITY_LIMIT,
): TeamActivityItem[] {
  const normalizedFilter = (departmentFilter || '').trim();
  const seen = new Set<string>();
  const filtered: TeamActivityItem[] = [];

  for (const item of items) {
    if (!item || !item.id || seen.has(item.id)) continue;
    if (normalizedFilter && normalizedFilter !== 'ALL' && item.department_id !== normalizedFilter) {
      continue;
    }
    seen.add(item.id);
    filtered.push(item);
  }

  filtered.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return filtered.slice(0, Math.max(0, limit));
}

export function mergeLiveTeamActivity(
  current: TeamActivityItem[],
  incoming: TeamActivityItem,
  departmentFilter: string | null | undefined,
  limit = TEAM_ACTIVITY_LIMIT,
): TeamActivityItem[] {
  const normalizedFilter = (departmentFilter || '').trim();
  if (normalizedFilter && normalizedFilter !== 'ALL' && incoming.department_id !== normalizedFilter) {
    return filterAndLimitTeamActivity(current, departmentFilter, limit);
  }
  return filterAndLimitTeamActivity([incoming, ...current], departmentFilter, limit);
}

export function formatRelativeActivityTime(isoDate: string, now = new Date()): string {
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((now.getTime() - ts) / 1000));
  if (diffSec < 60) return 'agora';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `há ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `há ${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `há ${diffDays}d`;
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${mi}`;
}

export function getActorInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'EQ';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
