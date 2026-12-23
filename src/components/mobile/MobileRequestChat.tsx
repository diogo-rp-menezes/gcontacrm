import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  ChevronDown,
  FileText,
  Globe,
  Loader2,
  Lock,
  Paperclip,
  Send,
  Video,
} from 'lucide-react';
import { api } from '../../lib/api';
import {
  filterRequestMessages,
  formatBytes,
  formatMessageTimestampBr,
} from '../../lib/domain';
import { evaluateMeetingAvailability } from '../../lib/meetingSchedule';
import { getQuickRepliesForContext } from '../../lib/mobileQuickReplies';
import { realtimeClient } from '../../lib/realtime';
import { buildRequestTimeline } from '../../lib/requestTimeline';
import {
  REQUEST_STATUS_LABELS,
  type Employee,
  type Me,
  type Message,
  type RequestAttachment,
  type RequestStatus,
  type ServiceRequest,
} from '../../types/crm';
import {
  DocumentPreviewModal,
  type DocumentPreviewTarget,
} from '../DocumentPreviewModal';
import { STATUS_BADGE, renderSlaPill } from '../RequestChatView';
import { RequestTimelineView } from '../RequestTimelineView';
import { MobileBottomSheet } from './MobileBottomSheet';
import { MobileRequestActionsSheet } from './MobileRequestActionsSheet';

interface PresenceParticipant {
  user_id: string;
  name: string;
  role: string;
}

interface MobileRequestChatProps {
  request: ServiceRequest;
  messages: Message[];
  user: Me;
  employees: Employee[];
  initialTab?: 'chat' | 'timeline';
  onBack: () => void;
  onRequestUpdated: (updated: ServiceRequest) => void;
  onMessagesChange: React.Dispatch<React.SetStateAction<Message[]>>;
  onRefreshDetail: (id: string) => Promise<void>;
  onOpenMeetingRoom: (request: ServiceRequest) => void;
  onToast: (msg: string) => void;
}

export const MobileRequestChat: React.FC<MobileRequestChatProps> = ({
  request,
  messages,
  user,
  employees,
  initialTab = 'chat',
  onBack,
  onRequestUpdated,
  onMessagesChange,
  onRefreshDetail,
  onOpenMeetingRoom,
  onToast,
}) => {
  const isClient = user.role === 'client_user';
  const [activeTab, setActiveTab] = useState<'chat' | 'timeline'>(initialTab);
  const [actionsSheetOpen, setActionsSheetOpen] = useState(false);
  const [attachSheetOpen, setAttachSheetOpen] = useState(false);
  const [previewTarget, setPreviewTarget] = useState<DocumentPreviewTarget | null>(null);

  const [msgBody, setMsgBody] = useState('');
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [sendingMsg, setSendingMsg] = useState(false);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);

  const [participants, setParticipants] = useState<PresenceParticipant[]>([]);
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const isTypingSentRef = useRef<boolean>(false);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, request.id]);

  // Exclusive realtime room subscription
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
    () => filterRequestMessages(messages, isClient ? 'public' : 'all'),
    [messages, isClient],
  );

  const timelineCount = useMemo(
    () => buildRequestTimeline(request, messages, { viewerRole: user.role }).counts.all,
    [request, messages, user.role],
  );

  const quickReplies = useMemo(
    () => getQuickRepliesForContext(user.role, request.status),
    [user.role, request.status],
  );

  const meetingAvailability = useMemo(
    () => evaluateMeetingAvailability(request.meeting),
    [request.meeting],
  );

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

  const sendTextMessage = async (text: string, forcePublic = false) => {
    const trimmed = text.trim();
    if (!trimmed || sendingMsg) return;
    setSendingMsg(true);
    try {
      const sendInternal = isClient || forcePublic ? false : isInternalNote;
      const created = await api.sendRequestMessage(request.id, {
        body: trimmed,
        is_internal: sendInternal,
      });
      onMessagesChange((prev) =>
        prev.some((m) => m.id === created.id) ? prev : [...prev, created],
      );
      if (!forcePublic) {
        setMsgBody('');
        if (isTypingSentRef.current) {
          realtimeClient.sendTyping(request.id, false);
          isTypingSentRef.current = false;
        }
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao enviar mensagem');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleQuickReplyTap = (reply: string) => {
    if (isInternalNote && !isClient) {
      setMsgBody((prev) => (prev ? `${prev} ${reply}` : reply));
      return;
    }
    void sendTextMessage(reply, true);
  };

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAttachment(true);
    setAttachSheetOpen(false);
    try {
      await api.uploadRequestAttachment(request.id, file);
      onToast(`Anexo "${file.name}" enviado e salvo no Cofre!`);
      await onRefreshDetail(request.id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Falha ao enviar anexo');
    } finally {
      setUploadingAttachment(false);
      e.target.value = '';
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
      onToast(err instanceof Error ? err.message : 'Erro ao atualizar responsável');
    }
  };

  const openAttachmentPreview = (att: RequestAttachment) => {
    setPreviewTarget({
      id: att.id,
      name: att.name,
      mime: att.mime,
      size: att.size,
      uploadedByName: att.uploaded_by_name,
      modifiedAt: att.created_at,
      fetchBlob: () => api.fetchAttachmentBlob(request.id, att.id, att.name),
    });
  };

  const otherOnline = participants.some((p) => p.user_id !== user.user_id);
  const typingNames = Object.values(typingUsers);
  const attachments = request.attachments || [];
  const dataEntries = Object.entries(request.data || {});

  return (
    <section
      aria-label={`Chat mobile do protocolo ${request.protocol}`}
      className="fixed inset-0 z-40 h-[100dvh] flex flex-col bg-[#EEF2F6] dark:bg-slate-950 overflow-hidden"
    >
      {/* Hidden native inputs for camera & file picker */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        disabled={uploadingAttachment}
        onChange={handleUploadFile}
      />
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        disabled={uploadingAttachment}
        onChange={handleUploadFile}
      />

      {/* Top Full-Screen Chat Header */}
      <header className="px-2.5 py-2 pt-safe bg-[#090E1A] text-white shrink-0 flex items-center gap-2 shadow-md border-b border-white/10">
        <button
          type="button"
          onClick={onBack}
          aria-label="Voltar para fila"
          className="w-11 h-11 rounded-xl bg-slate-800/80 hover:bg-slate-800 flex items-center justify-center shrink-0"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={() => setActionsSheetOpen(true)}
          className="min-w-0 flex-1 text-left py-1"
        >
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold truncate">
              {isClient
                ? request.department_name || 'Atendimento Contábil'
                : request.client_name || 'Cliente'}
            </span>
            {otherOnline && (
              <span
                className="w-2 h-2 rounded-full bg-emerald-400 shrink-0 animate-pulse"
                title="Participante online"
              />
            )}
          </div>
          <div className="text-[11px] text-slate-300 truncate">
            #{request.protocol} • {request.request_type_name || request.type_snapshot?.name}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setActionsSheetOpen(true)}
          className="min-h-[40px] px-3 rounded-xl bg-[#D97706]/20 border border-amber-500/40 text-amber-300 text-xs font-bold inline-flex items-center gap-1 shrink-0"
        >
          <span>Ações</span>
          {attachments.length > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-[#D97706] text-white text-[10px]">
              {attachments.length}
            </span>
          )}
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </header>

      {/* Compact Status & SLA Strip */}
      <div className="px-3 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setActionsSheetOpen(true)}
          className="flex flex-wrap items-center gap-1.5 text-left min-w-0"
        >
          <span
            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
              STATUS_BADGE[request.status] || STATUS_BADGE.OPEN
            }`}
          >
            {REQUEST_STATUS_LABELS[request.status]}
          </span>
          {renderSlaPill(request.sla_status, request.status, request.due_at)}
        </button>

        {meetingAvailability.isActive ? (
          <button
            type="button"
            onClick={() => onOpenMeetingRoom(request)}
            className="min-h-[32px] px-2.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
          >
            <Video className="w-3.5 h-3.5" />
            <span>Vídeo</span>
          </button>
        ) : activeTab === 'timeline' ? (
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className="min-h-[32px] px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 shrink-0"
          >
            Voltar p/ Chat
          </button>
        ) : null}
      </div>

      {/* Main Chat / Timeline Area */}
      {activeTab === 'timeline' ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 bg-white dark:bg-slate-900">
          <RequestTimelineView
            request={request}
            messages={messages}
            viewerRole={user.role}
          />
        </div>
      ) : (
        <>
          <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-2.5">
            {/* Compact Opening Context Card */}
            {(dataEntries.length > 0 || attachments.length > 0) && (
              <div className="p-3 rounded-2xl bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                {dataEntries.length > 0 && (
                  <div className="space-y-1">
                    {dataEntries.map(([k, v]) => {
                      const label =
                        request.type_snapshot?.fields?.find((f) => f.key === k)?.label ||
                        k.replace(/_/g, ' ');
                      return (
                        <div key={k} className="flex justify-between gap-2 text-[11px]">
                          <span className="text-slate-500 dark:text-slate-400">{label}:</span>
                          <span className="font-semibold text-slate-800 dark:text-slate-100 text-right">
                            {String(v)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {attachments.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {attachments.map((att) => (
                      <button
                        key={att.id}
                        type="button"
                        onClick={() => openAttachmentPreview(att)}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5 max-w-full"
                      >
                        <FileText className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span className="truncate max-w-[170px]">{att.name}</span>
                        <span className="text-slate-400 shrink-0">
                          ({formatBytes(att.size)})
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {visibleMessages.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhuma mensagem ainda. Use as respostas rápidas ou escreva abaixo para iniciar!
              </div>
            ) : (
              visibleMessages.map((msg) => {
                const isMine = msg.sender_user_id === user.user_id;

                if (msg.is_internal) {
                  return (
                    <div
                      key={msg.id}
                      className="mx-auto max-w-[94%] p-3 rounded-2xl bg-amber-500/15 border border-amber-500/35 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                        <span className="inline-flex items-center gap-1">
                          <Lock className="w-3 h-3" />
                          Nota Interna • {msg.sender_name}
                        </span>
                        <span className="font-normal opacity-75">
                          {formatMessageTimestampBr(msg.created_at)}
                        </span>
                      </div>
                      <p className="text-amber-950 dark:text-amber-100 whitespace-pre-wrap leading-relaxed">
                        {msg.body}
                      </p>
                    </div>
                  );
                }

                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[85%] px-3.5 py-2.5 rounded-2xl text-xs shadow-xs ${
                        isMine
                          ? 'bg-[#0F766E] text-white rounded-br-sm'
                          : 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700 rounded-bl-sm'
                      }`}
                    >
                      {!isMine && (
                        <div className="text-[11px] font-bold opacity-75 mb-0.5">
                          {msg.sender_name}
                        </div>
                      )}
                      <div className="whitespace-pre-wrap leading-relaxed">{msg.body}</div>
                      <div className="text-[10px] opacity-70 text-right mt-1">
                        {formatMessageTimestampBr(msg.created_at)}
                      </div>
                    </div>
                  </div>
                );
              })
            )}

            {typingNames.length > 0 && (
              <div className="text-xs font-medium text-emerald-600 dark:text-emerald-400 px-1">
                {typingNames.join(', ')} está digitando...
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* 1-Tap Quick Replies Bar */}
          <div className="px-2.5 py-2 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
            {quickReplies.map((reply) => (
              <button
                key={reply}
                type="button"
                disabled={sendingMsg}
                onClick={() => handleQuickReplyTap(reply)}
                className="min-h-[34px] px-3 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap active:scale-95 transition"
              >
                {reply}
              </button>
            ))}
          </div>

          {/* Thumb-Friendly Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendTextMessage(msgBody);
            }}
            className="px-2.5 pt-2 pb-safe bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 shrink-0 space-y-2"
          >
            {!isClient && (
              <div className="flex items-center justify-between px-1">
                <button
                  type="button"
                  onClick={() => setIsInternalNote((v) => !v)}
                  className={`min-h-[30px] px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 transition ${
                    isInternalNote
                      ? 'bg-amber-500/20 border-amber-500 text-amber-700 dark:text-amber-300'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {isInternalNote ? (
                    <>
                      <Lock className="w-3 h-3" />
                      <span>Modo: Nota Interna (só escritório)</span>
                    </>
                  ) : (
                    <>
                      <Globe className="w-3 h-3 text-emerald-600" />
                      <span>Modo: Resposta ao Cliente</span>
                    </>
                  )}
                </button>

                {uploadingAttachment && (
                  <span className="text-[11px] font-semibold text-emerald-600 inline-flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Enviando anexo...
                  </span>
                )}
              </div>
            )}

            <div className="flex items-end gap-1.5">
              <button
                type="button"
                disabled={uploadingAttachment}
                onClick={() => setAttachSheetOpen(true)}
                aria-label="Anexar foto ou arquivo"
                className="w-11 h-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0"
              >
                {uploadingAttachment ? (
                  <Loader2 className="w-5 h-5 animate-spin text-emerald-600" />
                ) : (
                  <Paperclip className="w-5 h-5" />
                )}
              </button>

              <textarea
                rows={1}
                value={msgBody}
                onChange={(e) => {
                  setMsgBody(e.target.value);
                  notifyTyping(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendTextMessage(msgBody);
                  }
                }}
                placeholder={
                  isInternalNote && !isClient
                    ? 'Escrever nota interna...'
                    : 'Digite sua mensagem...'
                }
                className={`flex-1 min-w-0 min-h-[44px] max-h-28 py-2.5 px-3.5 rounded-xl border text-xs resize-none focus:outline-none ${
                  isInternalNote && !isClient
                    ? 'border-amber-500 bg-amber-500/10 text-slate-900 dark:text-white'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white'
                }`}
              />

              <button
                type="submit"
                disabled={!msgBody.trim() || sendingMsg}
                aria-label="Enviar mensagem"
                className={`w-11 h-11 rounded-xl text-white flex items-center justify-center shrink-0 shadow transition disabled:opacity-45 ${
                  isInternalNote && !isClient ? 'bg-[#D97706]' : 'bg-[#0F766E]'
                }`}
              >
                {sendingMsg ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </button>
            </div>
          </form>
        </>
      )}

      {/* Quick Attach Sheet */}
      <MobileBottomSheet
        isOpen={attachSheetOpen}
        onClose={() => setAttachSheetOpen(false)}
        title="Enviar Anexo Rápido"
        subtitle="O arquivo é vinculado à solicitação e salvo no Cofre"
        testId="mobile-attach-sheet"
      >
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => {
              setAttachSheetOpen(false);
              cameraInputRef.current?.click();
            }}
            className="w-full min-h-[56px] px-4 py-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 flex items-center gap-3 text-left"
          >
            <Camera className="w-5 h-5 text-[#D97706] shrink-0" />
            <div>
              <div className="text-xs font-bold">Tirar Foto do Documento</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Abre a câmera do celular diretamente
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setAttachSheetOpen(false);
              fileInputRef.current?.click();
            }}
            className="w-full min-h-[56px] px-4 py-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 flex items-center gap-3 text-left"
          >
            <Paperclip className="w-5 h-5 text-emerald-600 shrink-0" />
            <div>
              <div className="text-xs font-bold">Escolher PDF, XML ou Imagem</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Arquivos do dispositivo, Drive ou iCloud
              </div>
            </div>
          </button>
        </div>
      </MobileBottomSheet>

      {/* Request Actions & Details Sheet */}
      <MobileRequestActionsSheet
        isOpen={actionsSheetOpen}
        onClose={() => setActionsSheetOpen(false)}
        request={request}
        user={user}
        employees={employees}
        activeTab={activeTab}
        timelineCount={timelineCount}
        uploadingAttachment={uploadingAttachment}
        onChangeTab={setActiveTab}
        onStatusChange={handleStatusChange}
        onAssigneeChange={handleAssigneeChange}
        onTriggerCamera={() => cameraInputRef.current?.click()}
        onTriggerFile={() => fileInputRef.current?.click()}
        onPreviewAttachment={openAttachmentPreview}
        onOpenMeetingRoom={onOpenMeetingRoom}
        onRefreshDetail={onRefreshDetail}
        onToast={onToast}
      />

      {/* Document Preview Modal */}
      <DocumentPreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </section>
  );
};
