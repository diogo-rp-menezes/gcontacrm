import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Clock,
  GripVertical,
  History,
  Loader2,
  MessageSquare,
  Video,
} from 'lucide-react';
import { formatIsoDateBr } from '../lib/domain';
import { evaluateMeetingAvailability } from '../lib/meetingSchedule';
import {
  canDropRequestInColumn,
  getAllowedTargetStatuses,
  groupRequestsByKanbanColumn,
} from '../lib/requestsBoard';
import {
  PRIORITY_LABELS,
  REQUEST_STATUS_LABELS,
  type RequestStatus,
  type ServiceRequest,
} from '../types/crm';
import { renderSlaPill } from './RequestChatView';

interface RequestsKanbanBoardProps {
  requests: ServiceRequest[];
  canManageQueue: boolean;
  includeCancelled: boolean;
  selectedIds: string[];
  movingRequestId: string | null;
  onToggleSelect: (id: string) => void;
  onToggleSelectColumn: (items: ServiceRequest[]) => void;
  onMoveStatus: (request: ServiceRequest, nextStatus: RequestStatus) => Promise<void>;
  onOpenRequest: (id: string, tab: 'chat' | 'timeline') => void;
}

export const RequestsKanbanBoard: React.FC<RequestsKanbanBoardProps> = ({
  requests,
  canManageQueue,
  includeCancelled,
  selectedIds,
  movingRequestId,
  onToggleSelect,
  onToggleSelectColumn,
  onMoveStatus,
  onOpenRequest,
}) => {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverStatus, setDragOverStatus] = useState<RequestStatus | null>(null);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const buckets = useMemo(
    () => groupRequestsByKanbanColumn(requests, includeCancelled),
    [requests, includeCancelled],
  );

  const draggingRequest = useMemo(
    () => (draggingId ? requests.find((r) => r.id === draggingId) ?? null : null),
    [draggingId, requests],
  );

  const handleDragStart = (e: React.DragEvent, req: ServiceRequest) => {
    if (!canManageQueue) return;
    setDraggingId(req.id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', req.id);
  };

  const handleDragEnd = () => {
    setDraggingId(null);
    setDragOverStatus(null);
  };

  const handleDragOverColumn = (e: React.DragEvent, targetStatus: RequestStatus) => {
    if (!draggingRequest) return;
    if (canDropRequestInColumn(draggingRequest, targetStatus)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dragOverStatus !== targetStatus) {
        setDragOverStatus(targetStatus);
      }
    }
  };

  const handleDropOnColumn = async (e: React.DragEvent, targetStatus: RequestStatus) => {
    e.preventDefault();
    const droppedId = draggingId || e.dataTransfer.getData('text/plain');
    setDraggingId(null);
    setDragOverStatus(null);

    if (!droppedId) return;
    const req = requests.find((r) => r.id === droppedId);
    if (!req || !canDropRequestInColumn(req, targetStatus)) return;
    await onMoveStatus(req, targetStatus);
  };

  return (
    <div
      data-testid="requests-kanban-board"
      className="overflow-x-auto pb-2"
    >
      <div
        className={`grid gap-4 items-start ${
          buckets.length >= 5
            ? 'grid-cols-1 md:grid-cols-2 xl:grid-cols-5 min-w-[1160px]'
            : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-4 min-w-[960px]'
        }`}
      >
        {buckets.map((bucket) => {
          const isValidTarget =
            draggingRequest !== null && canDropRequestInColumn(draggingRequest, bucket.meta.status);
          const isBlockedTarget =
            draggingRequest !== null &&
            draggingRequest.status !== bucket.meta.status &&
            !isValidTarget;
          const isActiveDrop = isValidTarget && dragOverStatus === bucket.meta.status;

          const allColumnSelected =
            bucket.items.length > 0 && bucket.items.every((item) => selectedSet.has(item.id));

          return (
            <section
              key={bucket.meta.status}
              data-testid={`kanban-column-${bucket.meta.status}`}
              aria-label={`Coluna ${bucket.meta.label}`}
              onDragOver={(e) => handleDragOverColumn(e, bucket.meta.status)}
              onDragLeave={() => {
                if (dragOverStatus === bucket.meta.status) {
                  setDragOverStatus(null);
                }
              }}
              onDrop={(e) => void handleDropOnColumn(e, bucket.meta.status)}
              className={`rounded-xl border border-t-2 ${bucket.meta.accentHeaderBorderClass} transition-all flex flex-col min-h-[420px] ${
                isActiveDrop
                  ? 'border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/25 ring-2 ring-emerald-500/30'
                  : isValidTarget
                    ? 'border-emerald-400/60 border-dashed bg-slate-50/90 dark:bg-slate-900/70'
                    : isBlockedTarget
                      ? 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30 opacity-60'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50'
              }`}
            >
              {/* Column Header */}
              <div className="px-3.5 py-3 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${bucket.meta.accentDotClass}`} />
                    <h2 className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {bucket.meta.label}
                    </h2>
                    <span className="font-mono tabular-nums text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {bucket.items.length}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 font-mono tabular-nums">
                    {bucket.overdueCount > 0 ? (
                      <span className="font-semibold text-rose-600 dark:text-rose-400">
                        {bucket.overdueCount} venc.
                      </span>
                    ) : bucket.atRiskCount > 0 ? (
                      <span className="font-semibold text-amber-600 dark:text-amber-400">
                        {bucket.atRiskCount} em risco
                      </span>
                    ) : (
                      <span className="font-sans truncate">{bucket.meta.description}</span>
                    )}
                  </div>
                </div>

                {canManageQueue && bucket.items.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onToggleSelectColumn(bucket.items)}
                    className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 whitespace-nowrap cursor-pointer shrink-0"
                  >
                    {allColumnSelected ? 'Desmarcar' : 'Selecionar'}
                  </button>
                )}
              </div>

              {/* Column Body */}
              <div className="p-2.5 space-y-2.5 flex-1">
                {isActiveDrop && (
                  <div className="rounded-lg border border-dashed border-emerald-500 bg-emerald-500/10 px-3 py-2 text-center text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    Solte aqui para mover para {bucket.meta.shortLabel}
                  </div>
                )}

                {bucket.items.length === 0 ? (
                  <div className="py-10 px-3 text-center text-xs text-slate-400 dark:text-slate-500">
                    Nenhuma solicitação nesta etapa
                  </div>
                ) : (
                  bucket.items.map((req) => {
                    const isSelected = selectedSet.has(req.id);
                    const isMoving = movingRequestId === req.id;
                    const allowedTargets = getAllowedTargetStatuses(req.status);

                    return (
                      <article
                        key={req.id}
                        data-testid={`request-card-${req.protocol}`}
                        draggable={canManageQueue && !isMoving}
                        onDragStart={(e) => handleDragStart(e, req)}
                        onDragEnd={handleDragEnd}
                        className={`rounded-xl bg-white dark:bg-slate-900 border transition-all p-3 space-y-2.5 ${
                          isSelected
                            ? 'border-emerald-500 ring-1 ring-emerald-500/40'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        } ${draggingId === req.id ? 'opacity-50' : ''} ${
                          canManageQueue ? 'cursor-grab active:cursor-grabbing' : ''
                        }`}
                      >
                        {/* Top metadata row: selection + protocol + SLA */}
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {canManageQueue && (
                              <input
                                type="checkbox"
                                checked={isSelected}
                                aria-label={`Selecionar protocolo #${req.protocol}`}
                                onChange={() => onToggleSelect(req.id)}
                                className="w-3.5 h-3.5 rounded border-slate-300 dark:border-slate-600 accent-emerald-600 dark:[color-scheme:dark] text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0"
                              />
                            )}
                            <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              #{req.protocol}
                            </span>
                            {req.priority === 'HIGH' && (
                              <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400 uppercase tracking-wide">
                                · Alta
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {isMoving ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500" />
                            ) : canManageQueue ? (
                              <GripVertical
                                className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600"
                                aria-hidden="true"
                              />
                            ) : null}
                          </div>
                        </div>

                        {/* Title + Client */}
                        <div>
                          <button
                            type="button"
                            onClick={() => onOpenRequest(req.id, 'chat')}
                            className="text-left text-xs font-bold text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors line-clamp-2 cursor-pointer"
                          >
                            {req.request_type_name}
                          </button>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                            {req.client_name} · {req.department_name}
                          </div>
                        </div>

                        {/* SLA + Meeting */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {renderSlaPill(req.sla_status, req.status, req.due_at)}
                          {req.meeting &&
                            (() => {
                              const avail = evaluateMeetingAvailability(req.meeting);
                              if (avail.status === 'ended') return null;
                              return (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border inline-flex items-center gap-1 ${
                                    avail.isActive
                                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                      : 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/20'
                                  }`}
                                >
                                  <Video className="w-3 h-3" />
                                  {avail.isActive ? 'Vídeo agora' : avail.startsAtFormatted}
                                </span>
                              );
                            })()}
                        </div>

                        {/* Assignee & Deadline */}
                        <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="truncate font-medium text-slate-700 dark:text-slate-300">
                            {req.assignee_name || 'Sem responsável'}
                          </span>
                          <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums text-[10px]">
                            {typeof req.messages_count === 'number' && (
                              <span className="inline-flex items-center gap-0.5 text-slate-600 dark:text-slate-300">
                                <MessageSquare className="w-3 h-3 text-emerald-500" />
                                {req.messages_count}
                              </span>
                            )}
                            <span className="inline-flex items-center gap-0.5 text-slate-400">
                              <Clock className="w-3 h-3" />
                              {formatIsoDateBr(req.due_at)}
                            </span>
                          </div>
                        </div>

                        {/* Quick Stage Move + Chat / Timeline actions */}
                        <div className="flex items-center justify-between gap-1.5 pt-0.5">
                          {canManageQueue && allowedTargets.length > 0 ? (
                            <select
                              aria-label={`Mover status do protocolo #${req.protocol}`}
                              value=""
                              disabled={isMoving}
                              onChange={(e) => {
                                const val = e.target.value as RequestStatus | '';
                                if (val) void onMoveStatus(req, val);
                              }}
                              className="max-w-[126px] px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                            >
                              <option value="">Mover etapa...</option>
                              {allowedTargets.map((st) => (
                                <option key={st} value={st}>
                                  {REQUEST_STATUS_LABELS[st]}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-[10px] text-slate-400">
                              {PRIORITY_LABELS[req.priority]}
                            </span>
                          )}

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              data-testid="card-open-timeline-btn"
                              title="Ver Linha do Tempo"
                              aria-label={`Linha do tempo #${req.protocol}`}
                              onClick={() => onOpenRequest(req.id, 'timeline')}
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-sky-600 dark:text-sky-400 cursor-pointer transition-colors"
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              data-testid="card-open-chat-btn"
                              aria-label={`Abrir chat #${req.protocol}`}
                              onClick={() => onOpenRequest(req.id, 'chat')}
                              className="px-2 py-1 rounded-md bg-emerald-500/10 hover:bg-emerald-500/20 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <span>Chat</span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
};
