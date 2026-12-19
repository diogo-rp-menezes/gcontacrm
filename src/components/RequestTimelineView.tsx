import React, { useMemo, useState } from 'react';
import {
  ArrowDownUp,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  GitCommitHorizontal,
  History,
  Lock,
  MessageSquare,
  Paperclip,
  PlusCircle,
  UserCheck,
  Video,
  VideoOff,
  XCircle,
} from 'lucide-react';
import {
  buildRequestTimeline,
  formatTimelineTimestampBr,
  type TicketTimelineItem,
  type TimelineCategory,
  type TimelineItemKind,
  type TimelineSortOrder,
} from '../lib/requestTimeline';
import {
  REQUEST_STATUS_LABELS,
  type Message,
  type RequestStatus,
  type ServiceRequest,
  type UserRole,
} from '../types/crm';

interface RequestTimelineViewProps {
  request: ServiceRequest;
  messages: Message[];
  viewerRole: UserRole;
  onJumpToChat?: () => void;
}

const STATUS_PILL_STYLE: Record<RequestStatus, string> = {
  OPEN: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  IN_PROGRESS: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  WAITING_CLIENT: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  DONE: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
  CANCELLED: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
};

interface NodeVisualConfig {
  icon: React.ReactNode;
  nodeClass: string;
  badgeClass: string;
  cardClass: string;
}

function getNodeVisual(kind: TimelineItemKind): NodeVisualConfig {
  switch (kind) {
    case 'created':
      return {
        icon: <PlusCircle className="w-3.5 h-3.5" />,
        nodeClass: 'bg-sky-50 dark:bg-sky-950/70 text-sky-600 dark:text-sky-400 border-sky-300 dark:border-sky-700',
        badgeClass: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
        cardClass: 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800',
      };
    case 'assigned':
    case 'reassigned':
      return {
        icon: <UserCheck className="w-3.5 h-3.5" />,
        nodeClass: 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 border-indigo-300 dark:border-indigo-700',
        badgeClass: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
        cardClass: 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800',
      };
    case 'status_changed':
      return {
        icon: <GitCommitHorizontal className="w-3.5 h-3.5" />,
        nodeClass: 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400 border-emerald-400 dark:border-emerald-700',
        badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
        cardClass: 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-200/80 dark:border-emerald-900/60',
      };
    case 'note_internal':
      return {
        icon: <Lock className="w-3.5 h-3.5" />,
        nodeClass: 'bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border-amber-400 dark:border-amber-700',
        badgeClass: 'bg-amber-500/20 text-amber-800 dark:text-amber-300',
        cardClass: 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-300/70 dark:border-amber-800/70',
      };
    case 'message_client':
      return {
        icon: <MessageSquare className="w-3.5 h-3.5" />,
        nodeClass: 'bg-teal-50 dark:bg-teal-950/70 text-teal-600 dark:text-teal-400 border-teal-300 dark:border-teal-700',
        badgeClass: 'bg-teal-500/15 text-teal-700 dark:text-teal-300',
        cardClass: 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800',
      };
    case 'message_office':
      return {
        icon: <MessageSquare className="w-3.5 h-3.5" />,
        nodeClass: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600',
        badgeClass: 'bg-slate-500/15 text-slate-700 dark:text-slate-300',
        cardClass: 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800',
      };
    case 'attachment':
      return {
        icon: <Paperclip className="w-3.5 h-3.5" />,
        nodeClass: 'bg-cyan-50 dark:bg-cyan-950/70 text-cyan-700 dark:text-cyan-300 border-cyan-300 dark:border-cyan-700',
        badgeClass: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
        cardClass: 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800',
      };
    case 'meeting_scheduled':
      return {
        icon: <Video className="w-3.5 h-3.5" />,
        nodeClass: 'bg-violet-50 dark:bg-violet-950/70 text-violet-600 dark:text-violet-300 border-violet-300 dark:border-violet-700',
        badgeClass: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
        cardClass: 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800',
      };
    case 'meeting_cancelled':
      return {
        icon: <VideoOff className="w-3.5 h-3.5" />,
        nodeClass: 'bg-rose-50 dark:bg-rose-950/70 text-rose-600 dark:text-rose-400 border-rose-300 dark:border-rose-700',
        badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
        cardClass: 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800',
      };
    case 'form_submitted':
      return {
        icon: <ClipboardCheck className="w-3.5 h-3.5" />,
        nodeClass: 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700',
        badgeClass: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
        cardClass: 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800',
      };
  }
}

export const RequestTimelineView: React.FC<RequestTimelineViewProps> = ({
  request,
  messages,
  viewerRole,
  onJumpToChat,
}) => {
  const [category, setCategory] = useState<TimelineCategory>('all');
  const [sortOrder, setSortOrder] = useState<TimelineSortOrder>('asc');

  const timeline = useMemo(
    () =>
      buildRequestTimeline(request, messages, {
        viewerRole,
        category,
        sortOrder,
      }),
    [request, messages, viewerRole, category, sortOrder],
  );

  const { progression, counts, items } = timeline;

  const filterButtons: { key: TimelineCategory; label: string; count: number }[] = [
    { key: 'all', label: 'Tudo', count: counts.all },
    { key: 'status', label: 'Status e Atribuição', count: counts.status },
    { key: 'interactions', label: 'Interações', count: counts.interactions },
    { key: 'milestones', label: 'Anexos e Marcos', count: counts.milestones },
  ];

  const isInteractionItem = (item: TicketTimelineItem) =>
    item.kind === 'message_client' ||
    item.kind === 'message_office' ||
    item.kind === 'note_internal';

  return (
    <div
      data-testid="request-timeline-view"
      className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-5"
    >
      {/* Visual Status Progression Stepper */}
      <section
        aria-label="Progressão histórica do ticket"
        data-testid="ticket-status-progression"
        className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Progressão Histórica do Ticket
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold">
              <Clock className="w-3 h-3 text-slate-400" />
              {progression.is_closed ? 'Duração total:' : 'Em aberto há:'}{' '}
              <strong className="font-mono text-slate-900 dark:text-white">
                {progression.elapsed_label}
              </strong>
            </span>
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold">
              {progression.status_changes_count}{' '}
              {progression.status_changes_count === 1 ? 'mudança de status' : 'mudanças de status'}
            </span>
          </div>
        </div>

        {/* Horizontal Connected Milestone Rail */}
        <ol
          aria-label="Etapas de progressão do status"
          className="grid gap-3"
          style={{
            gridTemplateColumns: `repeat(${progression.steps.length}, minmax(0, 1fr))`,
          }}
        >
          {progression.steps.map((step, idx) => {
            const isLast = idx === progression.steps.length - 1;
            const nextStep = !isLast ? progression.steps[idx + 1] : null;
            const connectorDone =
              step.state === 'completed' && nextStep && nextStep.state !== 'upcoming';

            return (
              <li
                key={step.status}
                data-testid="progression-step"
                data-step-status={step.status}
                data-step-state={step.state}
                className="relative flex flex-col items-start min-w-0"
              >
                <div className="w-full flex items-center">
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center border-2 shrink-0 transition-colors ${
                      step.state === 'completed'
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : step.state === 'cancelled'
                          ? 'bg-rose-600 border-rose-600 text-white'
                          : step.state === 'current'
                            ? step.status === 'WAITING_CLIENT'
                              ? 'bg-amber-500/15 border-amber-500 text-amber-600 dark:text-amber-300 ring-4 ring-amber-500/15'
                              : 'bg-emerald-500/15 border-emerald-500 text-emerald-600 dark:text-emerald-300 ring-4 ring-emerald-500/15'
                            : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-400'
                    }`}
                  >
                    {step.state === 'completed' ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : step.state === 'cancelled' ? (
                      <XCircle className="w-4 h-4" />
                    ) : step.state === 'current' ? (
                      <span
                        className={`w-2.5 h-2.5 rounded-full ${
                          step.status === 'WAITING_CLIENT' ? 'bg-amber-500' : 'bg-emerald-500'
                        }`}
                      />
                    ) : (
                      <span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-600" />
                    )}
                  </div>

                  {!isLast && (
                    <div
                      aria-hidden="true"
                      className={`h-0.5 flex-1 mx-2 rounded-full ${
                        connectorDone
                          ? nextStep?.state === 'cancelled'
                            ? 'bg-rose-400'
                            : 'bg-emerald-500'
                          : 'bg-slate-200 dark:bg-slate-800'
                      }`}
                    />
                  )}
                </div>

                <div className="mt-2 min-w-0 pr-2">
                  <p
                    className={`text-xs font-bold truncate ${
                      step.state === 'upcoming'
                        ? 'text-slate-400 dark:text-slate-500'
                        : step.state === 'cancelled'
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {step.label}
                  </p>
                  <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {step.reached_at ? formatTimelineTimestampBr(step.reached_at) : 'Aguardando'}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {/* Filter & Order Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Filtrar eventos da linha do tempo"
          className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1"
        >
          {filterButtons.map((btn) => {
            const active = category === btn.key;
            return (
              <button
                key={btn.key}
                type="button"
                role="tab"
                data-testid={`timeline-filter-${btn.key}`}
                aria-selected={active}
                onClick={() => setCategory(btn.key)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                  active
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {btn.label} ({btn.count})
              </button>
            );
          })}
        </div>

        <button
          type="button"
          data-testid="timeline-sort-toggle"
          onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <ArrowDownUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>{sortOrder === 'asc' ? 'Ordem cronológica' : 'Mais recentes primeiro'}</span>
        </button>
      </div>

      {/* Vertical Chronological Timeline */}
      {items.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-2">
          <History className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            Nenhum registro encontrado neste filtro.
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Selecione &ldquo;Tudo&rdquo; para ver o histórico completo do protocolo #{request.protocol}.
          </p>
        </div>
      ) : (
        <ol
          data-testid="ticket-timeline-list"
          aria-label={`Linha do tempo da solicitação ${request.protocol}`}
          className="relative space-y-3 before:content-[''] before:absolute before:left-[15px] before:top-4 before:bottom-4 before:w-0.5 before:bg-slate-200 dark:before:bg-slate-800"
        >
          {items.map((item) => {
            const visual = getNodeVisual(item.kind);
            return (
              <li
                key={item.id}
                data-testid="timeline-event-item"
                data-event-kind={item.kind}
                className="relative pl-10"
              >
                {/* Node Circle */}
                <span
                  aria-hidden="true"
                  className={`absolute left-0 top-3 w-8 h-8 rounded-full border-2 flex items-center justify-center shadow-xs ${visual.nodeClass}`}
                >
                  {visual.icon}
                </span>

                {/* Event Card */}
                <div className={`rounded-xl border p-3.5 space-y-2 transition-colors ${visual.cardClass}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {item.title}
                      </span>
                      {item.badge && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${visual.badgeClass}`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </div>
                    <time
                      dateTime={item.timestamp}
                      className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0"
                    >
                      {formatTimelineTimestampBr(item.timestamp)}
                    </time>
                  </div>

                  {/* Explicit Visual Status Transition Pill Pair */}
                  {item.kind === 'status_changed' && item.status_from && item.status_to && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${STATUS_PILL_STYLE[item.status_from]}`}
                      >
                        {REQUEST_STATUS_LABELS[item.status_from]}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${STATUS_PILL_STYLE[item.status_to]}`}
                      >
                        {REQUEST_STATUS_LABELS[item.status_to]}
                      </span>
                    </div>
                  )}

                  {item.description && (
                    <p
                      className={`text-xs leading-relaxed whitespace-pre-wrap break-words ${
                        item.is_internal
                          ? 'text-amber-950 dark:text-amber-100'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {item.description}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>
                      Por <strong className="font-semibold text-slate-700 dark:text-slate-200">{item.actor_name}</strong>
                    </span>

                    {isInteractionItem(item) && onJumpToChat && (
                      <button
                        type="button"
                        data-testid="timeline-jump-chat"
                        onClick={onJumpToChat}
                        className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        <span>Ver no chat</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
};
