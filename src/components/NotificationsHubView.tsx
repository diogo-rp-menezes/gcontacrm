import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Bell,
  CalendarClock,
  CalendarDays,
  CheckCheck,
  FileText,
  Inbox,
  List,
  MessageSquare,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  filterNotifications,
  formatBulkNotificationResult,
  formatRelativeNotificationTime,
  getNotificationCategory,
  isNotificationCritical,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORY_LABELS,
  summarizeNotifications,
} from '../lib/notificationsHub';
import { mergeIncrementalNotifications } from '../lib/pushLogic';
import { pushNotificationManager } from '../lib/pushManager';
import type {
  NotificationBulkAction,
  NotificationHubCategory,
  NotificationItem,
  NotificationStatusFilter,
} from '../types/crm';
import { NotificationDetailPanel } from './NotificationDetailPanel';
import { NotificationsBulkBar } from './NotificationsBulkBar';
import { InteractiveItemsCalendar } from './InteractiveItemsCalendar';
import { PushNotificationsPanel } from './PushNotificationsPanel';

interface NotificationsHubViewProps {
  isClientUser?: boolean;
  onUnreadChange: (count: number) => void;
  onOpenRequest?: (requestId: string) => void;
  onNavigate?: (view: string, entityId?: string) => void;
  onToast?: (msg: string) => void;
}

const CATEGORY_SMALL_ICON: Record<NotificationHubCategory, React.ReactNode> = {
  deadline: <CalendarClock className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />,
  request: <Inbox className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />,
  message: <MessageSquare className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />,
  document: <FileText className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />,
  team: <Users className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />,
  system: <Bell className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />,
};

export const NotificationsHubView: React.FC<NotificationsHubViewProps> = ({
  isClientUser = false,
  onUnreadChange,
  onOpenRequest,
  onNavigate,
  onToast,
}) => {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [statusFilter, setStatusFilter] = useState<NotificationStatusFilter>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | NotificationHubCategory>('ALL');
  const [onlyCritical, setOnlyCritical] = useState(false);
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'calendar' | 'list'>('calendar');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [showPrefsModal, setShowPrefsModal] = useState(false);
  const [confirmDeleteState, setConfirmDeleteState] = useState<
    { mode: 'single'; item: NotificationItem } | { mode: 'bulk'; ids: string[] } | null
  >(null);

  const summary = useMemo(() => summarizeNotifications(items), [items]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listNotificationsWithSummary({ includeArchived: true, limit: 200 });
      setItems(res.data);
      onUnreadChange(res.unread_count);
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Erro ao carregar notificações.');
    } finally {
      setLoading(false);
    }
  }, [onUnreadChange, onToast]);

  useEffect(() => {
    void load();
    const unsub = pushNotificationManager.onNotificationReceived((incoming) => {
      setItems((prev) => {
        const merged = mergeIncrementalNotifications(prev, [incoming]);
        const nextSummary = summarizeNotifications(merged);
        onUnreadChange(nextSummary.unread);
        return merged;
      });
    });
    return () => unsub();
  }, [load, onUnreadChange]);

  const visibleItems = useMemo(
    () =>
      filterNotifications(items, {
        status: statusFilter,
        category: categoryFilter,
        search,
        onlyCritical,
      }),
    [items, statusFilter, categoryFilter, search, onlyCritical],
  );

  useEffect(() => {
    if (visibleItems.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !visibleItems.some((item) => item.id === selectedId)) {
      setSelectedId(visibleItems[0].id);
    }
  }, [visibleItems, selectedId]);

  useEffect(() => {
    const visibleSet = new Set(visibleItems.map((i) => i.id));
    setCheckedIds((prev) => prev.filter((id) => visibleSet.has(id)));
  }, [visibleItems]);

  const activeNotification = useMemo(
    () => visibleItems.find((item) => item.id === selectedId) || null,
    [visibleItems, selectedId],
  );

  const allVisibleChecked =
    visibleItems.length > 0 && visibleItems.every((i) => checkedIds.includes(i.id));

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) =>
      prev.includes(id) ? prev.filter((existing) => existing !== id) : [...prev, id],
    );
  };

  const toggleCheckAllVisible = () => {
    if (allVisibleChecked) {
      setCheckedIds([]);
    } else {
      setCheckedIds(visibleItems.map((i) => i.id));
    }
  };

  const syncUnread = (nextItems: NotificationItem[]) => {
    onUnreadChange(summarizeNotifications(nextItems).unread);
  };

  const handleMarkAllRead = async () => {
    setBusy(true);
    try {
      const res = await api.markAllNotificationsRead();
      const iso = res.read_at || new Date().toISOString();
      setItems((prev) => {
        const next = prev.map((item) =>
          !item.archived_at && !item.read_at ? { ...item, read_at: iso } : item,
        );
        syncUnread(next);
        return next;
      });
      onToast?.(
        res.affected_count > 0
          ? `${res.affected_count} notificação(ões) marcada(s) como lida(s).`
          : 'Todas as notificações já estão lidas.',
      );
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Erro ao marcar notificações como lidas.');
    } finally {
      setBusy(false);
    }
  };

  const handleClearRead = async () => {
    setBusy(true);
    try {
      const res = await api.clearReadNotifications();
      const iso = res.archived_at || new Date().toISOString();
      setItems((prev) => {
        const next = prev.map((item) =>
          !item.archived_at && item.read_at ? { ...item, archived_at: iso } : item,
        );
        syncUnread(next);
        return next;
      });
      setCheckedIds([]);
      onToast?.(
        res.affected_count > 0
          ? `${res.affected_count} notificação(ões) lida(s) arquivada(s).`
          : 'Não há notificações lidas para arquivar.',
      );
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Erro ao arquivar notificações lidas.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRead = async (item: NotificationItem) => {
    setBusy(true);
    try {
      if (item.read_at) {
        await api.markNotificationUnread(item.id);
        setItems((prev) => {
          const next = prev.map((n) => (n.id === item.id ? { ...n, read_at: null } : n));
          syncUnread(next);
          return next;
        });
      } else {
        const res = await api.markNotificationRead(item.id);
        setItems((prev) => {
          const next = prev.map((n) =>
            n.id === item.id ? { ...n, read_at: res.read_at } : n,
          );
          syncUnread(next);
          return next;
        });
      }
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Erro ao atualizar status de leitura.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleArchive = async (item: NotificationItem) => {
    setBusy(true);
    try {
      if (item.archived_at) {
        await api.unarchiveNotification(item.id);
        setItems((prev) => {
          const next = prev.map((n) => (n.id === item.id ? { ...n, archived_at: null } : n));
          syncUnread(next);
          return next;
        });
        onToast?.('Notificação restaurada para a caixa de entrada.');
      } else {
        const res = await api.archiveNotification(item.id);
        setItems((prev) => {
          const next = prev.map((n) =>
            n.id === item.id
              ? { ...n, archived_at: res.archived_at, read_at: n.read_at || res.archived_at }
              : n,
          );
          syncUnread(next);
          return next;
        });
        onToast?.('Notificação arquivada.');
      }
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Erro ao arquivar notificação.');
    } finally {
      setBusy(false);
    }
  };

  const executeBulkAction = async (ids: string[], action: NotificationBulkAction) => {
    setBusy(true);
    try {
      const res = await api.bulkNotificationsAction(ids, action);
      const iso = new Date().toISOString();
      const idSet = new Set(ids);
      setItems((prev) => {
        const next =
          action === 'delete'
            ? prev.filter((item) => !idSet.has(item.id))
            : prev.map((item) => {
                if (!idSet.has(item.id)) return item;
                if (action === 'read') return { ...item, read_at: item.read_at || iso };
                if (action === 'unread') return { ...item, read_at: null };
                if (action === 'archive') {
                  return { ...item, archived_at: iso, read_at: item.read_at || iso };
                }
                return { ...item, archived_at: null };
              });
        return next;
      });
      onUnreadChange(res.unread_count);
      setCheckedIds([]);
      onToast?.(formatBulkNotificationResult(action, res.affected_count));
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Erro ao executar ação em lote.');
    } finally {
      setBusy(false);
    }
  };

  const handleBulkAction = (action: NotificationBulkAction) => {
    if (checkedIds.length === 0) return;
    if (action === 'delete') {
      setConfirmDeleteState({ mode: 'bulk', ids: checkedIds });
      return;
    }
    void executeBulkAction(checkedIds, action);
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteState) return;
    const state = confirmDeleteState;
    setConfirmDeleteState(null);
    if (state.mode === 'single') {
      setBusy(true);
      try {
        await api.deleteNotification(state.item.id);
        setItems((prev) => {
          const next = prev.filter((n) => n.id !== state.item.id);
          syncUnread(next);
          return next;
        });
        setCheckedIds((prev) => prev.filter((id) => id !== state.item.id));
        onToast?.('Notificação excluída permanentemente.');
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : 'Erro ao excluir notificação.');
      } finally {
        setBusy(false);
      }
    } else {
      await executeBulkAction(state.ids, 'delete');
    }
  };

  const handleNavigateTarget = async (
    view: string,
    entityId?: string,
    notification?: NotificationItem,
  ) => {
    if (notification && !notification.read_at && !notification.archived_at) {
      try {
        const res = await api.markNotificationRead(notification.id);
        setItems((prev) => {
          const next = prev.map((n) =>
            n.id === notification.id ? { ...n, read_at: res.read_at } : n,
          );
          syncUnread(next);
          return next;
        });
      } catch {
        // proceed with navigation
      }
    }
    if (view === 'reqs' && entityId && onOpenRequest) {
      onOpenRequest(entityId);
      return;
    }
    onNavigate?.(view, entityId);
  };

  const resetFilters = () => {
    setStatusFilter('ALL');
    setCategoryFilter('ALL');
    setOnlyCritical(false);
    setSearch('');
  };

  const applyKpiFilter = (kind: 'unread' | 'critical' | 'read' | 'archived') => {
    if (kind === 'unread') {
      setStatusFilter('UNREAD');
      setOnlyCritical(false);
    } else if (kind === 'critical') {
      setStatusFilter('UNREAD');
      setOnlyCritical(true);
    } else if (kind === 'read') {
      setStatusFilter('READ');
      setOnlyCritical(false);
    } else {
      setStatusFilter('ARCHIVED');
      setOnlyCritical(false);
    }
  };

  return (
    <div data-testid="notifications-hub-view" className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Central de Notificações
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Alertas de SLA, prazos fiscais, documentos e mensagens em tempo real.
          </p>
        </div>

        <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 shrink-0">
          <div className="inline-flex rounded-lg p-0.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                viewMode === 'calendar'
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              <span>Calendário</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-amber-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>Lista</span>
            </button>
          </div>

          <button
            type="button"
            disabled={loading || busy}
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>

          <button
            type="button"
            disabled={busy || summary.read === 0}
            onClick={handleClearRead}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5" />
            Arquivar lidas
          </button>

          <button
            type="button"
            disabled={busy || summary.unread === 0}
            onClick={handleMarkAllRead}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            <CheckCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            Marcar lidas
          </button>

          <button
            type="button"
            onClick={() => setShowPrefsModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5" />
            Preferências
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div
        data-testid="notifications-kpi-strip"
        className="grid grid-cols-2 lg:grid-cols-4 gap-3"
      >
        <button
          type="button"
          onClick={() => applyKpiFilter('unread')}
          className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
            statusFilter === 'UNREAD' && !onlyCritical
              ? 'border-amber-500/60 bg-amber-50/70 dark:bg-amber-950/30'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Não lidas</div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
            {summary.unread}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {summary.total} ativa(s) na caixa
          </div>
        </button>

        <button
          type="button"
          onClick={() => applyKpiFilter('critical')}
          className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
            onlyCritical
              ? 'border-rose-500/60 bg-rose-50/70 dark:bg-rose-950/30'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Críticos & prazos
          </div>
          <div className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1">
            {summary.critical_unread}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {summary.by_category.deadline} prazo(s) & SLA ativos
          </div>
        </button>

        <button
          type="button"
          onClick={() => applyKpiFilter('read')}
          className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
            statusFilter === 'READ'
              ? 'border-emerald-500/60 bg-emerald-50/70 dark:bg-emerald-950/30'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Lidas</div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
            {summary.read}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Prontas para arquivar
          </div>
        </button>

        <button
          type="button"
          onClick={() => applyKpiFilter('archived')}
          className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
            statusFilter === 'ARCHIVED'
              ? 'border-sky-500/60 bg-sky-50/70 dark:bg-sky-950/30'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Arquivadas</div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
            {summary.archived}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Histórico preservado
          </div>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-0.5 text-xs">
            {(
              [
                { id: 'ALL', label: 'Todas' },
                { id: 'UNREAD', label: `Não lidas (${summary.unread})` },
                { id: 'READ', label: 'Lidas' },
                { id: 'ARCHIVED', label: `Arquivadas (${summary.archived})` },
              ] as { id: NotificationStatusFilter; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.id);
                  if (tab.id !== 'UNREAD') setOnlyCritical(false);
                }}
                className={`px-3 py-1.5 rounded-md font-semibold transition-colors cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={onlyCritical}
                onChange={(e) => setOnlyCritical(e.target.checked)}
                className="w-3.5 h-3.5 accent-rose-600 cursor-pointer"
              />
              Somente prioritários
            </label>
            <span className="text-slate-400">·</span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {visibleItems.length} exibida(s)
            </span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="Buscar notificações"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar título, mensagem, protocolo ou categoria..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/40"
            />
          </div>

          <select
            aria-label="Filtrar por categoria"
            value={categoryFilter}
            onChange={(e) =>
              setCategoryFilter(e.target.value as 'ALL' | NotificationHubCategory)
            }
            className="sm:w-56 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-xs font-medium text-slate-800 dark:text-slate-100 cursor-pointer"
          >
            <option value="ALL">Todas as categorias</option>
            {NOTIFICATION_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {NOTIFICATION_CATEGORY_LABELS[cat]} ({summary.by_category[cat]})
              </option>
            ))}
          </select>

          {(statusFilter !== 'ALL' || categoryFilter !== 'ALL' || onlyCritical || search) && (
            <button
              type="button"
              onClick={resetFilters}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Limpar filtros
            </button>
          )}
        </div>
      </div>

      {/* Bulk Action Bar */}
      <NotificationsBulkBar
        selectedCount={checkedIds.length}
        activeStatus={statusFilter}
        busy={busy}
        onAction={handleBulkAction}
        onClearSelection={() => setCheckedIds([])}
      />

      {/* Master-Detail Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-4 items-start">
        <div
          data-testid="notifications-list"
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
        >
          {/* List Header */}
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-3 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                aria-label="Selecionar todas as notificações visíveis"
                checked={allVisibleChecked}
                onChange={toggleCheckAllVisible}
                disabled={visibleItems.length === 0}
                className="w-3.5 h-3.5 accent-amber-600 cursor-pointer"
              />
              <span>Selecionar visíveis</span>
            </label>
            <span className="uppercase tracking-wider">Avisos recentes</span>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Carregando notificações...
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <div className="w-10 h-10 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-400">
                <Bell className="w-5 h-5" />
              </div>
              <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                Nenhuma notificação encontrada
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {statusFilter === 'UNREAD'
                  ? 'Você está em dia! Não há avisos pendentes de leitura.'
                  : statusFilter === 'ARCHIVED'
                    ? 'Nenhum aviso arquivado até o momento.'
                    : 'Ajuste os filtros ou a busca para visualizar outros registros.'}
              </p>
            </div>
          ) : viewMode === 'calendar' ? (
            <div className="p-3 sm:p-4">
              <InteractiveItemsCalendar
                items={visibleItems}
                getKey={(item) => item.id}
                getDate={(item) => item.created_at}
                getTone={(item) => {
                  if (isNotificationCritical(item)) return 'error';
                  const isUnread = !item.read_at && !item.archived_at;
                  if (isUnread) return 'warning';
                  const cat = getNotificationCategory(item);
                  if (cat === 'message') return 'primary';
                  return 'success';
                }}
                undatedLabel="Sem data"
                emptyDayMessage="Nenhuma notificação nesta data. Clique em outro dia destacado ou alterne para Lista."
                legend={[
                  { tone: 'error', label: 'Crítico / SLA' },
                  { tone: 'warning', label: 'Não lida' },
                  { tone: 'primary', label: 'Mensagem' },
                  { tone: 'success', label: 'Lida' },
                ]}
                renderItem={(item) => {
                  const cat = getNotificationCategory(item);
                  const critical = isNotificationCritical(item);
                  const isSelected = item.id === selectedId;
                  const isUnread = !item.read_at && !item.archived_at;
                  return (
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={`w-full text-left p-3 rounded-xl border transition-colors space-y-1.5 cursor-pointer ${
                        isSelected
                          ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-500/50'
                          : isUnread
                            ? 'bg-slate-50/70 dark:bg-slate-800/35 border-slate-200 dark:border-slate-700 hover:border-amber-400'
                            : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {isUnread && (
                            <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                          )}
                          <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {item.title}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] text-slate-400 shrink-0">
                          {formatRelativeNotificationTime(item.created_at)}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                        {item.body}
                      </p>
                      <div className="flex items-center justify-between gap-2 pt-1 text-[10px]">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold">
                          {NOTIFICATION_CATEGORY_LABELS[cat]}
                        </span>
                        {critical && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-400 font-semibold">
                            Crítico
                          </span>
                        )}
                      </div>
                    </button>
                  );
                }}
              />
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {visibleItems.map((item) => {
                const cat = getNotificationCategory(item);
                const critical = isNotificationCritical(item);
                const isSelected = item.id === selectedId;
                const isChecked = checkedIds.includes(item.id);
                const isUnread = !item.read_at && !item.archived_at;

                return (
                  <li
                    key={item.id}
                    onClick={() => setSelectedId(item.id)}
                    className={`px-4 py-3.5 flex items-start gap-3 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-amber-50/80 dark:bg-amber-950/30'
                        : isUnread
                          ? 'bg-slate-50/60 dark:bg-slate-800/20 hover:bg-slate-100/70 dark:hover:bg-slate-800/40'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/30'
                    }`}
                  >
                    <input
                      type="checkbox"
                      aria-label={`Selecionar ${item.title}`}
                      checked={isChecked}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggleCheck(item.id)}
                      className="mt-1 w-3.5 h-3.5 accent-amber-600 cursor-pointer shrink-0"
                    />

                    <div className="mt-0.5 w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                      {CATEGORY_SMALL_ICON[cat]}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {isUnread && (
                            <span
                              title="Não lida"
                              className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                            />
                          )}
                          <span
                            className={`text-xs truncate ${
                              isUnread
                                ? 'font-bold text-slate-900 dark:text-white'
                                : 'font-semibold text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {item.title}
                          </span>
                        </div>

                        <span className="font-mono text-[10px] text-slate-400 shrink-0">
                          {formatRelativeNotificationTime(item.created_at)}
                        </span>
                      </div>

                      <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                        {item.body}
                      </p>

                      <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[10px] font-semibold">
                        <span className="text-slate-500 dark:text-slate-400">
                          {NOTIFICATION_CATEGORY_LABELS[cat]}
                        </span>
                        {critical && (
                          <span className="inline-flex items-center gap-0.5 text-rose-600 dark:text-rose-400">
                            <ShieldAlert className="w-3 h-3" />
                            Prioritário
                          </span>
                        )}
                        {item.archived_at && (
                          <span className="text-slate-400">· Arquivada</span>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <NotificationDetailPanel
          notification={activeNotification}
          isClientUser={isClientUser}
          busy={busy}
          onToggleRead={handleToggleRead}
          onToggleArchive={handleToggleArchive}
          onDelete={(item) => setConfirmDeleteState({ mode: 'single', item })}
          onNavigateTarget={handleNavigateTarget}
        />
      </div>

      {/* Preferences Modal */}
      {showPrefsModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setShowPrefsModal(false)}
        >
          <div
            data-testid="notification-preferences-modal"
            className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Preferências de Alertas e Canais
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Configure quais eventos geram push em segundo plano, alertas na tela e horário de silêncio.
                </p>
              </div>
              <button
                type="button"
                aria-label="Fechar preferências"
                onClick={() => setShowPrefsModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 max-h-[80vh] overflow-y-auto">
              <PushNotificationsPanel
                compact
                onToast={(msg) => onToast?.(msg)}
                onTestCreated={() => {
                  void load();
                }}
              />
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex justify-end">
              <button
                type="button"
                onClick={() => setShowPrefsModal(false)}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold cursor-pointer"
              >
                Concluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom Delete Confirmation Modal */}
      {confirmDeleteState && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setConfirmDeleteState(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  {confirmDeleteState.mode === 'single'
                    ? 'Excluir notificação permanentemente?'
                    : `Excluir ${confirmDeleteState.ids.length} notificações?`}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Esta ação remove o registro definitivamente. Para manter o histórico, prefira arquivar.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteState(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmDelete()}
                className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                Excluir agora
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
