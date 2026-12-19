import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ClipboardList,
  EyeOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { getDefaultDepartmentFilter, isScopedEmployee } from '../lib/domain';
import {
  computeSlaHealth,
  filterRequestTypes,
  formatAvgResolutionHours,
  normalizeServiceCode,
  SLA_HEALTH_LABELS,
  summarizeRequestCatalog,
  validateRequestTypeInput,
  type CatalogFormFilter,
  type CatalogSlaFilter,
  type CatalogSortKey,
  type CatalogStatusFilter,
} from '../lib/requestCatalog';
import {
  PRIORITY_LABELS,
  type Department,
  type NativeForm,
  type RequestPriority,
  type RequestType,
  type RequestTypeField,
  type UserProfile,
} from '../types/crm';
import { DynamicFieldsBuilder } from './DynamicFieldsBuilder';
import { RequestTypeDetailPanel } from './RequestTypeDetailPanel';

interface RequestTypesHubViewProps {
  currentUser: UserProfile;
  departmentFilter?: string;
  onChangeDepartmentFilter?: (deptId: string) => void;
  onOpenForms?: () => void;
  onOpenRequest?: (requestId: string) => void;
  onToast?: (msg: string) => void;
}

export const RequestTypesHubView: React.FC<RequestTypesHubViewProps> = ({
  currentUser,
  departmentFilter,
  onChangeDepartmentFilter,
  onOpenForms,
  onOpenRequest,
  onToast,
}) => {
  const [types, setTypes] = useState<RequestType[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [nativeForms, setNativeForms] = useState<NativeForm[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panelRefreshToken, setPanelRefreshToken] = useState(0);

  // Filters
  const [search, setSearch] = useState('');
  const [localDeptFilter, setLocalDeptFilter] = useState<string>(
    () => departmentFilter ?? getDefaultDepartmentFilter(currentUser),
  );
  const [statusFilter, setStatusFilter] = useState<CatalogStatusFilter>('ALL');
  const [slaFilter, setSlaFilter] = useState<CatalogSlaFilter>('ALL');
  const [formFilter, setFormFilter] = useState<CatalogFormFilter>('ALL');
  const [sortKey, setSortKey] = useState<CatalogSortKey>('priority');

  // Create / Edit Modal
  const [showModal, setShowModal] = useState(false);
  const [modalTab, setModalTab] = useState<'config' | 'fields'>('config');
  const [editing, setEditing] = useState<RequestType | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [slaDays, setSlaDays] = useState('3');
  const [defaultPriority, setDefaultPriority] = useState<RequestPriority>('NORMAL');
  const [clientVisible, setClientVisible] = useState(true);
  const [active, setActive] = useState(true);
  const [nativeFormId, setNativeFormId] = useState('');
  const [fields, setFields] = useState<RequestTypeField[]>([]);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Delete / Archive Modal
  const [deleteTarget, setDeleteTarget] = useState<RequestType | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const isAdmin = currentUser.role === 'admin';
  const scopedViewer = isScopedEmployee(currentUser);

  useEffect(() => {
    if (departmentFilter !== undefined) {
      setLocalDeptFilter(departmentFilter);
    } else {
      setLocalDeptFilter(getDefaultDepartmentFilter(currentUser));
    }
  }, [departmentFilter, currentUser.user_id, currentUser.department_id, currentUser.role]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [rtList, deptList, formList] = await Promise.all([
        api.listRequestTypes(),
        api.listDepartments(),
        api.listNativeForms(),
      ]);
      setTypes(rtList);
      setDepartments(deptList);
      setNativeForms(formList);
      if (deptList.length > 0 && !departmentId) setDepartmentId(deptList[0].id);
      setSelectedId((prev) => {
        if (prev && rtList.some((rt) => rt.id === prev)) return prev;
        const prioritized = filterRequestTypes(rtList, {
          departmentId: localDeptFilter,
          sortKey: 'priority',
        });
        return prioritized[0]?.id || rtList[0]?.id || null;
      });
      setPanelRefreshToken((n) => n + 1);
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof ApiError ? err.detail : 'Não foi possível carregar o catálogo de serviços.',
      });
    } finally {
      setLoading(false);
    }
  }, [currentUser.user_id, currentUser.view_all_scope]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleDeptChange = (nextDept: string) => {
    setLocalDeptFilter(nextDept);
    onChangeDepartmentFilter?.(nextDept);
  };

  const deptScopedTypes = useMemo(
    () =>
      localDeptFilter === 'ALL'
        ? types
        : types.filter((rt) => rt.department_id === localDeptFilter),
    [types, localDeptFilter],
  );

  const summary = useMemo(() => summarizeRequestCatalog(deptScopedTypes), [deptScopedTypes]);

  const visibleTypes = useMemo(
    () =>
      filterRequestTypes(types, {
        search,
        departmentId: localDeptFilter,
        statusFilter,
        slaFilter,
        formFilter,
        sortKey,
      }),
    [types, search, localDeptFilter, statusFilter, slaFilter, formFilter, sortKey],
  );

  useEffect(() => {
    if (visibleTypes.length === 0) return;
    if (!selectedId || !visibleTypes.some((rt) => rt.id === selectedId)) {
      setSelectedId(visibleTypes[0].id);
    }
  }, [visibleTypes, selectedId]);

  const selectedType = useMemo(
    () =>
      visibleTypes.find((rt) => rt.id === selectedId) ||
      types.find((rt) => rt.id === selectedId) ||
      null,
    [visibleTypes, types, selectedId],
  );

  const hasActiveFilters =
    search.trim() !== '' ||
    statusFilter !== 'ALL' ||
    slaFilter !== 'ALL' ||
    formFilter !== 'ALL' ||
    (!scopedViewer && localDeptFilter !== 'ALL');

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('ALL');
    setSlaFilter('ALL');
    setFormFilter('ALL');
    setSortKey('priority');
    if (!scopedViewer) handleDeptChange('ALL');
  };

  const notify = (type: 'success' | 'error', message: string) => {
    setFeedback({ type, message });
    onToast?.(message);
  };

  const openCreate = () => {
    setEditing(null);
    setModalTab('config');
    setCode('');
    setName('');
    setDescription('');
    setInstructions('');
    setDepartmentId(
      localDeptFilter !== 'ALL' ? localDeptFilter : departments[0]?.id || '',
    );
    setSlaDays('3');
    setDefaultPriority('NORMAL');
    setClientVisible(true);
    setActive(true);
    setNativeFormId('');
    setFields([
      {
        key: 'competencia',
        label: 'Competência (MM/AAAA)',
        field_type: 'text',
        options: [],
        required: true,
        position: 1,
        validation: { placeholder: 'Ex.: 12/2026' },
      },
    ]);
    setModalError(null);
    setShowModal(true);
  };

  const openEdit = (rt: RequestType, initialTab: 'config' | 'fields' = 'config') => {
    setEditing(rt);
    setModalTab(initialTab);
    setCode(rt.code || '');
    setName(rt.name);
    setDescription(rt.description || '');
    setInstructions(rt.instructions || '');
    setDepartmentId(rt.department_id);
    setSlaDays(String(rt.sla_days));
    setDefaultPriority(rt.default_priority || 'NORMAL');
    setClientVisible(rt.client_visible !== false);
    setActive(rt.active);
    setNativeFormId(rt.native_form_id || '');
    setFields(
      (rt.fields || []).map((f, idx) => ({
        ...f,
        options: [...(f.options || [])],
        validation: { ...(f.validation || {}) },
        position: idx + 1,
      })),
    );
    setModalError(null);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    const check = validateRequestTypeInput({
      code: code.trim(),
      name: name.trim(),
      description: description.trim(),
      instructions: instructions.trim(),
      department_id: departmentId,
      sla_days: Number(slaDays),
      default_priority: defaultPriority,
      client_visible: clientVisible,
      fields,
    });

    if (!check.valid) {
      setModalError(check.error || 'Revise os campos do serviço.');
      if (check.error?.includes('campo') || check.error?.includes('chave') || check.error?.includes('opção')) {
        setModalTab('fields');
      } else {
        setModalTab('config');
      }
      return;
    }

    setSaving(true);
    try {
      const payload = {
        code: check.normalizedCode,
        name: name.trim(),
        description: description.trim(),
        instructions: instructions.trim(),
        department_id: departmentId,
        sla_days: Number(slaDays),
        default_priority: defaultPriority,
        client_visible: clientVisible,
        active,
        native_form_id: nativeFormId || null,
        fields: check.normalizedFields,
      };

      if (editing) {
        const updated = await api.updateRequestType(editing.id, payload);
        setSelectedId(updated.id);
        notify('success', `Serviço "${updated.name}" atualizado.`);
      } else {
        const created = await api.createRequestType(payload);
        setSelectedId(created.id);
        notify('success', `Serviço "${created.name}" criado no catálogo.`);
      }
      setShowModal(false);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.detail : 'Erro ao salvar tipo de serviço.');
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = async (rt: RequestType) => {
    try {
      const cloned = await api.duplicateRequestType(rt.id);
      await loadAll();
      setSelectedId(cloned.id);
      notify('success', `Cópia "${cloned.name}" criada como rascunho inativo.`);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.detail : 'Não foi possível duplicar o serviço.');
    }
  };

  const handleToggleActive = async (rt: RequestType) => {
    try {
      await api.updateRequestType(rt.id, { active: !rt.active });
      await loadAll();
      notify('success', `Serviço "${rt.name}" ${!rt.active ? 'ativado' : 'inativado'}.`);
    } catch (err) {
      notify('error', err instanceof ApiError ? err.detail : 'Erro ao alterar status do serviço.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const hadHistory = (deleteTarget.total_requests || 0) > 0;
      await api.deleteRequestType(deleteTarget.id);
      setDeleteTarget(null);
      await loadAll();
      notify(
        'success',
        hadHistory
          ? `Serviço "${deleteTarget.name}" arquivado para preservar o histórico.`
          : `Serviço "${deleteTarget.name}" excluído.`,
      );
    } catch (err) {
      notify('error', err instanceof ApiError ? err.detail : 'Erro ao excluir tipo de serviço.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="request-types-hub-view">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Catálogo de Tipos de Serviço
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Configure metas de SLA, campos dinâmicos, formulários de coleta e acompanhe o cumprimento real.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadAll()}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={openCreate}
              data-testid="new-request-type-btn"
              className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Novo Tipo de Serviço
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`px-3.5 py-2.5 rounded-lg text-xs border flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div
        className="grid grid-cols-2 lg:grid-cols-4 gap-3"
        data-testid="request-types-kpi-strip"
      >
        <button
          type="button"
          onClick={() => {
            setStatusFilter(statusFilter === 'ACTIVE' ? 'ALL' : 'ACTIVE');
            setSlaFilter('ALL');
            setFormFilter('ALL');
          }}
          className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
            statusFilter === 'ACTIVE'
              ? 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-500/60'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Serviços ativos</div>
          <div className="mt-1 text-2xl font-bold font-mono text-slate-900 dark:text-white">
            {summary.active_count}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {summary.inactive_count} inativo(s) · {summary.internal_only_count} interno(s)
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setSlaFilter(slaFilter === 'ALERT' ? 'ALL' : 'ALERT');
            setStatusFilter('ALL');
          }}
          className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
            slaFilter === 'ALERT'
              ? 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-500/60'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Alertas de SLA</div>
          <div
            className={`mt-1 text-2xl font-bold font-mono ${
              summary.sla_alert_count > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {summary.sla_alert_count}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {summary.total_late_requests} atrasada(s) · {summary.total_open_requests} aberta(s)
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setFormFilter(formFilter === 'WITH_FORM' ? 'ALL' : 'WITH_FORM');
            setSlaFilter('ALL');
          }}
          className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
            formFilter === 'WITH_FORM'
              ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-500/60'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-500">Com formulário nativo</div>
          <div className="mt-1 text-2xl font-bold font-mono text-slate-900 dark:text-white">
            {summary.with_form_count}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {summary.with_fields_count}/{summary.total_types} com campos dinâmicos
          </div>
        </button>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-medium text-slate-500">Cumprimento médio de SLA</div>
          <div className="mt-1 text-2xl font-bold font-mono text-slate-900 dark:text-white">
            {summary.avg_sla_compliance_pct !== null ? `${summary.avg_sla_compliance_pct}%` : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Meta média de {summary.avg_sla_days || 0} dia(s) útil(eis)
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-950 p-1 border border-slate-200 dark:border-slate-800">
            {(
              [
                ['ALL', 'Todos'],
                ['ACTIVE', 'Ativos'],
                ['INACTIVE', 'Inativos'],
                ['INTERNAL', 'Uso interno'],
              ] as [CatalogStatusFilter, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                  statusFilter === key
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <select
              aria-label="Ordenar catálogo de serviços"
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as CatalogSortKey)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <option value="priority">Ordenar: Prioridade</option>
              <option value="volume">Ordenar: Maior volume</option>
              <option value="sla_compliance">Ordenar: Menor SLA %</option>
              <option value="sla_days">Ordenar: Prazo (dias)</option>
              <option value="name">Ordenar: Nome A–Z</option>
            </select>
            <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap">
              {visibleTypes.length} exibido(s)
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                Limpar filtros
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
          <div className="relative lg:col-span-5">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar código, nome, descrição ou campo..."
              aria-label="Buscar tipo de serviço"
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
          </div>

          <select
            aria-label="Filtrar catálogo por departamento"
            value={localDeptFilter}
            onChange={(e) => handleDeptChange(e.target.value)}
            disabled={scopedViewer}
            className="lg:col-span-3 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200 disabled:opacity-60 cursor-pointer"
          >
            {!scopedViewer && <option value="ALL">Todos departamentos</option>}
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por saúde de SLA"
            value={slaFilter}
            onChange={(e) => setSlaFilter(e.target.value as CatalogSlaFilter)}
            className="lg:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200 cursor-pointer"
          >
            <option value="ALL">Qualquer SLA</option>
            <option value="ALERT">Com alerta</option>
            <option value="CRITICAL">Crítico</option>
            <option value="ATTENTION">Em atenção</option>
            <option value="HEALTHY">Saudável</option>
            <option value="NO_DATA">Sem histórico</option>
          </select>

          <select
            aria-label="Filtrar por formulário e campos"
            value={formFilter}
            onChange={(e) => setFormFilter(e.target.value as CatalogFormFilter)}
            className="lg:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200 cursor-pointer"
          >
            <option value="ALL">Qualquer coleta</option>
            <option value="WITH_FORM">Com formulário</option>
            <option value="WITHOUT_FORM">Sem formulário</option>
            <option value="NO_FIELDS">Sem campos</option>
          </select>
        </div>
      </div>

      {/* Master-Detail Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs" data-testid="request-types-table">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 font-semibold text-[11px]">
                <th className="px-4 py-3">Serviço Contábil</th>
                <th className="px-3 py-3">Campos & Coleta</th>
                <th className="px-3 py-3 min-w-[155px]">SLA e Volume</th>
                <th className="px-4 py-3">Depto e Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {visibleTypes.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                    Nenhum tipo de serviço encontrado com os filtros atuais.
                  </td>
                </tr>
              ) : (
                visibleTypes.map((rt) => {
                  const isSelected = selectedType?.id === rt.id;
                  const health = computeSlaHealth(rt);
                  const healthColor =
                    health === 'critical'
                      ? 'text-rose-600 dark:text-rose-400'
                      : health === 'attention'
                        ? 'text-amber-600 dark:text-amber-400'
                        : health === 'healthy'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-400';

                  return (
                    <tr
                      key={rt.id}
                      onClick={() => setSelectedId(rt.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-amber-50/75 dark:bg-amber-950/25'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      } ${!rt.active ? 'opacity-70' : ''}`}
                    >
                      <td className="px-4 py-3 align-top">
                        <div className="flex items-center gap-2">
                          {rt.code && (
                            <span className="font-mono text-[11px] font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                              {rt.code}
                            </span>
                          )}
                          {rt.client_visible === false && (
                            <EyeOff
                              className="w-3 h-3 text-slate-400 shrink-0"
                              aria-label="Uso interno apenas"
                            />
                          )}
                        </div>
                        <button
                          type="button"
                          className="text-left font-bold text-slate-900 dark:text-white leading-snug mt-0.5"
                        >
                          {rt.name}
                        </button>
                        <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">
                          {rt.description || 'Sem descrição'}
                        </div>
                      </td>

                      <td className="px-3 py-3 align-top whitespace-nowrap">
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {rt.fields.length} campo(s)
                        </div>
                        {rt.native_form ? (
                          <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                            <ClipboardList className="w-3 h-3 shrink-0" />
                            <span className="max-w-[140px] truncate">{rt.native_form.title}</span>
                          </div>
                        ) : (
                          <div className="mt-1 text-[11px] text-slate-400">Sem formulário</div>
                        )}
                      </td>

                      <td className="px-3 py-3 align-top whitespace-nowrap">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-slate-900 dark:text-white">
                            {rt.sla_days}d úteis
                          </span>
                          <span className={`text-[11px] font-semibold ${healthColor}`}>
                            {rt.sla_compliance_pct !== null && rt.sla_compliance_pct !== undefined
                              ? `${rt.sla_compliance_pct}%`
                              : SLA_HEALTH_LABELS[health]}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] font-mono text-slate-500">
                          {rt.open_requests || 0} ab. · {rt.total_requests || 0} tot. ·{' '}
                          {formatAvgResolutionHours(rt.avg_resolution_hours)}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {rt.department_name}
                        </div>
                        <div className="mt-0.5 text-[11px] flex items-center gap-1.5">
                          <span
                            className={
                              rt.active
                                ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                : 'text-slate-500'
                            }
                          >
                            {rt.active ? 'Ativo' : 'Inativo'}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-slate-500">
                            {PRIORITY_LABELS[rt.default_priority || 'NORMAL']}
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="lg:col-span-4">
          {selectedType ? (
            <RequestTypeDetailPanel
              requestType={selectedType}
              isAdmin={isAdmin}
              refreshToken={panelRefreshToken}
              onEdit={(rt) => openEdit(rt, 'config')}
              onDuplicate={handleDuplicate}
              onToggleActive={handleToggleActive}
              onDelete={(rt) => setDeleteTarget(rt)}
              onOpenForms={onOpenForms}
              onOpenRequest={onOpenRequest}
            />
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500">
              Selecione um tipo de serviço na lista para inspecionar métricas de SLA, uso de campos e histórico.
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Modal with Dynamic Field Builder */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          data-testid="request-type-modal"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h2 className="font-bold text-base text-slate-900 dark:text-white">
                  {editing ? `Editar Serviço: ${editing.name}` : 'Novo Tipo de Serviço'}
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Defina regras de SLA, visibilidade no portal e os campos dinâmicos exibidos na abertura.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 pt-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-4 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setModalTab('config')}
                className={`pb-2.5 border-b-2 transition-colors cursor-pointer ${
                  modalTab === 'config'
                    ? 'border-amber-600 text-amber-600 dark:text-amber-400'
                    : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Dados & Regras de SLA
              </button>
              <button
                type="button"
                onClick={() => setModalTab('fields')}
                data-testid="modal-tab-fields"
                className={`pb-2.5 border-b-2 transition-colors cursor-pointer ${
                  modalTab === 'fields'
                    ? 'border-amber-600 text-amber-600 dark:text-amber-400'
                    : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Campos Dinâmicos & Prévia ({fields.length})
              </button>
            </div>

            <form onSubmit={handleSave} className="flex flex-col flex-1 overflow-hidden">
              <div className="p-6 overflow-y-auto space-y-4 text-xs">
                {modalError && (
                  <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300">
                    {modalError}
                  </div>
                )}

                {modalTab === 'config' ? (
                  <div className="space-y-3.5">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-3">
                        <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Código
                        </label>
                        <input
                          type="text"
                          value={code}
                          onChange={(e) => setCode(e.target.value.toUpperCase())}
                          onBlur={() => {
                            if (!code.trim() && name.trim()) {
                              setCode(normalizeServiceCode('', name));
                            }
                          }}
                          placeholder="FIS-02"
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
                        />
                      </div>
                      <div className="sm:col-span-9">
                        <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Nome do Serviço *
                        </label>
                        <input
                          type="text"
                          required
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Ex.: Retificação de declaração fiscal"
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Descrição do Catálogo
                      </label>
                      <textarea
                        rows={2}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Resumo do escopo atendido por este serviço."
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Departamento *
                        </label>
                        <select
                          value={departmentId}
                          onChange={(e) => setDepartmentId(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        >
                          {departments.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Meta de SLA (dias úteis) *
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={90}
                          required
                          value={slaDays}
                          onChange={(e) => setSlaDays(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
                        />
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                          Prioridade Padrão
                        </label>
                        <select
                          value={defaultPriority}
                          onChange={(e) => setDefaultPriority(e.target.value as RequestPriority)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        >
                          <option value="LOW">Baixa</option>
                          <option value="NORMAL">Normal</option>
                          <option value="HIGH">Alta</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-semibold text-slate-700 dark:text-slate-300">
                          Formulário de Coleta Vinculado (Opcional)
                        </label>
                        {onOpenForms && (
                          <button
                            type="button"
                            onClick={() => {
                              setShowModal(false);
                              onOpenForms();
                            }}
                            className="text-amber-600 dark:text-amber-400 font-semibold hover:underline cursor-pointer"
                          >
                            Gerenciar Formulários
                          </button>
                        )}
                      </div>
                      <select
                        value={nativeFormId}
                        onChange={(e) => setNativeFormId(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      >
                        <option value="">Sem formulário vinculado</option>
                        {nativeForms.map((nf) => (
                          <option key={nf.id} value={nf.id}>
                            {nf.title}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Orientações para abertura da solicitação
                      </label>
                      <textarea
                        rows={2}
                        value={instructions}
                        onChange={(e) => setInstructions(e.target.value)}
                        placeholder="Ex.: Informe a competência desejada e anexe os extratos assinados."
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      />
                    </div>

                    <div className="flex flex-wrap gap-6 pt-1">
                      <label className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={clientVisible}
                          onChange={(e) => setClientVisible(e.target.checked)}
                          className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                        />
                        Visível no Portal do Cliente
                      </label>
                      <label className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={active}
                          onChange={(e) => setActive(e.target.checked)}
                          className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                        />
                        Serviço ativo para novas solicitações
                      </label>
                    </div>
                  </div>
                ) : (
                  <DynamicFieldsBuilder
                    fields={fields}
                    onChange={setFields}
                    instructions={instructions}
                  />
                )}
              </div>

              <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 bg-slate-50/60 dark:bg-slate-950/60">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  data-testid="save-request-type-btn"
                  className="px-5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Salvando...' : editing ? 'Salvar Alterações' : 'Criar Serviço'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Archive / Delete Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400">
                {(deleteTarget.total_requests || 0) > 0 ? (
                  <Archive className="w-5 h-5" />
                ) : (
                  <Trash2 className="w-5 h-5" />
                )}
              </div>
              <div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                  {(deleteTarget.total_requests || 0) > 0
                    ? 'Arquivar Tipo de Serviço?'
                    : 'Excluir Tipo de Serviço?'}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                  {(deleteTarget.total_requests || 0) > 0
                    ? `"${deleteTarget.name}" possui ${deleteTarget.total_requests} solicitação(ões) vinculada(s). Ele será marcado como inativo para preservar o histórico e auditoria.`
                    : `"${deleteTarget.name}" ainda não possui solicitações e será removido permanentemente do catálogo.`}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
              >
                {deleting
                  ? 'Processando...'
                  : (deleteTarget.total_requests || 0) > 0
                    ? 'Arquivar Serviço'
                    : 'Excluir Definitivamente'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
