import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Circle,
  ExternalLink,
  Plus,
  RefreshCw,
  SkipForward,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  ONBOARDING_CATEGORY_LABELS,
  ONBOARDING_STATUS_LABELS,
} from '../lib/clientOnboarding';
import { formatDocument, formatIsoDateBr } from '../lib/domain';
import {
  TAX_REGIME_LABELS,
  type ClientOnboardingDetail,
  type ClientOnboardingStep,
  type Department,
  type OnboardingStatus,
  type OnboardingStepCategory,
  type OnboardingStepStatus,
} from '../types/crm';

interface ClientOnboardingDetailPanelProps {
  clientId: string;
  departments: Department[];
  onClose: () => void;
  onUpdated: () => void;
  onOpenClient360?: (clientId: string) => void;
  onToast: (msg: string) => void;
}

const STATUS_BADGE_CLASSES: Record<OnboardingStatus, string> = {
  NOT_STARTED:
    'bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700',
  IN_PROGRESS:
    'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30',
  COMPLETED:
    'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
};

const CATEGORIES: OnboardingStepCategory[] = [
  'CONTRATO',
  'DOCUMENTOS',
  'ACESSOS',
  'FISCAL',
  'PORTAL',
];

export const ClientOnboardingDetailPanel: React.FC<
  ClientOnboardingDetailPanelProps
> = ({
  clientId,
  departments,
  onClose,
  onUpdated,
  onOpenClient360,
  onToast,
}) => {
  const [detail, setDetail] = useState<ClientOnboardingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<'ALL' | 'PENDING' | 'DONE'>('ALL');
  const [busyStepId, setBusyStepId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [dueDraft, setDueDraft] = useState('');

  // Add custom step state
  const [showAddStep, setShowAddStep] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newCategory, setNewCategory] =
    useState<OnboardingStepCategory>('DOCUMENTOS');
  const [newRequired, setNewRequired] = useState(true);
  const [newDueDate, setNewDueDate] = useState('');
  const [newDepartmentId, setNewDepartmentId] = useState('');
  const [adding, setAdding] = useState(false);
  const [applyingTemplate, setApplyingTemplate] = useState(false);

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const loadDetail = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getClientOnboarding(clientId);
      setDetail(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao carregar checklist de onboarding.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDetail();
  }, [clientId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleToggleStatus = async (
    step: ClientOnboardingStep,
    nextStatus: OnboardingStepStatus,
  ) => {
    setBusyStepId(step.id);
    try {
      await api.updateOnboardingStep(clientId, step.id, { status: nextStatus });
      await loadDetail();
      onUpdated();
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao atualizar etapa.',
      );
    } finally {
      setBusyStepId(null);
    }
  };

  const handleSaveStepDetails = async (step: ClientOnboardingStep) => {
    setBusyStepId(step.id);
    try {
      await api.updateOnboardingStep(clientId, step.id, {
        note: noteDraft.trim() || null,
        due_date: dueDraft || null,
      });
      setEditingNoteId(null);
      await loadDetail();
      onUpdated();
      onToast('Etapa atualizada.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao salvar detalhes.');
    } finally {
      setBusyStepId(null);
    }
  };

  const handleDeleteStep = async (stepId: string) => {
    setBusyStepId(stepId);
    try {
      await api.deleteOnboardingStep(clientId, stepId);
      setConfirmDeleteId(null);
      await loadDetail();
      onUpdated();
      onToast('Etapa removida do checklist.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao remover etapa.');
    } finally {
      setBusyStepId(null);
    }
  };

  const handleAddStep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setAdding(true);
    try {
      await api.createOnboardingStep(clientId, {
        title: newTitle.trim(),
        description: newDesc.trim(),
        category: newCategory,
        required: newRequired,
        due_date: newDueDate || null,
        owner_department_id: newDepartmentId || null,
      });
      setNewTitle('');
      setNewDesc('');
      setNewDueDate('');
      setNewDepartmentId('');
      setShowAddStep(false);
      await loadDetail();
      onUpdated();
      onToast('Nova etapa adicionada ao onboarding.');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao adicionar etapa.',
      );
    } finally {
      setAdding(false);
    }
  };

  const handleApplyTemplate = async () => {
    setApplyingTemplate(true);
    try {
      const res = await api.applyOnboardingTemplate(clientId);
      await loadDetail();
      onUpdated();
      onToast(
        res.added_count > 0
          ? `${res.added_count} etapa(s) padrão adicionada(s) pelo regime.`
          : 'Todas as etapas padrão deste regime já estão presentes.',
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao aplicar modelo padrão.',
      );
    } finally {
      setApplyingTemplate(false);
    }
  };

  const filteredSteps = useMemo(() => {
    if (!detail) return [];
    if (filterTab === 'PENDING') {
      return detail.steps.filter((s) => s.status === 'PENDING');
    }
    if (filterTab === 'DONE') {
      return detail.steps.filter(
        (s) => s.status === 'DONE' || s.status === 'SKIPPED',
      );
    }
    return detail.steps;
  }, [detail, filterTab]);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Checklist de onboarding do cliente"
    >
      <div
        className="w-full max-w-2xl h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/40">
          <div className="min-w-0">
            {detail ? (
              <>
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold ${STATUS_BADGE_CLASSES[detail.client.onboarding_status]}`}
                  >
                    {ONBOARDING_STATUS_LABELS[detail.client.onboarding_status]}
                  </span>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {TAX_REGIME_LABELS[detail.client.tax_regime] ||
                      detail.client.tax_regime}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400">
                    {formatDocument(detail.client.document)}
                  </span>
                </div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white truncate flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate">
                    {detail.client.trade_name || detail.client.legal_name}
                  </span>
                </h2>
              </>
            ) : (
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Carregando onboarding...
              </h2>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {detail && onOpenClient360 && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenClient360(detail.client.client_id);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Ficha 360
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar painel"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading ? (
            <div className="py-12 text-center text-xs text-slate-500 inline-flex items-center justify-center gap-2 w-full">
              <RefreshCw className="w-4 h-4 animate-spin" />
              Carregando etapas do checklist...
            </div>
          ) : !detail ? (
            <div className="p-4 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
              {error || 'Onboarding não encontrado.'}
            </div>
          ) : (
            <>
              {/* Progress Summary Card */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Progresso da Implantação
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                      {detail.client.done_steps + detail.client.skipped_steps}/
                      {detail.client.total_steps} etapa(s) concluída(s)
                      {detail.client.overdue_steps > 0
                        ? ` · ${detail.client.overdue_steps} em atraso`
                        : ''}
                    </div>
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {detail.client.progress_pct}%
                  </div>
                </div>

                <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      detail.client.onboarding_status === 'COMPLETED'
                        ? 'bg-emerald-500'
                        : detail.client.overdue_steps > 0
                          ? 'bg-amber-500'
                          : 'bg-emerald-600'
                    }`}
                    style={{ width: `${detail.client.progress_pct}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        ['ALL', `Todas (${detail.steps.length})`],
                        ['PENDING', `Pendentes (${detail.client.pending_steps})`],
                        [
                          'DONE',
                          `Finalizadas (${detail.client.done_steps + detail.client.skipped_steps})`,
                        ],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setFilterTab(id)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                          filterTab === id
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={applyingTemplate}
                      onClick={handleApplyTemplate}
                      className="px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Sparkles className="w-3 h-3 text-emerald-500" />
                      Completar padrão
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAddStep((v) => !v)}
                      className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      Nova etapa
                    </button>
                  </div>
                </div>
              </div>

              {/* Add Step Form */}
              {showAddStep && (
                <form
                  onSubmit={handleAddStep}
                  className="p-4 rounded-xl border border-emerald-500/40 bg-emerald-50/40 dark:bg-emerald-500/5 space-y-3"
                >
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Adicionar etapa personalizada
                  </div>
                  <input
                    type="text"
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="Ex: Receber senhas de bancos para conciliação OFX"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                  <textarea
                    rows={2}
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="Descrição ou orientação para a equipe..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white resize-none"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <select
                      aria-label="Categoria da etapa"
                      value={newCategory}
                      onChange={(e) =>
                        setNewCategory(e.target.value as OnboardingStepCategory)
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {ONBOARDING_CATEGORY_LABELS[c]}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Departamento responsável"
                      value={newDepartmentId}
                      onChange={(e) => setNewDepartmentId(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                    >
                      <option value="">Departamento automático</option>
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="date"
                      aria-label="Prazo da etapa"
                      value={newDueDate}
                      onChange={(e) => setNewDueDate(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                    />
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newRequired}
                        onChange={(e) => setNewRequired(e.target.checked)}
                      />
                      Obrigatória
                    </label>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddStep(false)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={adding}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {adding ? 'Salvando...' : 'Adicionar etapa'}
                    </button>
                  </div>
                </form>
              )}

              {/* Steps List */}
              {filteredSteps.length === 0 ? (
                <div className="p-8 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500">
                  Nenhuma etapa nesta visualização.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredSteps.map((step) => {
                    const isOverdue =
                      step.status === 'PENDING' &&
                      Boolean(step.due_date) &&
                      step.due_date!.slice(0, 10) < todayIso;
                    const isEditing = editingNoteId === step.id;
                    const isBusy = busyStepId === step.id;

                    return (
                      <div
                        key={step.id}
                        className={`p-3.5 rounded-xl border transition-colors ${
                          step.status === 'DONE'
                            ? 'bg-emerald-50/40 dark:bg-emerald-500/5 border-emerald-500/25'
                            : isOverdue
                              ? 'bg-rose-50/40 dark:bg-rose-500/5 border-rose-500/30'
                              : 'bg-white dark:bg-slate-950/40 border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <button
                            type="button"
                            disabled={isBusy}
                            aria-label={
                              step.status === 'DONE'
                                ? `Reabrir etapa ${step.title}`
                                : `Concluir etapa ${step.title}`
                            }
                            onClick={() =>
                              handleToggleStatus(
                                step,
                                step.status === 'DONE' ? 'PENDING' : 'DONE',
                              )
                            }
                            className="mt-0.5 shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            {step.status === 'DONE' ? (
                              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                            ) : step.status === 'SKIPPED' ? (
                              <SkipForward className="w-5 h-5 text-slate-400" />
                            ) : (
                              <Circle className="w-5 h-5 text-slate-300 dark:text-slate-600 hover:text-emerald-500" />
                            )}
                          </button>

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span
                                className={`text-sm font-semibold ${
                                  step.status === 'DONE' ||
                                  step.status === 'SKIPPED'
                                    ? 'line-through text-slate-500 dark:text-slate-400'
                                    : 'text-slate-900 dark:text-white'
                                }`}
                              >
                                {step.title}
                              </span>
                              {step.required && step.status === 'PENDING' && (
                                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                                  Obrigatória
                                </span>
                              )}
                            </div>

                            {step.description && (
                              <p className="text-xs text-slate-500 dark:text-slate-400">
                                {step.description}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">
                              <span className="font-medium text-slate-600 dark:text-slate-300">
                                {ONBOARDING_CATEGORY_LABELS[step.category]}
                              </span>
                              {step.owner_department_name && (
                                <span>{step.owner_department_name}</span>
                              )}
                              {step.due_date && (
                                <span
                                  className={`inline-flex items-center gap-1 font-mono tabular-nums ${
                                    isOverdue
                                      ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                      : ''
                                  }`}
                                >
                                  {isOverdue ? (
                                    <AlertTriangle className="w-3 h-3" />
                                  ) : (
                                    <Calendar className="w-3 h-3" />
                                  )}
                                  {formatIsoDateBr(step.due_date)}
                                  {isOverdue ? ' (atrasada)' : ''}
                                </span>
                              )}
                              {step.completed_by_name && (
                                <span className="text-emerald-700 dark:text-emerald-400">
                                  {step.status === 'SKIPPED'
                                    ? 'Dispensada por'
                                    : 'Concluída por'}{' '}
                                  {step.completed_by_name}
                                </span>
                              )}
                            </div>

                            {step.note && !isEditing && (
                              <p className="mt-1.5 text-xs bg-slate-100/80 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 rounded-lg px-2.5 py-1.5 text-slate-700 dark:text-slate-200">
                                {step.note}
                              </p>
                            )}

                            {isEditing && (
                              <div className="mt-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2">
                                <input
                                  type="date"
                                  value={dueDraft}
                                  onChange={(e) => setDueDraft(e.target.value)}
                                  className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                                />
                                <textarea
                                  rows={2}
                                  value={noteDraft}
                                  onChange={(e) => setNoteDraft(e.target.value)}
                                  placeholder="Observação ou pendência desta etapa..."
                                  className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white resize-none"
                                />
                                <div className="flex justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setEditingNoteId(null)}
                                    className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                                  >
                                    Cancelar
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleSaveStepDetails(step)}
                                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Check className="w-3 h-3" />
                                    Salvar
                                  </button>
                                </div>
                              </div>
                            )}

                            {/* Step Quick Actions */}
                            {!isEditing && (
                              <div className="flex flex-wrap items-center gap-2 pt-1.5 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingNoteId(step.id);
                                    setNoteDraft(step.note || '');
                                    setDueDraft(
                                      step.due_date
                                        ? step.due_date.slice(0, 10)
                                        : '',
                                    );
                                  }}
                                  className="font-semibold text-slate-600 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer"
                                >
                                  Prazo / nota
                                </button>

                                {step.status === 'PENDING' && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      handleToggleStatus(step, 'SKIPPED')
                                    }
                                    className="font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                                  >
                                    Dispensar
                                  </button>
                                )}

                                {confirmDeleteId === step.id ? (
                                  <span className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400 font-semibold">
                                    Remover?
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => handleDeleteStep(step.id)}
                                      className="underline cursor-pointer"
                                    >
                                      Sim
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(null)}
                                      className="text-slate-500 underline cursor-pointer"
                                    >
                                      Não
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(step.id)}
                                    aria-label={`Remover etapa ${step.title}`}
                                    className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 inline-flex items-center gap-0.5 cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    Remover
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
