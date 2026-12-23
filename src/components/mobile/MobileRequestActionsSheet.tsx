import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Camera,
  CheckCircle2,
  ClipboardList,
  Download,
  ExternalLink,
  Eye,
  FileText,
  History,
  MessageSquare,
  Paperclip,
  Trash2,
  Video,
  VideoOff,
} from 'lucide-react';
import { api } from '../../lib/api';
import {
  formatBytes,
  formatIsoDateBr,
  isValidStatusTransition,
} from '../../lib/domain';
import {
  canUserManageMeeting,
  evaluateMeetingAvailability,
  toLocalDateTimeInputValue,
} from '../../lib/meetingSchedule';
import {
  PRIORITY_LABELS,
  REQUEST_STATUS_LABELS,
  type Employee,
  type FormSubmission,
  type Me,
  type NativeFormQuestion,
  type RequestAttachment,
  type RequestStatus,
  type ServiceRequest,
} from '../../types/crm';
import { renderSlaPill } from '../RequestChatView';
import { MobileBottomSheet } from './MobileBottomSheet';

interface MobileRequestActionsSheetProps {
  isOpen: boolean;
  onClose: () => void;
  request: ServiceRequest;
  user: Me;
  employees: Employee[];
  activeTab: 'chat' | 'timeline';
  timelineCount: number;
  uploadingAttachment: boolean;
  onChangeTab: (tab: 'chat' | 'timeline') => void;
  onStatusChange: (nextStatus: RequestStatus) => Promise<void>;
  onAssigneeChange: (assigneeId: string) => Promise<void>;
  onTriggerCamera: () => void;
  onTriggerFile: () => void;
  onPreviewAttachment: (att: RequestAttachment) => void;
  onOpenMeetingRoom: (request: ServiceRequest) => void;
  onRefreshDetail: (id: string) => Promise<void>;
  onToast: (msg: string) => void;
}

const ALL_STATUSES: RequestStatus[] = [
  'OPEN',
  'IN_PROGRESS',
  'WAITING_CLIENT',
  'DONE',
  'CANCELLED',
];

export const MobileRequestActionsSheet: React.FC<MobileRequestActionsSheetProps> = ({
  isOpen,
  onClose,
  request,
  user,
  employees,
  activeTab,
  timelineCount,
  uploadingAttachment,
  onChangeTab,
  onStatusChange,
  onAssigneeChange,
  onTriggerCamera,
  onTriggerFile,
  onPreviewAttachment,
  onOpenMeetingRoom,
  onRefreshDetail,
  onToast,
}) => {
  const isClient = user.role === 'client_user';
  const canManageMeeting = canUserManageMeeting(user.role);

  const [nowTick, setNowTick] = useState(() => Date.now());
  const [showMeetingForm, setShowMeetingForm] = useState(false);
  const [meetingStartsAt, setMeetingStartsAt] = useState(() =>
    toLocalDateTimeInputValue(new Date(Date.now() + 2 * 3600_000)),
  );
  const [meetingDuration, setMeetingDuration] = useState(45);
  const [meetingExternalUrl, setMeetingExternalUrl] = useState('');
  const [schedulingMeeting, setSchedulingMeeting] = useState(false);
  const [cancellingMeeting, setCancellingMeeting] = useState(false);
  const [formAnswers, setFormAnswers] = useState<Record<string, unknown>>({});
  const [submittingForm, setSubmittingForm] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setNowTick(Date.now());
    const timer = window.setInterval(() => setNowTick(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [isOpen]);

  useEffect(() => {
    if (request.meeting?.starts_at) {
      const parsed = new Date(request.meeting.starts_at);
      if (!Number.isNaN(parsed.getTime())) {
        setMeetingStartsAt(toLocalDateTimeInputValue(parsed));
      }
      setMeetingDuration(request.meeting.duration_min || 45);
      setMeetingExternalUrl(request.meeting.external_url || '');
    }
  }, [
    request.meeting?.starts_at,
    request.meeting?.duration_min,
    request.meeting?.external_url,
  ]);

  const meetingAvailability = useMemo(
    () => evaluateMeetingAvailability(request.meeting, new Date(nowTick)),
    [request.meeting, nowTick],
  );

  const availableStatuses = useMemo(
    () =>
      ALL_STATUSES.filter(
        (st) => st === request.status || isValidStatusTransition(request.status, st),
      ),
    [request.status],
  );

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
      onToast('Agendamento de reunião cancelado.');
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
      await api.submitRequestForm(request.id, formAnswers);
      setFormAnswers({});
      onToast('Formulário respondido e registrado no histórico!');
      await onRefreshDetail(request.id);
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Verifique os campos obrigatórios do formulário',
      );
    } finally {
      setSubmittingForm(false);
    }
  };

  const attachments = request.attachments || [];
  const embeddedNativeForm = request.type_snapshot?.native_form || null;

  return (
    <MobileBottomSheet
      isOpen={isOpen}
      onClose={onClose}
      title={`#${request.protocol} • ${request.department_name || 'Atendimento'}`}
      subtitle={request.request_type_name || request.type_snapshot?.name}
      testId="mobile-request-actions-sheet"
    >
      <div className="space-y-4">
        {/* SLA Pill + Client */}
        <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Cliente</div>
            <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
              {request.client_name || 'Portal do Cliente'}
            </div>
          </div>
          {renderSlaPill(request.sla_status, request.status, request.due_at)}
        </div>

        {/* 1-Tap Status Switcher (Office Only) */}
        {!isClient && (
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Alterar Status em 1 Toque
            </div>
            <div className="grid grid-cols-2 gap-2">
              {availableStatuses.map((st) => {
                const active = request.status === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={async () => {
                      if (!active) {
                        await onStatusChange(st);
                      }
                      onClose();
                    }}
                    className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold border transition ${
                      active
                        ? 'bg-[#D97706] text-white border-[#D97706]'
                        : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {REQUEST_STATUS_LABELS[st]}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Assignee Selector (Office Only) */}
        {!isClient && (
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
              Responsável pelo Atendimento
            </label>
            <select
              aria-label="Responsável pelo atendimento"
              value={request.assignee_id || ''}
              onChange={(e) => void onAssigneeChange(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-900 dark:text-white"
            >
              <option value="">Sem responsável</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Quick Actions Grid */}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            disabled={uploadingAttachment}
            onClick={() => {
              onClose();
              onTriggerCamera();
            }}
            className="min-h-[52px] p-2 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 flex flex-col items-center justify-center gap-1 text-[11px] font-semibold text-slate-800 dark:text-slate-200"
          >
            <Camera className="w-4 h-4 text-[#D97706]" />
            <span>Foto</span>
          </button>

          <button
            type="button"
            disabled={uploadingAttachment}
            onClick={() => {
              onClose();
              onTriggerFile();
            }}
            className="min-h-[52px] p-2 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 flex flex-col items-center justify-center gap-1 text-[11px] font-semibold text-slate-800 dark:text-slate-200"
          >
            <Paperclip className="w-4 h-4 text-emerald-600" />
            <span>Arquivo</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onChangeTab(activeTab === 'chat' ? 'timeline' : 'chat');
              onClose();
            }}
            className="min-h-[52px] p-2 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 flex flex-col items-center justify-center gap-1 text-[11px] font-semibold text-slate-800 dark:text-slate-200"
          >
            {activeTab === 'chat' ? (
              <>
                <History className="w-4 h-4 text-sky-600" />
                <span>Histórico ({timelineCount})</span>
              </>
            ) : (
              <>
                <MessageSquare className="w-4 h-4 text-emerald-600" />
                <span>Ver Chat</span>
              </>
            )}
          </button>
        </div>

        {/* Video Meeting Card */}
        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-start gap-2.5">
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                meetingAvailability.isActive
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-slate-200/80 dark:bg-slate-700 text-slate-500 dark:text-slate-400'
              }`}
            >
              {meetingAvailability.isActive ? (
                <Video className="w-4 h-4" />
              ) : (
                <VideoOff className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                Reunião por Vídeo
              </div>
              {request.meeting ? (
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {meetingAvailability.startsAtFormatted} até{' '}
                  {meetingAvailability.endsAtTimeFormatted} ({request.meeting.duration_min} min)
                </div>
              ) : (
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {canManageMeeting
                    ? 'Nenhuma reunião agendada neste protocolo.'
                    : 'Aguardando agendamento pelo escritório quando necessário.'}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {request.meeting && (
              <>
                <button
                  type="button"
                  disabled={!meetingAvailability.isActive}
                  onClick={() => {
                    if (meetingAvailability.isActive) {
                      onClose();
                      onOpenMeetingRoom(request);
                    }
                  }}
                  className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 ${
                    meetingAvailability.isActive
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 dark:bg-slate-700 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>
                    {meetingAvailability.isActive
                      ? 'Entrar na Sala'
                      : meetingAvailability.status === 'upcoming'
                        ? 'No horário marcado'
                        : 'Encerrada'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => api.downloadRequestMeetingIcs(request.id, request.protocol)}
                  className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1"
                >
                  <Calendar className="w-3.5 h-3.5" />
                  <span>.ics</span>
                </button>
                {request.meeting.external_url && meetingAvailability.isActive && (
                  <a
                    href={request.meeting.external_url}
                    target="_blank"
                    rel="noreferrer"
                    className="min-h-[40px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-sky-600 dark:text-sky-400 flex items-center gap-1"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Link</span>
                  </a>
                )}
              </>
            )}

            {canManageMeeting && (
              <>
                <button
                  type="button"
                  onClick={() => setShowMeetingForm((v) => !v)}
                  className="min-h-[40px] px-3 rounded-xl bg-slate-200/80 dark:bg-slate-700 text-xs font-semibold"
                >
                  {request.meeting ? 'Reagendar' : 'Agendar Vídeo'}
                </button>
                {request.meeting && (
                  <button
                    type="button"
                    disabled={cancellingMeeting}
                    onClick={handleCancelMeeting}
                    className="min-h-[40px] px-3 rounded-xl border border-rose-500/30 text-xs font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{cancellingMeeting ? 'Cancelando...' : 'Cancelar'}</span>
                  </button>
                )}
              </>
            )}
          </div>

          {canManageMeeting && showMeetingForm && (
            <form
              onSubmit={handleScheduleMeeting}
              className="pt-2.5 border-t border-slate-200 dark:border-slate-700 space-y-2.5"
            >
              <input
                type="datetime-local"
                required
                value={meetingStartsAt}
                onChange={(e) => setMeetingStartsAt(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={15}
                  max={240}
                  value={meetingDuration}
                  onChange={(e) => setMeetingDuration(Number(e.target.value))}
                  placeholder="Duração (min)"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <input
                  type="url"
                  value={meetingExternalUrl}
                  onChange={(e) => setMeetingExternalUrl(e.target.value)}
                  placeholder="Link externo (opcional)"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={schedulingMeeting}
                className="w-full min-h-[44px] rounded-xl bg-emerald-600 text-white text-xs font-bold"
              >
                {schedulingMeeting ? 'Agendando...' : 'Confirmar Agendamento'}
              </button>
            </form>
          )}
        </div>

        {/* Attachments */}
        <div className="space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Anexos no Cofre ({attachments.length})
          </div>
          {attachments.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Nenhum arquivo anexado ainda.
            </p>
          ) : (
            <div className="space-y-1.5">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold truncate text-slate-800 dark:text-slate-100">
                      {att.name}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {formatBytes(att.size)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onPreviewAttachment(att)}
                      className="min-h-[36px] px-2.5 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 font-semibold inline-flex items-center gap-1"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Ver</span>
                    </button>
                    <a
                      href={api.getRequestAttachmentDownloadUrl(request.id, att.id)}
                      className="min-h-[36px] px-2.5 rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold inline-flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Embedded Native Form */}
        {embeddedNativeForm && (
          <div className="p-3.5 rounded-2xl bg-emerald-500/5 border border-emerald-500/30 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
              <ClipboardList className="w-4 h-4 text-emerald-500 shrink-0" />
              <span className="truncate">{embeddedNativeForm.title}</span>
            </div>

            {(request.form_submissions || []).map((sub: FormSubmission) => (
              <div
                key={sub.id}
                className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1 text-xs"
              >
                <div className="flex justify-between text-[11px] text-slate-500">
                  <span className="font-semibold">{sub.respondent_name}</span>
                  <span>{formatIsoDateBr(sub.submitted_at)}</span>
                </div>
                {sub.answers.map((ans) => (
                  <div key={ans.question_id} className="text-[11px]">
                    <span className="text-slate-500">{ans.question_title}: </span>
                    <span className="font-semibold">{ans.answer}</span>
                  </div>
                ))}
              </div>
            ))}

            <form onSubmit={handleSubmitEmbeddedForm} className="space-y-2">
              {(embeddedNativeForm.questions || []).map((q: NativeFormQuestion) => (
                <div key={q.id}>
                  <label className="block text-[11px] font-semibold mb-1">
                    {q.title} {q.required && '*'}
                  </label>
                  {q.type === 'DROPDOWN' || q.type === 'MULTIPLE_CHOICE' ? (
                    <select
                      required={q.required}
                      value={String(formAnswers[q.id] || '')}
                      onChange={(e) =>
                        setFormAnswers({ ...formAnswers, [q.id]: e.target.value })
                      }
                      className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    >
                      <option value="">Selecione...</option>
                      {(q.options || []).map((opt) => (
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
                      onChange={(e) =>
                        setFormAnswers({ ...formAnswers, [q.id]: e.target.value })
                      }
                      className="w-full min-h-[42px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                  )}
                </div>
              ))}
              <button
                type="submit"
                disabled={submittingForm}
                className="w-full min-h-[44px] rounded-xl bg-emerald-600 text-white text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{submittingForm ? 'Registrando...' : 'Enviar Resposta'}</span>
              </button>
            </form>
          </div>
        )}

        {/* Protocol Metadata */}
        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5 mb-1">
            <FileText className="w-3.5 h-3.5" />
            <span>Dados do Protocolo</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Abertura:</span>
            <span className="font-medium">{formatIsoDateBr(request.created_at)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Prazo SLA:</span>
            <span className="font-medium">{formatIsoDateBr(request.due_at)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-slate-500">Prioridade:</span>
            <span className="font-semibold">{PRIORITY_LABELS[request.priority]}</span>
          </div>
          {Object.entries(request.data || {}).map(([k, v]) => {
            const label =
              request.type_snapshot?.fields?.find((f) => f.key === k)?.label ||
              k.replace(/_/g, ' ');
            return (
              <div key={k} className="flex justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-700/70">
                <span className="text-slate-500">{label}:</span>
                <span className="font-semibold text-right">{String(v)}</span>
              </div>
            );
          })}
        </div>
      </div>
    </MobileBottomSheet>
  );
};
