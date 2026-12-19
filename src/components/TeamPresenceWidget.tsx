import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ShieldCheck, UserCheck, Users, Wifi, WifiOff } from 'lucide-react';
import { hasUnrestrictedEmployeeScope } from '../lib/domain';
import { realtimeClient } from '../lib/realtime';
import { formatRelativeActivityTime } from '../lib/teamActivity';
import {
  buildTeamPresenceSnapshot,
  extractPresenceStateFromEvent,
  getMemberInitials,
  type TeamPresenceFilter,
} from '../lib/teamPresence';
import type { Employee, Me } from '../types/crm';

interface TeamPresenceWidgetProps {
  employees: Employee[];
  initialOnlineUserIds: string[];
  initialLastSeen?: Record<string, string>;
  departmentFilter: string;
  departmentName: string | null;
  currentUser: Me;
  onNavigate: (view: string) => void;
}

export const TeamPresenceWidget: React.FC<TeamPresenceWidgetProps> = ({
  employees,
  initialOnlineUserIds,
  initialLastSeen = {},
  departmentFilter,
  departmentName,
  currentUser,
  onNavigate,
}) => {
  const unrestricted = hasUnrestrictedEmployeeScope(currentUser);
  const effectiveDeptFilter = unrestricted
    ? departmentFilter || 'ALL'
    : currentUser.department_id || 'ALL';

  const [onlineUserIds, setOnlineUserIds] = useState<string[]>(() => initialOnlineUserIds);
  const [lastSeenByUserId, setLastSeenByUserId] = useState<Record<string, string>>(
    () => initialLastSeen,
  );
  const [statusFilter, setStatusFilter] = useState<TeamPresenceFilter>('all');
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  useEffect(() => {
    setOnlineUserIds(initialOnlineUserIds);
    setLastSeenByUserId(initialLastSeen);
  }, [initialOnlineUserIds, initialLastSeen]);

  useEffect(() => {
    const unsubscribe = realtimeClient.subscribe((msg) => {
      if (msg?.type === 'auth:ok') {
        realtimeClient.requestTeamPresenceSync();
        return;
      }
      const parsed = extractPresenceStateFromEvent(msg);
      if (!parsed) return;
      setOnlineUserIds(parsed.onlineUserIds);
      setLastSeenByUserId(parsed.lastSeen);
      setNowTick(Date.now());
    });

    realtimeClient.requestTeamPresenceSync();

    return () => {
      unsubscribe();
    };
  }, [currentUser.user_id]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const snapshot = useMemo(
    () =>
      buildTeamPresenceSnapshot(employees, onlineUserIds, {
        departmentId: effectiveDeptFilter,
        statusFilter,
        lastSeenByUserId,
      }),
    [employees, onlineUserIds, effectiveDeptFilter, statusFilter, lastSeenByUserId],
  );

  const scopeLabel = departmentName
    ? `Departamento: ${departmentName}`
    : effectiveDeptFilter === 'ALL'
      ? 'Todos os departamentos'
      : 'Seu departamento';

  const nowDate = new Date(nowTick);

  return (
    <section
      data-testid="team-presence-widget"
      aria-label="Disponibilidade da equipe em tempo real"
      className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
            <Users className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>Disponibilidade da Equipe</span>
            <span
              data-testid="team-presence-available-badge"
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-semibold ${
                snapshot.available_now_count > 0
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  snapshot.available_now_count > 0 ? 'bg-emerald-500' : 'bg-slate-400'
                }`}
                aria-hidden="true"
              />
              {snapshot.available_now_count === 1
                ? '1 disponível agora'
                : `${snapshot.available_now_count} disponíveis agora`}
            </span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Status online/offline em tempo real • {scopeLabel}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="tablist"
            aria-label="Filtrar membros por status de presença"
            className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 bg-slate-50 dark:bg-slate-950 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'all'}
              data-testid="presence-filter-all"
              onClick={() => setStatusFilter('all')}
              className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                statusFilter === 'all'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Todos ({snapshot.total})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'online'}
              data-testid="presence-filter-online"
              onClick={() => setStatusFilter('online')}
              className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                statusFilter === 'online'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Online ({snapshot.online_count})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'offline'}
              data-testid="presence-filter-offline"
              onClick={() => setStatusFilter('offline')}
              className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                statusFilter === 'offline'
                  ? 'bg-slate-700 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Offline ({snapshot.offline_count})
            </button>
          </div>

          {unrestricted && (
            <button
              type="button"
              onClick={() => onNavigate('emp')}
              className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 flex items-center gap-1 cursor-pointer"
            >
              Equipe <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {snapshot.members.length === 0 ? (
        <div className="py-6 px-4 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-1">
          <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
            {statusFilter === 'online'
              ? 'Nenhum membro da equipe online no momento.'
              : statusFilter === 'offline'
                ? 'Todos os membros exibidos estão online agora.'
                : 'Nenhum membro ativo cadastrado neste filtro.'}
          </p>
          <p className="text-[11px] text-slate-400 dark:text-slate-500">
            O status atualiza automaticamente assim que cada colaborador se conecta ou desconecta.
          </p>
        </div>
      ) : (
        <div
          role="list"
          aria-label="Status de presença dos membros da equipe"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3"
        >
          {snapshot.members.map((member) => {
            const isSelf = member.user_id === currentUser.user_id;
            const loadRatioLabel = member.max_concurrent
              ? `${member.open_requests}/${member.max_concurrent} atend.`
              : `${member.open_requests} atend.`;
            const lastSeenLabel =
              !member.is_online && member.last_seen_at
                ? `Visto ${formatRelativeActivityTime(member.last_seen_at, nowDate)}`
                : member.availability_label;

            return (
              <div
                key={member.employee_id}
                role="listitem"
                data-testid="team-presence-card"
                data-user-id={member.user_id}
                data-status={member.is_online ? 'online' : 'offline'}
                className={`p-3.5 rounded-xl border transition-colors flex flex-col justify-between ${
                  member.is_online
                    ? 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-200/80 dark:border-emerald-900/60'
                    : 'bg-slate-50/70 dark:bg-slate-950/60 border-slate-200/80 dark:border-slate-800'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="relative shrink-0">
                      <div
                        aria-hidden="true"
                        className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold border ${
                          member.is_online
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                            : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300/70 dark:border-slate-700'
                        }`}
                      >
                        {getMemberInitials(member.name)}
                      </div>
                      <span
                        aria-label={member.status_label}
                        title={member.status_label}
                        className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full ring-2 ring-white dark:ring-slate-900 ${
                          member.is_online
                            ? 'bg-emerald-500'
                            : 'bg-slate-400 dark:bg-slate-600'
                        }`}
                      />
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {member.name}
                        </span>
                        {isSelf && (
                          <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
                            (Você)
                          </span>
                        )}
                      </div>
                      <div
                        title={member.department_name}
                        className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5"
                      >
                        {member.department_name}
                      </div>
                      {member.is_manager && (
                        <div className="inline-flex items-center gap-0.5 text-[10px] text-amber-600 dark:text-amber-400 font-semibold mt-0.5">
                          <ShieldCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>Gestor</span>
                        </div>
                      )}
                    </div>
                  </div>

                  <span
                    data-testid="team-presence-status-label"
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                      member.is_online
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-200/90 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {member.is_online ? (
                      <Wifi className="w-2.5 h-2.5" aria-hidden="true" />
                    ) : (
                      <WifiOff className="w-2.5 h-2.5" aria-hidden="true" />
                    )}
                    {member.status_label}
                  </span>
                </div>

                <div className="mt-3 pt-2.5 border-t border-slate-200/70 dark:border-slate-800/80 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span
                      className={`inline-flex items-center gap-1 font-medium truncate ${
                        member.availability === 'available'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : member.availability === 'busy' || member.availability === 'absent'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {member.availability === 'available' && (
                        <UserCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
                      )}
                      <span className="truncate">{lastSeenLabel}</span>
                    </span>

                    <span className="font-mono text-[11px] font-semibold text-slate-600 dark:text-slate-300 shrink-0 tabular-nums">
                      {loadRatioLabel}
                    </span>
                  </div>

                  {member.workload_pct !== null && (
                    <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          member.workload_pct >= 90
                            ? 'bg-rose-500'
                            : member.workload_pct >= 70
                              ? 'bg-amber-500'
                              : member.is_online
                                ? 'bg-emerald-500'
                                : 'bg-slate-400 dark:bg-slate-600'
                        }`}
                        style={{ width: `${Math.max(4, member.workload_pct)}%` }}
                      />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
