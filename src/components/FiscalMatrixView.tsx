import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Mail,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  daysDiffIso,
  isObligationDueSoon,
  type ObligationMatrixModel,
} from '../lib/fiscalSchedule';
import { TAX_REGIME_LABELS, type Obligation } from '../types/crm';

interface FiscalMatrixViewProps {
  matrix: ObligationMatrixModel;
  todayIso: string;
  isClient: boolean;
  selectedIds: Set<string>;
  activeObligation: Obligation | null;
  busyObligationId: string | null;
  onToggleSelect: (id: string) => void;
  onToggleSelectGroup: (ids: string[]) => void;
  onSelectActive: (ob: Obligation | null) => void;
  onStatusChange: (ob: Obligation, status: 'pending' | 'done') => void;
  onSendReminder: (ob: Obligation) => void;
}

function formatDueShort(iso: string): string {
  const parts = iso.slice(0, 10).split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

export const FiscalMatrixView: React.FC<FiscalMatrixViewProps> = ({
  matrix,
  todayIso,
  isClient,
  selectedIds,
  activeObligation,
  busyObligationId,
  onToggleSelect,
  onToggleSelectGroup,
  onSelectActive,
  onStatusChange,
  onSendReminder,
}) => {
  if (matrix.rows.length === 0 || matrix.columns.length === 0) {
    return (
      <div className="p-10 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
        Nenhuma obrigação fiscal corresponde aos filtros aplicados nesta competência.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div
        data-testid="fiscal-matrix-table"
        className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
      >
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
                <th className="py-3 px-4 font-semibold text-slate-700 dark:text-slate-200 min-w-[230px] sticky left-0 z-10 bg-slate-50 dark:bg-slate-950 border-r border-slate-200 dark:border-slate-800">
                  Cliente & Progresso
                </th>
                {matrix.columns.map((col) => {
                  const colObligationIds = matrix.rows
                    .map((r) => r.cells[col.code])
                    .filter((o): o is Obligation => Boolean(o))
                    .map((o) => o.id);
                  const allColSelected =
                    colObligationIds.length > 0 &&
                    colObligationIds.every((id) => selectedIds.has(id));

                  return (
                    <th
                      key={col.code}
                      className="py-3 px-3 font-semibold text-slate-700 dark:text-slate-200 min-w-[148px] border-r last:border-r-0 border-slate-200/70 dark:border-slate-800/70 align-top"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono font-bold text-slate-900 dark:text-white truncate">
                            {col.code}
                          </div>
                          <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                            {col.due_day_label} · {col.done}/{col.total}
                          </div>
                        </div>
                        {!isClient && colObligationIds.length > 0 && (
                          <input
                            type="checkbox"
                            checked={allColSelected}
                            onChange={() => onToggleSelectGroup(colObligationIds)}
                            aria-label={`Selecionar toda a coluna ${col.code}`}
                            className="mt-0.5 rounded border-slate-300 dark:border-slate-700 accent-emerald-600 cursor-pointer"
                          />
                        )}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {matrix.rows.map((row) => {
                const rowIds = matrix.columns
                  .map((c) => row.cells[c.code])
                  .filter((o): o is Obligation => Boolean(o))
                  .map((o) => o.id);
                const allRowSelected =
                  rowIds.length > 0 && rowIds.every((id) => selectedIds.has(id));
                const pct = row.total > 0 ? Math.round((row.done / row.total) * 100) : 0;

                return (
                  <tr
                    key={row.client_id}
                    className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors"
                  >
                    <td className="py-3 px-4 sticky left-0 z-10 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 align-middle">
                      <div className="flex items-start gap-2.5">
                        {!isClient && rowIds.length > 0 && (
                          <input
                            type="checkbox"
                            checked={allRowSelected}
                            onChange={() => onToggleSelectGroup(rowIds)}
                            aria-label={`Selecionar todas as obrigações de ${row.client_name}`}
                            className="mt-1 rounded border-slate-300 dark:border-slate-700 accent-emerald-600 cursor-pointer shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-slate-900 dark:text-white truncate">
                            {row.client_name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                            <span>
                              {TAX_REGIME_LABELS[row.client_regime as keyof typeof TAX_REGIME_LABELS] ||
                                row.client_regime}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {row.done}/{row.total} ({pct}%)
                            </span>
                            {row.late > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums font-semibold text-rose-600 dark:text-rose-400">
                                  {row.late} atraso
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    {matrix.columns.map((col) => {
                      const ob = row.cells[col.code];
                      if (!ob) {
                        return (
                          <td
                            key={col.code}
                            className="py-3 px-3 text-center text-slate-300 dark:text-slate-700 border-r last:border-r-0 border-slate-200/70 dark:border-slate-800/70"
                          >
                            <span aria-label="Não aplicável">—</span>
                          </td>
                        );
                      }

                      const isSelected = selectedIds.has(ob.id);
                      const isActive = activeObligation?.id === ob.id;
                      const dueSoon = isObligationDueSoon(ob, todayIso, 7);
                      const diff = daysDiffIso(ob.due_date, todayIso);

                      let statusLabel = 'Pendente';
                      let statusColor = 'text-slate-600 dark:text-slate-300';
                      let cellBg = 'bg-transparent hover:bg-slate-50 dark:hover:bg-slate-800/60';

                      if (ob.status === 'done') {
                        statusLabel = 'Entregue';
                        statusColor = 'text-emerald-700 dark:text-emerald-400';
                        cellBg = 'bg-emerald-500/5 hover:bg-emerald-500/10';
                      } else if (ob.status === 'late') {
                        statusLabel = `Atraso (${Math.abs(diff)}d)`;
                        statusColor = 'text-rose-600 dark:text-rose-400';
                        cellBg = 'bg-rose-500/6 hover:bg-rose-500/12';
                      } else if (dueSoon) {
                        statusLabel = diff === 0 ? 'Vence hoje' : `Em ${diff}d`;
                        statusColor = 'text-amber-700 dark:text-amber-400';
                        cellBg = 'bg-amber-500/6 hover:bg-amber-500/12';
                      }

                      return (
                        <td
                          key={col.code}
                          className={`p-2 border-r last:border-r-0 border-slate-200/70 dark:border-slate-800/70 align-middle transition-colors ${cellBg} ${
                            isActive ? 'ring-2 ring-inset ring-emerald-500' : ''
                          }`}
                        >
                          <div className="flex items-start gap-1.5">
                            {!isClient && (
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => onToggleSelect(ob.id)}
                                aria-label={`Selecionar ${ob.code} de ${ob.client_name}`}
                                className="mt-1 rounded border-slate-300 dark:border-slate-700 accent-emerald-600 cursor-pointer shrink-0"
                              />
                            )}
                            <button
                              type="button"
                              data-testid={`matrix-cell-${ob.id}`}
                              onClick={() => onSelectActive(isActive ? null : ob)}
                              className="flex-1 min-w-0 text-left px-1 py-0.5 rounded cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                            >
                              <div className={`inline-flex items-center gap-1 font-semibold whitespace-nowrap ${statusColor}`}>
                                {ob.status === 'done' ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                ) : ob.status === 'late' ? (
                                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                ) : (
                                  <Clock className="w-3.5 h-3.5 shrink-0" />
                                )}
                                <span>{statusLabel}</span>
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                                {formatDueShort(ob.due_date)}
                                {(ob.reminders_count || 0) > 0
                                  ? ` · ${ob.reminders_count} ${ob.reminders_count === 1 ? 'aviso' : 'avisos'}`
                                  : ''}
                              </div>
                            </button>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inline Quick Inspector Bar for Clicked Matrix Cell */}
      {activeObligation && (
        <div
          data-testid="fiscal-cell-inspector"
          className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {activeObligation.code}
              </span>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {activeObligation.name}
              </span>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span
                className={`font-semibold ${
                  activeObligation.status === 'done'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : activeObligation.status === 'late'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {activeObligation.status === 'done'
                  ? 'Entregue'
                  : activeObligation.status === 'late'
                    ? 'Em Atraso'
                    : 'Pendente'}
              </span>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
              <span>
                Cliente:{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {activeObligation.client_name}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Vencimento: {activeObligation.due_date}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Competência: {activeObligation.competence}
              </span>
              {activeObligation.done_by && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Baixada por {activeObligation.done_by}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!isClient && activeObligation.status !== 'done' && (
              <>
                <button
                  type="button"
                  disabled={busyObligationId === activeObligation.id}
                  onClick={() => onSendReminder(activeObligation)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <Mail className="w-3.5 h-3.5 text-amber-600" />
                  <span>Enviar Lembrete</span>
                </button>
                <button
                  type="button"
                  disabled={busyObligationId === activeObligation.id}
                  onClick={() => onStatusChange(activeObligation, 'done')}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Baixar Entrega</span>
                </button>
              </>
            )}

            {!isClient && activeObligation.status === 'done' && (
              <button
                type="button"
                disabled={busyObligationId === activeObligation.id}
                onClick={() => onStatusChange(activeObligation, 'pending')}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reabrir</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onSelectActive(null)}
              aria-label="Fechar detalhes da obrigação"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
