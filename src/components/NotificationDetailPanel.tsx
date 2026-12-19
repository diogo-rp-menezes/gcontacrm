import React from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowUpRight,
  Bell,
  CalendarClock,
  CheckCheck,
  FileText,
  Inbox,
  MailOpen,
  MessageSquare,
  ShieldAlert,
  Trash2,
  Users,
} from 'lucide-react';
import type { NotificationHubCategory, NotificationItem } from '../types/crm';
import {
  formatRelativeNotificationTime,
  getNotificationCategory,
  getNotificationEntityLabel,
  getNotificationEventLabel,
  isNotificationCritical,
  NOTIFICATION_CATEGORY_LABELS,
  resolveNotificationTarget,
} from '../lib/notificationsHub';

interface NotificationDetailPanelProps {
  notification: NotificationItem | null;
  isClientUser: boolean;
  busy: boolean;
  onToggleRead: (n: NotificationItem) => void;
  onToggleArchive: (n: NotificationItem) => void;
  onDelete: (n: NotificationItem) => void;
  onNavigateTarget: (view: string, entityId?: string, notification?: NotificationItem) => void;
}

const CATEGORY_ICON: Record<NotificationHubCategory, React.ReactNode> = {
  deadline: <CalendarClock className="w-4 h-4" />,
  request: <Inbox className="w-4 h-4" />,
  message: <MessageSquare className="w-4 h-4" />,
  document: <FileText className="w-4 h-4" />,
  team: <Users className="w-4 h-4" />,
  system: <Bell className="w-4 h-4" />,
};

const CATEGORY_BADGE_CLS: Record<NotificationHubCategory, string> = {
  deadline: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25',
  request: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25',
  message: 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/25',
  document: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
  team: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/25',
  system: 'bg-slate-500/12 text-slate-700 dark:text-slate-300 border-slate-500/25',
};

export const NotificationDetailPanel: React.FC<NotificationDetailPanelProps> = ({
  notification,
  isClientUser,
  busy,
  onToggleRead,
  onToggleArchive,
  onDelete,
  onNavigateTarget,
}) => {
  if (!notification) {
    return (
      <aside
        data-testid="notification-detail-panel"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center lg:sticky lg:top-20"
      >
        <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto mb-3 text-slate-400">
          <Bell className="w-5 h-5" />
        </div>
        <h2 className="text-sm font-bold text-slate-900 dark:text-white">
          Selecione uma notificação
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Clique em qualquer aviso da lista para inspecionar detalhes, abrir o registro vinculado ou gerenciar o status.
        </p>
      </aside>
    );
  }

  const category = getNotificationCategory(notification);
  const critical = isNotificationCritical(notification);
  const target = resolveNotificationTarget(notification, { isClientUser });
  const isRead = Boolean(notification.read_at);
  const isArchived = Boolean(notification.archived_at);

  return (
    <aside
      data-testid="notification-detail-panel"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden lg:sticky lg:top-20"
    >
      {/* Header */}
      <div className="p-5 border-b border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${CATEGORY_BADGE_CLS[category]}`}
          >
            {CATEGORY_ICON[category]}
            {NOTIFICATION_CATEGORY_LABELS[category]}
          </span>

          <div className="flex items-center gap-1.5">
            {critical && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-700 dark:text-rose-300 text-[11px] font-semibold">
                <ShieldAlert className="w-3 h-3" />
                Prioritário
              </span>
            )}
            <span
              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                isArchived
                  ? 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  : isRead
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              }`}
            >
              {isArchived ? 'Arquivada' : isRead ? 'Lida' : 'Não lida'}
            </span>
          </div>
        </div>

        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white leading-snug">
            {notification.title}
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono">
            {new Date(notification.created_at).toLocaleString('pt-BR')} ·{' '}
            {formatRelativeNotificationTime(notification.created_at)}
          </p>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {!isArchived && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onToggleRead(notification)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/70 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-50 cursor-pointer"
            >
              {isRead ? (
                <>
                  <MailOpen className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  Não lida
                </>
              ) : (
                <>
                  <CheckCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Marcar lida
                </>
              )}
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() => onToggleArchive(notification)}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800/70 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-50 cursor-pointer"
          >
            {isArchived ? (
              <>
                <ArchiveRestore className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                Restaurar
              </>
            ) : (
              <>
                <Archive className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                Arquivar
              </>
            )}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => onDelete(notification)}
            aria-label="Excluir notificação"
            className="inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 text-xs font-semibold disabled:opacity-50 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Body & Context */}
      <div className="p-5 space-y-4">
        <div>
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
            Mensagem
          </h3>
          <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
            {notification.body}
          </p>
        </div>

        {target && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
              Atalho Direto
            </h3>
            <button
              type="button"
              onClick={() => onNavigateTarget(target.view, target.entityId, notification)}
              className="w-full inline-flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <span>{target.label}</span>
              <ArrowUpRight className="w-4 h-4 shrink-0" />
            </button>
          </div>
        )}

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Metadados do Alerta
          </h3>
          <div className="grid grid-cols-1 gap-2">
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-between gap-2">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">Evento</span>
              <span className="font-medium text-xs text-slate-800 dark:text-slate-200 text-right">
                {getNotificationEventLabel(notification.type)}
              </span>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 flex items-center justify-between gap-2">
              <span className="text-[10px] uppercase tracking-wider text-slate-400">Vínculo</span>
              <span className="font-medium text-xs text-slate-800 dark:text-slate-200 text-right">
                {getNotificationEntityLabel(notification.entity_type)}
              </span>
            </div>
          </div>

          {notification.read_at && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Lida em{' '}
              <span className="font-mono">
                {new Date(notification.read_at).toLocaleString('pt-BR')}
              </span>
            </div>
          )}
          {notification.archived_at && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Arquivada em{' '}
              <span className="font-mono">
                {new Date(notification.archived_at).toLocaleString('pt-BR')}
              </span>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
