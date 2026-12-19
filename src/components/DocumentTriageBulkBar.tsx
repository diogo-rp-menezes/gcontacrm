import React, { useState } from 'react';
import { CheckCircle2, RotateCcw, X, XCircle } from 'lucide-react';
import type { DocumentReviewStatus } from '../types/crm';

interface DocumentTriageBulkBarProps {
  selectedCount: number;
  busyStatus: DocumentReviewStatus | null;
  onExecute: (status: DocumentReviewStatus, note?: string | null) => Promise<void> | void;
  onClear: () => void;
}

export const DocumentTriageBulkBar: React.FC<DocumentTriageBulkBarProps> = ({
  selectedCount,
  busyStatus,
  onExecute,
  onClear,
}) => {
  const [showRejectInput, setShowRejectInput] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  if (selectedCount === 0) return null;

  const isBusy = busyStatus !== null;

  const handleBulkRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = rejectReason.trim();
    if (trimmed.length < 3) {
      setValidationError('Informe um motivo com ao menos 3 caracteres.');
      return;
    }
    setValidationError(null);
    await onExecute('REJECTED', trimmed);
    setRejectReason('');
    setShowRejectInput(false);
  };

  return (
    <div
      data-testid="documents-bulk-bar"
      role="region"
      aria-label="Ações em lote para documentos selecionados"
      className="px-4 py-3 rounded-xl bg-slate-900 dark:bg-slate-800 text-white border border-slate-800 dark:border-slate-700 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs font-mono tabular-nums font-semibold text-emerald-400">
          {selectedCount} {selectedCount === 1 ? 'documento selecionado' : 'documentos selecionados'}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              setShowRejectInput(false);
              onExecute('APPROVED', null);
            }}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{busyStatus === 'APPROVED' ? 'Aprovando...' : 'Aprovar em Lote'}</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              setShowRejectInput((prev) => !prev);
              setValidationError(null);
            }}
            className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <XCircle className="w-3.5 h-3.5" />
            <span>Solicitar Reenvio</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              setShowRejectInput(false);
              onExecute('PENDING_REVIEW', null);
            }}
            className="px-3 py-1.5 rounded-lg border border-slate-600 hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-45 text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Voltar p/ Triagem</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              setShowRejectInput(false);
              setRejectReason('');
              onClear();
            }}
            aria-label="Limpar seleção de documentos"
            className="px-2.5 py-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <X className="w-3.5 h-3.5" />
            <span>Limpar</span>
          </button>
        </div>
      </div>

      {showRejectInput && (
        <form onSubmit={handleBulkRejectSubmit} className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800 dark:border-slate-700">
          <input
            type="text"
            aria-label="Motivo da recusa em lote"
            value={rejectReason}
            onChange={(e) => {
              setRejectReason(e.target.value);
              if (validationError) setValidationError(null);
            }}
            placeholder="Motivo para reenvio (ex: PDF ilegível ou competência incorreta)..."
            className="flex-1 min-w-[240px] px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white placeholder:text-slate-400"
          />
          <button
            type="submit"
            disabled={isBusy}
            className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {busyStatus === 'REJECTED' ? 'Enviando...' : 'Confirmar Recusa'}
          </button>
          {validationError && (
            <span className="w-full text-[11px] text-rose-300">{validationError}</span>
          )}
        </form>
      )}
    </div>
  );
};
