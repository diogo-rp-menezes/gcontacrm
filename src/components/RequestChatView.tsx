import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  History,
  Info,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Send,
  Trash2,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  DocumentPreviewModal,
  type DocumentPreviewTarget,
} from './DocumentPreviewModal';
import {
  filterRequestMessages,
  formatBytes,
  formatIsoDateBr,
  formatMessageTimestampBr,
  formatRemainingSlaHours,
  getInitials,
  isSlaExpiringWithinHours,
  type ChatMessageFilter,
} from '../lib/domain';
import {
  canUserManageMeeting,
  evaluateMeetingAvailability,
  toLocalDateTimeInputValue,
} from '../lib/meetingSchedule';
import { realtimeClient } from '../lib/realtime';
import { buildRequestTimeline } from '../lib/requestTimeline';
import { RequestTimelineView } from './RequestTimelineView';
import {
  PRIORITY_LABELS,
  REQUEST_STATUS_LABELS,
  type Employee,
  type FormSubmission,
  type Me,
  type Message,
  type NativeFormQuestion,
  type RequestAttachment,
  type RequestStatus,
  type ServiceRequest,
  type SlaStatus,
} from '../types/crm';

export const STATUS_BADGE: Record<RequestStatus, string> = {
  OPEN: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30',
  IN_PROGRESS: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30',
  WAITING_CLIENT: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30',
  DONE: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border border-slate-500/30',
  CANCELLED: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30',
};

export function renderSlaPill(sla: SlaStatus, status?: RequestStatus, dueAt?: string) {
  if (status && dueAt && isSlaExpiringWithinHours(status, dueAt, 4)) {
    return (
      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/40 inline-flex items-center gap-1">
        <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />
        SLA expira em {formatRemainingSlaHours(dueAt)}
      </span>
    );
  }
  if (sla === 'late') {
    return (
      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
        SLA Vencido
      </span>
    );
  }
  if (sla === 'at_risk') {
    return (
      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
        SLA &lt; 24h
      </span>
    );
  }
  if (sla === 'paused') {
    return (
      <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-500/15 text-slate-600 dark:text-slate-300 border border-slate-500/20">
        SLA Pausado
      </span>
    );
  }
  return (
    <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
      SLA no Prazo
    </span>
  );
}

interface PresenceParticipant {
  user_id: string;
  name: string;
  role: string;
}

interface RequestChatViewProps {
  request: ServiceRequest;
  messages: Message[];
  user: Me;
  employees: Employee[];
  initialTab?: 'chat' | 'timeline';
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  onBack: () => void;
  onRequestUpdated: (updated: ServiceRequest) => void;
  onMessagesChange: React.Dispatch<React.SetStateAction<Message[]>>;
  onRefreshDetail: (id: string) => Promise<void>;
  onOpenMeetingRoom: (request: ServiceRequest) => void;
  onToast: (msg: string) => void;
}

export const RequestChatView: React.FC<RequestChatViewProps> = ({
  request,
  messages,
  user,
  employees,
  initialTab = 'chat',
  focusMode = false,
  onToggleFocusMode,
  onBack,
  onRequestUpdated,
  onMessagesChange,
  onRefreshDetail,
  onOpenMeetingRoom,
  onToast,
}) => {
  const isClient = user.role === 'client_user';
  const [previewTarget, setPreviewTarget] = useState<DocumentPreviewTarget | null>(null);

  // Workspace mode: exclusive chat thread vs. visual ticket timeline
  const [activeTab, setActiveTab] = useState<'chat' | 'timeline'>(initialTab);
  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, request.id]);

  // Details sidebar open by default on xl screens, collapsed on smaller viewports so chat stays spacious
  const [detailsOpen, setDetailsOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : false,
  );
  const [messageFilter, setMessageFilter] = useState<ChatMessageFilter>('all');

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1280px)');
    const handleChange = (event: MediaQueryListEvent) => {
      setDetailsOpen(event.matches);
    };
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  // Chat composer state
  const [msgBody, setMsgBody] = useState('');
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [sendingMsg, setSendingMsg] = useState(false);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);

  // Realtime room presence & typing state
  const [participants, setParticipants] = useState<PresenceParticipant[]>([]);
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});

  // Meeting scheduler state (office-only) & live clock for scheduled time-window activation
  const canManageMeeting = canUserManageMeeting(user.role);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [showMeetingForm, setShowMeetingForm] = useState(false);
  const [meetingStartsAt, setMeetingStartsAt] = useState(() =>
    toLocalDateTimeInputValue(new Date(Date.now() + 2 * 3600_000)),
  );
  const [meetingDuration, setMeetingDuration] = useState(45);
  const [meetingExternalUrl, setMeetingExternalUrl] = useState('');
  const [schedulingMeeting, setSchedulingMeeting] = useState(false);
  const [cancellingMeeting, setCancellingMeeting] = useState(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (request.meeting?.starts_at) {
      const parsed = new Date(request.meeting.starts_at);
      if (!Number.isNaN(parsed.getTime())) {
        setMeetingStartsAt(toLocalDateTimeInputValue(parsed));
      }
      setMeetingDuration(request.meeting.duration_min || 45);
      setMeetingExternalUrl(request.meeting.external_url || '');
    }
  }, [request.meeting?.starts_at, request.meeting?.duration_min, request.meeting?.external_url]);

  const meetingAvailability = useMemo(
    () => evaluateMeetingAvailability(request.meeting, new Date(nowTick)),
    [request.meeting, nowTick],
  );

  // Embedded native form state
  const [formAnswers, setFormAnswers] = useState<Record<string, unknown>>({});
  const [submittingForm, setSubmittingForm] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const isTypingSentRef = useRef<boolean>(false);

  // Join exclusive realtime room for this request
  useEffect(() => {
    const reqId = request.id;
    setParticipants([]);
    setTypingUsers({});

    realtimeClient.joinRequestRoom(reqId);

    const unsubscribe = realtimeClient.subscribe((event) => {
      if (!event || event.request_id !== reqId) return;

      if (event.type === 'request:presence' && Array.isArray(event.participants)) {
        setParticipants(event.participants as PresenceParticipant[]);
        return;
      }

      if (event.type === 'message:created' && event.message) {
        const incoming = event.message as Message;
        if (incoming.is_internal && isClient) return;
        onMessagesChange((prev) =>
          prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming],
        );
        return;
      }

      if (event.type === 'request:updated' && event.request) {
        void onRefreshDetail(reqId);
        return;
      }

      if (event.type === 'request:typing' && event.user_id && event.user_id !== user.user_id) {
        const uid = String(event.user_id);
        const name = String(event.name || 'Participante');
        if (event.is_typing) {
          setTypingUsers((prev) => ({ ...prev, [uid]: name }));
        } else {
          setTypingUsers((prev) => {
            if (!(uid in prev)) return prev;
            const next = { ...prev };
            delete next[uid];
            return next;
          });
        }
      }
    });

    return () => {
      if (isTypingSentRef.current) {
        realtimeClient.sendTyping(reqId, false);
        isTypingSentRef.current = false;
      }
      if (typingTimeoutRef.current) {
        window.clearTimeout(typingTimeoutRef.current);
      }
      realtimeClient.leaveRequestRoom(reqId);
      unsubscribe();
    };
  }, [request.id, isClient, user.user_id, onMessagesChange, onRefreshDetail]);

  const visibleMessages = useMemo(
    () => filterRequestMessages(messages, isClient ? 'public' : messageFilter),
    [messages, messageFilter, isClient],
  );

  const internalNotesCount = useMemo(
    () => messages.filter((m) => m.is_internal).length,
    [messages],
  );
  const publicMessagesCount = messages.length - internalNotesCount;

  const timelineCount = useMemo(
    () => buildRequestTimeline(request, messages, { viewerRole: user.role }).counts.all,
    [request, messages, user.role],
  );

  // Scroll to newest message when messages change in chat view
  useEffect(() => {
    if (activeTab === 'chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [visibleMessages.length, request.id, activeTab]);

  const notifyTyping = (nextValue: string) => {
    const hasText = nextValue.trim().length > 0;
    if (hasText && !isTypingSentRef.current) {
      realtimeClient.sendTyping(request.id, true);
      isTypingSentRef.current = true;
    }
    if (typingTimeoutRef.current) {
      window.clearTimeout(typingTimeoutRef.current);
    }
    if (!hasText && isTypingSentRef.current) {
      realtimeClient.sendTyping(request.id, false);
      isTypingSentRef.current = false;
      return;
    }
    if (hasText) {
      typingTimeoutRef.current = window.setTimeout(() => {
        if (isTypingSentRef.current) {
          realtimeClient.sendTyping(request.id, false);
          isTypingSentRef.current = false;
        }
      }, 2500);
    }
  };

  const handleStatusChange = async (nextStatus: RequestStatus) => {
    try {
      const updated = await api.updateRequest(request.id, { status: nextStatus });
      onRequestUpdated(updated);
      onToast(`Status atualizado para "${REQUEST_STATUS_LABELS[nextStatus]}"`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Transição de status inválida');
    }
  };

  const handleAssigneeChange = async (assigneeId: string) => {
    try {
      const updated = await api.updateRequest(request.id, {
        assignee_id: assigneeId || null,
      });
      onRequestUpdated(updated);
      onToast('Responsável atualizado!');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao reatribuir responsável');
    }
  };

  const submitMessage = async () => {
    if (!msgBody.trim() || sendingMsg) return;
    setSendingMsg(true);
    try {
      const sendInternal = isClient ? false : isInternalNote;
      const created = await api.sendRequestMessage(request.id, {
        body: msgBody.trim(),
        is_internal: sendInternal,
      });
      onMessagesChange((prev) =>
        prev.some((m) => m.id === created.id) ? prev : [...prev, created],
      );
      setMsgBody('');
      if (isTypingSentRef.current) {
        realtimeClient.sendTyping(request.id, false);
        isTypingSentRef.current = false;
      }
      if (sendInternal && messageFilter === 'public') {
        setMessageFilter('all');
      } else if (!sendInternal && messageFilter === 'internal') {
        setMessageFilter('all');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao enviar mensagem');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitMessage();
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitMessage();
    }
  };

  const handleUploadAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAttachment(true);
    try {
      await api.uploadRequestAttachment(request.id, file);
      onToast(`Anexo "${file.name}" vinculado ao atendimento e ao Cofre!`);
      await onRefreshDetail(request.id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Falha ao anexar arquivo');
    } finally {
      setUploadingAttachment(false);
      e.target.value = '';
    }
  };

  const handleScheduleMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageMeeting) return;
    setSchedulingMeeting(true);
    try {
      await api.scheduleRequestMeeting(request.id, {
        starts_at: new Date(meetingStartsAt).toISOString(),
        duration_min: meetingDuration,
        external_url: meetingExternalUrl.trim() || undefined,
      });
      setShowMeetingForm(false);
      setNowTick(Date.now());
      onToast('Reunião por vídeo agendada! O acesso ficará ativo no horário marcado.');
      await onRefreshDetail(request.id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao agendar reunião');
    } finally {
      setSchedulingMeeting(false);
    }
  };

  const handleCancelMeeting = async () => {
    if (!canManageMeeting || cancellingMeeting) return;
    setCancellingMeeting(true);
    try {
      await api.cancelRequestMeeting(request.id);
      setShowMeetingForm(false);
      setNowTick(Date.now());
      onToast('Agendamento de reunião por vídeo cancelado.');
      await onRefreshDetail(request.id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao cancelar reunião');
    } finally {
      setCancellingMeeting(false);
    }
  };

  const handleSubmitEmbeddedForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingForm(true);
    try {
      await api.submitRequestForm(request.id, { answers: formAnswers });
      setFormAnswers({});
      onToast('Formulário respondido e registrado no histórico da solicitação!');
      await onRefreshDetail(request.id);
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Verifique os campos obrigatórios do formulário',
      );
    } finally {
      setSubmittingForm(false);
    }
  };

  const embeddedNativeForm = request.type_snapshot?.native_form || null;
  const attachmentsCount = (request.attachments || []).length;
  const typingNames = Object.values(typingUsers);

  const detailsPanelContent = (
    <div className="p-4 space-y-4 overflow-y-auto h-full">
      <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <Info className="w-4 h-4 text-emerald-500" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Detalhes do Atendimento
          </h3>
        </div>
        <button
          type="button"
          onClick={() => setDetailsOpen(false)}
          aria-label="Fechar painel de detalhes"
          className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Video Meeting Card (Office-Scheduled Only, Active Only During Scheduled Window) */}
      <div
        data-testid="details-video-meeting-card"
        className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-3"
      >
        <div className="flex items-start gap-2.5">
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
              meetingAvailability.isActive
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : 'bg-slate-200/80 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
            }`}
          >
            {meetingAvailability.isActive ? (
              <Video className="w-4 h-4" />
            ) : (
              <VideoOff className="w-4 h-4" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-slate-900 dark:text-white">
                Reunião por Vídeo
              </span>
              {request.meeting && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                    meetingAvailability.status === 'active'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : meetingAvailability.status === 'upcoming'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {meetingAvailability.status === 'active'
                    ? 'Em andamento'
                    : meetingAvailability.status === 'upcoming'
                      ? 'Agendada'
                      : 'Encerrada'}
                </span>
              )}
            </div>
            {request.meeting ? (
              <div className="text-[11px] text-slate-500 mt-0.5 space-y-0.5">
                <div>
                  {meetingAvailability.startsAtFormatted} até {meetingAvailability.endsAtTimeFormatted}{' '}
                  ({request.meeting.duration_min} min)
                </div>
                <div className="text-[10px] text-slate-400">
                  Sala <code className="font-mono">{request.meeting.room_code}</code>
                  {request.meeting.created_by ? ` • Agendada por ${request.meeting.created_by}` : ''}
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-slate-500 mt-0.5">
                {canManageMeeting
                  ? 'Nenhuma reunião agendada neste protocolo. Agende para liberar o vídeo ao cliente no horário marcado.'
                  : 'Nenhuma reunião agendada. Quando necessário, um funcionário do escritório agendará a chamada de vídeo.'}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {request.meeting && (
            <>
              <button
                type="button"
                data-testid="details-video-meeting-btn"
                disabled={!meetingAvailability.isActive}
                onClick={() => {
                  if (meetingAvailability.isActive) onOpenMeetingRoom(request);
                }}
                title={
                  meetingAvailability.isActive
                    ? 'Entrar na sala de reunião por vídeo'
                    : meetingAvailability.status === 'upcoming'
                      ? `Disponível a partir de ${meetingAvailability.startsAtFormatted}`
                      : 'Horário agendado encerrado'
                }
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  meetingAvailability.isActive
                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer'
                    : 'bg-slate-200/80 dark:bg-slate-800/80 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                }`}
              >
                {meetingAvailability.isActive ? (
                  <>
                    <Video className="w-3.5 h-3.5" />
                    Entrar na Sala
                  </>
                ) : (
                  <>
                    <VideoOff className="w-3.5 h-3.5" />
                    {meetingAvailability.status === 'upcoming'
                      ? 'Disponível no horário agendado'
                      : 'Horário encerrado'}
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => api.downloadRequestMeetingIcs(request.id, request.protocol)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
              >
                <Calendar className="w-3.5 h-3.5" />
                .ics
              </button>
              {request.meeting.external_url && meetingAvailability.isActive && (
                <a
                  href={request.meeting.external_url}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-sky-600 dark:text-sky-400 flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Link
                </a>
              )}
            </>
          )}

          {canManageMeeting && (
            <>
              <button
                type="button"
                data-testid="office-schedule-meeting-btn"
                onClick={() => setShowMeetingForm((v) => !v)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-200/80 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                {request.meeting ? 'Reagendar' : 'Agendar Reunião'}
              </button>
              {request.meeting && (
                <button
                  type="button"
                  data-testid="office-cancel-meeting-btn"
                  disabled={cancellingMeeting}
                  onClick={handleCancelMeeting}
                  className="px-2.5 py-1.5 rounded-lg border border-rose-500/30 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {cancellingMeeting ? 'Cancelando...' : 'Cancelar'}
                </button>
              )}
            </>
          )}
        </div>

        {canManageMeeting && showMeetingForm && (
          <form
            onSubmit={handleScheduleMeeting}
            className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5"
          >
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[11px] font-semibold text-slate-500">
                  Data e Hora
                </label>
                <button
                  type="button"
                  onClick={() => setMeetingStartsAt(toLocalDateTimeInputValue(new Date()))}
                  className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  Definir para agora
                </button>
              </div>
              <input
                type="datetime-local"
                required
                value={meetingStartsAt}
                onChange={(e) => setMeetingStartsAt(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Duração (min)
                </label>
                <input
                  type="number"
                  min={15}
                  max={240}
                  value={meetingDuration}
                  onChange={(e) => setMeetingDuration(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Link externo
                </label>
                <input
                  type="url"
                  value={meetingExternalUrl}
                  onChange={(e) => setMeetingExternalUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={schedulingMeeting}
              className="w-full py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
            >
              {schedulingMeeting ? 'Agendando...' : 'Confirmar Agendamento'}
            </button>
          </form>
        )}
      </div>

      {/* Protocol Metadata */}
      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
        <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
          <FileText className="w-3.5 h-3.5" />
          Dados do Protocolo
        </h4>
        <div className="space-y-1.5 text-xs">
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Abertura:</span>
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {formatIsoDateBr(request.created_at)}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Prazo SLA:</span>
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {formatIsoDateBr(request.due_at)}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Prioridade:</span>
            <span className="font-semibold text-slate-900 dark:text-white">
              {PRIORITY_LABELS[request.priority]}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Responsável:</span>
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {request.assignee_name || 'Aguardando atribuição'}
            </span>
          </div>
        </div>

        {Object.entries(request.data || {}).length > 0 && (
          <div className="pt-2 mt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
            {Object.entries(request.data || {}).map(([k, v]) => {
              const fieldLabel =
                request.type_snapshot?.fields?.find((f) => f.key === k)?.label ||
                k.replace(/_/g, ' ');
              return (
                <div key={k} className="flex justify-between gap-2 text-xs">
                  <span className="text-slate-500">{fieldLabel}:</span>
                  <span className="font-semibold text-slate-900 dark:text-white text-right">
                    {String(v)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Vault-Synced Attachments */}
      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Anexos no Cofre ({attachmentsCount})
          </h4>
          <label className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1 cursor-pointer">
            <Paperclip className="w-3.5 h-3.5" />
            {uploadingAttachment ? 'Enviando...' : 'Anexar'}
            <input
              type="file"
              className="hidden"
              disabled={uploadingAttachment}
              onChange={handleUploadAttachment}
            />
          </label>
        </div>

        {attachmentsCount === 0 ? (
          <p className="text-xs text-slate-500">Nenhum anexo enviado neste atendimento.</p>
        ) : (
          <div className="space-y-1.5">
            {(request.attachments || []).map((att: RequestAttachment) => (
              <div
                key={att.id}
                className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs"
              >
                <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                  {att.name} <span className="text-slate-400">({formatBytes(att.size)})</span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setPreviewTarget({
                      id: att.id,
                      name: att.name,
                      mime: att.mime,
                      size: att.size,
                      uploadedByName: att.uploaded_by_name,
                      modifiedAt: att.created_at,
                      fetchBlob: () => api.fetchAttachmentBlob(request.id, att.id, att.name),
                    })
                  }
                  className="text-indigo-600 dark:text-indigo-400 hover:underline font-semibold flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Eye className="w-3 h-3" />
                  Visualizar
                </button>
                <a
                  href={api.getRequestAttachmentDownloadUrl(request.id, att.id)}
                  className="text-emerald-600 dark:text-emerald-400 hover:underline font-semibold flex items-center gap-1 shrink-0"
                >
                  <Download className="w-3 h-3" />
                  Baixar
                </a>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Embedded Native Form */}
      {embeddedNativeForm && (
        <div className="p-3.5 rounded-xl bg-emerald-500/5 border border-emerald-500/30 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <ClipboardList className="w-4 h-4 text-emerald-500 shrink-0" />
              <h4 className="text-xs font-bold text-slate-900 dark:text-white truncate">
                {embeddedNativeForm.title}
              </h4>
            </div>
            <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 shrink-0">
              {(request.form_submissions || []).length} resp.
            </span>
          </div>

          {(request.form_submissions || []).map((sub: FormSubmission) => (
            <div
              key={sub.id}
              className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5"
            >
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {sub.respondent_name}
                </span>
                <span className="text-slate-400">{formatIsoDateBr(sub.submitted_at)}</span>
              </div>
              <div className="space-y-1">
                {sub.answers.map((item) => (
                  <div
                    key={item.question_id}
                    className="p-1.5 rounded bg-slate-50 dark:bg-slate-950/60 text-xs"
                  >
                    <div className="text-[10px] text-slate-500">{item.question_title}</div>
                    <div className="font-medium text-slate-900 dark:text-white">{item.answer}</div>
                  </div>
                ))}
              </div>
            </div>
          ))}

          <form onSubmit={handleSubmitEmbeddedForm} className="space-y-2.5 pt-1">
            {(embeddedNativeForm.questions || []).map((q: NativeFormQuestion) => (
              <div key={q.id}>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {q.title} {q.required && '*'}
                </label>
                {q.type === 'DROPDOWN' || q.type === 'MULTIPLE_CHOICE' ? (
                  <select
                    required={q.required}
                    value={String(formAnswers[q.id] || '')}
                    onChange={(e) => setFormAnswers({ ...formAnswers, [q.id]: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">Selecione...</option>
                    {(q.options || []).map((opt: string) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type={q.type === 'DATE' ? 'date' : 'text'}
                    required={q.required}
                    value={String(formAnswers[q.id] || '')}
                    onChange={(e) => setFormAnswers({ ...formAnswers, [q.id]: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                  />
                )}
              </div>
            ))}
            <button
              type="submit"
              disabled={submittingForm}
              className="w-full py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {submittingForm ? 'Registrando...' : 'Enviar Resposta'}
            </button>
          </form>
        </div>
      )}
    </div>
  );

  return (
    <section
      aria-label={`Atendimento exclusivo do protocolo ${request.protocol}`}
      className={`flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm ${
        focusMode ? 'h-[calc(100vh-4.5rem)] min-h-[560px]' : 'h-[calc(100vh-7.5rem)] min-h-[580px]'
      }`}
    >
      {/* Exclusive Chat Top Header */}
      <header className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>Voltar</span>
          </button>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                #{request.protocol}
              </span>
              {renderSlaPill(request.sla_status, request.status, request.due_at)}
              <span className="hidden md:inline-flex items-center gap-1 text-[11px] text-slate-500">
                <Clock className="w-3 h-3" />
                Prazo: {formatIsoDateBr(request.due_at)}
              </span>
            </div>
            <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate mt-1">
              {request.request_type_name}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              <strong className="text-slate-700 dark:text-slate-200">{request.client_name}</strong>{' '}
              • {request.department_name}
            </p>
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {!isClient ? (
            <>
              <select
                aria-label="Status da solicitação"
                value={request.status}
                onChange={(e) => handleStatusChange(e.target.value as RequestStatus)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white"
              >
                {(
                  ['OPEN', 'IN_PROGRESS', 'WAITING_CLIENT', 'DONE', 'CANCELLED'] as RequestStatus[]
                ).map((st) => (
                  <option key={st} value={st}>
                    {REQUEST_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>

              <select
                aria-label="Responsável pelo atendimento"
                value={request.assignee_id || ''}
                onChange={(e) => handleAssigneeChange(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white max-w-[165px]"
              >
                <option value="">Sem responsável</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <span
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                STATUS_BADGE[request.status] || STATUS_BADGE.OPEN
              }`}
            >
              {REQUEST_STATUS_LABELS[request.status]}
            </span>
          )}

          {onToggleFocusMode && (
            <button
              type="button"
              onClick={onToggleFocusMode}
              title={
                focusMode
                  ? 'Sair do Modo Foco (Esc)'
                  : 'Modo Foco: expandir conversa ocultando menus'
              }
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                focusMode
                  ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              {focusMode ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5 text-amber-500" />
                  <span className="hidden sm:inline">Sair Foco</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  <span className="hidden sm:inline">Modo Foco</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setDetailsOpen((prev) => !prev)}
            aria-expanded={detailsOpen}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
              detailsOpen
                ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
            }`}
          >
            {detailsOpen ? (
              <PanelRightClose className="w-3.5 h-3.5" />
            ) : (
              <PanelRightOpen className="w-3.5 h-3.5" />
            )}
            <span>Detalhes</span>
            {attachmentsCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                {attachmentsCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Main Split: Exclusive Chat Thread + Toggleable Details Drawer */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        {/* Chat Column */}
        <div className="flex-1 min-w-0 flex flex-col bg-slate-50/40 dark:bg-slate-950/30">
          {/* Sub-bar: Workspace Switcher (Chat | Linha do Tempo) + Presence + Message Filter + Quick Video Entry */}
          <div className="px-4 sm:px-5 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/80 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
              <div
                role="tablist"
                aria-label="Modo de visualização do atendimento"
                className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-950 p-0.5 text-[11px] font-semibold"
              >
                <button
                  type="button"
                  role="tab"
                  data-testid="workspace-tab-chat"
                  aria-selected={activeTab === 'chat'}
                  onClick={() => setActiveTab('chat')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                    activeTab === 'chat'
                      ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Chat do Atendimento</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  data-testid="workspace-tab-timeline"
                  aria-selected={activeTab === 'timeline'}
                  onClick={() => setActiveTab('timeline')}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                    activeTab === 'timeline'
                      ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Linha do Tempo ({timelineCount})</span>
                </button>
              </div>
              {participants.length > 0 && (
                <span className="hidden md:inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 pl-2 border-l border-slate-200 dark:border-slate-700">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  <Users className="w-3 h-3" />
                  {participants.length === 1
                    ? `${participants[0].name} na sala`
                    : `${participants.length} participantes online`}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {request.meeting && (
                <button
                  type="button"
                  data-testid="chat-video-meeting-btn"
                  disabled={!meetingAvailability.isActive}
                  onClick={() => {
                    if (meetingAvailability.isActive) onOpenMeetingRoom(request);
                  }}
                  title={
                    meetingAvailability.isActive
                      ? `Entrar na reunião por vídeo (ativa até ${meetingAvailability.endsAtTimeFormatted})`
                      : meetingAvailability.status === 'upcoming'
                        ? `Reunião agendada para ${meetingAvailability.startsAtFormatted} — o botão será ativado no horário marcado`
                        : 'O horário agendado para esta reunião já foi encerrado'
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 transition-colors ${
                    meetingAvailability.isActive
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer'
                      : 'bg-slate-100 dark:bg-slate-800/80 text-slate-400 dark:text-slate-500 border border-slate-200 dark:border-slate-700 cursor-not-allowed'
                  }`}
                >
                  {meetingAvailability.isActive ? (
                    <>
                      <Video className="w-3.5 h-3.5" />
                      Entrar na Reunião
                    </>
                  ) : (
                    <>
                      <VideoOff className="w-3.5 h-3.5" />
                      {meetingAvailability.status === 'upcoming'
                        ? `Vídeo em ${meetingAvailability.startsAtFormatted}`
                        : 'Reunião encerrada'}
                    </>
                  )}
                </button>
              )}

              {!isClient && activeTab === 'chat' && (
                <div
                  role="tablist"
                  aria-label="Filtrar mensagens do chat"
                  className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-950 p-0.5 text-[11px] font-semibold"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={messageFilter === 'all'}
                    onClick={() => setMessageFilter('all')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                      messageFilter === 'all'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    Todas ({messages.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={messageFilter === 'public'}
                    onClick={() => setMessageFilter('public')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                      messageFilter === 'public'
                        ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    Cliente ({publicMessagesCount})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={messageFilter === 'internal'}
                    onClick={() => setMessageFilter('internal')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                      messageFilter === 'internal'
                        ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    Notas ({internalNotesCount})
                  </button>
                </div>
              )}
            </div>
          </div>

          {activeTab === 'timeline' ? (
            <RequestTimelineView
              request={request}
              messages={messages}
              viewerRole={user.role}
              onJumpToChat={() => setActiveTab('chat')}
            />
          ) : (
            <>
              {/* Scrollable Message Thread */}
              <div
                aria-live="polite"
                className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-4"
              >
            {visibleMessages.length === 0 ? (
              <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center px-6">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-3">
                  <MessageSquare className="w-6 h-6" />
                </div>
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                  {messageFilter === 'internal'
                    ? 'Nenhuma nota interna registrada neste protocolo.'
                    : 'Inicie o atendimento deste protocolo'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md">
                  Todas as mensagens e documentos enviados aqui ficam organizados exclusivamente no
                  histórico da solicitação #{request.protocol}.
                </p>
              </div>
            ) : (
              visibleMessages.map((msg) => {
                const isOwn = msg.sender_user_id === user.user_id;
                const isSenderClient = msg.sender_role === 'client_user';

                if (msg.is_internal) {
                  return (
                    <div
                      key={msg.id}
                      className="max-w-3xl mx-auto p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/40 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="w-6 h-6 rounded-full bg-amber-500/25 text-amber-800 dark:text-amber-200 flex items-center justify-center shrink-0">
                            <Lock className="w-3 h-3" />
                          </span>
                          <span className="font-bold text-slate-900 dark:text-white">
                            {msg.sender_name}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[10px] font-bold uppercase tracking-wide">
                            Nota Interna do Escritório
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatMessageTimestampBr(msg.created_at)}
                        </span>
                      </div>
                      <p
                        className={`text-slate-800 dark:text-slate-100 whitespace-pre-wrap pl-8 ${
                          focusMode ? 'text-sm leading-relaxed' : 'text-[13px] leading-relaxed'
                        }`}
                      >
                        {msg.body}
                      </p>
                    </div>
                  );
                }

                return (
                  <div
                    key={msg.id}
                    className={`flex items-end gap-2.5 ${isOwn ? 'justify-end' : 'justify-start'}`}
                  >
                    {!isOwn && (
                      <div
                        className={`w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 ${
                          isSenderClient
                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {getInitials(msg.sender_name)}
                      </div>
                    )}

                    <div
                      className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-3 shadow-xs ${
                        isOwn
                          ? 'bg-emerald-600 text-white rounded-br-sm'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100 rounded-bl-sm'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3 mb-1">
                        <div className="flex items-center gap-1.5 text-xs">
                          <span
                            className={`font-bold ${
                              isOwn ? 'text-white' : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {isOwn ? 'Você' : msg.sender_name}
                          </span>
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.2 rounded ${
                              isOwn
                                ? 'bg-white/20 text-emerald-50'
                                : isSenderClient
                                  ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {isSenderClient ? 'Cliente' : 'Escritório'}
                          </span>
                        </div>
                        <span
                          className={`text-[10px] ${
                            isOwn ? 'text-emerald-100' : 'text-slate-400'
                          }`}
                        >
                          {formatMessageTimestampBr(msg.created_at)}
                        </span>
                      </div>

                      <p
                        className={`whitespace-pre-wrap break-words ${
                          focusMode ? 'text-sm leading-relaxed' : 'text-[13px] leading-relaxed'
                        }`}
                      >
                        {msg.body}
                      </p>
                    </div>

                    {isOwn && (
                      <div className="w-8 h-8 rounded-full bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 flex items-center justify-center text-[11px] font-bold shrink-0">
                        {getInitials(user.name)}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {typingNames.length > 0 && (
              <div className="text-xs text-slate-500 dark:text-slate-400 italic pl-10">
                {typingNames.join(', ')} {typingNames.length > 1 ? 'estão' : 'está'} digitando...
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Pinned Chat Composer */}
          <form
            onSubmit={handleSendMessage}
            className={`p-3.5 sm:p-4 border-t shrink-0 transition-colors ${
              isInternalNote
                ? 'bg-amber-500/10 border-amber-500/40'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
            }`}
          >
            {isInternalNote && !isClient && (
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                <Lock className="w-3.5 h-3.5" />
                Modo Nota Interna ativo — esta mensagem ficará oculta para o cliente.
              </div>
            )}

            <div className="flex flex-col gap-2.5">
              <textarea
                aria-label="Mensagem de atendimento"
                rows={2}
                value={msgBody}
                onChange={(e) => {
                  setMsgBody(e.target.value);
                  notifyTyping(e.target.value);
                }}
                onKeyDown={handleComposerKeyDown}
                placeholder={
                  isInternalNote
                    ? 'Escreva uma nota interna confidencial para a equipe contábil... (Enter para salvar)'
                    : 'Digite sua mensagem para este atendimento... (Enter para enviar, Shift+Enter para nova linha)'
                }
                className={`w-full px-3.5 py-2.5 rounded-xl border text-sm resize-none focus:outline-none focus:ring-2 ${
                  isInternalNote
                    ? 'border-amber-500/50 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:ring-amber-500/40'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:ring-emerald-500/40'
                }`}
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer transition-colors">
                    <Paperclip className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>{uploadingAttachment ? 'Anexando...' : 'Anexar arquivo'}</span>
                    <input
                      type="file"
                      className="hidden"
                      disabled={uploadingAttachment}
                      onChange={handleUploadAttachment}
                    />
                  </label>

                  {!isClient && (
                    <button
                      type="button"
                      aria-pressed={isInternalNote}
                      onClick={() => setIsInternalNote((v) => !v)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                        isInternalNote
                          ? 'border-amber-500 bg-amber-500 text-slate-950'
                          : 'border-amber-500/40 bg-amber-500/5 hover:bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>Nota Interna</span>
                    </button>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={sendingMsg || !msgBody.trim()}
                  className={`px-4 py-2 rounded-xl disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                    isInternalNote
                      ? 'bg-amber-600 hover:bg-amber-500'
                      : 'bg-emerald-600 hover:bg-emerald-500'
                  }`}
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {sendingMsg
                      ? 'Enviando...'
                      : isInternalNote
                        ? 'Salvar Nota Interna'
                        : 'Enviar Mensagem'}
                  </span>
                </button>
              </div>
            </div>
          </form>
            </>
          )}
        </div>

        {/* Desktop Side Panel (xl+) */}
        {detailsOpen && (
          <aside
            aria-label="Detalhes do atendimento"
            className="hidden xl:block w-96 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
          >
            {detailsPanelContent}
          </aside>
        )}

        {/* Mobile / Tablet Slide-over Drawer (< xl) */}
        {detailsOpen && (
          <div
            className="xl:hidden absolute inset-0 z-20 bg-slate-950/50 backdrop-blur-[1px] flex justify-end"
            onClick={(e) => e.target === e.currentTarget && setDetailsOpen(false)}
          >
            <aside
              aria-label="Detalhes do atendimento"
              className="w-full max-w-sm h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
            >
              {detailsPanelContent}
            </aside>
          </div>
        )}
      </div>

      <DocumentPreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </section>
  );
};
