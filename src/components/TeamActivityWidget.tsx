import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Building2,
  CalendarCheck2,
  FileUp,
  Inbox,
  Users,
} from 'lucide-react';
import { hasUnrestrictedEmployeeScope } from '../lib/domain';
import { realtimeClient } from '../lib/realtime';
import {
  filterAndLimitTeamActivity,
  formatRelativeActivityTime,
  getActorInitials,
  mergeLiveTeamActivity,
  TEAM_ACTIVITY_LIMIT,
} from '../lib/teamActivity';
import type { Me, TeamActivityCategory, TeamActivityItem } from '../types/crm';

interface TeamActivityWidgetProps {
  initialItems: TeamActivityItem[];
  departmentFilter: string;
  departmentName: string | null;
  currentUser: Me;
  onNavigate: (view: string) => void;
  onSelectRequest?: (requestId: string) => void;
}

function getCategoryMeta(category: TeamActivityCategory) {
  switch (category) {
    case 'request':
      return {
        icon: Inbox,
        avatarClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/25',
        iconClass: 'text-sky-500',
      };
    case 'document':
      return {
        icon: FileUp,
        avatarClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
        iconClass: 'text-emerald-500',
      };
    case 'obligation':
      return {
        icon: CalendarCheck2,
        avatarClass: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25',
        iconClass: 'text-amber-500',
      };
    case 'client':
      return {
        icon: Building2,
        avatarClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/25',
        iconClass: 'text-indigo-500',
      };
    default:
      return {
        icon: Users,
        avatarClass: 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300/60 dark:border-slate-700',
        iconClass: 'text-slate-500',
      };
  }
}

export const TeamActivityWidget: React.FC<TeamActivityWidgetProps> = ({
  initialItems,
  departmentFilter,
  departmentName,
  currentUser,
  onNavigate,
  onSelectRequest,
}) => {
  const unrestricted = hasUnrestrictedEmployeeScope(currentUser);
  const effectiveDeptFilter = unrestricted
    ? departmentFilter || 'ALL'
    : currentUser.department_id || 'ALL';

  const [items, setItems] = useState<TeamActivityItem[]>(() =>
    filterAndLimitTeamActivity(initialItems, effectiveDeptFilter, TEAM_ACTIVITY_LIMIT),
  );
  const [recentLiveId, setRecentLiveId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setItems(filterAndLimitTeamActivity(initialItems, effectiveDeptFilter, TEAM_ACTIVITY_LIMIT));
  }, [initialItems, effectiveDeptFilter]);

  useEffect(() => {
    const unsubscribe = realtimeClient.subscribe((msg) => {
      if (msg?.type !== 'activity:created' || !msg.activity) return;
      const incoming = msg.activity as TeamActivityItem;
      if (
        effectiveDeptFilter &&
        effectiveDeptFilter !== 'ALL' &&
        incoming.department_id !== effectiveDeptFilter
      ) {
        return;
      }

      setItems((prev) =>
        mergeLiveTeamActivity(prev, incoming, effectiveDeptFilter, TEAM_ACTIVITY_LIMIT),
      );
      setRecentLiveId(incoming.id);
      setNowTick(Date.now());

      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = window.setTimeout(() => {
        setRecentLiveId(null);
      }, 4500);
    });

    return () => {
      unsubscribe();
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, [effectiveDeptFilter]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const handleOpenItem = (item: TeamActivityItem) => {
    if (item.entity_type === 'request' && item.entity_id && onSelectRequest) {
      onSelectRequest(item.entity_id);
      return;
    }
    if (item.category === 'document') {
      onNavigate('docs');
      return;
    }
    if (item.category === 'obligation') {
      onNavigate('cal');
      return;
    }
    if (item.category === 'client') {
      onNavigate('clients');
      return;
    }
    onNavigate(unrestricted ? 'aud' : 'reqs');
  };

  const activeScopeLabel = departmentName
    ? `Departamento: ${departmentName}`
    : effectiveDeptFilter === 'ALL'
      ? 'Todos os departamentos'
      : 'Seu departamento';

function renderSummaryWithProtocol(summary: string): React.ReactNode {
  const parts = summary.split(/(#\d{4}-\d+)/g);
  if (parts.length === 1) return summary;
  return parts.map((part, idx) =>
    /^#\d{4}-\d+$/.test(part) ? (
      <span
        key={idx}
        className="whitespace-nowrap font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-100"
      >
        {part}
      </span>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    ),
  );
}

  const nowDate = new Date(nowTick);

  return (
    <section
      data-testid="team-activity-widget"
      aria-label="Atividade da equipe em tempo real"
      className="h-full p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4"
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-500 shrink-0" />
              <span>Atividade da Equipe</span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                <span className="relative flex h-2 w-2" aria-hidden="true">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                </span>
                Tempo real
              </span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              Últimas 5 ações • {activeScopeLabel}
            </p>
          </div>

          {unrestricted && (
            <button
              type="button"
              onClick={() => onNavigate('aud')}
              className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 flex items-center gap-1 shrink-0 cursor-pointer"
            >
              Auditoria <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {items.length === 0 ? (
          <div className="py-8 px-4 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-1">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Nenhuma ação recente neste departamento.
            </p>
            <p className="text-[11px] text-slate-400 dark:text-slate-500">
              Novas ações realizadas pela equipe aparecerão aqui automaticamente.
            </p>
          </div>
        ) : (
          <ul
            role="list"
            aria-label="Últimas 5 ações da equipe"
            className="divide-y divide-slate-200/80 dark:divide-slate-800"
          >
            {items.map((item) => {
              const meta = getCategoryMeta(item.category);
              const Icon = meta.icon;
              const isFresh = recentLiveId === item.id;
              const relTime = formatRelativeActivityTime(item.created_at, nowDate);
              return (
                <li key={item.id} data-testid="team-activity-item" className="py-1.5 first:pt-0 last:pb-0">
                  <button
                    type="button"
                    onClick={() => handleOpenItem(item)}
                    className={`w-full text-left px-2.5 py-2 rounded-lg transition-colors flex items-start gap-3 cursor-pointer ${
                      isFresh
                        ? 'bg-emerald-50/90 dark:bg-emerald-950/40 ring-1 ring-emerald-500/40'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`w-8 h-8 rounded-full border text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5 ${meta.avatarClass}`}
                    >
                      {getActorInitials(item.actor_name)}
                    </span>

                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-slate-700 dark:text-slate-200 leading-snug">
                        <strong className="font-semibold text-slate-900 dark:text-white">
                          {item.actor_name}
                        </strong>{' '}
                        {renderSummaryWithProtocol(item.summary)}
                      </p>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <Icon className={`w-3 h-3 shrink-0 ${meta.iconClass}`} aria-hidden="true" />
                        <span className="truncate">{item.department_name}</span>
                        <span aria-hidden="true">•</span>
                        <time dateTime={item.created_at} className="shrink-0 tabular-nums">
                          {relTime}
                        </time>
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
};
