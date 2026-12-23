import React, { useMemo, useState } from 'react';
import {
  Building2,
  Inbox,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Video,
  X,
} from 'lucide-react';
import { formatIsoDateBr } from '../../lib/domain';
import { evaluateMeetingAvailability } from '../../lib/meetingSchedule';
import {
  filterRequestsByMobileChip,
  getMobileInboxChips,
  sortRequestsForMobileInbox,
  type MobileInboxChip,
} from '../../lib/mobileQuickReplies';
import {
  REQUEST_STATUS_LABELS,
  type Me,
  type ServiceRequest,
} from '../../types/crm';
import { STATUS_BADGE, renderSlaPill } from '../RequestChatView';
import { ContaCrmLogo } from '../icons/EnterpriseIcons';

interface MobileRequestsInboxProps {
  user: Me;
  requests: ServiceRequest[];
  loading: boolean;
  urgentMode?: boolean;
  departments: { id: string; name: string }[];
  departmentFilter: string;
  canSwitchDepartment: boolean;
  onChangeDepartmentFilter: (deptId: string) => void;
  onOpenRequest: (requestId: string) => void;
  onOpenNewRequest: () => void;
  onRefresh: () => void;
}

export const MobileRequestsInbox: React.FC<MobileRequestsInboxProps> = ({
  user,
  requests,
  loading,
  urgentMode = false,
  departments,
  departmentFilter,
  canSwitchDepartment,
  onChangeDepartmentFilter,
  onOpenRequest,
  onOpenNewRequest,
  onRefresh,
}) => {
  const isClient = user.role === 'client_user';
  const [activeChip, setActiveChip] = useState<MobileInboxChip>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const scopedByDepartment = useMemo(
    () =>
      departmentFilter === 'ALL'
        ? requests
        : requests.filter((r) => r.department_id === departmentFilter),
    [requests, departmentFilter],
  );

  const chips = useMemo(
    () => getMobileInboxChips(scopedByDepartment, user.role),
    [scopedByDepartment, user.role],
  );

  const visibleRequests = useMemo(() => {
    const filtered = filterRequestsByMobileChip(
      scopedByDepartment,
      urgentMode ? 'URGENT_TAB' : activeChip,
      user.role,
      searchQuery,
    );
    return sortRequestsForMobileInbox(filtered, user.role);
  }, [scopedByDepartment, urgentMode, activeChip, user.role, searchQuery]);

  const headerTitle = urgentMode
    ? 'Urgentes & SLA'
    : isClient
      ? 'Minhas Solicitações'
      : 'Fila de Solicitações';

  const headerSubtitle = isClient
    ? user.client_name || 'Portal do Cliente'
    : `${user.name}${user.department_name ? ` • ${user.department_name}` : ''}`;

  return (
    <div className="flex flex-col">
      {/* Compact Mobile Navy Header */}
      <div className="-mx-4 -mt-4 px-4 pt-safe bg-[#090E1A] text-white shadow-md border-b border-white/10">
        <div className="pt-3 pb-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <ContaCrmLogo className="w-9 h-9 rounded-xl shadow shrink-0" />
              <div className="min-w-0">
                <h1 className="text-base font-bold leading-tight truncate">{headerTitle}</h1>
                <p className="text-[11px] text-emerald-400 font-medium truncate mt-0.5">
                  {headerSubtitle}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onRefresh}
                aria-label="Atualizar fila"
                className="w-10 h-10 rounded-xl bg-slate-800/80 hover:bg-slate-800 text-slate-200 flex items-center justify-center"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onOpenNewRequest}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#D97706] hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5 shadow"
              >
                <Plus className="w-4 h-4" />
                <span>Nova</span>
              </button>
            </div>
          </div>

          {/* Search + Optional Department Filter */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar protocolo, cliente ou assunto..."
                className="w-full h-10 pl-9 pr-8 rounded-xl bg-slate-900/90 border border-slate-700 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-amber-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Limpar busca"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {!isClient && canSwitchDepartment && departments.length > 0 && (
              <label className="relative shrink-0">
                <Building2 className="w-3.5 h-3.5 text-amber-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  aria-label="Filtrar por departamento"
                  value={departmentFilter}
                  onChange={(e) => onChangeDepartmentFilter(e.target.value)}
                  className="h-10 pl-7 pr-2 rounded-xl bg-slate-900/90 border border-slate-700 text-xs font-semibold text-white max-w-[132px] truncate focus:outline-none focus:border-amber-500"
                >
                  <option value="ALL">Todos</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {/* 1-Tap Filter Chips */}
          {!urgentMode && (
            <div
              role="tablist"
              aria-label="Filtros rápidos da fila"
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5"
            >
              {chips.map((chip) => {
                const active = activeChip === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveChip(chip.id)}
                    className={`min-h-[34px] px-3 rounded-full text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
                      active
                        ? 'bg-[#D97706] text-white shadow-xs'
                        : 'bg-slate-800/90 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <span>{chip.label}</span>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full ${
                        active ? 'bg-black/20 text-white' : 'bg-slate-950/60 text-slate-400'
                      }`}
                    >
                      {chip.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Prioritized Request Cards */}
      <div className="pt-3.5 pb-6 space-y-2.5">
        {loading && requests.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400">
            <Loader2 className="w-6 h-6 animate-spin text-amber-600" />
            <span className="text-xs font-medium">Carregando solicitações...</span>
          </div>
        ) : visibleRequests.length === 0 ? (
          <div className="py-12 px-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
            <div className="w-11 h-11 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center mx-auto">
              <Inbox className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                Nenhuma solicitação encontrada
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {urgentMode
                  ? 'Nenhuma solicitação crítica ou pendente de abertura no momento.'
                  : 'Ajuste os filtros acima ou abra uma nova solicitação.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenNewRequest}
              className="min-h-[44px] px-4 rounded-xl bg-[#D97706] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs"
            >
              <Plus className="w-4 h-4" />
              <span>Abrir Nova Solicitação</span>
            </button>
          </div>
        ) : (
          visibleRequests.map((req) => {
            const title =
              req.subject ||
              req.request_type_name ||
              req.type_snapshot?.name ||
              'Solicitação de Serviço';
            const meetingActive = evaluateMeetingAvailability(req.meeting).isActive;
            const msgCount = req.messages_count ?? 0;

            return (
              <button
                key={req.id}
                type="button"
                onClick={() => onOpenRequest(req.id)}
                className="w-full text-left p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs active:scale-[0.99] transition space-y-2"
              >
                {/* Top Meta Row */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      #{req.protocol}
                    </span>
                    {req.priority === 'HIGH' && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-400 text-[10px] font-bold">
                        Alta
                      </span>
                    )}
                    {meetingActive && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold inline-flex items-center gap-1">
                        <Video className="w-3 h-3" />
                        Vídeo
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                    {formatIsoDateBr(req.created_at)}
                  </span>
                </div>

                {/* Client + Title */}
                <div className="space-y-0.5">
                  {!isClient && req.client_name && (
                    <div className="text-xs font-bold text-[#D97706] dark:text-amber-400 truncate">
                      {req.client_name}
                    </div>
                  )}
                  <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug line-clamp-1">
                    {title}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
                    <span className="truncate">
                      {req.department_name || 'Geral'} •{' '}
                      {req.assignee_name || 'Sem responsável'}
                    </span>
                    {msgCount > 0 && (
                      <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 font-semibold shrink-0">
                        <MessageSquare className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                        {msgCount}
                      </span>
                    )}
                  </div>
                </div>

                {/* Status + SLA */}
                <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                  <span
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                      STATUS_BADGE[req.status] || STATUS_BADGE.OPEN
                    }`}
                  >
                    {REQUEST_STATUS_LABELS[req.status]}
                  </span>
                  {renderSlaPill(req.sla_status, req.status, req.due_at)}
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};
