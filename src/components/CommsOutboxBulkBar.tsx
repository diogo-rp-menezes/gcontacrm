import React from 'react';
import { RefreshCw, X } from 'lucide-react';

interface CommsOutboxBulkBarProps {
  selectedCount: number;
  busy: boolean;
  onResendSelected: () => Promise<void>;
  onClearSelection: () => void;
}

export const CommsOutboxBulkBar: React.FC<CommsOutboxBulkBarProps> = ({
  selectedCount,
  busy,
  onResendSelected,
  onClearSelection,
}) => {
  if (selectedCount === 0) return null;

  return (
    <div
      data-testid="comms-outbox-bulk-bar"
      className="px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-800 text-white border border-slate-700 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-center gap-2 text-xs">
        <span className="font-mono tabular-nums font-bold text-emerald-400">{selectedCount}</span>
        <span className="font-medium text-slate-200">
          {selectedCount === 1 ? 'comunicado selecionado' : 'comunicados selecionados'}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onResendSelected}
          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
          <span>{busy ? 'Reenviando...' : 'Reenviar Selecionados'}</span>
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={onClearSelection}
          aria-label="Limpar seleção da caixa de saída"
          className="px-2.5 py-1.5 rounded-lg border border-slate-600 hover:bg-slate-700 text-xs font-semibold text-slate-200 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
          <span>Limpar</span>
        </button>
      </div>
    </div>
  );
};
