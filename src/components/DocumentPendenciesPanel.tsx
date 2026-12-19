import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileCheck2,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { formatIsoDateBr } from '../lib/domain';
import {
  DOCUMENT_CATEGORY_LABELS,
  isPendencyOverdue,
  type ClientDocumentReadiness,
} from '../lib/documentTriage';
import type {
  Client,
  DocumentCategory,
  DocumentPendency,
  DocumentPendencyStatus,
} from '../types/crm';

interface DocumentPendenciesPanelProps {
  isOfficeStaff: boolean;
  clients: Client[];
  selectedClientFilter: string;
  readinessRows: ClientDocumentReadiness[];
  pendencies: DocumentPendency[];
  todayIso: string;
  onCreatePendency: (payload: {
    client_id: string;
    title: string;
    category: DocumentCategory;
    competence: string | null;
    due_date: string | null;
    note: string | null;
  }) => Promise<void>;
  onUpdateStatus: (pendencyId: string, status: DocumentPendencyStatus) => Promise<void>;
  onDeletePendency: (pendencyId: string) => Promise<void>;
  onUploadForPendency: (pendency: DocumentPendency, file: File) => Promise<void>;
  onJumpToClientTriage: (clientId: string) => void;
}

const CATEGORIES: DocumentCategory[] = [
  'FISCAL',
  'CONTABIL',
  'DP',
  'SOCIETARIO',
  'FINANCEIRO',
  'GERAL',
];

export const DocumentPendenciesPanel: React.FC<DocumentPendenciesPanelProps> = ({
  isOfficeStaff,
  clients,
  selectedClientFilter,
  readinessRows,
  pendencies,
  todayIso,
  onCreatePendency,
  onUpdateStatus,
  onDeletePendency,
  onUploadForPendency,
  onJumpToClientTriage,
}) => {
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'ALL' | DocumentPendencyStatus>('ALL');
  const [clientId, setClientId] = useState(
    selectedClientFilter !== 'ALL' ? selectedClientFilter : clients[0]?.id || '',
  );
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<DocumentCategory>('FINANCEIRO');
  const [competence, setCompetence] = useState(todayIso.slice(0, 7));
  const [dueDate, setDueDate] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [busyPendencyId, setBusyPendencyId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const visiblePendencies = useMemo(() => {
    return pendencies.filter((p) => {
      if (selectedClientFilter !== 'ALL' && p.client_id !== selectedClientFilter) return false;
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      return true;
    });
  }, [pendencies, selectedClientFilter, statusFilter]);

  const counts = useMemo(() => {
    const scoped =
      selectedClientFilter === 'ALL'
        ? pendencies
        : pendencies.filter((p) => p.client_id === selectedClientFilter);
    return {
      all: scoped.length,
      open: scoped.filter((p) => p.status === 'OPEN').length,
      submitted: scoped.filter((p) => p.status === 'SUBMITTED').length,
      resolved: scoped.filter((p) => p.status === 'RESOLVED').length,
    };
  }, [pendencies, selectedClientFilter]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetClientId =
      selectedClientFilter !== 'ALL' ? selectedClientFilter : clientId || clients[0]?.id || '';
    if (!targetClientId) {
      setFormError('Selecione um cliente.');
      return;
    }
    if (title.trim().length < 3) {
      setFormError('Informe o documento solicitado (mínimo de 3 caracteres).');
      return;
    }
    setFormError(null);
    setSubmitting(true);
    try {
      await onCreatePendency({
        client_id: targetClientId,
        title: title.trim(),
        category,
        competence: competence.trim() || null,
        due_date: dueDate.trim() || null,
        note: note.trim() || null,
      });
      setTitle('');
      setNote('');
      setDueDate('');
      setShowCreateForm(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleFileForPendency = async (
    pendency: DocumentPendency,
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusyPendencyId(pendency.id);
    try {
      await onUploadForPendency(pendency, file);
    } finally {
      setBusyPendencyId(null);
      e.target.value = '';
    }
  };

  return (
    <div data-testid="document-pendencies-panel" className="space-y-5">
      {/* Per-Client Readiness Matrix (Office Staff Only) */}
      {isOfficeStaff && readinessRows.length > 0 && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Prontidão Documental por Cliente
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ordenado por urgência de pendências atrasadas, arquivos em triagem e reenvios.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-5 font-semibold">Cliente</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Aguardando</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Reenvio</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Pendências</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Aprovados</th>
                  <th className="py-2.5 px-5 font-semibold text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {readinessRows.map((row) => (
                  <tr
                    key={row.client_id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-5">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {row.client_name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {row.total_files} arquivo(s) no cofre
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                      <span
                        className={
                          row.pending_review > 0
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-400'
                        }
                      >
                        {row.pending_review}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                      <span
                        className={
                          row.rejected > 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-400'
                        }
                      >
                        {row.rejected}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      <span
                        className={
                          row.overdue_pendencies > 0
                            ? 'font-semibold text-rose-600 dark:text-rose-400'
                            : row.open_pendencies > 0
                              ? 'font-semibold text-slate-900 dark:text-slate-100'
                              : 'text-slate-400'
                        }
                      >
                        {row.open_pendencies}
                        {row.overdue_pendencies > 0 ? ` (${row.overdue_pendencies} atraso)` : ''}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                      {row.approved}
                    </td>
                    <td className="py-3 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => onJumpToClientTriage(row.client_id)}
                        className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
                      >
                        Ver Triagem
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Pendencies List & Request Creator */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar pendências por status">
            {(
              [
                { id: 'ALL', label: `Todas (${counts.all})` },
                { id: 'OPEN', label: `Aguardando Envio (${counts.open})` },
                { id: 'SUBMITTED', label: `Enviadas (${counts.submitted})` },
                { id: 'RESOLVED', label: `Concluídas (${counts.resolved})` },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  statusFilter === opt.id
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {isOfficeStaff && (
            <button
              type="button"
              onClick={() => {
                setShowCreateForm((prev) => !prev);
                setFormError(null);
              }}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Solicitar Documento</span>
            </button>
          )}
        </div>

        {/* Inline Request Document Form */}
        {isOfficeStaff && showCreateForm && (
          <form
            onSubmit={handleCreateSubmit}
            data-testid="create-pendency-form"
            className="p-5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 space-y-3"
          >
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-3">
                <label
                  htmlFor="pendency-client"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Cliente
                </label>
                <select
                  id="pendency-client"
                  value={selectedClientFilter !== 'ALL' ? selectedClientFilter : clientId}
                  disabled={selectedClientFilter !== 'ALL'}
                  onChange={(e) => setClientId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white disabled:opacity-70"
                >
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.trade_name || c.legal_name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-4">
                <label
                  htmlFor="pendency-title"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Documento solicitado
                </label>
                <input
                  id="pendency-title"
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex: Extrato Bancário Itaú Dezembro/2026"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor="pendency-category"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Categoria
                </label>
                <select
                  id="pendency-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as DocumentCategory)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                >
                  {CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {DOCUMENT_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
                <label
                  htmlFor="pendency-due-date"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Prazo de entrega
                </label>
                <input
                  id="pendency-due-date"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-3">
                <label
                  htmlFor="pendency-competence"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Competência
                </label>
                <input
                  id="pendency-competence"
                  type="month"
                  value={competence}
                  onChange={(e) => setCompetence(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>

              <div className="md:col-span-6">
                <label
                  htmlFor="pendency-note"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Orientações para o cliente
                </label>
                <input
                  id="pendency-note"
                  type="text"
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Ex: Enviar PDF completo com autenticação bancária."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="md:col-span-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  {submitting ? 'Solicitando...' : 'Registrar Pedido'}
                </button>
              </div>
            </div>

            {formError && (
              <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
                {formError}
              </p>
            )}
          </form>
        )}

        {/* Pendency Rows */}
        {visiblePendencies.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
            Nenhuma pendência documental encontrada para os filtros selecionados.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {visiblePendencies.map((p) => {
              const overdue = isPendencyOverdue(p, todayIso);
              const busy = busyPendencyId === p.id;
              return (
                <div
                  key={p.id}
                  className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">
                        {p.title}
                      </span>
                      <span className="text-xs text-slate-400" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        {p.client_name || 'Cliente'}
                      </span>
                      <span className="text-xs text-slate-400" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {DOCUMENT_CATEGORY_LABELS[p.category]}
                      </span>
                      {p.competence && (
                        <>
                          <span className="text-xs text-slate-400" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {p.competence}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {p.status === 'RESOLVED' ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Concluída</span>
                        </span>
                      ) : p.status === 'SUBMITTED' ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400">
                          <FileCheck2 className="w-3.5 h-3.5" />
                          <span>Enviada (aguardando validação)</span>
                        </span>
                      ) : overdue ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-rose-700 dark:text-rose-400">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>Em atraso</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-300">
                          <Clock className="w-3.5 h-3.5" />
                          <span>Aguardando envio</span>
                        </span>
                      )}

                      {p.due_date && (
                        <>
                          <span className="text-slate-400" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            Prazo {formatIsoDateBr(p.due_date)}
                          </span>
                        </>
                      )}

                      {p.linked_document_name && (
                        <>
                          <span className="text-slate-400" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-slate-600 dark:text-slate-300">
                            Anexo: {p.linked_document_name}
                          </span>
                        </>
                      )}
                    </div>

                    {p.note && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">{p.note}</p>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 shrink-0">
                    {p.status !== 'RESOLVED' && (
                      <label className="px-2.5 py-1.5 rounded-lg border border-emerald-600/40 bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{busy ? 'Enviando...' : 'Anexar Arquivo'}</span>
                        <input
                          type="file"
                          className="hidden"
                          disabled={busy}
                          onChange={(e) => handleFileForPendency(p, e)}
                        />
                      </label>
                    )}

                    {isOfficeStaff && p.status !== 'RESOLVED' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusyPendencyId(p.id);
                          try {
                            await onUpdateStatus(p.id, 'RESOLVED');
                          } finally {
                            setBusyPendencyId(null);
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Resolver</span>
                      </button>
                    )}

                    {isOfficeStaff && p.status === 'RESOLVED' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusyPendencyId(p.id);
                          try {
                            await onUpdateStatus(p.id, 'OPEN');
                          } finally {
                            setBusyPendencyId(null);
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reabrir</span>
                      </button>
                    )}

                    {isOfficeStaff && (
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Excluir pendência ${p.title}`}
                        onClick={async () => {
                          setBusyPendencyId(p.id);
                          try {
                            await onDeletePendency(p.id);
                          } finally {
                            setBusyPendencyId(null);
                          }
                        }}
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
