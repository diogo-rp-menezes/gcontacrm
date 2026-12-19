import type {
  Client,
  ClientHealthLevel,
  ClientHealthMetrics,
  ClientHealthSummary,
  ClientNoteCategory,
  ClientRiskFlag,
} from '../types/crm';

export type PortfolioHealthFilter = 'ALL' | ClientHealthLevel | 'with_pending';
export type PortfolioSortMode = 'risk_desc' | 'pending_desc' | 'name_asc';

export const CLIENT_HEALTH_LABELS: Record<ClientHealthLevel, string> = {
  critical: 'Crítico',
  attention: 'Atenção',
  healthy: 'Em dia',
};

export const CLIENT_NOTE_CATEGORY_LABELS: Record<ClientNoteCategory, string> = {
  geral: 'Geral',
  fiscal: 'Fiscal',
  financeiro: 'Financeiro',
  risco: 'Risco',
  alinhamento: 'Alinhamento',
};

export const VALID_CLIENT_NOTE_CATEGORIES: readonly ClientNoteCategory[] = [
  'geral',
  'fiscal',
  'financeiro',
  'risco',
  'alinhamento',
];

export function isValidClientNoteCategory(value: unknown): value is ClientNoteCategory {
  return (
    typeof value === 'string' &&
    (VALID_CLIENT_NOTE_CATEGORIES as readonly string[]).includes(value)
  );
}

export function evaluateClientHealth(
  clientId: string,
  metrics: ClientHealthMetrics,
): ClientHealthSummary {
  const flags: ClientRiskFlag[] = [];

  if (metrics.late_obligations > 0) {
    flags.push({
      code: 'late_obligations',
      severity: 'critical',
      label:
        metrics.late_obligations === 1
          ? '1 obrigação fiscal em atraso'
          : `${metrics.late_obligations} obrigações fiscais em atraso`,
      count: metrics.late_obligations,
    });
  }

  if (metrics.late_requests > 0) {
    flags.push({
      code: 'late_requests',
      severity: 'critical',
      label:
        metrics.late_requests === 1
          ? '1 solicitação com SLA vencido'
          : `${metrics.late_requests} solicitações com SLA vencido`,
      count: metrics.late_requests,
    });
  }

  if (metrics.at_risk_requests > 0) {
    flags.push({
      code: 'at_risk_requests',
      severity: 'attention',
      label:
        metrics.at_risk_requests === 1
          ? '1 solicitação com SLA em risco'
          : `${metrics.at_risk_requests} solicitações com SLA em risco`,
      count: metrics.at_risk_requests,
    });
  }

  if (metrics.urgent_fiscal_tasks > 0) {
    flags.push({
      code: 'urgent_fiscal_tasks',
      severity: 'attention',
      label:
        metrics.urgent_fiscal_tasks === 1
          ? '1 tarefa fiscal urgente/atrasada'
          : `${metrics.urgent_fiscal_tasks} tarefas fiscais urgentes/atrasadas`,
      count: metrics.urgent_fiscal_tasks,
    });
  }

  if (metrics.upcoming_obligations_7d > 0) {
    flags.push({
      code: 'upcoming_obligations',
      severity: 'attention',
      label:
        metrics.upcoming_obligations_7d === 1
          ? '1 obrigação vence em até 7 dias'
          : `${metrics.upcoming_obligations_7d} obrigações vencem em até 7 dias`,
      count: metrics.upcoming_obligations_7d,
    });
  }

  if (metrics.waiting_client_requests > 0) {
    flags.push({
      code: 'waiting_client_requests',
      severity: 'attention',
      label:
        metrics.waiting_client_requests === 1
          ? '1 solicitação aguardando retorno do cliente'
          : `${metrics.waiting_client_requests} solicitações aguardando retorno do cliente`,
      count: metrics.waiting_client_requests,
    });
  }

  if (metrics.missing_departments_count > 0) {
    flags.push({
      code: 'unassigned_departments',
      severity: 'attention',
      label:
        metrics.missing_departments_count === 1
          ? '1 departamento sem responsável titular'
          : `${metrics.missing_departments_count} departamentos sem responsável titular`,
      count: metrics.missing_departments_count,
    });
  }

  const hasCritical = flags.some((f) => f.severity === 'critical');
  const hasAttention = flags.length > 0;
  const level: ClientHealthLevel = hasCritical
    ? 'critical'
    : hasAttention
      ? 'attention'
      : 'healthy';

  const pendingTotal =
    metrics.open_requests + metrics.pending_obligations + metrics.late_obligations + metrics.open_fiscal_tasks;

  const priorityWeight =
    (level === 'critical' ? 1000 : level === 'attention' ? 500 : 0) +
    metrics.late_obligations * 120 +
    metrics.late_requests * 100 +
    metrics.at_risk_requests * 40 +
    metrics.urgent_fiscal_tasks * 35 +
    metrics.upcoming_obligations_7d * 20 +
    metrics.waiting_client_requests * 15 +
    pendingTotal;

  let summary = 'Sem pendências críticas ou atrasos registrados.';
  if (flags.length > 0) {
    summary = flags
      .slice(0, 2)
      .map((f) => f.label)
      .join(' · ');
  } else if (pendingTotal > 0) {
    summary = `${pendingTotal} item(ns) em andamento dentro do prazo.`;
  }

  return {
    client_id: clientId,
    ...metrics,
    level,
    label: CLIENT_HEALTH_LABELS[level],
    summary,
    pending_total: pendingTotal,
    priority_weight: priorityWeight,
    risk_flags: flags,
  };
}

export interface PortfolioHealthTotals {
  total_clients: number;
  critical_clients: number;
  attention_clients: number;
  healthy_clients: number;
  total_open_requests: number;
  total_late_requests: number;
  total_late_obligations: number;
  total_pending_obligations: number;
  total_open_fiscal_tasks: number;
}

export function summarizePortfolioHealth(
  clients: Pick<Client, 'id'>[],
  healthByClientId: Record<string, ClientHealthSummary>,
): PortfolioHealthTotals {
  const totals: PortfolioHealthTotals = {
    total_clients: clients.length,
    critical_clients: 0,
    attention_clients: 0,
    healthy_clients: 0,
    total_open_requests: 0,
    total_late_requests: 0,
    total_late_obligations: 0,
    total_pending_obligations: 0,
    total_open_fiscal_tasks: 0,
  };

  for (const c of clients) {
    const h = healthByClientId[c.id];
    if (!h) {
      totals.healthy_clients += 1;
      continue;
    }
    if (h.level === 'critical') totals.critical_clients += 1;
    else if (h.level === 'attention') totals.attention_clients += 1;
    else totals.healthy_clients += 1;

    totals.total_open_requests += h.open_requests;
    totals.total_late_requests += h.late_requests;
    totals.total_late_obligations += h.late_obligations;
    totals.total_pending_obligations += h.pending_obligations;
    totals.total_open_fiscal_tasks += h.open_fiscal_tasks;
  }

  return totals;
}

export function filterAndSortClientsByHealth<T extends Client>(
  clients: T[],
  healthByClientId: Record<string, ClientHealthSummary>,
  options: {
    search?: string;
    regimeFilter?: string;
    healthFilter?: PortfolioHealthFilter;
    sortBy?: PortfolioSortMode;
  },
): T[] {
  const q = (options.search || '').trim().toLowerCase();
  const regime = options.regimeFilter || 'ALL';
  const healthFilter = options.healthFilter || 'ALL';
  const sortBy = options.sortBy || 'risk_desc';

  const filtered = clients.filter((c) => {
    if (regime !== 'ALL' && c.tax_regime !== regime) return false;
    const h = healthByClientId[c.id];

    if (healthFilter === 'with_pending') {
      if (!h || h.pending_total === 0) return false;
    } else if (healthFilter !== 'ALL') {
      const level = h?.level || 'healthy';
      if (level !== healthFilter) return false;
    }

    if (!q) return true;
    const hay = `${c.legal_name} ${c.trade_name} ${c.document} ${c.email}`.toLowerCase();
    return hay.includes(q);
  });

  return [...filtered].sort((a, b) => {
    const ha = healthByClientId[a.id];
    const hb = healthByClientId[b.id];
    if (sortBy === 'name_asc') {
      return (a.trade_name || a.legal_name).localeCompare(b.trade_name || b.legal_name, 'pt-BR');
    }
    if (sortBy === 'pending_desc') {
      const diff = (hb?.pending_total || 0) - (ha?.pending_total || 0);
      if (diff !== 0) return diff;
    } else {
      const diff = (hb?.priority_weight || 0) - (ha?.priority_weight || 0);
      if (diff !== 0) return diff;
    }
    return (a.trade_name || a.legal_name).localeCompare(b.trade_name || b.legal_name, 'pt-BR');
  });
}
