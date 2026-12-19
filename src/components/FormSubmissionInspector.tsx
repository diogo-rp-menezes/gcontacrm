import React, { useEffect, useState } from 'react';
import {
  Archive,
  ArrowUpRight,
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  Inbox,
  RotateCcw,
  Save,
  X,
} from 'lucide-react';
import { formatIsoDateBr } from '../lib/domain';
import {
  FORM_SUBMISSION_STATUS_LABELS,
  normalizeSubmissionStatus,
  validateConversionPayload,
} from '../lib/formTriage';
import type {
  Client,
  ConvertSubmissionToRequestPayload,
  FormSubmission,
  FormSubmissionTriagePayload,
  FormSubmissionTriageStatus,
  RequestPriority,
  RequestType,
} from '../types/crm';

interface FormSubmissionInspectorProps {
  submission: FormSubmission | null;
  clients: Client[];
  requestTypes: RequestType[];
  busy: boolean;
  onTriage: (submissionId: string, payload: FormSubmissionTriagePayload) => Promise<void>;
  onConvert: (
    submissionId: string,
    payload: ConvertSubmissionToRequestPayload,
  ) => Promise<void>;
  onOpenRequest?: (requestId: string) => void;
  onClose: () => void;
}

export const FormSubmissionInspector: React.FC<FormSubmissionInspectorProps> = ({
  submission: sub,
  clients,
  requestTypes,
  busy,
  onTriage,
  onConvert,
  onOpenRequest,
  onClose,
}) => {
  const [clientId, setClientId] = useState('');
  const [requestTypeId, setRequestTypeId] = useState('');
  const [priority, setPriority] = useState<RequestPriority>('NORMAL');
  const [note, setNote] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeRequestTypes = requestTypes.filter((rt) => rt.active !== false);

  useEffect(() => {
    if (!sub) return;
    setClientId(sub.client_id || '');
    const defaultType =
      (sub.linked_request_type_id &&
        activeRequestTypes.find((rt) => rt.id === sub.linked_request_type_id)?.id) ||
      activeRequestTypes[0]?.id ||
      '';
    setRequestTypeId(defaultType);
    setPriority('NORMAL');
    setNote(sub.triage_note || '');
    setErrorMsg(null);
  }, [sub?.id, sub?.client_id, sub?.linked_request_type_id, sub?.triage_note, requestTypes.length]);

  if (!sub) {
    return (
      <div
        data-testid="form-submission-inspector"
        className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-2"
      >
        <Inbox className="w-7 h-7 text-slate-400 mx-auto" />
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
          Selecione uma resposta para triagem
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Clique em qualquer linha da fila para revisar os dados preenchidos, registrar parecer ou
          converter diretamente em solicitação.
        </p>
      </div>
    );
  }

  const status = normalizeSubmissionStatus(sub.triage_status, sub.request_id);
  const isConverted = status === 'CONVERTED' && Boolean(sub.request_id);

  const handleStatusChange = async (nextStatus: FormSubmissionTriageStatus) => {
    setErrorMsg(null);
    await onTriage(sub.id, {
      triage_status: nextStatus,
      triage_note: note.trim() || null,
      client_id: clientId || null,
    });
  };

  const handleConvertSubmit = async () => {
    const check = validateConversionPayload({
      clientId,
      requestTypeId,
      alreadyConverted: isConverted,
    });
    if (!check.valid) {
      setErrorMsg(check.error || 'Verifique os campos para conversão.');
      return;
    }
    setErrorMsg(null);
    await onConvert(sub.id, {
      client_id: clientId,
      request_type_id: requestTypeId,
      priority,
      triage_note: note.trim() || null,
    });
  };

  return (
    <div
      data-testid="form-submission-inspector"
      className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
    >
      {/* Inspector Header */}
      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
              {sub.respondent_name}
            </h3>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="font-medium text-slate-700 dark:text-slate-200 truncate max-w-[200px]">
              {sub.form_title || 'Formulário de Coleta'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{formatIsoDateBr(sub.submitted_at)}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar inspetor de resposta"
          className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="p-3.5 space-y-2.5">
        {/* Status + Email */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
          <div className="text-xs font-semibold">
            {status === 'NEW' && (
              <span className="inline-flex items-center gap-1.5 text-sky-700 dark:text-sky-400">
                <Clock className="w-3.5 h-3.5" />
                <span>{FORM_SUBMISSION_STATUS_LABELS[status]}</span>
              </span>
            )}
            {status === 'IN_REVIEW' && (
              <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
                <Eye className="w-3.5 h-3.5" />
                <span>{FORM_SUBMISSION_STATUS_LABELS[status]}</span>
              </span>
            )}
            {status === 'CONVERTED' && (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{FORM_SUBMISSION_STATUS_LABELS[status]}</span>
              </span>
            )}
            {status === 'ARCHIVED' && (
              <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                <Archive className="w-3.5 h-3.5" />
                <span>{FORM_SUBMISSION_STATUS_LABELS[status]}</span>
              </span>
            )}
          </div>

          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
            {sub.respondent_email || 'Sem e-mail informado'}
          </div>
        </div>

        {/* Collected Answers (compact scrollable hairline list) */}
        <div className="space-y-1">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Dados preenchidos ({sub.answers.length})
          </div>
          <dl className="max-h-[118px] overflow-y-auto divide-y divide-slate-200/80 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
            {sub.answers.map((ans) => (
              <div key={ans.question_id} className="px-2.5 py-1.5">
                <dt className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight">
                  {ans.question_title}
                </dt>
                <dd className="text-xs font-medium text-slate-900 dark:text-slate-100 mt-0.5 break-words leading-snug">
                  {ans.answer || '—'}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        {/* Triage & Conversion Controls */}
        <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          {!isConverted ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="sub-inspector-client"
                    className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-0.5"
                  >
                    Cliente
                  </label>
                  <select
                    id="sub-inspector-client"
                    value={clientId}
                    onChange={(e) => {
                      setClientId(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">Selecionar cliente...</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.trade_name || c.legal_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="sub-inspector-priority"
                    className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-0.5"
                  >
                    Prioridade
                  </label>
                  <select
                    id="sub-inspector-priority"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as RequestPriority)}
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="NORMAL">Normal</option>
                    <option value="HIGH">Alta</option>
                    <option value="LOW">Baixa</option>
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="sub-inspector-request-type"
                  className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-0.5"
                >
                  Tipo de Solicitação ao Converter
                </label>
                <select
                  id="sub-inspector-request-type"
                  value={requestTypeId}
                  onChange={(e) => {
                    setRequestTypeId(e.target.value);
                    if (errorMsg) setErrorMsg(null);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">Selecionar tipo de serviço...</option>
                  {activeRequestTypes.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      {rt.name}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <div className="p-2.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                  Solicitação gerada
                </div>
                <div className="text-xs font-mono tabular-nums font-bold text-slate-900 dark:text-white whitespace-nowrap">
                  #{sub.request_protocol || sub.request_id?.slice(0, 8)}
                </div>
              </div>
              {onOpenRequest && sub.request_id && (
                <button
                  type="button"
                  onClick={() => onOpenRequest(sub.request_id!)}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <span>Abrir Ticket</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          <div>
            <label
              htmlFor="sub-inspector-note"
              className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-0.5"
            >
              Parecer interno da triagem
            </label>
            <textarea
              id="sub-inspector-note"
              rows={2}
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Registre conferências, encaminhamentos ou contexto..."
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 resize-none"
            />
          </div>

          {errorMsg && (
            <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {errorMsg}
            </p>
          )}

          {/* Action Buttons */}
          {!isConverted ? (
            <div className="space-y-1.5 pt-0.5">
              <button
                type="button"
                data-testid="convert-submission-btn"
                disabled={busy}
                onClick={handleConvertSubmit}
                className="w-full px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <ArrowUpRight className="w-3.5 h-3.5" />
                <span>{busy ? 'Convertendo...' : 'Converter em Solicitação'}</span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                {status !== 'IN_REVIEW' ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleStatusChange('IN_REVIEW')}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                    <span>Em Análise</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleStatusChange('IN_REVIEW')}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>Salvar Parecer</span>
                  </button>
                )}

                {status !== 'ARCHIVED' ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleStatusChange('ARCHIVED')}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5 text-slate-500" />
                    <span>Arquivar</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleStatusChange('NEW')}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    <span>Reabrir</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleStatusChange('CONVERTED')}
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{busy ? 'Salvando...' : 'Atualizar Parecer'}</span>
            </button>
          )}

          {sub.triaged_by_name && (
            <div className="pt-1 text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
              <span className="truncate">Última triagem: {sub.triaged_by_name}</span>
              {sub.triaged_at && (
                <span className="font-mono tabular-nums shrink-0">
                  {formatIsoDateBr(sub.triaged_at)}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
