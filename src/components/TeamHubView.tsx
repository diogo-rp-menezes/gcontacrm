import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Filter,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { getDefaultDepartmentFilter, isScopedEmployee } from '../lib/domain';
import { maskBrazilianPhone, maskCrcNumber } from '../lib/inputMasks';
import {
  BRAZILIAN_UFS,
  computeCrcAlert,
  computeWorkloadMetrics,
  CRC_STATUS_LABELS,
  filterTeamMembers,
  formatCrcDisplay,
  formatIsoDateShortBr,
  isUnrestrictedByRole,
  summarizeTeamHub,
  validateEmployeeInput,
  WORKLOAD_LEVEL_LABELS,
  type TeamAvailabilityFilter,
  type TeamCrcFilter,
  type TeamScopeFilter,
  type TeamSortKey,
  type TeamWorkloadFilter,
} from '../lib/teamHub';
import type { CrcStatus, Department, Employee, UserProfile } from '../types/crm';
import { TeamMemberDetailPanel } from './TeamMemberDetailPanel';

interface TeamHubViewProps {
  currentUser: UserProfile;
  departmentFilter?: string;
  onChangeDepartmentFilter?: (deptId: string) => void;
  onRefresh?: () => Promise<void> | void;
  onToast?: (msg: string) => void;
}

export const TeamHubView: React.FC<TeamHubViewProps> = ({
  currentUser,
  departmentFilter,
  onChangeDepartmentFilter,
  onRefresh,
  onToast,
}) => {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panelRefreshToken, setPanelRefreshToken] = useState(0);

  // Filters
  const [search, setSearch] = useState('');
  const [localDeptFilter, setLocalDeptFilter] = useState<string>(
    () => departmentFilter ?? getDefaultDepartmentFilter(currentUser),
  );
  const [availabilityFilter, setAvailabilityFilter] = useState<TeamAvailabilityFilter>('ALL');
  const [workloadFilter, setWorkloadFilter] = useState<TeamWorkloadFilter>('ALL');
  const [crcFilter, setCrcFilter] = useState<TeamCrcFilter>('ALL');
  const [scopeFilter, setScopeFilter] = useState<TeamScopeFilter>('ALL');
  const [sortKey, setSortKey] = useState<TeamSortKey>('priority');

  // Create/Edit Modal
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState('employee');
  const [departmentId, setDepartmentId] = useState('');
  const [position, setPosition] = useState('Analista Contábil');
  const [maxConcurrent, setMaxConcurrent] = useState('8');
  const [crcNumber, setCrcNumber] = useState('');
  const [crcUf, setCrcUf] = useState('PR');
  const [crcStatus, setCrcStatus] = useState<CrcStatus>('NOT_REQUIRED');
  const [crcExpiresAt, setCrcExpiresAt] = useState('');
  const [absent, setAbsent] = useState(false);
  const [absenceReason, setAbsenceReason] = useState('');
  const [absenceUntil, setAbsenceUntil] = useState('');
  const [active, setActive] = useState(true);
  const [viewAllScope, setViewAllScope] = useState(false);
  const [defaultStartView, setDefaultStartView] = useState<'auto' | 'dash' | 'cal' | 'reqs' | 'docs' | 'clients'>('auto');
  const [defaultFiscalView, setDefaultFiscalView] = useState<'auto' | 'calendar' | 'matrix' | 'list'>('auto');
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Inline / Action feedback
  const [togglingScopeId, setTogglingScopeId] = useState<string | null>(null);
  const [togglingAbsenceId, setTogglingAbsenceId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [resetPasswordModal, setResetPasswordModal] = useState<{
    name: string;
    email: string;
    temporaryPassword: string;
  } | null>(null);
  const [copiedPwd, setCopiedPwd] = useState(false);

  const canManage = currentUser.role === 'admin' || Boolean(currentUser.is_manager);
  const scopedViewer = isScopedEmployee(currentUser);
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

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
      const [eList, dList] = await Promise.all([api.listEmployees(), api.listDepartments()]);
      setEmployees(eList);
      setDepartments(dList);
      if (dList.length > 0 && !departmentId) setDepartmentId(dList[0].id);
      setSelectedId((prev) => {
        if (prev && eList.some((e) => e.id === prev)) return prev;
        return eList[0]?.id ?? null;
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof ApiError ? err.detail : 'Não foi possível carregar a equipe.',
      });
    } finally {
      setLoading(false);
    }
  }, [departmentId]);

  useEffect(() => {
    void loadAll();
  }, [currentUser.user_id, currentUser.view_all_scope]);

  const handleDeptChange = (nextDept: string) => {
    setLocalDeptFilter(nextDept);
    onChangeDepartmentFilter?.(nextDept);
  };

  // Summary KPIs respect scoped viewer or selected department
  const kpiPool = useMemo(() => {
    if (scopedViewer) return employees;
    if (localDeptFilter !== 'ALL') {
      return employees.filter((e) => e.department_id === localDeptFilter);
    }
    return employees;
  }, [employees, scopedViewer, localDeptFilter]);

  const summary = useMemo(() => summarizeTeamHub(kpiPool, todayIso), [kpiPool, todayIso]);

  const visibleEmployees = useMemo(
    () =>
      filterTeamMembers(
        employees,
        {
          search,
          department_id: scopedViewer ? 'ALL' : localDeptFilter,
          availability: availabilityFilter,
          workload_level: workloadFilter,
          crc_filter: crcFilter,
          scope: scopeFilter,
          sort: sortKey,
        },
        todayIso,
      ),
    [
      employees,
      search,
      scopedViewer,
      localDeptFilter,
      availabilityFilter,
      workloadFilter,
      crcFilter,
      scopeFilter,
      sortKey,
      todayIso,
    ],
  );

  const selectedEmployee = useMemo(
    () =>
      visibleEmployees.find((e) => e.id === selectedId) ||
      employees.find((e) => e.id === selectedId) ||
      visibleEmployees[0] ||
      null,
    [visibleEmployees, employees, selectedId],
  );

  const hasActiveFilters =
    Boolean(search.trim()) ||
    availabilityFilter !== 'ALL' ||
    workloadFilter !== 'ALL' ||
    crcFilter !== 'ALL' ||
    scopeFilter !== 'ALL' ||
    sortKey !== 'priority' ||
    (!scopedViewer && localDeptFilter !== 'ALL');

  const clearFilters = () => {
    setSearch('');
    setAvailabilityFilter('ALL');
    setWorkloadFilter('ALL');
    setCrcFilter('ALL');
    setScopeFilter('ALL');
    setSortKey('priority');
    if (!scopedViewer) handleDeptChange('ALL');
  };

  const openCreateModal = () => {
    setEditing(null);
    setName('');
    setEmail('');
    setPhone('');
    setRole('employee');
    setDepartmentId(
      localDeptFilter !== 'ALL' ? localDeptFilter : departments[0]?.id || '',
    );
    setPosition('Analista Contábil');
    setMaxConcurrent('8');
    setCrcNumber('');
    setCrcUf('PR');
    setCrcStatus('NOT_REQUIRED');
    setCrcExpiresAt('');
    setAbsent(false);
    setAbsenceReason('');
    setAbsenceUntil('');
    setActive(true);
    setViewAllScope(false);
    setDefaultStartView('auto');
    setDefaultFiscalView('auto');
    setModalError(null);
    setShowModal(true);
  };

  const openEditModal = (emp: Employee) => {
    setEditing(emp);
    setName(emp.name);
    setEmail(emp.email);
    setPhone(maskBrazilianPhone(emp.phone || ''));
    setRole(emp.system_role || emp.role || 'employee');
    setDepartmentId(emp.department_id);
    setPosition(emp.role_title || emp.position || 'Analista Contábil');
    setMaxConcurrent(emp.max_concurrent !== null && emp.max_concurrent !== undefined ? String(emp.max_concurrent) : '');
    setCrcNumber(emp.crc_number || '');
    setCrcUf(emp.crc_uf || 'PR');
    setCrcStatus(emp.crc_status || (emp.crc_number ? 'ACTIVE' : 'NOT_REQUIRED'));
    setCrcExpiresAt(emp.crc_expires_at || '');
    setAbsent(Boolean(emp.absent));
    setAbsenceReason(emp.absence_reason || '');
    setAbsenceUntil(emp.absence_until || '');
    setActive(Boolean(emp.active));
    setViewAllScope(Boolean(emp.view_all_scope));
    setDefaultStartView(emp.default_start_view || 'auto');
    setDefaultFiscalView(emp.default_fiscal_view || 'auto');
    setModalError(null);
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    setFeedback(null);

    const validationError = validateEmployeeInput({
      isEdit: Boolean(editing),
      name,
      email,
      department_id: departmentId,
      max_concurrent: maxConcurrent.trim() === '' ? null : maxConcurrent,
      crc_status: crcStatus,
      crc_uf: crcNumber.trim() ? crcUf : null,
      crc_expires_at: crcExpiresAt || null,
      absence_until: absent && absenceUntil ? absenceUntil : null,
    });
    if (validationError) {
      setModalError(validationError);
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        phone: phone.trim(),
        department_id: departmentId,
        role_title: position.trim() || 'Analista Contábil',
        max_concurrent: maxConcurrent.trim() === '' ? null : Number(maxConcurrent),
        crc_number: crcNumber.trim() || null,
        crc_uf: crcNumber.trim() ? crcUf.trim().toUpperCase() : null,
        crc_status: crcStatus,
        crc_expires_at: crcExpiresAt.trim() || null,
        view_all_scope: viewAllScope,
        default_start_view: defaultStartView,
        default_fiscal_view: defaultFiscalView,
      };

      if (editing) {
        const updated = await api.updateEmployee(editing.id, {
          ...payload,
          absent,
          absence_reason: absent ? absenceReason.trim() || null : null,
          absence_until: absent ? absenceUntil.trim() || null : null,
          active,
        });
        setSelectedId(updated.id);
        setFeedback({ type: 'success', message: `Colaborador "${updated.name}" atualizado.` });
        onToast?.(`Cadastro de "${updated.name}" atualizado.`);
      } else {
        const created = await api.createEmployee({
          ...payload,
          email: email.trim(),
          role,
        });
        setSelectedId(created.id);
        setFeedback({
          type: 'success',
          message: `Colaborador "${created.name}" cadastrado com sucesso.`,
        });
        onToast?.(`Colaborador "${created.name}" cadastrado.`);
      }
      setShowModal(false);
      await loadAll();
      setPanelRefreshToken((t) => t + 1);
      await onRefresh?.();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.detail : 'Erro ao salvar colaborador.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleScope = async (emp: Employee) => {
    const nextValue = !emp.view_all_scope;
    setTogglingScopeId(emp.id);
    setFeedback(null);
    try {
      await api.updateEmployee(emp.id, { view_all_scope: nextValue });
      const msg = nextValue
        ? `Acesso amplo liberado para ${emp.name}.`
        : `Visibilidade de ${emp.name} restrita ao próprio cadastro.`;
      setFeedback({ type: 'success', message: msg });
      onToast?.(msg);
      await loadAll();
      setPanelRefreshToken((t) => t + 1);
      await onRefresh?.();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof ApiError ? err.detail : 'Erro ao alterar visibilidade.',
      });
    } finally {
      setTogglingScopeId(null);
    }
  };

  const handleToggleAbsence = async (emp: Employee) => {
    const nextAbsent = !emp.absent;
    setTogglingAbsenceId(emp.id);
    setFeedback(null);
    try {
      await api.updateEmployee(emp.id, {
        absent: nextAbsent,
        absence_reason: nextAbsent ? 'Ausência temporária' : null,
        absence_until: null,
      });
      const msg = nextAbsent
        ? `${emp.name} marcado como ausente (fora da distribuição automática).`
        : `${emp.name} marcado como disponível novamente.`;
      setFeedback({ type: 'success', message: msg });
      onToast?.(msg);
      await loadAll();
      setPanelRefreshToken((t) => t + 1);
      await onRefresh?.();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof ApiError ? err.detail : 'Erro ao alterar disponibilidade.',
      });
    } finally {
      setTogglingAbsenceId(null);
    }
  };

  const handleResetPassword = async (emp: Employee) => {
    setFeedback(null);
    try {
      const res = await api.resetEmployeePassword(emp.id);
      setCopiedPwd(false);
      setResetPasswordModal({
        name: emp.name,
        email: emp.email,
        temporaryPassword: res.temporary_password,
      });
      setPanelRefreshToken((t) => t + 1);
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof ApiError ? err.detail : 'Erro ao redefinir senha.',
      });
    }
  };

  const handleCopyTempPassword = async () => {
    if (!resetPasswordModal) return;
    try {
      await navigator.clipboard.writeText(resetPasswordModal.temporaryPassword);
      setCopiedPwd(true);
      setTimeout(() => setCopiedPwd(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div data-testid="team-hub-view" className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Equipe, CRC e Carga de Trabalho
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Acompanhe sobrecarga operacional, vencimentos de CRC, permissões e redistribuição de demandas.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              void loadAll();
              setPanelRefreshToken((t) => t + 1);
            }}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>

          {canManage && (
            <button
              type="button"
              onClick={openCreateModal}
              className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Novo Colaborador
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div
        data-testid="team-kpi-strip"
        className="grid grid-cols-2 lg:grid-cols-4 gap-3"
      >
        <button
          type="button"
          onClick={() => {
            setAvailabilityFilter('ALL');
            setWorkloadFilter('ALL');
            setCrcFilter('ALL');
          }}
          className="text-left p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
        >
          <div className="text-xs font-medium text-slate-500">Colaboradores ativos</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {summary.total_active}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary.absent_count} ausente(s) · {summary.unrestricted_count} visão ampla
          </div>
        </button>

        <button
          type="button"
          onClick={() => setWorkloadFilter((prev) => (prev === 'overloaded' ? 'ALL' : 'overloaded'))}
          className={`text-left p-4 rounded-xl bg-white dark:bg-slate-900 border transition-colors cursor-pointer ${
            workloadFilter === 'overloaded'
              ? 'border-rose-500 bg-rose-50/40 dark:bg-rose-950/20'
              : 'border-slate-200 dark:border-slate-800 hover:border-rose-300 dark:hover:border-rose-800'
          }`}
        >
          <div className="text-xs font-medium text-slate-500">Em sobrecarga</div>
          <div
            className={`mt-1 text-2xl font-bold font-mono tabular-nums ${
              summary.overloaded_count > 0
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {summary.overloaded_count}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary.high_load_count} em nível de atenção (≥75%)
          </div>
        </button>

        <button
          type="button"
          onClick={() => setCrcFilter((prev) => (prev === 'alerts' ? 'ALL' : 'alerts'))}
          className={`text-left p-4 rounded-xl bg-white dark:bg-slate-900 border transition-colors cursor-pointer ${
            crcFilter === 'alerts'
              ? 'border-amber-500 bg-amber-50/40 dark:bg-amber-950/20'
              : 'border-slate-200 dark:border-slate-800 hover:border-amber-300 dark:hover:border-amber-800'
          }`}
        >
          <div className="text-xs font-medium text-slate-500">Alertas de CRC</div>
          <div
            className={`mt-1 text-2xl font-bold font-mono tabular-nums ${
              summary.crc_alert_count > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-slate-900 dark:text-white'
            }`}
          >
            {summary.crc_alert_count}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {summary.crc_expired_count} vencido(s) · {summary.crc_expiring_soon_count} a vencer (30d)
          </div>
        </button>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-500">Ocupação média</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {summary.avg_utilization_pct}%
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {summary.total_open_workload} demandas abertas
          </div>
        </div>
      </div>

      {/* Scoped notice */}
      {scopedViewer && (
        <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2.5">
          <Filter className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>
            Exibindo apenas o seu cadastro e registros vinculados a você. Apenas gerentes, administradores ou usuários com{' '}
            <strong>Acesso Amplo</strong> visualizam toda a equipe.
          </span>
        </div>
      )}

      {/* Feedback */}
      {feedback && (
        <div
          className={`p-3 rounded-lg text-xs border flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            aria-label="Fechar aviso"
            onClick={() => setFeedback(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950">
            {(
              [
                ['ALL', 'Todos'],
                ['active', 'Disponíveis'],
                ['absent', 'Ausentes'],
                ['inactive', 'Inativos'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setAvailabilityFilter(val)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  availabilityFilter === val
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <select
              aria-label="Ordenar equipe"
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value as TeamSortKey)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <option value="priority">Ordenar: Prioridade</option>
              <option value="workload_desc">Ordenar: Maior carga</option>
              <option value="crc_expiry">Ordenar: Vencimento CRC</option>
              <option value="name_asc">Ordenar: Nome A–Z</option>
            </select>
            <span className="font-mono tabular-nums whitespace-nowrap">
              {visibleEmployees.length} exibido(s)
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Limpar filtros
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-2.5 text-xs">
          <div className={`relative ${scopedViewer ? 'lg:col-span-6' : 'lg:col-span-4'}`}>
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Buscar colaborador por nome, e-mail, cargo ou CRC"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar nome, e-mail, cargo ou CRC..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          {!scopedViewer && (
            <select
              aria-label="Filtrar por departamento"
              value={localDeptFilter}
              onChange={(e) => handleDeptChange(e.target.value)}
              className="lg:col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="ALL">Todos departamentos</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Filtrar por nível de carga"
            value={workloadFilter}
            onChange={(e) => setWorkloadFilter(e.target.value as TeamWorkloadFilter)}
            className="lg:col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">Qualquer carga</option>
            <option value="overloaded">Sobrecarga</option>
            <option value="high">Atenção (≥75%)</option>
            <option value="balanced">Equilibrado</option>
            <option value="available">Disponível</option>
          </select>

          <select
            aria-label="Filtrar por status do CRC"
            value={crcFilter}
            onChange={(e) => setCrcFilter(e.target.value as TeamCrcFilter)}
            className="lg:col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">Qualquer CRC</option>
            <option value="alerts">Com alerta</option>
            <option value="expired">Vencido</option>
            <option value="expiring_soon">A vencer (30d)</option>
            <option value="pending">Em regularização</option>
            <option value="ok">Regular</option>
            <option value="not_required">Não exigido</option>
          </select>

          <select
            aria-label="Filtrar por escopo de permissão"
            value={scopeFilter}
            onChange={(e) => setScopeFilter(e.target.value as TeamScopeFilter)}
            className="lg:col-span-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="ALL">Qualquer escopo</option>
            <option value="unrestricted">Acesso Total</option>
            <option value="explicit_wide">Acesso Amplo</option>
            <option value="scoped">Restrito</option>
          </select>
        </div>
      </div>

      {/* Master-Detail Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table
            data-testid="team-hub-table"
            className="w-full text-left border-collapse text-xs"
          >
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500 font-semibold">
                <th className="px-4 py-3">Colaborador</th>
                <th className="px-4 py-3">Registro CRC</th>
                <th className="px-4 py-3">Carga / Limite</th>
                <th className="px-4 py-3">Depto e Escopo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {loading && employees.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-slate-500">
                    Carregando equipe...
                  </td>
                </tr>
              ) : visibleEmployees.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-slate-500 space-y-2">
                    <div>Nenhum colaborador encontrado para os filtros aplicados.</div>
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={clearFilters}
                        className="text-amber-600 dark:text-amber-400 font-semibold hover:underline cursor-pointer"
                      >
                        Limpar filtros
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                visibleEmployees.map((emp) => {
                  const isSelected = selectedEmployee?.id === emp.id;
                  const wl = computeWorkloadMetrics(emp);
                  const crc = computeCrcAlert(emp, todayIso);
                  const unrestrictedByRole = isUnrestrictedByRole(emp);
                  const explicitWide = Boolean(emp.view_all_scope);

                  const barColor =
                    wl.level === 'overloaded'
                      ? 'bg-rose-500'
                      : wl.level === 'high'
                        ? 'bg-amber-500'
                        : wl.level === 'balanced'
                          ? 'bg-sky-500'
                          : 'bg-emerald-500';

                  const crcColor =
                    crc.level === 'expired'
                      ? 'text-rose-600 dark:text-rose-400'
                      : crc.level === 'expiring_soon' || crc.level === 'pending'
                        ? 'text-amber-600 dark:text-amber-400'
                        : crc.level === 'ok'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-400';

                  return (
                    <tr
                      key={emp.id}
                      onClick={() => setSelectedId(emp.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-amber-50/70 dark:bg-amber-950/25'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-4 py-3.5 align-top">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedId(emp.id);
                          }}
                          className="text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 rounded"
                        >
                          <div className="font-bold text-slate-900 dark:text-white">
                            {emp.name}
                          </div>
                          <div className="text-slate-500 mt-0.5">
                            {emp.role_title || emp.position || 'Analista Contábil'}
                            {!emp.active
                              ? ' · Inativo'
                              : emp.absent
                                ? ' · Ausente'
                                : ''}
                          </div>
                        </button>
                      </td>

                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        {crc.level === 'not_required' ? (
                          <div className="text-slate-400">Não exigido</div>
                        ) : (
                          <>
                            <div className="font-mono text-slate-800 dark:text-slate-200 font-medium">
                              {formatCrcDisplay(emp)}
                            </div>
                            <div className={`text-[11px] font-semibold mt-0.5 ${crcColor}`}>
                              {crc.label}
                            </div>
                          </>
                        )}
                      </td>

                      <td className="px-4 py-3.5 align-top min-w-[165px]">
                        <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums whitespace-nowrap">
                          <span className="font-bold text-slate-900 dark:text-white whitespace-nowrap">
                            {wl.total_load}/{wl.capacity ?? '∞'}
                          </span>
                          <span className="text-[11px] text-slate-500 whitespace-nowrap">
                            {WORKLOAD_LEVEL_LABELS[wl.level]}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${barColor}`}
                            style={{ width: `${Math.min(100, wl.utilization_pct)}%` }}
                          />
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                          {wl.open_requests} sol. · {wl.open_fiscal_tasks} tar.
                        </div>
                      </td>

                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <div className="font-medium text-slate-900 dark:text-white">
                          {emp.department_name}
                        </div>
                        <div
                          className={`text-[11px] mt-0.5 ${
                            unrestrictedByRole
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : explicitWide
                                ? 'text-sky-600 dark:text-sky-400 font-semibold'
                                : 'text-slate-500'
                          }`}
                        >
                          {unrestrictedByRole
                            ? emp.system_role === 'admin' || emp.role === 'admin'
                              ? 'Acesso Total (Admin)'
                              : 'Acesso Total (Gerente)'
                            : explicitWide
                              ? 'Acesso Amplo'
                              : 'Restrito ao Cadastro'}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="xl:col-span-5 xl:sticky xl:top-20">
          <TeamMemberDetailPanel
            employee={selectedEmployee}
            currentUser={currentUser}
            canManage={canManage}
            todayIso={todayIso}
            refreshToken={panelRefreshToken}
            onEdit={openEditModal}
            onToggleAbsence={handleToggleAbsence}
            onToggleScope={handleToggleScope}
            onResetPassword={handleResetPassword}
            togglingScopeId={togglingScopeId}
            togglingAbsenceId={togglingAbsenceId}
            onReassigned={async (msg) => {
              setFeedback({ type: 'success', message: msg });
              onToast?.(msg);
              await loadAll();
              await onRefresh?.();
            }}
          />
        </div>
      </div>

      {/* Create / Edit Modal */}
      {showModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setShowModal(false)}
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-slate-900 dark:text-white">
                {editing ? 'Editar Colaborador' : 'Novo Colaborador'}
              </h3>
              <button
                type="button"
                aria-label="Fechar modal"
                onClick={() => setShowModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                {modalError}
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1">Nome Completo *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                {!editing && (
                  <div>
                    <label className="block font-semibold mb-1">E-mail Corporativo *</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    />
                  </div>
                )}
                <div className={editing ? 'sm:col-span-2' : ''}>
                  <label className="block font-semibold mb-1">Telefone / WhatsApp</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(maskBrazilianPhone(e.target.value))}
                    maxLength={15}
                    placeholder="(41) 99999-0000"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Departamento *</label>
                  <select
                    value={departmentId}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Perfil de Acesso</label>
                  <select
                    value={role}
                    disabled={Boolean(editing)}
                    onChange={(e) => setRole(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                  >
                    <option value="employee">Analista</option>
                    {currentUser.role === 'admin' && <option value="admin">Sócio / Admin</option>}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Limite Simultâneo</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={maxConcurrent}
                    onChange={(e) => setMaxConcurrent(e.target.value)}
                    placeholder="Ex.: 8"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">Cargo</label>
                <input
                  type="text"
                  value={position}
                  onChange={(e) => setPosition(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              {/* CRC Section */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="font-semibold text-slate-900 dark:text-white">
                  Controle de Registro CRC
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Situação do CRC</label>
                    <select
                      value={crcStatus}
                      onChange={(e) => setCrcStatus(e.target.value as CrcStatus)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {(Object.keys(CRC_STATUS_LABELS) as CrcStatus[]).map((st) => (
                        <option key={st} value={st}>
                          {CRC_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Validade do CRC</label>
                    <input
                      type="date"
                      value={crcExpiresAt}
                      onChange={(e) => setCrcExpiresAt(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Número CRC</label>
                    <input
                      type="text"
                      value={crcNumber}
                      onChange={(e) => {
                        const masked = maskCrcNumber(e.target.value);
                        setCrcNumber(masked);
                        if (masked.trim() && crcStatus === 'NOT_REQUIRED') {
                          setCrcStatus('ACTIVE');
                        }
                      }}
                      placeholder="Ex.: 045812/O-1"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">UF do Conselho</label>
                    <select
                      value={crcUf}
                      onChange={(e) => setCrcUf(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                    >
                      {BRAZILIAN_UFS.map((uf) => (
                        <option key={uf} value={uf}>
                          {uf}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Absence & Status (Edit) */}
              {editing && (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex flex-wrap items-center gap-6">
                    <label className="flex items-center gap-2 cursor-pointer font-semibold">
                      <input
                        type="checkbox"
                        checked={absent}
                        onChange={(e) => setAbsent(e.target.checked)}
                        className="rounded border-slate-300 text-amber-600"
                      />
                      Colaborador ausente (férias / afastamento)
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer font-semibold">
                      <input
                        type="checkbox"
                        checked={active}
                        disabled={editing.id === currentUser.employee_id}
                        onChange={(e) => setActive(e.target.checked)}
                        className="rounded border-slate-300 text-amber-600"
                      />
                      Cadastro ativo
                    </label>
                  </div>
                  {absent && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-semibold mb-1">Motivo da ausência</label>
                        <input
                          type="text"
                          value={absenceReason}
                          onChange={(e) => setAbsenceReason(e.target.value)}
                          placeholder="Ex.: Férias regulamentares"
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold mb-1">Retorno previsto</label>
                        <input
                          type="date"
                          value={absenceUntil}
                          onChange={(e) => setAbsenceUntil(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Visibility Scope */}
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={
                      role === 'admin' ||
                      Boolean(editing?.is_manager) ||
                      viewAllScope
                    }
                    disabled={role === 'admin' || Boolean(editing?.is_manager)}
                    onChange={(e) => setViewAllScope(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-amber-600"
                  />
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white">
                      Acesso amplo em todas as telas
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {role === 'admin' || editing?.is_manager
                        ? 'Administradores e Gerentes já possuem acesso total por padrão.'
                        : 'Quando desmarcado, o colaborador visualiza apenas os registros vinculados ao seu cadastro.'}
                    </p>
                  </div>
                </label>
              </div>

              {/* Landing Screen & Default Fiscal View Preferences */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <div>
                  <label className="block font-semibold text-slate-900 dark:text-white mb-1">
                    Tela Inicial ao Entrar
                  </label>
                  <select
                    value={defaultStartView}
                    onChange={(e) =>
                      setDefaultStartView(
                        e.target.value as 'auto' | 'dash' | 'cal' | 'reqs' | 'docs' | 'clients',
                      )
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="auto">Automático (Analista → Agenda / Gestor → Painel)</option>
                    <option value="cal">Agenda Fiscal</option>
                    <option value="dash">Painel Operacional</option>
                    <option value="reqs">Solicitações</option>
                    <option value="docs">Cofre de Documentos</option>
                    <option value="clients">Carteira de Clientes</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-900 dark:text-white mb-1">
                    Visualização Padrão da Agenda
                  </label>
                  <select
                    value={defaultFiscalView}
                    onChange={(e) =>
                      setDefaultFiscalView(
                        e.target.value as 'auto' | 'calendar' | 'matrix' | 'list',
                      )
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    <option value="auto">Automático (Analista → Calendário / Gestor → Matriz)</option>
                    <option value="calendar">Calendário Mensal</option>
                    <option value="matrix">Matriz por Cliente</option>
                    <option value="list">Lista Detalhada</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Salvando...' : 'Salvar Colaborador'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Password Reset Confirmation Modal */}
      {resetPasswordModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && setResetPasswordModal(null)}
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 text-xs">
            <h3 className="font-bold text-base text-slate-900 dark:text-white">
              Senha Temporária Gerada
            </h3>
            <p className="text-slate-600 dark:text-slate-400">
              A senha de <strong>{resetPasswordModal.name}</strong> ({resetPasswordModal.email}) foi redefinida e todas as sessões anteriores foram encerradas. Copie e repasse por canal seguro:
            </p>
            <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <span className="font-mono text-sm font-bold text-slate-900 dark:text-white select-all">
                {resetPasswordModal.temporaryPassword}
              </span>
              <button
                type="button"
                onClick={handleCopyTempPassword}
                className="px-2.5 py-1.5 rounded-md bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedPwd ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    Copiada
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copiar
                  </>
                )}
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              Por segurança, esta senha não ficará registrada no histórico de auditoria.
              {formatIsoDateShortBr(todayIso)} · Ação auditada.
            </p>
            <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setResetPasswordModal(null)}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold cursor-pointer"
              >
                Entendi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
