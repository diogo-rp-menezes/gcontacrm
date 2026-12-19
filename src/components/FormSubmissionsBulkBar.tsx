import React from 'react';
import { Archive, Eye, RotateCcw, X } from 'lucide-react';
import type { FormSubmissionTriageStatus } from '../types/crm';

interface FormSubmissionsBulkBarProps {
  selectedCount: number;
  busyStatus: Exclude<FormSubmissionTriageStatus, 'CONVERTED'> | null;
  onExecute: (status: Exclude<FormSubmissionTriageStatus, 'CONVERTED'>) => Promise<void>;
  onClear: () => void;
}

export const FormSubmissionsBulkBar: React.FC<FormSubmissionsBulkBarProps> = ({
  selectedCount,
  busyStatus,
  onExecute,
  onClear,
}) => {
  if (selectedCount === 0) return null;

  const isBusy = busyStatus !== null;

  return (
    <div
      data-testid="form-submissions-bulk-bar"
      className="px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-500/40 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2 text-xs">
        <span className="font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400">
          {selectedCount}
        </span>
        <span className="font-medium text-slate-700 dark:text-slate-200">
          {selectedCount === 1 ? 'resposta selecionada' : 'respostas selecionadas'}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={isBusy}
          onClick={() => onExecute('IN_REVIEW')}
          className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
        >
          <Eye className="w-3.5 h-3.5" />
          <span>{busyStatus === 'IN_REVIEW' ? 'Atualizando...' : 'Marcar em Análise'}</span>
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={() => onExecute('ARCHIVED')}
          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
        >
          <Archive className="w-3.5 h-3.5" />
          <span>{busyStatus === 'ARCHIVED' ? 'Arquivando...' : 'Arquivar'}</span>
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={() => onExecute('NEW')}
          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reabrir como Nova</span>
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={onClear}
          aria-label="Limpar seleção de respostas"
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
