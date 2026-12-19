import React, { useMemo, useState } from 'react';
import { CheckSquare, Loader2, X } from 'lucide-react';
import { previewBulkStatusTransition } from '../lib/requestsBoard';
import {
  PRIORITY_LABELS,
  REQUEST_STATUS_LABELS,
  type BulkRequestsUpdatePayload,
  type Employee,
  type RequestPriority,
  type RequestStatus,
  type ServiceRequest,
} from '../types/crm';

interface RequestsBulkBarProps {
  selectedRequests: ServiceRequest[];
  employees: Employee[];
  submitting: boolean;
  onApplyBulk: (payload: BulkRequestsUpdatePayload) => Promise<void>;
  onClearSelection: () => void;
}

const ASSIGNEE_NO_CHANGE = '__NO_CHANGE__';
const ASSIGNEE_UNASSIGNED = '__UNASSIGNED__';

export const RequestsBulkBar: React.FC<RequestsBulkBarProps> = ({
  selectedRequests,
  employees,
  submitting,
  onApplyBulk,
  onClearSelection,
}) => {
  const [nextStatus, setNextStatus] = useState<RequestStatus | ''>('');
  const [nextAssignee, setNextAssignee] = useState<string>(ASSIGNEE_NO_CHANGE);
  const [nextPriority, setNextPriority] = useState<RequestPriority | ''>('');

  const activeEmployees = useMemo(
    () => employees.filter((e) => e.active !== false),
    [employees],
  );

  const transitionPreview = useMemo(
    () => previewBulkStatusTransition(selectedRequests, nextStatus),
    [selectedRequests, nextStatus],
  );

  const hasAnyChange =
    nextStatus !== '' || nextAssignee !== ASSIGNEE_NO_CHANGE || nextPriority !== '';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasAnyChange || selectedRequests.length === 0) return;

    const payload: BulkRequestsUpdatePayload = {
      request_ids: selectedRequests.map((r) => r.id),
    };
    if (nextStatus !== '') {
      payload.status = nextStatus;
    }
    if (nextAssignee !== ASSIGNEE_NO_CHANGE) {
      payload.assignee_id = nextAssignee === ASSIGNEE_UNASSIGNED ? null : nextAssignee;
    }
    if (nextPriority !== '') {
      payload.priority = nextPriority;
    }

    await onApplyBulk(payload);
    setNextStatus('');
    setNextAssignee(ASSIGNEE_NO_CHANGE);
    setNextPriority('');
  };

  if (selectedRequests.length === 0) return null;

  return (
    <form
      onSubmit={handleSubmit}
      data-testid="requests-bulk-bar"
      aria-label="Ações em massa para solicitações selecionadas"
      className="rounded-xl border border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex flex-wrap items-center gap-2.5 min-w-0">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
          <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span className="font-mono tabular-nums">{selectedRequests.length}</span>
          <span>selecionada(s)</span>
        </span>

        {nextStatus !== '' && (transitionPreview.blockedCount > 0 || transitionPreview.alreadyInTargetCount > 0) && (
          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
            · {transitionPreview.eligibleCount} elegível(is)
            {transitionPreview.blockedCount > 0
              ? ` · ${transitionPreview.blockedCount} bloqueada(s) pela regra de status`
              : ''}
            {transitionPreview.alreadyInTargetCount > 0
              ? ` · ${transitionPreview.alreadyInTargetCount} já está(ão) neste status`
              : ''}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Novo status em massa"
          value={nextStatus}
          disabled={submitting}
          onChange={(e) => setNextStatus(e.target.value as RequestStatus | '')}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
        >
          <option value="">Status: manter atual</option>
          {(['OPEN', 'IN_PROGRESS', 'WAITING_CLIENT', 'DONE', 'CANCELLED'] as RequestStatus[]).map(
            (st) => (
              <option key={st} value={st}>
                Mover para: {REQUEST_STATUS_LABELS[st]}
              </option>
            ),
          )}
        </select>

        <select
          aria-label="Novo responsável em massa"
          value={nextAssignee}
          disabled={submitting}
          onChange={(e) => setNextAssignee(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer max-w-[220px]"
        >
          <option value={ASSIGNEE_NO_CHANGE}>Responsável: manter atual</option>
          <option value={ASSIGNEE_UNASSIGNED}>Devolver para fila (sem resp.)</option>
          {activeEmployees.map((emp) => (
            <option key={emp.id} value={emp.id}>
              {emp.name}
              {emp.department_name ? ` (${emp.department_name})` : ''}
            </option>
          ))}
        </select>

        <select
          aria-label="Nova prioridade em massa"
          value={nextPriority}
          disabled={submitting}
          onChange={(e) => setNextPriority(e.target.value as RequestPriority | '')}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
        >
          <option value="">Prioridade: manter atual</option>
          {(['HIGH', 'NORMAL', 'LOW'] as RequestPriority[]).map((prio) => (
            <option key={prio} value={prio}>
              Prioridade: {PRIORITY_LABELS[prio]}
            </option>
          ))}
        </select>

        <button
          type="submit"
          disabled={!hasAnyChange || submitting}
          className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
        >
          {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          <span>{submitting ? 'Aplicando...' : 'Aplicar em Massa'}</span>
        </button>

        <button
          type="button"
          onClick={onClearSelection}
          disabled={submitting}
          aria-label="Limpar seleção"
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
          <span>Limpar</span>
        </button>
      </div>
    </form>
  );
};
