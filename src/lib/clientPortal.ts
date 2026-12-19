import type {
  ClientActionCategory,
  ClientActionItem,
  ClientActionUrgency,
  ClientDashboardData,
  ClientUpcomingMeeting,
  DocumentPendency,
  Obligation,
  ServiceRequest,
} from '../types/crm';

export interface ClientPortalSummary {
  total_pending_actions: number;
  urgent_actions_count: number;
  open_document_pendencies: number;
  submitted_document_pendencies: number;
  overdue_document_pendencies: number;
  waiting_client_requests: number;
  open_requests: number;
  pending_obligations: number;
  late_obligations: number;
  upcoming_obligations_7d: number;
  completed_obligations_total: number;
  compliance_rate_pct: number | null;
  upcoming_meetings_count: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const URGENCY_WEIGHT: Record<ClientActionUrgency, number> = {
  overdue: 0,
  waiting: 1,
  due_soon: 2,
  upcoming: 3,
  done: 4,
};

function startOfUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function parseDateMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

export function diffDaysFromToday(dateIso: string | null | undefined, now: Date = new Date()): number | null {
  if (!dateIso) return null;
  const trimmed = String(dateIso).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    const targetDay = Date.UTC(y, m - 1, d);
    return Math.round((targetDay - startOfUtcDay(now)) / MS_PER_DAY);
  }
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return null;
  const target = new Date(parsed);
  return Math.round((startOfUtcDay(target) - startOfUtcDay(now)) / MS_PER_DAY);
}

export function formatDueCountdownPt(dateIso: string | null | undefined, now: Date = new Date()): string {
  const days = diffDaysFromToday(dateIso, now);
  if (days === null) return 'Sem prazo definido';
  if (days < -1) return `Vencida há ${Math.abs(days)} dias`;
  if (days === -1) return 'Vencida há 1 dia';
  if (days === 0) return 'Vence hoje';
  if (days === 1) return 'Vence amanhã';
  return `Em ${days} dias`;
}

export function formatMeetingSchedulePt(startsAtIso: string | null | undefined, durationMin?: number | null): string {
  if (!startsAtIso) return 'Horário a confirmar';
  const parsed = Date.parse(startsAtIso);
  if (Number.isNaN(parsed)) return 'Horário a confirmar';
  const date = new Date(parsed);
  const formatted = new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
  return durationMin && durationMin > 0 ? `${formatted} • ${durationMin} min` : formatted;
}

export function normalizeSearchText(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function computeClientComplianceRate(obligations: Obligation[]): number | null {
  const total = obligations.length;
  if (total === 0) return null;
  const onTrack = obligations.filter((o) => o.status !== 'late').length;
  return Math.round((onTrack / total) * 100);
}

const CATEGORY_LABELS: Record<string, string> = {
  FISCAL: 'Fiscal',
  CONTABIL: 'Contábil',
  DP: 'DP',
  SOCIETARIO: 'Societário',
  FINANCEIRO: 'Financeiro',
  GERAL: 'Geral',
};

const SCOPE_LABELS: Record<string, string> = {
  FEDERAL: 'Federal',
  ESTADUAL: 'Estadual',
  MUNICIPAL: 'Municipal',
  TRABALHISTA: 'Trabalhista',
  PREVIDENCIARIO: 'Previdenciário',
  CONTABIL: 'Contábil',
};

export function formatCategoryLabel(category: string | null | undefined): string {
  if (!category) return 'Geral';
  const key = String(category).toUpperCase();
  return CATEGORY_LABELS[key] || category;
}

export function formatScopeLabel(scope: string | null | undefined): string {
  if (!scope) return '';
  const key = String(scope).toUpperCase();
  return SCOPE_LABELS[key] || scope;
}

export function formatObligationTitle(code: string, name: string): string {
  const cleanCode = String(code || '').trim();
  const cleanName = String(name || '').trim();
  if (!cleanCode) return cleanName;
  if (!cleanName) return cleanCode;
  const norm = (s: string) => s.toLowerCase().replace(/[\s/—–-]+/g, '');
  if (norm(cleanName).startsWith(norm(cleanCode))) {
    return cleanName;
  }
  return `${cleanCode} — ${cleanName}`;
}

export function isPriorityClientAction(item: ClientActionItem): boolean {
  if (item.kind === 'document_pendency' && item.pendency) {
    return (
      item.pendency.status === 'OPEN' &&
      (item.urgency === 'overdue' || item.urgency === 'due_soon')
    );
  }
  if (item.kind === 'request' && item.request) {
    return item.request.status === 'WAITING_CLIENT' || item.urgency === 'overdue';
  }
  if (item.kind === 'obligation' && item.obligation) {
    return item.obligation.status === 'late' || item.urgency === 'overdue';
  }
  return false;
}

function pendencyToAction(p: DocumentPendency, now: Date): ClientActionItem {
  const days = diffDaysFromToday(p.due_date, now);
  let urgency: ClientActionUrgency = 'upcoming';
  if (p.status === 'RESOLVED') {
    urgency = 'done';
  } else if (p.status === 'SUBMITTED') {
    urgency = 'waiting';
  } else if (days !== null && days < 0) {
    urgency = 'overdue';
  } else if (days !== null && days <= 3) {
    urgency = 'due_soon';
  } else {
    urgency = 'waiting';
  }

  const catLabel = formatCategoryLabel(p.category);
  return {
    id: `doc:${p.id}`,
    source_id: p.id,
    kind: 'document_pendency',
    title: p.title,
    subtitle: p.competence ? `${catLabel} • Competência ${p.competence}` : `Categoria ${catLabel}`,
    urgency,
    status_label:
      p.status === 'RESOLVED'
        ? 'Validado'
        : p.status === 'SUBMITTED'
          ? 'Em análise'
          : 'Envio pendente',
    due_date: p.due_date,
    countdown_label:
      p.status === 'RESOLVED'
        ? 'Concluído'
        : p.status === 'SUBMITTED'
          ? 'Aguardando conferência'
          : formatDueCountdownPt(p.due_date, now),
    action_label:
      p.status === 'OPEN'
        ? 'Enviar arquivo'
        : p.status === 'SUBMITTED'
          ? 'Ver status'
          : 'Ver detalhes',
    meta: p.note || p.requested_by_name || '',
    pendency: p,
  };
}

function requestToAction(r: ServiceRequest, now: Date): ClientActionItem {
  const days = diffDaysFromToday(r.due_at, now);
  let urgency: ClientActionUrgency = 'waiting';
  if (r.status === 'DONE' || r.status === 'CANCELLED') {
    urgency = 'done';
  } else if (r.sla_status === 'late' || (days !== null && days < 0)) {
    urgency = 'overdue';
  } else if (r.status === 'WAITING_CLIENT') {
    urgency = 'waiting';
  } else if (r.sla_status === 'at_risk' || (days !== null && days <= 2)) {
    urgency = 'due_soon';
  } else {
    urgency = 'upcoming';
  }

  return {
    id: `req:${r.id}`,
    source_id: r.id,
    kind: 'request',
    title: r.request_type_name || r.type_snapshot?.name || 'Solicitação',
    subtitle: `#${r.protocol} • ${r.department_name}`,
    urgency,
    status_label:
      r.status === 'WAITING_CLIENT'
        ? 'Aguardando você'
        : r.status === 'IN_PROGRESS'
          ? 'Em andamento'
          : r.status === 'OPEN'
            ? 'Aberta'
            : r.status === 'DONE'
              ? 'Concluída'
              : 'Cancelada',
    due_date: r.due_at,
    countdown_label:
      r.status === 'DONE' || r.status === 'CANCELLED'
        ? 'Encerrada'
        : formatDueCountdownPt(r.due_at, now),
    action_label: r.status === 'WAITING_CLIENT' ? 'Responder agora' : 'Abrir protocolo',
    meta: r.assignee_name ? `Responsável: ${r.assignee_name}` : 'Em triagem na equipe',
    request: r,
  };
}

function obligationToAction(o: Obligation, now: Date): ClientActionItem {
  const days = diffDaysFromToday(o.due_date, now);
  let urgency: ClientActionUrgency = 'upcoming';
  if (o.status === 'done') {
    urgency = 'done';
  } else if (o.status === 'late' || (days !== null && days < 0)) {
    urgency = 'overdue';
  } else if (days !== null && days <= 5) {
    urgency = 'due_soon';
  } else {
    urgency = 'upcoming';
  }

  const scopeLabel = formatScopeLabel(o.scope);
  return {
    id: `obl:${o.id}`,
    source_id: o.id,
    kind: 'obligation',
    title: formatObligationTitle(o.code, o.name),
    subtitle: `Competência ${o.competence}${scopeLabel ? ` • ${scopeLabel}` : ''}`,
    urgency,
    status_label:
      o.status === 'done'
        ? 'Entregue'
        : o.status === 'late'
          ? 'Em atraso'
          : 'Pendente',
    due_date: o.due_date,
    countdown_label: o.status === 'done' ? 'Concluída' : formatDueCountdownPt(o.due_date, now),
    action_label: 'Ver obrigação',
    meta: o.jurisdiction || scopeLabel || '',
    obligation: o,
  };
}

function meetingToAction(m: ClientUpcomingMeeting, now: Date): ClientActionItem {
  const days = diffDaysFromToday(m.starts_at, now);
  let urgency: ClientActionUrgency = 'upcoming';
  if (days !== null && days <= 0) {
    urgency = 'due_soon';
  }

  return {
    id: `mtg:${m.request_id}`,
    source_id: m.request_id,
    kind: 'meeting',
    title: m.title,
    subtitle: `Protocolo #${m.protocol} • ${m.department_name}`,
    urgency,
    status_label: 'Reunião agendada',
    due_date: m.starts_at,
    countdown_label: formatMeetingSchedulePt(m.starts_at, m.duration_min),
    action_label: 'Abrir sala',
    meta: m.created_by ? `Agendada por ${m.created_by}` : '',
    meeting: m,
  };
}

export function buildClientActionItems(
  data: ClientDashboardData,
  now: Date = new Date(),
  options?: { includeResolved?: boolean },
): ClientActionItem[] {
  const includeResolved = Boolean(options?.includeResolved);
  const items: ClientActionItem[] = [];

  for (const p of data.pending_documents || []) {
    if (!includeResolved && p.status === 'RESOLVED') continue;
    items.push(pendencyToAction(p, now));
  }

  for (const r of data.recent_requests || []) {
    const isActive = r.status === 'WAITING_CLIENT' || r.sla_status === 'late' || r.sla_status === 'at_risk';
    if (!includeResolved && !isActive && (r.status === 'DONE' || r.status === 'CANCELLED')) continue;
    if (r.status === 'WAITING_CLIENT' || r.status === 'OPEN' || r.status === 'IN_PROGRESS' || includeResolved) {
      items.push(requestToAction(r, now));
    }
  }

  for (const o of data.upcoming_obligations || []) {
    if (!includeResolved && o.status === 'done') continue;
    items.push(obligationToAction(o, now));
  }

  for (const m of data.upcoming_meetings || []) {
    items.push(meetingToAction(m, now));
  }

  return items.sort((a, b) => {
    const wDiff = URGENCY_WEIGHT[a.urgency] - URGENCY_WEIGHT[b.urgency];
    if (wDiff !== 0) return wDiff;
    const aMs = parseDateMs(a.due_date);
    const bMs = parseDateMs(b.due_date);
    if (aMs !== null && bMs !== null && aMs !== bMs) return aMs - bMs;
    if (aMs !== null && bMs === null) return -1;
    if (aMs === null && bMs !== null) return 1;
    return a.title.localeCompare(b.title, 'pt-BR');
  });
}

export function filterClientActions(
  items: ClientActionItem[],
  category: ClientActionCategory,
  query: string,
): ClientActionItem[] {
  const q = normalizeSearchText(query);
  return items.filter((item) => {
    if (category === 'URGENT' && !isPriorityClientAction(item)) {
      return false;
    }
    if (category === 'DOCUMENTS' && item.kind !== 'document_pendency') return false;
    if (category === 'REQUESTS' && item.kind !== 'request') return false;
    if (category === 'OBLIGATIONS' && item.kind !== 'obligation') return false;
    if (category === 'MEETINGS' && item.kind !== 'meeting') return false;

    if (!q) return true;
    const haystack = normalizeSearchText(
      [item.title, item.subtitle, item.status_label, item.meta || ''].join(' '),
    );
    return haystack.includes(q);
  });
}

export function summarizeClientPortal(
  data: ClientDashboardData,
  now: Date = new Date(),
): ClientPortalSummary {
  const pendencies = data.pending_documents || [];
  const obligations = data.upcoming_obligations || [];
  const requests = data.recent_requests || [];
  const meetings = data.upcoming_meetings || [];

  const openPendencies = pendencies.filter((p) => p.status === 'OPEN');
  const submittedPendencies = pendencies.filter((p) => p.status === 'SUBMITTED');
  const overduePendencies = openPendencies.filter((p) => {
    const d = diffDaysFromToday(p.due_date, now);
    return d !== null && d < 0;
  });

  const lateObligations = obligations.filter((o) => o.status === 'late').length;
  const pendingObligations = obligations.filter((o) => o.status === 'pending').length;
  const upcomingObligations7d = obligations.filter((o) => {
    if (o.status !== 'pending') return false;
    const d = diffDaysFromToday(o.due_date, now);
    return d !== null && d >= 0 && d <= 7;
  }).length;
  const completedObligations = obligations.filter((o) => o.status === 'done').length;

  const waitingRequests =
    data.waiting_client_requests ?? requests.filter((r) => r.status === 'WAITING_CLIENT').length;

  const totalPendingActions =
    openPendencies.length + waitingRequests + pendingObligations + lateObligations;
  const urgentActionsCount = buildClientActionItems(data, now).filter(isPriorityClientAction).length;

  return {
    total_pending_actions: totalPendingActions,
    urgent_actions_count: urgentActionsCount,
    open_document_pendencies: openPendencies.length,
    submitted_document_pendencies: submittedPendencies.length,
    overdue_document_pendencies: overduePendencies.length,
    waiting_client_requests: waitingRequests,
    open_requests: data.open_requests,
    pending_obligations: pendingObligations,
    late_obligations: lateObligations,
    upcoming_obligations_7d: upcomingObligations7d,
    completed_obligations_total: completedObligations,
    compliance_rate_pct: computeClientComplianceRate(obligations),
    upcoming_meetings_count: meetings.length,
  };
}
