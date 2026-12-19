import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  Inbox,
  Plus,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { formatIsoDateBr } from '../lib/domain';
import {
  buildSubmissionAnswerPreview,
  filterFormSubmissions,
  FORM_QUICK_TEMPLATES,
  FORM_SUBMISSION_STATUS_LABELS,
  formatBulkSubmissionResult,
  normalizeSubmissionStatus,
  pruneSubmissionSelection,
  summarizeFormTriage,
  toggleAllSubmissionsSelection,
  toggleSubmissionSelection,
  type FormQuickTemplate,
} from '../lib/formTriage';
import type {
  Client,
  ConvertSubmissionToRequestPayload,
  FormSubmission,
  FormSubmissionTriagePayload,
  FormSubmissionTriageStatus,
  NativeFormItem,
  NativeFormQuestion,
  NativeFormQuestionType,
  RequestType,
} from '../types/crm';
import { FormSubmissionInspector } from './FormSubmissionInspector';
import { FormSubmissionsBulkBar } from './FormSubmissionsBulkBar';

interface NativeFormsViewProps {
  clients: Client[];
  onToast: (msg: string) => void;
  onOpenPublicForm?: (slug: string) => void;
  onOpenRequest?: (requestId: string) => void;
}

const QUESTION_TYPES: { value: NativeFormQuestionType; label: string }[] = [
  { value: 'SHORT_TEXT', label: 'Texto curto' },
  { value: 'PARAGRAPH', label: 'Parágrafo / Observações' },
  { value: 'MULTIPLE_CHOICE', label: 'Múltipla escolha' },
  { value: 'DROPDOWN', label: 'Lista de opções' },
  { value: 'CHECKBOX', label: 'Múltipla marcação' },
  { value: 'DATE', label: 'Data' },
];

export const NativeFormsView: React.FC<NativeFormsViewProps> = ({
  clients,
  onToast,
  onOpenPublicForm,
  onOpenRequest,
}) => {
  const [forms, setForms] = useState<NativeFormItem[]>([]);
  const [requestTypes, setRequestTypes] = useState<RequestType[]>([]);
  const [allSubmissions, setAllSubmissions] = useState<FormSubmission[]>([]);
  const [loading, setLoading] = useState(true);

  const [workspaceTab, setWorkspaceTab] = useState<'triage' | 'builder'>('triage');

  // Triage queue state
  const [statusFilter, setStatusFilter] = useState<'ALL' | FormSubmissionTriageStatus>('ALL');
  const [formFilter, setFormFilter] = useState<string>('ALL');
  const [clientFilter, setClientFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSubIds, setSelectedSubIds] = useState<Set<string>>(new Set());
  const [inspectedSubId, setInspectedSubId] = useState<string | null>(null);
  const [triageBusyId, setTriageBusyId] = useState<string | null>(null);
  const [bulkBusyStatus, setBulkBusyStatus] = useState<Exclude<
    FormSubmissionTriageStatus,
    'CONVERTED'
  > | null>(null);

  // Builder state
  const [selectedForm, setSelectedForm] = useState<NativeFormItem | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [active, setActive] = useState(true);
  const [linkedTypeId, setLinkedTypeId] = useState<string>('');
  const [questions, setQuestions] = useState<NativeFormQuestion[]>([]);
  const [optionDrafts, setOptionDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  const populateBuilder = (form: NativeFormItem | null) => {
    setSelectedForm(form);
    if (!form) {
      setTitle('');
      setDescription('');
      setActive(true);
      setLinkedTypeId('');
      setQuestions([]);
      setOptionDrafts({});
      return;
    }
    setTitle(form.title);
    setDescription(form.description);
    setActive(form.active !== false);
    setLinkedTypeId(form.linked_request_type_id || '');
    const qList = form.questions || [];
    setQuestions(qList);
    const initialDrafts: Record<string, string> = {};
    for (const q of qList) {
      initialDrafts[q.id] = (q.options || []).join(', ');
    }
    setOptionDrafts(initialDrafts);
  };

  const loadAll = async (keepSelectedFormId?: string, keepInspectedSubId?: string | null) => {
    setLoading(true);
    try {
      const [formsRes, typesRes, subsRes] = await Promise.all([
        api.getForms(),
        api.getRequestTypes(),
        api.listAllFormSubmissions(),
      ]);
      setForms(formsRes);
      setRequestTypes(typesRes);
      setAllSubmissions(subsRes);

      const targetForm =
        (keepSelectedFormId && formsRes.find((f) => f.id === keepSelectedFormId)) ||
        (selectedForm && formsRes.find((f) => f.id === selectedForm.id)) ||
        formsRes[0] ||
        null;
      populateBuilder(targetForm);

      const nextInspected =
        (keepInspectedSubId && subsRes.find((s) => s.id === keepInspectedSubId)?.id) ||
        (inspectedSubId && subsRes.find((s) => s.id === inspectedSubId)?.id) ||
        subsRes.find((s) => normalizeSubmissionStatus(s.triage_status, s.request_id) === 'NEW')
          ?.id ||
        subsRes[0]?.id ||
        null;
      setInspectedSubId(nextInspected);
    } catch (err) {
      onToast(
        err instanceof ApiError
          ? err.detail
          : err instanceof Error
            ? err.message
            : 'Erro ao carregar formulários e respostas.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const summary = useMemo(
    () => summarizeFormTriage(forms, allSubmissions),
    [forms, allSubmissions],
  );

  const filteredSubmissions = useMemo(
    () =>
      filterFormSubmissions(allSubmissions, {
        status: statusFilter,
        formId: formFilter,
        clientId: clientFilter,
        search: searchQuery,
      }),
    [allSubmissions, statusFilter, formFilter, clientFilter, searchQuery],
  );

  useEffect(() => {
    setSelectedSubIds((prev) =>
      pruneSubmissionSelection(
        prev,
        filteredSubmissions.map((s) => s.id),
      ),
    );
  }, [filteredSubmissions]);

  const inspectedSubmission = useMemo(
    () => allSubmissions.find((s) => s.id === inspectedSubId) || null,
    [allSubmissions, inspectedSubId],
  );

  const allVisibleSelected =
    filteredSubmissions.length > 0 &&
    filteredSubmissions.every((s) => selectedSubIds.has(s.id));

  const syncFormPendingCounters = (nextSubmissions: FormSubmission[]) => {
    const countsByForm = new Map<string, { total: number; pending: number }>();
    for (const s of nextSubmissions) {
      const entry = countsByForm.get(s.form_id) || { total: 0, pending: 0 };
      entry.total += 1;
      const st = normalizeSubmissionStatus(s.triage_status, s.request_id);
      if (st === 'NEW' || st === 'IN_REVIEW') entry.pending += 1;
      countsByForm.set(s.form_id, entry);
    }
    setForms((prev) =>
      prev.map((f) => {
        const c = countsByForm.get(f.id);
        return {
          ...f,
          submissions_count: c ? c.total : 0,
          pending_submissions_count: c ? c.pending : 0,
        };
      }),
    );
  };

  const handleTriageSubmission = async (
    submissionId: string,
    payload: FormSubmissionTriagePayload,
  ) => {
    setTriageBusyId(submissionId);
    try {
      const updated = await api.triageFormSubmission(submissionId, payload);
      const nextList = allSubmissions.map((s) => (s.id === updated.id ? updated : s));
      setAllSubmissions(nextList);
      syncFormPendingCounters(nextList);

      if (payload.triage_status === 'ARCHIVED' && inspectedSubId === updated.id) {
        const nextPending = nextList.find(
          (s) =>
            s.id !== updated.id &&
            ['NEW', 'IN_REVIEW'].includes(normalizeSubmissionStatus(s.triage_status, s.request_id)),
        );
        if (nextPending) setInspectedSubId(nextPending.id);
      }

      const label =
        FORM_SUBMISSION_STATUS_LABELS[
          normalizeSubmissionStatus(updated.triage_status, updated.request_id)
        ];
      onToast(`Resposta de ${updated.respondent_name} atualizada para ${label}.`);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao atualizar triagem da resposta.');
    } finally {
      setTriageBusyId(null);
    }
  };

  const handleConvertSubmission = async (
    submissionId: string,
    payload: ConvertSubmissionToRequestPayload,
  ) => {
    setTriageBusyId(submissionId);
    try {
      const result = await api.convertSubmissionToRequest(submissionId, payload);
      const nextList = allSubmissions.map((s) =>
        s.id === result.submission.id ? result.submission : s,
      );
      setAllSubmissions(nextList);
      syncFormPendingCounters(nextList);
      setSelectedSubIds((prev) => {
        const next = new Set(prev);
        next.delete(submissionId);
        return next;
      });
      onToast(`Solicitação #${result.request.protocol} criada a partir do formulário!`);
    } catch (err) {
      onToast(
        err instanceof ApiError
          ? err.detail
          : 'Erro ao converter resposta em solicitação.',
      );
    } finally {
      setTriageBusyId(null);
    }
  };

  const handleBulkTriage = async (
    targetStatus: Exclude<FormSubmissionTriageStatus, 'CONVERTED'>,
  ) => {
    if (selectedSubIds.size === 0) return;
    setBulkBusyStatus(targetStatus);
    try {
      const res = await api.bulkTriageFormSubmissions({
        submission_ids: Array.from(selectedSubIds),
        triage_status: targetStatus,
      });
      if (res.updated.length > 0) {
        const byId = new Map(res.updated.map((s) => [s.id, s]));
        const nextList = allSubmissions.map((s) => byId.get(s.id) || s);
        setAllSubmissions(nextList);
        syncFormPendingCounters(nextList);
      }
      setSelectedSubIds(new Set());
      onToast(formatBulkSubmissionResult(res));
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao executar triagem em lote.');
    } finally {
      setBulkBusyStatus(null);
    }
  };

  const handleCreateNew = async (template?: FormQuickTemplate) => {
    setSaving(true);
    try {
      const created = await api.createForm(
        template
          ? {
              title: template.title,
              description: template.description,
              questions: template.questions,
            }
          : {
              title: 'Novo Formulário de Coleta',
              description: 'Coleta estruturada de informações e documentos para o escritório.',
              questions: [
                {
                  id: 'q-1',
                  title: 'Competência de referência (MM/AAAA)',
                  type: 'SHORT_TEXT',
                  required: true,
                  options: [],
                },
                {
                  id: 'q-2',
                  title: 'Observações ou pendências do período',
                  type: 'PARAGRAPH',
                  required: false,
                  options: [],
                },
              ],
            },
      );
      onToast(
        template
          ? `Modelo "${template.label}" criado no catálogo!`
          : 'Formulário criado com sucesso!',
      );
      setWorkspaceTab('builder');
      await loadAll(created.id, inspectedSubId);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao criar formulário.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedForm) return;
    setSaving(true);
    try {
      const updated = await api.updateForm(selectedForm.id, {
        title: title.trim(),
        description: description.trim(),
        active,
        questions,
        linked_request_type_id: linkedTypeId || null,
      });
      onToast('Formulário salvo com sucesso!');
      await loadAll(updated.id, inspectedSubId);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao salvar formulário.');
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async (formId: string) => {
    try {
      const dup = await api.duplicateForm(formId);
      onToast('Cópia do formulário criada!');
      await loadAll(dup.id, inspectedSubId);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao duplicar formulário.');
    }
  };

  const handleDelete = async (formId: string) => {
    try {
      await api.deleteForm(formId);
      onToast('Formulário removido.');
      await loadAll(undefined, inspectedSubId);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Sem permissão para remover formulário.');
    }
  };

  const addQuestion = () => {
    const nextIdx = questions.length + 1;
    setQuestions([
      ...questions,
      {
        id: `q-${Date.now().toString(36)}`,
        title: `Nova pergunta ${nextIdx}`,
        type: 'SHORT_TEXT',
        required: false,
        options: [],
      },
    ]);
  };

  const updateQuestion = (index: number, patch: Partial<NativeFormQuestion>) => {
    setQuestions(questions.map((q, idx) => (idx === index ? { ...q, ...patch } : q)));
  };

  const moveQuestion = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= questions.length) return;
    const next = [...questions];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setQuestions(next);
  };

  const removeQuestion = (index: number) => {
    setQuestions(questions.filter((_, idx) => idx !== index));
  };

  const copyShareUrl = (slug: string) => {
    const url = `${window.location.origin}/f/${slug}`;
    navigator.clipboard.writeText(url);
    setCopiedSlug(slug);
    setTimeout(() => setCopiedSlug(null), 2000);
    onToast('Link público do formulário copiado!');
  };

  const renderStatusText = (status: FormSubmissionTriageStatus) => {
    if (status === 'NEW') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 dark:text-sky-400 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5" />
          <span>Nova</span>
        </span>
      );
    }
    if (status === 'IN_REVIEW') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
          <Eye className="w-3.5 h-3.5" />
          <span>Em análise</span>
        </span>
      );
    }
    if (status === 'CONVERTED') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Convertida</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">
        <Archive className="w-3.5 h-3.5" />
        <span>Arquivada</span>
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Formulários de Coleta e Triagem
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Revise respostas recebidas, converta dados em solicitações operacionais e gerencie seus
            questionários.
          </p>
        </div>

        <button
          type="button"
          onClick={() => handleCreateNew()}
          disabled={saving}
          className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Novo Formulário</span>
        </button>
      </div>

      {/* 4-Metric KPI Strip */}
      <div
        data-testid="forms-kpi-strip"
        className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800"
      >
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Aguardando triagem</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
              {summary.pending_triage}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {summary.new_count} nova(s)
            </span>
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Convertidas em ação</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {summary.converted_count}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {summary.conversion_rate_pct}% conversão
            </span>
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Formulários ativos</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {summary.active_forms}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              de {summary.total_forms} catálogo
            </span>
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total de respostas</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {summary.total_submissions}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {summary.archived_count} arquivada(s)
            </span>
          </div>
        </div>
      </div>

      {/* Workspace Tabs */}
      <div
        role="tablist"
        aria-label="Abas de Formulários de Coleta"
        className="border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-6 text-xs font-semibold"
      >
        <button
          type="button"
          role="tab"
          aria-selected={workspaceTab === 'triage'}
          onClick={() => setWorkspaceTab('triage')}
          className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            workspaceTab === 'triage'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Inbox className="w-3.5 h-3.5" />
          <span>Triagem de Respostas ({summary.total_submissions})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={workspaceTab === 'builder'}
          onClick={() => setWorkspaceTab('builder')}
          className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            workspaceTab === 'builder'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>Construtor e Catálogo ({forms.length})</span>
        </button>
      </div>

      {loading ? (
        <div className="p-12 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
          Carregando formulários e fila de triagem...
        </div>
      ) : workspaceTab === 'triage' ? (
        /* TAB 1: TRIAGEM DE RESPOSTAS */
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Filtrar respostas por status de triagem"
              className="flex flex-wrap items-center gap-1.5"
            >
              {(
                [
                  { id: 'ALL', label: `Todas (${summary.total_submissions})` },
                  { id: 'NEW', label: `Novas (${summary.new_count})` },
                  { id: 'IN_REVIEW', label: `Em Análise (${summary.in_review_count})` },
                  { id: 'CONVERTED', label: `Convertidas (${summary.converted_count})` },
                  { id: 'ARCHIVED', label: `Arquivadas (${summary.archived_count})` },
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

            <div className="flex flex-wrap items-center gap-2 flex-1 justify-end min-w-[260px]">
              <div className="relative flex-1 max-w-xs min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  aria-label="Buscar respostas de formulário"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar respondente, cliente, resposta..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <select
                aria-label="Filtrar por formulário"
                value={formFilter}
                onChange={(e) => setFormFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-800 dark:text-slate-200 max-w-[190px] truncate"
              >
                <option value="ALL">Todos os Formulários</option>
                {forms.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.title}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrar por cliente"
                value={clientFilter}
                onChange={(e) => setClientFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-800 dark:text-slate-200 max-w-[175px] truncate"
              >
                <option value="ALL">Todos os Clientes</option>
                <option value="UNLINKED">Sem cliente vinculado</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.trade_name || c.legal_name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Bulk Action Bar */}
          <FormSubmissionsBulkBar
            selectedCount={selectedSubIds.size}
            busyStatus={bulkBusyStatus}
            onExecute={handleBulkTriage}
            onClear={() => setSelectedSubIds(new Set())}
          />

          {/* Split Table + Sticky Inspector */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            <div className="xl:col-span-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              {filteredSubmissions.length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <Inbox className="w-7 h-7 text-slate-400 mx-auto" />
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                    Nenhuma resposta encontrada
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Ajuste os filtros aplicados ou compartilhe um formulário para coletar novas
                    respostas.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table
                    data-testid="forms-triage-table"
                    className="w-full text-left border-collapse text-xs"
                  >
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 pl-3.5 pr-1.5 w-8">
                          <input
                            type="checkbox"
                            aria-label="Selecionar todas as respostas visíveis"
                            checked={allVisibleSelected}
                            className="h-3.5 w-3.5 rounded accent-emerald-600 dark:accent-emerald-500 dark:[color-scheme:dark] cursor-pointer"
                            onChange={() =>
                              setSelectedSubIds((prev) =>
                                toggleAllSubmissionsSelection(
                                  prev,
                                  filteredSubmissions.map((s) => s.id),
                                ),
                              )
                            }
                          />
                        </th>
                        <th className="py-2.5 px-2.5 font-semibold">Respondente & Resumo</th>
                        <th className="py-2.5 px-2.5 font-semibold">Formulário</th>
                        <th className="py-2.5 px-2.5 font-semibold">Status</th>
                        <th className="py-2.5 pl-2 pr-3.5 font-semibold text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {filteredSubmissions.map((sub) => {
                        const status = normalizeSubmissionStatus(sub.triage_status, sub.request_id);
                        const isSelected = selectedSubIds.has(sub.id);
                        const isInspected = inspectedSubId === sub.id;

                        return (
                          <tr
                            key={sub.id}
                            onClick={() => setInspectedSubId(sub.id)}
                            className={`transition-colors cursor-pointer ${
                              isInspected
                                ? 'bg-emerald-50/70 dark:bg-emerald-950/25'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <td
                              className="py-3 pl-3.5 pr-1.5 align-top"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                aria-label={`Selecionar resposta de ${sub.respondent_name}`}
                                checked={isSelected}
                                className="h-3.5 w-3.5 rounded accent-emerald-600 dark:accent-emerald-500 dark:[color-scheme:dark] cursor-pointer"
                                onChange={() =>
                                  setSelectedSubIds((prev) => toggleSubmissionSelection(prev, sub.id))
                                }
                              />
                            </td>

                            <td className="py-3 px-2.5 align-top">
                              <button
                                type="button"
                                onClick={() => setInspectedSubId(sub.id)}
                                className="text-left group cursor-pointer w-full"
                              >
                                <div className="flex items-center gap-1.5 min-w-0 max-w-[265px]">
                                  <span className="font-semibold text-slate-900 dark:text-white group-hover:text-emerald-700 dark:group-hover:text-emerald-400 truncate">
                                    {sub.respondent_name}
                                  </span>
                                  <span aria-hidden="true" className="text-slate-400 shrink-0">
                                    ·
                                  </span>
                                  <span
                                    className={
                                      sub.client_name
                                        ? 'font-medium text-slate-700 dark:text-slate-300 shrink-0'
                                        : 'font-medium text-amber-700 dark:text-amber-400 shrink-0 whitespace-nowrap'
                                    }
                                  >
                                    {sub.client_name || 'Vínculo pendente'}
                                  </span>
                                </div>
                                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 max-w-[265px]">
                                  {buildSubmissionAnswerPreview(sub)}
                                </p>
                                {sub.triage_note && (
                                  <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300 line-clamp-1 max-w-[265px]">
                                    Parecer: {sub.triage_note}
                                  </p>
                                )}
                              </button>
                            </td>

                            <td className="py-3 px-2.5 align-top">
                              <div className="font-medium text-slate-800 dark:text-slate-200 max-w-[145px] truncate">
                                {sub.form_title || 'Formulário'}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                {formatIsoDateBr(sub.submitted_at)}
                              </div>
                            </td>

                            <td className="py-3 px-2.5 align-top whitespace-nowrap">
                              <div>{renderStatusText(status)}</div>
                              {sub.request_protocol && (
                                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                                  #{sub.request_protocol}
                                </div>
                              )}
                            </td>

                            <td
                              className="py-3 pl-2 pr-3.5 align-top text-right whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {status === 'CONVERTED' && sub.request_id && onOpenRequest ? (
                                  <button
                                    type="button"
                                    onClick={() => onOpenRequest(sub.request_id!)}
                                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <span>Abrir Ticket</span>
                                    <ArrowUpRight className="w-3 h-3" />
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setInspectedSubId(sub.id)}
                                    className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                                  >
                                    Inspecionar
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Sticky Side Inspector */}
            <div className="xl:col-span-4 xl:sticky xl:top-6">
              <FormSubmissionInspector
                submission={inspectedSubmission}
                clients={clients}
                requestTypes={requestTypes}
                busy={Boolean(inspectedSubmission && triageBusyId === inspectedSubmission.id)}
                onTriage={handleTriageSubmission}
                onConvert={handleConvertSubmission}
                onOpenRequest={onOpenRequest}
                onClose={() => setInspectedSubId(null)}
              />
            </div>
          </div>
        </div>
      ) : (
        /* TAB 2: CONSTRUTOR E CATÁLOGO */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Catalog & Quick Templates */}
          <div className="lg:col-span-4 space-y-4">
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-xs font-bold text-slate-900 dark:text-white">
                  Catálogo de Formulários
                </h2>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {forms.length} modelo(s)
                </span>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {forms.map((form) => {
                  const isSelected = selectedForm?.id === form.id;
                  const pendingCount = form.pending_submissions_count ?? 0;
                  return (
                    <div
                      key={form.id}
                      onClick={() => populateBuilder(form)}
                      className={`p-4 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-emerald-50/70 dark:bg-emerald-950/25'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <ClipboardList className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {form.title}
                          </h3>
                        </div>
                        <span
                          className={`text-[11px] font-semibold shrink-0 ${
                            form.active
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-400'
                          }`}
                        >
                          {form.active ? 'Ativo' : 'Inativo'}
                        </span>
                      </div>

                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                        {form.description}
                      </p>

                      <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px]">
                        <div className="font-mono tabular-nums text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                          <span>{form.submissions_count ?? 0} resp.</span>
                          {pendingCount > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-sky-700 dark:text-sky-400">
                                {pendingCount} pendente(s)
                              </span>
                            </>
                          )}
                        </div>

                        <div
                          className="flex items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => copyShareUrl(form.slug)}
                            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            {copiedSlug === form.slug ? (
                              <Check className="w-3 h-3 text-emerald-500" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>Link</span>
                          </button>
                          {onOpenPublicForm && (
                            <button
                              type="button"
                              onClick={() => onOpenPublicForm(form.slug)}
                              className="px-2 py-1 rounded border border-emerald-600/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600/10 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>Testar</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Ready-to-use Accounting Templates */}
            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5">
              <div>
                <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                  Modelos Prontos do Escritório
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Crie rapidamente um formulário estruturado a partir de modelos contábeis.
                </p>
              </div>
              <div className="space-y-1.5">
                {FORM_QUICK_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    disabled={saving}
                    onClick={() => handleCreateNew(tpl)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-emerald-500/50 hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors disabled:opacity-50"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {tpl.label}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {tpl.questions.length} perguntas
                      </div>
                    </div>
                    <Plus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right Form Builder */}
          <div className="lg:col-span-8">
            {!selectedForm ? (
              <div className="p-12 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
                Selecione um formulário ao lado ou crie um novo a partir de um modelo.
              </div>
            ) : (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                      {selectedForm.title}
                    </h2>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      /f/{selectedForm.slug}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      form="native-form-editor"
                      disabled={saving}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{saving ? 'Salvando...' : 'Salvar'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFormFilter(selectedForm.id);
                        setWorkspaceTab('triage');
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                    >
                      Ver Respostas ({selectedForm.submissions_count ?? 0})
                    </button>
                    {onOpenPublicForm && (
                      <button
                        type="button"
                        onClick={() => onOpenPublicForm(selectedForm.slug)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Abrir Público</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDuplicate(selectedForm.id)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                    >
                      Duplicar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(selectedForm.id)}
                      aria-label={`Excluir formulário ${selectedForm.title}`}
                      className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                      title="Excluir formulário"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <form id="native-form-editor" onSubmit={handleSaveForm} className="p-5 space-y-5">
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                    <div className="md:col-span-6">
                      <label
                        htmlFor="builder-form-title"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Título do Formulário
                      </label>
                      <input
                        id="builder-form-title"
                        type="text"
                        required
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                      />
                    </div>

                    <div className="md:col-span-4">
                      <label
                        htmlFor="builder-linked-type"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Tipo de Solicitação padrão
                      </label>
                      <select
                        id="builder-linked-type"
                        value={linkedTypeId}
                        onChange={(e) => setLinkedTypeId(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                      >
                        <option value="">Sem vínculo padrão</option>
                        {requestTypes.map((rt) => (
                          <option key={rt.id} value={rt.id}>
                            {rt.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="md:col-span-2 flex items-end">
                      <label className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex items-center justify-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={(e) => setActive(e.target.checked)}
                          className="accent-emerald-600 dark:accent-emerald-500"
                        />
                        <span>Ativo</span>
                      </label>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="builder-form-desc"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Descrição / Instruções ao Cliente
                    </label>
                    <textarea
                      id="builder-form-desc"
                      rows={2}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200">
                        Perguntas do Formulário ({questions.length})
                      </h4>
                      <button
                        type="button"
                        onClick={addQuestion}
                        className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Adicionar Pergunta</span>
                      </button>
                    </div>

                    {questions.map((q, idx) => (
                      <div
                        key={q.id}
                        className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2.5"
                      >
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
                          <div className="md:col-span-6">
                            <input
                              type="text"
                              required
                              aria-label={`Título da pergunta ${idx + 1}`}
                              value={q.title}
                              onChange={(e) => updateQuestion(idx, { title: e.target.value })}
                              placeholder="Título da pergunta"
                              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                            />
                          </div>
                          <div className="md:col-span-3">
                            <select
                              aria-label={`Tipo da pergunta ${idx + 1}`}
                              value={q.type}
                              onChange={(e) =>
                                updateQuestion(idx, {
                                  type: e.target.value as NativeFormQuestionType,
                                })
                              }
                              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                            >
                              {QUESTION_TYPES.map((qt) => (
                                <option key={qt.value} value={qt.value}>
                                  {qt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="md:col-span-3 flex items-center justify-end gap-1.5">
                            <label className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 cursor-pointer mr-1">
                              <input
                                type="checkbox"
                                checked={q.required}
                                onChange={(e) =>
                                  updateQuestion(idx, { required: e.target.checked })
                                }
                                className="accent-emerald-600 dark:accent-emerald-500"
                              />
                              <span>Obrig.</span>
                            </label>
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveQuestion(idx, -1)}
                              aria-label={`Mover pergunta ${idx + 1} para cima`}
                              className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === questions.length - 1}
                              onClick={() => moveQuestion(idx, 1)}
                              aria-label={`Mover pergunta ${idx + 1} para baixo`}
                              className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeQuestion(idx)}
                              aria-label={`Remover pergunta ${idx + 1}`}
                              className="p-1 text-rose-500 hover:bg-rose-500/10 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {(q.type === 'MULTIPLE_CHOICE' ||
                          q.type === 'DROPDOWN' ||
                          q.type === 'CHECKBOX') && (
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                              Opções (separadas por vírgula)
                            </label>
                            <input
                              type="text"
                              value={optionDrafts[q.id] ?? (q.options || []).join(', ')}
                              onChange={(e) => {
                                const raw = e.target.value;
                                setOptionDrafts((prev) => ({ ...prev, [q.id]: raw }));
                                updateQuestion(idx, {
                                  options: raw
                                    .split(',')
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                });
                              }}
                              onBlur={() => {
                                setOptionDrafts((prev) => ({
                                  ...prev,
                                  [q.id]: (q.options || []).join(', '),
                                }));
                              }}
                              placeholder="Opção 1, Opção 2, Opção 3"
                              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                            />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="pt-2 flex justify-end">
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                    >
                      {saving ? 'Salvando...' : 'Salvar Formulário'}
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
