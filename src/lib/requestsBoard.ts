import { isValidStatusTransition } from './domain';
import type {
  BulkRequestsUpdateResult,
  RequestPriority,
  RequestStatus,
  ServiceRequest,
} from '../types/crm';

export type RequestsViewMode = 'list' | 'kanban';

export interface KanbanColumnMeta {
  status: RequestStatus;
  label: string;
  shortLabel: string;
  accentDotClass: string;
  accentHeaderBorderClass: string;
  description: string;
}

export const KANBAN_PRIMARY_COLUMNS: KanbanColumnMeta[] = [
  {
    status: 'OPEN',
    label: 'Abertas',
    shortLabel: 'Aberta',
    accentDotClass: 'bg-sky-500',
    accentHeaderBorderClass: 'border-t-sky-500',
    description: 'Aguardando início do atendimento',
  },
  {
    status: 'IN_PROGRESS',
    label: 'Em andamento',
    shortLabel: 'Em andamento',
    accentDotClass: 'bg-emerald-500',
    accentHeaderBorderClass: 'border-t-emerald-500',
    description: 'Em execução pela equipe contábil',
  },
  {
    status: 'WAITING_CLIENT',
    label: 'Aguardando cliente',
    shortLabel: 'Aguard. cliente',
    accentDotClass: 'bg-amber-500',
    accentHeaderBorderClass: 'border-t-amber-500',
    description: 'SLA pausado aguardando retorno',
  },
  {
    status: 'DONE',
    label: 'Concluídas',
    shortLabel: 'Concluída',
    accentDotClass: 'bg-slate-400 dark:bg-slate-500',
    accentHeaderBorderClass: 'border-t-slate-400 dark:border-t-slate-500',
    description: 'Atendimentos finalizados',
  },
];

export const KANBAN_CANCELLED_COLUMN: KanbanColumnMeta = {
  status: 'CANCELLED',
  label: 'Canceladas',
  shortLabel: 'Cancelada',
  accentDotClass: 'bg-rose-500',
  accentHeaderBorderClass: 'border-t-rose-500',
  description: 'Protocolos encerrados sem conclusão',
};

export interface KanbanColumnBucket {
  meta: KanbanColumnMeta;
  items: ServiceRequest[];
  overdueCount: number;
  atRiskCount: number;
  highPriorityCount: number;
}

const SLA_URGENCY_RANK: Record<string, number> = {
  late: 0,
  at_risk: 1,
  on_time: 2,
  paused: 3,
};

const PRIORITY_RANK: Record<RequestPriority, number> = {
  HIGH: 0,
  NORMAL: 1,
  LOW: 2,
};

export function sortRequestsForKanbanColumn(
  items: ServiceRequest[],
  columnStatus: RequestStatus,
): ServiceRequest[] {
  const copy = [...items];
  if (columnStatus === 'DONE' || columnStatus === 'CANCELLED') {
    return copy.sort((a, b) => {
      const aTime = new Date(a.closed_at || a.created_at).getTime();
      const bTime = new Date(b.closed_at || b.created_at).getTime();
      return bTime - aTime;
    });
  }

  return copy.sort((a, b) => {
    const slaDiff = (SLA_URGENCY_RANK[a.sla_status] ?? 9) - (SLA_URGENCY_RANK[b.sla_status] ?? 9);
    if (slaDiff !== 0) return slaDiff;

    const prioDiff = (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
    if (prioDiff !== 0) return prioDiff;

    return new Date(a.due_at).getTime() - new Date(b.due_at).getTime();
  });
}

export function groupRequestsByKanbanColumn(
  requests: ServiceRequest[],
  includeCancelled = false,
): KanbanColumnBucket[] {
  const columns = includeCancelled
    ? [...KANBAN_PRIMARY_COLUMNS, KANBAN_CANCELLED_COLUMN]
    : KANBAN_PRIMARY_COLUMNS;

  return columns.map((meta) => {
    const rawItems = requests.filter((r) => r.status === meta.status);
    const items = sortRequestsForKanbanColumn(rawItems, meta.status);
    const overdueCount = items.filter((r) => r.sla_status === 'late').length;
    const atRiskCount = items.filter((r) => r.sla_status === 'at_risk').length;
    const highPriorityCount = items.filter((r) => r.priority === 'HIGH').length;
    return {
      meta,
      items,
      overdueCount,
      atRiskCount,
      highPriorityCount,
    };
  });
}

export function canDropRequestInColumn(
  request: Pick<ServiceRequest, 'status'>,
  targetStatus: RequestStatus,
): boolean {
  if (request.status === targetStatus) return false;
  return isValidStatusTransition(request.status, targetStatus);
}

export function getAllowedTargetStatuses(currentStatus: RequestStatus): RequestStatus[] {
  const all: RequestStatus[] = ['OPEN', 'IN_PROGRESS', 'WAITING_CLIENT', 'DONE', 'CANCELLED'];
  return all.filter((st) => st !== currentStatus && isValidStatusTransition(currentStatus, st));
}

export function toggleSelectionId(selectedIds: string[], id: string): string[] {
  return selectedIds.includes(id)
    ? selectedIds.filter((item) => item !== id)
    : [...selectedIds, id];
}

export function toggleSelectAllVisible(
  selectedIds: string[],
  visibleRequests: Pick<ServiceRequest, 'id'>[],
): string[] {
  const visibleIds = visibleRequests.map((r) => r.id);
  if (visibleIds.length === 0) return selectedIds;

  const selectedSet = new Set(selectedIds);
  const allVisibleSelected = visibleIds.every((id) => selectedSet.has(id));
  if (allVisibleSelected) {
    const visibleSet = new Set(visibleIds);
    return selectedIds.filter((id) => !visibleSet.has(id));
  }

  for (const id of visibleIds) {
    selectedSet.add(id);
  }
  return Array.from(selectedSet);
}

export function pruneSelection(
  selectedIds: string[],
  availableRequests: Pick<ServiceRequest, 'id'>[],
): string[] {
  if (selectedIds.length === 0) return selectedIds;
  const availableSet = new Set(availableRequests.map((r) => r.id));
  const next = selectedIds.filter((id) => availableSet.has(id));
  return next.length === selectedIds.length ? selectedIds : next;
}

export interface BulkTransitionPreview {
  total: number;
  eligibleCount: number;
  alreadyInTargetCount: number;
  blockedCount: number;
}

export function previewBulkStatusTransition(
  selectedRequests: Pick<ServiceRequest, 'status'>[],
  targetStatus: RequestStatus | '',
): BulkTransitionPreview {
  if (!targetStatus) {
    return {
      total: selectedRequests.length,
      eligibleCount: selectedRequests.length,
      alreadyInTargetCount: 0,
      blockedCount: 0,
    };
  }

  let eligibleCount = 0;
  let alreadyInTargetCount = 0;
  let blockedCount = 0;

  for (const req of selectedRequests) {
    if (req.status === targetStatus) {
      alreadyInTargetCount += 1;
    } else if (isValidStatusTransition(req.status, targetStatus)) {
      eligibleCount += 1;
    } else {
      blockedCount += 1;
    }
  }

  return {
    total: selectedRequests.length,
    eligibleCount,
    alreadyInTargetCount,
    blockedCount,
  };
}

export function formatBulkResultMessage(result: BulkRequestsUpdateResult): string {
  if (result.updated_count === 0 && result.skipped_count > 0) {
    const firstReason = result.skipped[0]?.reason;
    return firstReason
      ? `Nenhuma solicitação atualizada (${result.skipped_count} ignorada(s): ${firstReason}).`
      : `Nenhuma solicitação pôde ser atualizada (${result.skipped_count} ignorada(s)).`;
  }
  if (result.skipped_count > 0) {
    return `${result.updated_count} solicitação(ões) atualizada(s) em massa (${result.skipped_count} ignorada(s)).`;
  }
  return `${result.updated_count} solicitação(ões) atualizada(s) em massa com sucesso!`;
}
