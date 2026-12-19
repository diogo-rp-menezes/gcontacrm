import React from 'react';
import { CheckCircle2, Mail, RotateCcw, X } from 'lucide-react';
import type { BulkObligationAction } from '../types/crm';

interface FiscalBulkBarProps {
  selectedCount: number;
  selectedOpenCount: number;
  selectedDoneCount: number;
  busyAction: BulkObligationAction | null;
  onExecute: (action: BulkObligationAction) => void;
  onClear: () => void;
}

export const FiscalBulkBar: React.FC<FiscalBulkBarProps> = ({
  selectedCount,
  selectedOpenCount,
  selectedDoneCount,
  busyAction,
  onExecute,
  onClear,
}) => {
  if (selectedCount === 0) return null;

  const isBusy = busyAction !== null;

  return (
    <div
      data-testid="fiscal-bulk-bar"
      role="region"
      aria-label="Ações em lote para obrigações fiscais selecionadas"
      className="px-4 py-3 rounded-xl bg-slate-900 dark:bg-slate-800 text-white border border-slate-800 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-mono tabular-nums font-bold text-emerald-400">
          {selectedCount} {selectedCount === 1 ? 'obrigação selecionada' : 'obrigações selecionadas'}
        </span>
        <span aria-hidden="true" className="text-slate-600">
          ·
        </span>
        <span className="text-slate-300 font-mono tabular-nums">
          {selectedOpenCount} em aberto · {selectedDoneCount} entregue(s)
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={isBusy || selectedOpenCount === 0}
          onClick={() => onExecute('complete')}
          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>{busyAction === 'complete' ? 'Baixando...' : 'Baixar em Lote'}</span>
        </button>

        <button
          type="button"
          disabled={isBusy || selectedOpenCount === 0}
          onClick={() => onExecute('remind')}
          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <Mail className="w-3.5 h-3.5" />
          <span>{busyAction === 'remind' ? 'Enviando...' : 'Cobrar por E-mail'}</span>
        </button>

        <button
          type="button"
          disabled={isBusy || selectedDoneCount === 0}
          onClick={() => onExecute('reopen')}
          className="px-3 py-1.5 rounded-lg border border-slate-600 hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-45 text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>{busyAction === 'reopen' ? 'Reabrindo...' : 'Reabrir'}</span>
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={onClear}
          aria-label="Limpar seleção em lote"
          className="px-2.5 py-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          <X className="w-3.5 h-3.5" />
          <span>Limpar</span>
        </button>
      </div>
    </div>
  );
};
