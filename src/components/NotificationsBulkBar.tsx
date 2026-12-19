import React from 'react';
import { Archive, ArchiveRestore, CheckCheck, MailOpen, Trash2, X } from 'lucide-react';
import type { NotificationBulkAction, NotificationStatusFilter } from '../types/crm';

interface NotificationsBulkBarProps {
  selectedCount: number;
  activeStatus: NotificationStatusFilter;
  busy: boolean;
  onAction: (action: NotificationBulkAction) => void;
  onClearSelection: () => void;
}

export const NotificationsBulkBar: React.FC<NotificationsBulkBarProps> = ({
  selectedCount,
  activeStatus,
  busy,
  onAction,
  onClearSelection,
}) => {
  if (selectedCount === 0) return null;

  return (
    <div
      data-testid="notifications-bulk-bar"
      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-amber-400/50 dark:border-amber-500/40 bg-amber-50/90 dark:bg-amber-950/40 text-xs"
    >
      <div className="flex items-center gap-2 font-semibold text-amber-900 dark:text-amber-200">
        <span className="inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded bg-amber-600 text-white text-[11px] font-bold">
          {selectedCount}
        </span>
        <span>
          {selectedCount === 1
            ? 'notificação selecionada'
            : 'notificações selecionadas'}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {activeStatus !== 'ARCHIVED' && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => onAction('read')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              Marcar lidas
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => onAction('unread')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <MailOpen className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              Não lidas
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => onAction('archive')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              Arquivar
            </button>
          </>
        )}

        {activeStatus === 'ARCHIVED' && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAction('unarchive')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <ArchiveRestore className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            Restaurar
          </button>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={() => onAction('delete')}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 font-semibold hover:bg-rose-100 dark:hover:bg-rose-900/50 disabled:opacity-50 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Excluir
        </button>

        <button
          type="button"
          onClick={onClearSelection}
          aria-label="Limpar seleção"
          className="inline-flex items-center justify-center p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-amber-100/70 dark:hover:bg-amber-900/40 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
