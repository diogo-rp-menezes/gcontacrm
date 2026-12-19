import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Building2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import {
  computeDepartmentHealth,
  DEPARTMENT_COLOR_LABELS,
  DEPARTMENT_COLORS,
  DEPARTMENT_HEALTH_LABELS,
  filterDepartments,
  formatAvgDepartmentResolution,
  normalizeDepartmentCode,
  normalizeDepartmentColor,
  summarizeDepartments,
  validateDepartmentInput,
  type DepartmentHealthFilter,
  type DepartmentSortOption,
  type DepartmentStatusFilter,
} from '../lib/departmentsHub';
import type {
  Department,
  DepartmentColorKey,
  Employee,
  UserProfile,
} from '../types/crm';
import { DepartmentDetailPanel } from './DepartmentDetailPanel';

interface DepartmentsHubViewProps {
  currentUser: UserProfile;
  departmentFilter?: string;
  onChangeDepartmentFilter?: (departmentId: string) => void;
  onOpenRequest?: (requestId: string) => void;
  onOpenTypes?: (departmentId: string) => void;
  onOpenTeam?: (departmentId: string) => void;
  onOpenClients?: () => void;
  onRefresh?: () => Promise<void> | void;
  onToast?: (msg: string) => void;
}

const COLOR_DOT: Record<DepartmentColorKey, string> = {
  amber: 'bg-amber-500',
  sky: 'bg-sky-500',
  emerald: 'bg-emerald-500',
  indigo: 'bg-indigo-500',
  rose: 'bg-rose-500',
  slate: 'bg-slate-500',
};

const COLOR_CODE_TEXT: Record<DepartmentColorKey, string> = {
  amber: 'text-amber-600 dark:text-amber-400',
  sky: 'text-sky-600 dark:text-sky-400',
  emerald: 'text-emerald-600 dark:text-emerald-400',
  indigo: 'text-indigo-600 dark:text-indigo-400',
  rose: 'text-rose-600 dark:text-rose-400',
  slate: 'text-slate-600 dark:text-slate-400',
};

export const DepartmentsHubView: React.FC<DepartmentsHubViewProps> = ({
  currentUser,
  onChangeDepartmentFilter,
  onOpenRequest,
  onOpenTypes,
  onOpenTeam,
  onOpenClients,
  onRefresh,
  onToast,
}) => {
  const isAdmin = currentUser.role === 'admin';

  const [departments, setDepartments] = useState<Department[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);

  // Filters
  const [statusFilter, setStatusFilter] = useState<DepartmentStatusFilter>('ALL');
  const [healthFilter, setHealthFilter] = useState<DepartmentHealthFilter>('ALL');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<DepartmentSortOption>('priority');

  // Create/Edit modal
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Department | null>(null);
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formColor, setFormColor] = useState<DepartmentColorKey>('amber');
  const [formSlaTarget, setFormSlaTarget] = useState(90);
  const [formManagerId, setFormManagerId] = useState('');
  const [formActive, setFormActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Delete / Archive confirm modal
  const [deleteTarget, setDeleteTarget] = useState<Department | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [dList, eList] = await Promise.all([
        api.listDepartments(),
        api.listEmployees().catch(() => [] as Employee[]),
      ]);
      setDepartments(dList);
      setEmployees(eList.filter((e) => e.active));
      setRefreshToken((t) => t + 1);
    } catch (err) {
      onToast?.(err instanceof ApiError ? err.detail : 'Erro ao carregar departamentos.');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, currentUser.user_id, currentUser.view_all_scope]);

  const summary = useMemo(() => summarizeDepartments(departments), [departments]);

  const filtered = useMemo(
    () =>
      filterDepartments(departments, {
        status: statusFilter,
        health: healthFilter,
        search,
        sort: sortBy,
      }),
    [departments, statusFilter, healthFilter, search, sortBy],
  );

  useEffect(() => {
    if (filtered.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !filtered.some((d) => d.id === selectedId)) {
      setSelectedId(filtered[0].id);
    }
  }, [filtered, selectedId]);

  const selectedDept = useMemo(
    () => filtered.find((d) => d.id === selectedId) || null,
    [filtered, selectedId],
  );

  const openCreateModal = () => {
    setEditing(null);
    setFormCode('');
    setFormName('');
    setFormDescription('');
    setFormColor('amber');
    setFormSlaTarget(90);
    setFormManagerId('');
    setFormActive(true);
    setFormError(null);
    setShowModal(true);
  };

  const openEditModal = (dept: Department) => {
    setEditing(dept);
    setFormCode(dept.code || '');
    setFormName(dept.name);
    setFormDescription(dept.description || '');
    setFormColor(normalizeDepartmentColor(dept.color));
    setFormSlaTarget(dept.sla_target_pct ?? 90);
    setFormManagerId(dept.manager_id || '');
    setFormActive(dept.active);
    setFormError(null);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validateDepartmentInput({
      name: formName,
      code: formCode,
      description: formDescription,
      sla_target_pct: formSlaTarget,
      color: formColor,
    });
    if (validationErr) {
      setFormError(validationErr);
      return;
    }
    setFormError(null);
    setSaving(true);
    try {
      const payload = {
        code: formCode.trim() ? normalizeDepartmentCode(formCode) : '',
        name: formName.trim(),
        description: formDescription.trim(),
        color: formColor,
        sla_target_pct: Math.round(Number(formSlaTarget)),
        manager_id: formManagerId || null,
      };
      if (editing) {
        const updated = await api.updateDepartment(editing.id, {
          ...payload,
          active: formActive,
        });
        setSelectedId(updated.id);
        onToast?.(`Departamento "${updated.name}" atualizado.`);
      } else {
        const created = await api.createDepartment(payload);
        setSelectedId(created.id);
        onToast?.(`Departamento "${created.name}" criado.`);
      }
      setShowModal(false);
      await loadAll();
      await onRefresh?.();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.detail : 'Erro ao salvar departamento.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (dept: Department) => {
    try {
      const updated = await api.updateDepartment(dept.id, { active: !dept.active });
      onToast?.(
        updated.active
          ? `Departamento "${updated.name}" reativado.`
          : `Departamento "${updated.name}" inativado.`,
      );
      await loadAll();
      await onRefresh?.();
    } catch (err) {
      onToast?.(err instanceof ApiError ? err.detail : 'Não foi possível alterar o status.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await api.deleteDepartment(deleteTarget.id);
      if (res && res.archived) {
        onToast?.(`Departamento "${deleteTarget.name}" arquivado preservando o histórico.`);
      } else {
        onToast?.(`Departamento "${deleteTarget.name}" excluído.`);
      }
      setDeleteTarget(null);
      await loadAll();
      await onRefresh?.();
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.detail : 'Erro ao remover departamento.');
    } finally {
      setDeleting(false);
    }
  };

  const availableManagers = editing
    ? employees.filter((emp) => emp.department_id === editing.id)
    : employees;

  return (
    <div data-testid="departments-hub-view" className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Departamentos Contábeis
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Visão consolidada de metas de SLA, carga operacional, serviços e equipe alocada por área.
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
              onClick={openCreateModal}
              className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Novo Departamento
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div data-testid="departments-kpi-strip" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setStatusFilter('ACTIVE');
            setHealthFilter('ALL');
          }}
          className="text-left p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-amber-500/50 transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Departamentos ativos
          </div>
          <div className="text-2xl font-bold font-mono text-slate-900 dark:text-white mt-1">
            {summary.active_count}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {summary.inactive_count} inativo(s) · {summary.without_manager_count} sem gerente
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('ACTIVE');
            setHealthFilter('ALERT');
          }}
          className="text-left p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-rose-500/50 transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Alertas de SLA
          </div>
          <div
            className={`text-2xl font-bold font-mono mt-1 ${
              summary.sla_alert_count > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {summary.sla_alert_count}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {summary.total_late_requests} atrasada(s) · SLA médio{' '}
            {summary.avg_sla_compliance_pct !== null ? `${summary.avg_sla_compliance_pct}%` : '—'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('ALL');
            setHealthFilter('ALL');
            setSortBy('workload');
          }}
          className="text-left p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-sky-500/50 transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Carga aberta
          </div>
          <div className="text-2xl font-bold font-mono text-slate-900 dark:text-white mt-1">
            {summary.total_open_requests + summary.total_open_fiscal_tasks}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {summary.total_open_requests} solicitação(ões) · {summary.total_open_fiscal_tasks} tarefa(s)
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('ACTIVE');
            setHealthFilter('ALL');
            setSortBy('team_desc');
          }}
          className="text-left p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500/50 transition-colors cursor-pointer"
        >
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Equipe alocada
          </div>
          <div className="text-2xl font-bold font-mono text-slate-900 dark:text-white mt-1">
            {summary.total_employees}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {summary.total_absent_employees} ausente(s) · {summary.total_services} serviço(s)
          </div>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 bg-slate-50 dark:bg-slate-950 text-xs">
            {(
              [
                ['ALL', 'Todos'],
                ['ACTIVE', 'Ativos'],
                ['INACTIVE', 'Inativos'],
                ['NO_MANAGER', 'Sem gerente'],
              ] as [DepartmentStatusFilter, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setStatusFilter(value)}
                className={`px-3 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  statusFilter === value
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <select
              aria-label="Ordenar departamentos"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as DepartmentSortOption)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <option value="priority">Ordenar: Prioridade</option>
              <option value="workload">Ordenar: Maior carga</option>
              <option value="sla_asc">Ordenar: Menor SLA %</option>
              <option value="team_desc">Ordenar: Maior equipe</option>
              <option value="name_asc">Ordenar: Nome A–Z</option>
            </select>
            <span className="text-[11px] font-mono text-slate-500">
              {filtered.length} exibido(s)
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="md:col-span-8 relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="Buscar departamento"
              placeholder="Buscar sigla, nome, descrição ou gerente..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white placeholder:text-slate-400"
            />
          </div>
          <div className="md:col-span-4">
            <select
              aria-label="Filtrar por saúde de SLA"
              value={healthFilter}
              onChange={(e) => setHealthFilter(e.target.value as DepartmentHealthFilter)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white cursor-pointer"
            >
              <option value="ALL">Qualquer SLA</option>
              <option value="ALERT">Com alerta (crítico/atenção)</option>
              <option value="critical">SLA crítico</option>
              <option value="attention">SLA em atenção</option>
              <option value="healthy">SLA saudável</option>
              <option value="no_data">Sem histórico</option>
            </select>
          </div>
        </div>
      </div>

      {/* Master-Detail Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table data-testid="departments-table" className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Departamento</th>
                  <th className="py-3 px-3">Equipe & Gerência</th>
                  <th className="py-3 px-3">SLA & Carga</th>
                  <th className="py-3 px-4 text-right">Status & Escopo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                {loading && departments.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-slate-400">
                      Carregando departamentos...
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-slate-500">
                      Nenhum departamento encontrado para os filtros aplicados.
                    </td>
                  </tr>
                ) : (
                  filtered.map((dept) => {
                    const isSelected = dept.id === selectedId;
                    const colorKey = normalizeDepartmentColor(dept.color);
                    const health = computeDepartmentHealth(dept);
                    const slaColor =
                      health === 'critical'
                        ? 'text-rose-600 dark:text-rose-400'
                        : health === 'attention'
                          ? 'text-amber-600 dark:text-amber-400'
                          : health === 'healthy'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400';

                    return (
                      <tr
                        key={dept.id}
                        onClick={() => setSelectedId(dept.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-amber-500/8 dark:bg-amber-500/10'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="py-3.5 px-4 max-w-[260px]">
                          <div className="flex items-center gap-2">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${COLOR_DOT[colorKey]}`} />
                            {dept.code && (
                              <span className={`font-mono text-[11px] font-bold ${COLOR_CODE_TEXT[colorKey]}`}>
                                {dept.code}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedId(dept.id);
                            }}
                            className="font-bold text-slate-900 dark:text-white text-left hover:text-amber-600 dark:hover:text-amber-400 mt-0.5 cursor-pointer"
                          >
                            {dept.name}
                          </button>
                          {dept.description && (
                            <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                              {dept.description}
                            </p>
                          )}
                        </td>

                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                            <Users className="w-3.5 h-3.5 text-slate-400" />
                            {dept.employee_count ?? 0} colab.
                            {(dept.absent_employees_count ?? 0) > 0 && (
                              <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                                ({dept.absent_employees_count} aus.)
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {dept.manager_name || 'Sem gerente'}
                          </div>
                        </td>

                        <td className="py-3.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-2 font-mono">
                            <span className={`font-bold ${slaColor}`}>
                              {dept.sla_compliance_pct !== null && dept.sla_compliance_pct !== undefined
                                ? `${dept.sla_compliance_pct}%`
                                : 'Sem histórico'}
                            </span>
                            <span className="text-[10px] text-slate-400">
                              meta {dept.sla_target_pct ?? 90}%
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                            {dept.open_requests ?? 0} sol. · {dept.open_fiscal_tasks ?? 0} tar. ·{' '}
                            {formatAvgDepartmentResolution(dept.avg_resolution_hours)}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="font-semibold text-slate-700 dark:text-slate-300">
                            {dept.active_request_types_count ?? dept.request_types_count ?? 0} serviço(s)
                          </div>
                          <div className="text-[11px] mt-0.5 flex items-center justify-end gap-1.5">
                            <span
                              className={
                                dept.active
                                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                  : 'text-slate-400 font-semibold'
                              }
                            >
                              {dept.active ? 'Ativo' : 'Inativo'}
                            </span>
                            <span className="text-slate-400">·</span>
                            <span className="text-slate-500">
                              {dept.portfolio_clients_count ?? 0} cli.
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
        </div>

        <div className="lg:col-span-4">
          {selectedDept ? (
            <DepartmentDetailPanel
              department={selectedDept}
              isAdmin={isAdmin}
              refreshToken={refreshToken}
              onEdit={openEditModal}
              onToggleActive={handleToggleActive}
              onDelete={(d) => {
                setDeleteTarget(d);
                setDeleteError(null);
              }}
              onOpenRequest={onOpenRequest}
              onOpenTypes={(depId) => {
                onChangeDepartmentFilter?.(depId);
                onOpenTypes?.(depId);
              }}
              onOpenTeam={(depId) => {
                onChangeDepartmentFilter?.(depId);
                onOpenTeam?.(depId);
              }}
              onOpenClients={onOpenClients}
            />
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500 space-y-2">
              <Building2 className="w-7 h-7 mx-auto text-slate-300 dark:text-slate-700" />
              <div>Selecione um departamento para inspecionar SLA, equipe e serviços vinculados.</div>
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {editing ? `Editar Departamento: ${editing.name}` : 'Novo Departamento Contábil'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Defina sigla, meta de SLA, cor de identificação e responsável da área.
                </p>
              </div>
              <button
                type="button"
                aria-label="Fechar modal"
                onClick={() => setShowModal(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4 text-xs">
              {formError && (
                <div className="p-3 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Sigla
                  </label>
                  <input
                    type="text"
                    maxLength={12}
                    placeholder="Ex.: SOC"
                    value={formCode}
                    onChange={(e) => setFormCode(normalizeDepartmentCode(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Nome do Departamento *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    placeholder="Ex.: Societário e Legalização"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Descrição e Escopo
                </label>
                <textarea
                  rows={2}
                  maxLength={260}
                  placeholder="Resumo das entregas e rotinas conduzidas por este departamento."
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Meta de SLA (%) *
                  </label>
                  <input
                    type="number"
                    min={50}
                    max={100}
                    required
                    value={formSlaTarget}
                    onChange={(e) => setFormSlaTarget(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Cor de identificação
                  </label>
                  <select
                    value={formColor}
                    onChange={(e) => setFormColor(e.target.value as DepartmentColorKey)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white cursor-pointer"
                  >
                    {DEPARTMENT_COLORS.map((key) => (
                      <option key={key} value={key}>
                        {DEPARTMENT_COLOR_LABELS[key]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Gerente Responsável
                </label>
                <select
                  value={formManagerId}
                  onChange={(e) => setFormManagerId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white cursor-pointer"
                >
                  <option value="">Sem gerente definido</option>
                  {availableManagers.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name} ({emp.department_name})
                    </option>
                  ))}
                </select>
                {editing && availableManagers.length === 0 && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Transfira um colaborador ativo para este departamento para defini-lo como gerente.
                  </p>
                )}
              </div>

              {editing && (
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={formActive}
                    onChange={(e) => setFormActive(e.target.checked)}
                    className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                  />
                  <span>Departamento ativo para novas demandas</span>
                </label>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-semibold cursor-pointer"
                >
                  {saving ? 'Salvando...' : editing ? 'Salvar Alterações' : 'Criar Departamento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete / Archive Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400 shrink-0">
                {(deleteTarget.request_types_count ?? 0) > 0 ||
                (deleteTarget.open_requests ?? 0) > 0 ||
                (deleteTarget.completed_requests ?? 0) > 0 ? (
                  <Archive className="w-5 h-5" />
                ) : (
                  <Trash2 className="w-5 h-5" />
                )}
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Remover "{deleteTarget.name}"?
                </h3>
                <p className="text-slate-500 mt-1 leading-relaxed">
                  Departamentos com histórico de serviços, solicitações ou clientes serão arquivados
                  (inativados) para preservar a rastreabilidade. Departamentos com colaboradores
                  ativos exigem transferência prévia da equipe.
                </p>
              </div>
            </div>

            {deleteError && (
              <div className="p-3 rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400">
                {deleteError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-semibold cursor-pointer"
              >
                {deleting ? 'Processando...' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
