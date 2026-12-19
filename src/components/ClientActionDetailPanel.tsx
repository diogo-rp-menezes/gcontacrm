import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  Inbox,
  Loader2,
  Paperclip,
  ShieldAlert,
  Upload,
  UserCheck,
  Video,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatIsoDateBr } from '../lib/domain';
import {
  formatCategoryLabel,
  formatMeetingSchedulePt,
  formatScopeLabel,
} from '../lib/clientPortal';
import {
  PRIORITY_LABELS,
  REQUEST_STATUS_LABELS,
  type ClientActionItem,
  type ClientPermissions,
} from '../types/crm';

interface ClientActionDetailPanelProps {
  item: ClientActionItem | null;
  clientId: string;
  permissions: ClientPermissions;
  onClose: () => void;
  onUploaded: () => Promise<void> | void;
  onSelectRequest?: (requestId: string) => void;
  onNavigate: (view: string) => void;
  onToast?: (msg: string) => void;
}

const URGENCY_STYLES = {
  overdue: {
    badge: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30',
    label: 'Em atraso',
  },
  waiting: {
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30',
    label: 'Ação necessária',
  },
  due_soon: {
    badge: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border border-orange-500/30',
    label: 'Prazo próximo',
  },
  upcoming: {
    badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30',
    label: 'Programado',
  },
  done: {
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30',
    label: 'Concluído',
  },
} as const;

export const ClientActionDetailPanel: React.FC<ClientActionDetailPanelProps> = ({
  item,
  clientId,
  permissions,
  onClose,
  onUploaded,
  onSelectRequest,
  onNavigate,
  onToast,
}) => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSelectedFile(null);
    setUploadError(null);
    setUploading(false);
  }, [item?.id]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onClose]);

  if (!item) return null;

  const urgencyStyle = URGENCY_STYLES[item.urgency];

  const handleFulfillPendency = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!item.pendency) return;
    if (!selectedFile) {
      setUploadError('Selecione um arquivo (PDF, imagem, XML ou planilha) antes de enviar.');
      return;
    }
    setUploading(true);
    setUploadError(null);
    try {
      await api.uploadDocument(clientId, selectedFile, {
        client_visible: true,
        category: item.pendency.category,
        competence: item.pendency.competence || undefined,
        pendency_id: item.pendency.id,
        review_status: 'PENDING_REVIEW',
      });
      onToast?.(`Arquivo "${selectedFile.name}" enviado para análise do escritório.`);
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await onUploaded();
      onClose();
    } catch (err) {
      setUploadError(
        err instanceof Error
          ? err.message
          : 'Não foi possível enviar o documento. Tente novamente.',
      );
    } finally {
      setUploading(false);
    }
  };

  const renderHeaderIcon = () => {
    if (item.kind === 'document_pendency') return <FileText className="w-5 h-5 text-emerald-500" />;
    if (item.kind === 'request') return <Inbox className="w-5 h-5 text-sky-500" />;
    if (item.kind === 'meeting') return <Video className="w-5 h-5 text-violet-500" />;
    return <Calendar className="w-5 h-5 text-amber-500" />;
  };

  const kindLabel =
    item.kind === 'document_pendency'
      ? 'Pendência de Documento'
      : item.kind === 'request'
        ? 'Solicitação'
        : item.kind === 'meeting'
          ? 'Reunião Agendada'
          : 'Obrigação Fiscal';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
    >
      <aside
        className="relative w-full max-w-md h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="mt-0.5 p-2 rounded-lg bg-slate-100 dark:bg-slate-800 shrink-0">
              {renderHeaderIcon()}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {kindLabel}
                </span>
                <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${urgencyStyle.badge}`}>
                  {item.status_label}
                </span>
              </div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white mt-1 break-words">
                {item.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{item.subtitle}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            aria-label="Fechar painel lateral"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Deadline summary strip */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              {item.urgency === 'overdue' ? (
                <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
              ) : (
                <Clock className="w-4 h-4 text-slate-400 shrink-0" />
              )}
              <span className="font-semibold">{item.countdown_label}</span>
            </div>
            {item.due_date && item.kind !== 'meeting' && (
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                Prazo: {formatIsoDateBr(item.due_date.slice(0, 10))}
              </span>
            )}
          </div>

          {/* DOCUMENT PENDENCY DETAILS & INLINE UPLOAD */}
          {item.kind === 'document_pendency' && item.pendency && (
            <div className="space-y-4">
              {item.pendency.note && (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Orientação do escritório
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/60 rounded-lg p-3">
                    {item.pendency.note}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Categoria</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                    {formatCategoryLabel(item.pendency.category)}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Solicitado por</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5 truncate">
                    {item.pendency.requested_by_name || 'Equipe contábil'}
                  </div>
                </div>
              </div>

              {item.pendency.status === 'SUBMITTED' && (
                <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-300">
                    <CheckCircle2 className="w-4 h-4" />
                    Arquivo enviado — em conferência
                  </div>
                  <p className="text-xs text-amber-900/80 dark:text-amber-200/80">
                    {item.pendency.linked_document_name
                      ? `Documento vinculado: ${item.pendency.linked_document_name}. `
                      : ''}
                    Nossa equipe está validando o envio. Você receberá uma notificação assim que for aprovado.
                  </p>
                  {item.pendency.linked_document_id && item.pendency.linked_document_name && (
                    <button
                      type="button"
                      onClick={() =>
                        api.downloadDocument(
                          item.pendency!.linked_document_id!,
                          item.pendency!.linked_document_name!,
                        )
                      }
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:underline cursor-pointer"
                    >
                      <Paperclip className="w-3.5 h-3.5" />
                      Baixar arquivo enviado
                    </button>
                  )}
                </div>
              )}

              {item.pendency.status === 'OPEN' &&
                (permissions.can_upload ? (
                  <form onSubmit={handleFulfillPendency} className="space-y-3">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Enviar documento agora
                    </div>
                    <label
                      className={`block border-2 border-dashed rounded-xl p-5 text-center transition-colors cursor-pointer ${
                        selectedFile
                          ? 'border-emerald-500 bg-emerald-500/5'
                          : 'border-slate-300 dark:border-slate-700 hover:border-emerald-500/70 bg-slate-50/70 dark:bg-slate-800/40'
                      }`}
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        className="sr-only"
                        accept=".pdf,.png,.jpg,.jpeg,.webp,.xml,.csv,.txt,.xlsx,.xls,.ofx"
                        onChange={(e) => {
                          setSelectedFile(e.target.files?.[0] || null);
                          setUploadError(null);
                        }}
                      />
                      <Upload className="w-6 h-6 text-emerald-500 mx-auto mb-2" />
                      {selectedFile ? (
                        <div className="space-y-1">
                          <div className="text-xs font-bold text-slate-900 dark:text-white break-all">
                            {selectedFile.name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {(selectedFile.size / 1024).toFixed(1)} KB • clique para trocar
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                            Clique para selecionar um arquivo
                          </div>
                          <div className="text-[11px] text-slate-500">
                            PDF, XML, OFX, CSV, planilha ou imagem
                          </div>
                        </div>
                      )}
                    </label>

                    {uploadError && (
                      <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300">
                        {uploadError}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={uploading || !selectedFile}
                      className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {uploading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Enviando arquivo...
                        </>
                      ) : (
                        <>
                          <Upload className="w-4 h-4" />
                          Enviar e concluir pendência
                        </>
                      )}
                    </button>
                  </form>
                ) : (
                  <div className="p-4 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-start gap-2.5">
                    <ShieldAlert className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                    <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        Upload direto desabilitado
                      </div>
                      <p>
                        Sua conta está configurada apenas para visualização. Abra uma solicitação ou
                        contate o escritório para enviar este comprovante.
                      </p>
                    </div>
                  </div>
                ))}
            </div>
          )}

          {/* REQUEST DETAILS */}
          {item.kind === 'request' && item.request && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Protocolo</div>
                  <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                    #{item.request.protocol}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Prioridade</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                    {PRIORITY_LABELS[item.request.priority] || item.request.priority}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Departamento</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                    {item.request.department_name}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Situação</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                    {REQUEST_STATUS_LABELS[item.request.status] || item.request.status}
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 text-xs">
                <UserCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Responsável no escritório</div>
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {item.request.assignee_name || 'Aguardando distribuição na equipe'}
                  </div>
                </div>
              </div>

              {item.request.status === 'WAITING_CLIENT' && (
                <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-800 dark:text-amber-300">
                  Este protocolo está pausado aguardando uma resposta ou complemento seu para voltar à fila de execução.
                </div>
              )}
            </div>
          )}

          {/* OBLIGATION DETAILS */}
          {item.kind === 'obligation' && item.obligation && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Código</div>
                  <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                    {item.obligation.code}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Competência</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                    {item.obligation.competence}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Esfera</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                    {formatScopeLabel(item.obligation.scope || 'FEDERAL')}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Abrangência</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5 truncate">
                    {item.obligation.jurisdiction || 'Nacional'}
                  </div>
                </div>
              </div>

              {item.obligation.reminder_days_before ? (
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/60 text-xs text-slate-600 dark:text-slate-300">
                  Lembrete automático configurado para{' '}
                  <strong className="text-slate-900 dark:text-white">
                    {item.obligation.reminder_days_before} dias
                  </strong>{' '}
                  antes do vencimento.
                </div>
              ) : null}
            </div>
          )}

          {/* MEETING DETAILS */}
          {item.kind === 'meeting' && item.meeting && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-violet-500/10 border border-violet-500/25 space-y-1.5">
                <div className="text-xs font-semibold text-violet-700 dark:text-violet-300">
                  Horário agendado
                </div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  {formatMeetingSchedulePt(item.meeting.starts_at, item.meeting.duration_min)}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Protocolo vinculado</div>
                  <div className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5">
                    #{item.meeting.protocol}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500 dark:text-slate-400">Departamento</div>
                  <div className="font-semibold text-slate-900 dark:text-white mt-0.5">
                    {item.meeting.department_name}
                  </div>
                </div>
              </div>

              {item.meeting.created_by && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Agendada por <strong className="text-slate-700 dark:text-slate-200">{item.meeting.created_by}</strong>.
                  Abra o protocolo vinculado para entrar na sala de vídeo integrada.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="px-5 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50/70 dark:bg-slate-900">
          {item.kind === 'request' && item.request && (
            <button
              type="button"
              onClick={() => {
                onClose();
                if (onSelectRequest) {
                  onSelectRequest(item.request!.id);
                } else {
                  onNavigate('reqs');
                }
              }}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <span>{item.request.status === 'WAITING_CLIENT' ? 'Responder solicitação' : 'Abrir conversa'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}

          {item.kind === 'meeting' && item.meeting && (
            <button
              type="button"
              onClick={() => {
                onClose();
                if (onSelectRequest) {
                  onSelectRequest(item.meeting!.request_id);
                } else {
                  onNavigate('reqs');
                }
              }}
              className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Video className="w-3.5 h-3.5" />
              <span>Abrir protocolo e sala</span>
            </button>
          )}

          {item.kind === 'obligation' && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigate('cal');
              }}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <span>Ver no Calendário Fiscal</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}

          {item.kind === 'document_pendency' && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigate('docs');
              }}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Abrir Cofre
            </button>
          )}
        </div>
      </aside>
    </div>
  );
};
