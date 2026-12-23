import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  FileText,
  Lock,
  RotateCcw,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatBytes, formatIsoDateBr } from '../lib/domain';
import {
  DOCUMENT_CATEGORY_LABELS,
  DOCUMENT_REVIEW_STATUS_LABELS,
  QUICK_REJECTION_REASONS,
  normalizeReviewStatus,
  validateReviewSubmission,
} from '../lib/documentTriage';
import type {
  DocumentCategory,
  DocumentItem,
  DocumentReviewPayload,
  DocumentReviewStatus,
} from '../types/crm';

interface DocumentReviewInspectorProps {
  document: DocumentItem | null;
  isOfficeStaff: boolean;
  busy: boolean;
  onReview: (docId: string, payload: DocumentReviewPayload) => Promise<void>;
  onPreview?: (doc: DocumentItem) => void;
  onToggleVisibility?: (doc: DocumentItem) => Promise<void>;
  onClose: () => void;
}

const CATEGORIES: DocumentCategory[] = [
  'FISCAL',
  'CONTABIL',
  'DP',
  'SOCIETARIO',
  'FINANCEIRO',
  'GERAL',
];

const QUICK_REJECTION_SHORT_LABELS = [
  'Arquivo ilegível',
  'Competência errada',
  'Falta autenticação',
  'Faltam anexos',
];

export const DocumentReviewInspector: React.FC<DocumentReviewInspectorProps> = ({
  document: doc,
  isOfficeStaff,
  busy,
  onReview,
  onPreview,
  onToggleVisibility,
  onClose,
}) => {
  const [note, setNote] = useState('');
  const [category, setCategory] = useState<DocumentCategory>('GERAL');
  const [competence, setCompetence] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!doc) return;
    setNote(doc.review_note || '');
    setCategory(doc.category || 'GERAL');
    setCompetence(doc.competence || '');
    setErrorMsg(null);
  }, [doc?.id, doc?.review_note, doc?.category, doc?.competence]);

  if (!doc) {
    return (
      <div
        data-testid="document-review-inspector"
        className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-2"
      >
        <FileText className="w-7 h-7 text-slate-400 mx-auto" />
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
          Selecione um documento para inspecionar
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Clique em qualquer linha da fila para validar, classificar competência ou solicitar reenvio ao cliente.
        </p>
      </div>
    );
  }

  const status = normalizeReviewStatus(doc.review_status);

  const handleSubmitStatus = async (nextStatus: DocumentReviewStatus) => {
    const check = validateReviewSubmission(nextStatus, note);
    if (!check.valid) {
      setErrorMsg(check.error || 'Verifique os dados informados.');
      return;
    }
    setErrorMsg(null);
    await onReview(doc.id, {
      review_status: nextStatus,
      review_note: check.normalizedNote,
      category,
      competence: competence.trim() || null,
    });
  };

  return (
    <div
      data-testid="document-review-inspector"
      className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
    >
      {/* Inspector Header */}
      <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
              {doc.name}
            </h3>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              {doc.client_name || 'Cliente'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{formatBytes(doc.size)}</span>
            {doc.folder_name && (
              <>
                <span aria-hidden="true">·</span>
                <span>{doc.folder_name}</span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar inspetor de documento"
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Status & Metadata */}
      <div className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            {status === 'PENDING_REVIEW' && (
              <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
                <Clock className="w-4 h-4" />
                <span>{DOCUMENT_REVIEW_STATUS_LABELS[status]}</span>
              </span>
            )}
            {status === 'APPROVED' && (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4" />
                <span>{DOCUMENT_REVIEW_STATUS_LABELS[status]}</span>
              </span>
            )}
            {status === 'REJECTED' && (
              <span className="inline-flex items-center gap-1.5 text-rose-700 dark:text-rose-400">
                <AlertTriangle className="w-4 h-4" />
                <span>{DOCUMENT_REVIEW_STATUS_LABELS[status]}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {!doc.client_visible && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                <Lock className="w-3.5 h-3.5" />
                <span>Uso interno</span>
              </span>
            )}
            {onPreview && (
              <button
                type="button"
                onClick={() => onPreview(doc)}
                className="px-2.5 py-1.5 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/50 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Visualizar</span>
              </button>
            )}
            <a
              href={api.getDocumentDownloadUrl(doc.id)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar</span>
            </a>
            {isOfficeStaff && onToggleVisibility && (
              <button
                type="button"
                onClick={() => onToggleVisibility(doc)}
                title={doc.client_visible ? 'Tornar uso interno' : 'Liberar para o cliente'}
                aria-label={doc.client_visible ? 'Tornar uso interno' : 'Liberar para o cliente'}
                className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {doc.client_visible ? (
                  <Eye className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Audit trail summary */}
        <dl className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Enviado por</dt>
            <dd className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
              {doc.uploaded_by_name || 'Equipe'}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Recebido em</dt>
            <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
              {formatIsoDateBr(doc.modified_at)}
            </dd>
          </div>
          {doc.reviewed_by_name && (
            <>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Última revisão</dt>
                <dd className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {doc.reviewed_by_name}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Revisado em</dt>
                <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                  {doc.reviewed_at ? formatIsoDateBr(doc.reviewed_at) : '—'}
                </dd>
              </div>
            </>
          )}
        </dl>

        {/* Client read-only review feedback */}
        {!isOfficeStaff && doc.review_note && (
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Parecer da equipe contábil
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {doc.review_note}
            </p>
          </div>
        )}

        {/* Office Triage & Classification Controls */}
        {isOfficeStaff && (
          <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="inspector-doc-category"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Categoria
                </label>
                <select
                  id="inspector-doc-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as DocumentCategory)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {DOCUMENT_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="inspector-doc-competence"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Competência (AAAA-MM)
                </label>
                <input
                  id="inspector-doc-competence"
                  type="text"
                  maxLength={7}
                  placeholder="2026-12"
                  value={competence}
                  onChange={(e) => setCompetence(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono tabular-nums text-slate-900 dark:text-white placeholder:text-slate-400"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="inspector-review-note"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Parecer / Motivo de Reenvio
              </label>
              <textarea
                id="inspector-review-note"
                rows={2}
                maxLength={500}
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="Opcional para aprovação; obrigatório para solicitar reenvio ao cliente..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 resize-none"
              />
            </div>

            {/* Quick rejection reason presets */}
            <div className="space-y-1.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Motivos rápidos de devolução:
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {QUICK_REJECTION_REASONS.map((preset, idx) => (
                  <button
                    key={preset}
                    type="button"
                    title={preset}
                    onClick={() => {
                      setNote(preset);
                      setErrorMsg(null);
                    }}
                    className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-300 text-left truncate cursor-pointer transition-colors"
                  >
                    {QUICK_REJECTION_SHORT_LABELS[idx] || preset}
                  </button>
                ))}
              </div>
            </div>

            {errorMsg && (
              <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {errorMsg}
              </p>
            )}

            {/* Primary Decision Actions */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSubmitStatus('APPROVED')}
                className="flex-1 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{busy ? 'Salvando...' : 'Aprovar Documento'}</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => handleSubmitStatus('REJECTED')}
                className="flex-1 px-3 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>Solicitar Reenvio</span>
              </button>
            </div>

            {status !== 'PENDING_REVIEW' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSubmitStatus('PENDING_REVIEW')}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Devolver para Aguardando Triagem</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
