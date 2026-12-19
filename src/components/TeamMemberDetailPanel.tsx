import React, { useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  CalendarClock,
  Check,
  Clock,
  Copy,
  Eye,
  FileWarning,
  Filter,
  KeyRound,
  Mail,
  Pencil,
  Phone,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  UserMinus,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import {
  computeCrcAlert,
  computeWorkloadMetrics,
  CRC_STATUS_LABELS,
  formatCrcDisplay,
  formatIsoDateShortBr,
  isUnrestrictedByRole,
  WORKLOAD_LEVEL_LABELS,
} from '../lib/teamHub';
import { formatAuditActionLabel } from '../lib/auditHub';
import {
  FISCAL_TASK_STATUS_LABELS,
  REQUEST_STATUS_LABELS,
  TAX_REGIME_LABELS,
  type Employee,
  type EmployeeOverview,
  type UserProfile,
} from '../types/crm';

interface TeamMemberDetailPanelProps {
  employee: Employee | null;
  currentUser: UserProfile;
  canManage: boolean;
  todayIso: string;
  refreshToken: number;
  onEdit: (emp: Employee) => void;
  onToggleAbsence: (emp: Employee) => void;
  onToggleScope: (emp: Employee) => void;
  onResetPassword: (emp: Employee) => void;
  onReassigned: (message: string) => Promise<void> | void;
  togglingScopeId: string | null;
  togglingAbsenceId: string | null;
}

export const TeamMemberDetailPanel: React.FC<TeamMemberDetailPanelProps> = ({
  employee,
  currentUser,
  canManage,
  todayIso,
  refreshToken,
  onEdit,
  onToggleAbsence,
  onToggleScope,
  onResetPassword,
  onReassigned,
  togglingScopeId,
  togglingAbsenceId,
}) => {
  const [overview, setOverview] = useState<EmployeeOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedReqIds, setSelectedReqIds] = useState<string[]>([]);
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [targetId, setTargetId] = useState<string>('');
  const [reassignReason, setReassignReason] = useState<string>('');
  const [reassigning, setReassigning] = useState(false);
  const [reassignFeedback, setReassignFeedback] = useState<string | null>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);

  const loadOverview = async (empId: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getEmployeeOverview(empId);
      setOverview(data);
      setSelectedReqIds([]);
      setSelectedTaskIds([]);
      setReassignFeedback(null);
      if (data.reassignment_candidates.length > 0) {
        setTargetId((prev) =>
          data.reassignment_candidates.some((c) => c.id === prev)
            ? prev
            : data.reassignment_candidates[0].id,
        );
      } else {
        setTargetId('');
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Não foi possível carregar os detalhes.');
      setOverview(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!employee) {
      setOverview(null);
      return;
    }
    void loadOverview(employee.id);
  }, [employee?.id, refreshToken]);

  if (!employee) {
    return (
      <aside
        data-testid="team-member-detail-panel"
        className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 p-8 text-center text-xs text-slate-500"
      >
        Selecione um colaborador na tabela para inspecionar registro CRC, capacidade, carteira de clientes e redistribuição de demandas.
      </aside>
    );
  }

  const activeEmp = overview?.employee || employee;
  const wl = computeWorkloadMetrics(activeEmp);
  const crc = computeCrcAlert(activeEmp, todayIso);
  const unrestrictedByRole = isUnrestrictedByRole(activeEmp);
  const explicitWide = Boolean(activeEmp.view_all_scope);
  const isAdmin = currentUser.role === 'admin';
  const totalSelected = selectedReqIds.length + selectedTaskIds.length;
  const hasOpenItems =
    (overview?.open_requests.length || 0) + (overview?.open_fiscal_tasks.length || 0) > 0;

  const workloadBarColor =
    wl.level === 'overloaded'
      ? 'bg-rose-500'
      : wl.level === 'high'
        ? 'bg-amber-500'
        : wl.level === 'balanced'
          ? 'bg-sky-500'
          : 'bg-emerald-500';

  const workloadTextColor =
    wl.level === 'overloaded'
      ? 'text-rose-600 dark:text-rose-400'
      : wl.level === 'high'
        ? 'text-amber-600 dark:text-amber-400'
        : wl.level === 'balanced'
          ? 'text-sky-600 dark:text-sky-400'
          : 'text-emerald-600 dark:text-emerald-400';

  const crcTextColor =
    crc.level === 'expired'
      ? 'text-rose-600 dark:text-rose-400'
      : crc.level === 'expiring_soon' || crc.level === 'pending'
        ? 'text-amber-600 dark:text-amber-400'
        : crc.level === 'ok'
          ? 'text-emerald-600 dark:text-emerald-400'
          : 'text-slate-500';

  const handleToggleReq = (id: string) => {
    setSelectedReqIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleToggleTask = (id: string) => {
    setSelectedTaskIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(activeEmp.email);
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleReassign = async (includeAll: boolean) => {
    if (!targetId) return;
    setReassigning(true);
    setReassignFeedback(null);
    setError(null);
    try {
      const result = await api.reassignEmployeeWorkload(activeEmp.id, {
        target_employee_id: targetId,
        include_all_open: includeAll,
        request_ids: includeAll ? undefined : selectedReqIds,
        task_ids: includeAll ? undefined : selectedTaskIds,
        reason: reassignReason.trim() || undefined,
      });
      const msg = `Transferidas ${result.reassigned_requests} solicitação(ões) e ${result.reassigned_tasks} tarefa(s) para ${result.target_employee_name}.`;
      setReassignFeedback(msg);
      setReassignReason('');
      await loadOverview(activeEmp.id);
      await onReassigned(msg);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : 'Erro ao redistribuir demandas.');
    } finally {
      setReassigning(false);
    }
  };

  return (
    <aside
      data-testid="team-member-detail-panel"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
    >
      {/* Header */}
      <div className="p-5 border-b border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 dark:text-white truncate">
              {activeEmp.name}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {activeEmp.role_title || activeEmp.position || 'Analista Contábil'} · {activeEmp.department_name}
            </p>
          </div>
          <span
            className={`text-xs font-semibold shrink-0 ${
              !activeEmp.active
                ? 'text-slate-400'
                : activeEmp.absent
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {!activeEmp.active ? 'Inativo' : activeEmp.absent ? 'Ausente' : 'Disponível'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
          <button
            type="button"
            onClick={handleCopyEmail}
            className="inline-flex items-center gap-1.5 font-mono hover:text-amber-600 dark:hover:text-amber-400 cursor-pointer"
            title="Copiar e-mail"
          >
            <Mail className="w-3.5 h-3.5 shrink-0" />
            <span>{activeEmp.email}</span>
            {copiedEmail ? (
              <Check className="w-3 h-3 text-emerald-500" />
            ) : (
              <Copy className="w-3 h-3 opacity-60" />
            )}
          </button>
          {activeEmp.phone ? (
            <span className="inline-flex items-center gap-1.5 font-mono">
              <Phone className="w-3.5 h-3.5 shrink-0" />
              {activeEmp.phone}
            </span>
          ) : null}
        </div>

        {activeEmp.absent && (activeEmp.absence_reason || activeEmp.absence_until) && (
          <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200">
            <span className="font-semibold">Ausência registrada:</span>{' '}
            {activeEmp.absence_reason || 'Indisponibilidade temporária'}
            {activeEmp.absence_until ? ` · retorno em ${formatIsoDateShortBr(activeEmp.absence_until)}` : ''}
          </div>
        )}

        {/* Quick Actions */}
        {canManage && (
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => onEdit(activeEmp)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              Editar Cadastro
            </button>
            <button
              type="button"
              disabled={togglingAbsenceId === activeEmp.id}
              onClick={() => onToggleAbsence(activeEmp)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                activeEmp.absent
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
              }`}
            >
              {activeEmp.absent ? (
                <>
                  <UserCheck className="w-3.5 h-3.5" />
                  Retornar
                </>
              ) : (
                <>
                  <UserMinus className="w-3.5 h-3.5" />
                  Marcar Ausente
                </>
              )}
            </button>
            {!unrestrictedByRole && (
              <button
                type="button"
                disabled={togglingScopeId === activeEmp.id}
                onClick={() => onToggleScope(activeEmp)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {explicitWide ? (
                  <>
                    <Filter className="w-3.5 h-3.5" />
                    Restringir Escopo
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5" />
                    Liberar Visão Geral
                  </>
                )}
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={() => onResetPassword(activeEmp)}
                className="px-3 py-1.5 rounded-lg border border-rose-500/30 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Resetar Senha
              </button>
            )}
          </div>
        )}
      </div>

      {/* Body */}
      <div className="p-5 space-y-5 text-xs">
        {error && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {reassignFeedback && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300">
            {reassignFeedback}
          </div>
        )}

        {/* Capacity & Workload */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-slate-900 dark:text-white">Carga e Capacidade</h3>
            <span className={`font-semibold ${workloadTextColor}`}>
              {WORKLOAD_LEVEL_LABELS[wl.level]}
            </span>
          </div>
          <div className="flex items-baseline justify-between font-mono tabular-nums">
            <span className="text-lg font-bold text-slate-900 dark:text-white">
              {wl.total_load}
              <span className="text-xs font-normal text-slate-500">
                {' '}
                / {wl.capacity ?? '∞'} demandas
              </span>
            </span>
            <span className="text-xs text-slate-500">
              {wl.capacity ? `${wl.utilization_pct}% da capacidade` : 'Sem teto definido'}
            </span>
          </div>
          <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${workloadBarColor}`}
              style={{ width: `${Math.min(100, wl.utilization_pct)}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-500">
            <span className="font-mono tabular-nums">{wl.open_requests} solicitações</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{wl.open_fiscal_tasks} tarefas fiscais</span>
            {(activeEmp.late_requests || 0) > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-rose-600 dark:text-rose-400 font-mono tabular-nums">
                  {activeEmp.late_requests} em atraso
                </span>
              </>
            )}
          </div>
        </section>

        {/* CRC & Permissions Grid */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-slate-200 dark:border-slate-800">
          <div className="space-y-1">
            <div className="text-slate-500 font-medium flex items-center gap-1.5">
              <FileWarning className="w-3.5 h-3.5" />
              Registro CRC
            </div>
            <div className="font-mono font-bold text-slate-900 dark:text-white">
              {formatCrcDisplay(activeEmp)}
            </div>
            <div className={`font-semibold ${crcTextColor}`}>
              {crc.label}
              {activeEmp.crc_expires_at ? ` · val. ${formatIsoDateShortBr(activeEmp.crc_expires_at)}` : ''}
            </div>
            {activeEmp.crc_status && (
              <div className="text-slate-500">Situação: {CRC_STATUS_LABELS[activeEmp.crc_status]}</div>
            )}
          </div>

          <div className="space-y-1">
            <div className="text-slate-500 font-medium flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              Permissões e Segurança
            </div>
            <div className="font-semibold text-slate-900 dark:text-white">
              {unrestrictedByRole
                ? `Acesso Total (${activeEmp.system_role === 'admin' || activeEmp.role === 'admin' ? 'Admin' : 'Gerente'})`
                : explicitWide
                  ? 'Acesso Amplo (Configurado)'
                  : 'Restrito ao Cadastro'}
            </div>
            <div className="text-slate-500">
              2FA TOTP: {activeEmp.totp_enabled ? 'Ativo' : 'Desativado'}
            </div>
            {activeEmp.last_login_at && (
              <div className="text-slate-500 flex items-center gap-1">
                <Clock className="w-3 h-3" />
                Último acesso: {formatIsoDateShortBr(activeEmp.last_login_at)}
              </div>
            )}
          </div>
        </section>

        {/* Loading state for overview lists */}
        {loading && !overview ? (
          <div className="py-6 text-center text-slate-500 flex items-center justify-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin" />
            Carregando demandas e carteira...
          </div>
        ) : overview ? (
          <>
            {/* Reassignment Controls */}
            {canManage && hasOpenItems && overview.reassignment_candidates.length > 0 && (
              <section
                data-testid="team-reassign-section"
                className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5"
              >
                <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <ArrowRightLeft className="w-3.5 h-3.5 text-amber-600" />
                  Redistribuir Carga de Trabalho
                </div>
                <div className="space-y-2">
                  <select
                    aria-label="Selecionar colaborador de destino"
                    value={targetId}
                    onChange={(e) => setTargetId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  >
                    {overview.reassignment_candidates.map((cand) => (
                      <option key={cand.id} value={cand.id}>
                        {cand.name} · {cand.department_name} ({cand.total_workload}/{cand.max_concurrent ?? '∞'})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={reassignReason}
                    onChange={(e) => setReassignReason(e.target.value)}
                    placeholder="Motivo (opcional, ex.: férias ou balanceamento)"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={reassigning || totalSelected === 0 || !targetId}
                      onClick={() => handleReassign(false)}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold cursor-pointer disabled:opacity-40"
                    >
                      Transferir Selecionadas ({totalSelected})
                    </button>
                    <button
                      type="button"
                      disabled={reassigning || !targetId}
                      onClick={() => handleReassign(true)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 font-semibold cursor-pointer disabled:opacity-40"
                    >
                      Transferir Todas
                    </button>
                  </div>
                </div>
              </section>
            )}

            {/* Open Requests */}
            <section className="space-y-2 pt-4 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-slate-900 dark:text-white">
                  Solicitações Abertas ({overview.open_requests.length})
                </h3>
              </div>
              {overview.open_requests.length === 0 ? (
                <p className="text-slate-500">Nenhuma solicitação aberta atribuída.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {overview.open_requests.map((req) => (
                    <li key={req.id} className="py-2 flex items-start gap-2.5">
                      {canManage && overview.reassignment_candidates.length > 0 && (
                        <input
                          type="checkbox"
                          aria-label={`Selecionar solicitação ${req.protocol}`}
                          checked={selectedReqIds.includes(req.id)}
                          onChange={() => handleToggleReq(req.id)}
                          className="mt-0.5 rounded border-slate-300 text-amber-600"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                            {req.protocol} · {req.client_name}
                          </span>
                          <span
                            className={`text-[11px] font-semibold shrink-0 ${
                              req.sla_status === 'late'
                                ? 'text-rose-600 dark:text-rose-400'
                                : req.sla_status === 'at_risk'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-500'
                            }`}
                          >
                            {REQUEST_STATUS_LABELS[req.status]}
                          </span>
                        </div>
                        <div className="text-slate-500 truncate">
                          {req.request_type_name} · prazo {formatIsoDateShortBr(req.due_at)}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Open Fiscal Tasks */}
            <section className="space-y-2 pt-4 border-t border-slate-200 dark:border-slate-800">
              <h3 className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <CalendarClock className="w-3.5 h-3.5 text-slate-500" />
                Tarefas Fiscais Abertas ({overview.open_fiscal_tasks.length})
              </h3>
              {overview.open_fiscal_tasks.length === 0 ? (
                <p className="text-slate-500">Nenhuma tarefa fiscal pendente.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {overview.open_fiscal_tasks.map((task) => (
                    <li key={task.id} className="py-2 flex items-start gap-2.5">
                      {canManage && overview.reassignment_candidates.length > 0 && (
                        <input
                          type="checkbox"
                          aria-label={`Selecionar tarefa ${task.title}`}
                          checked={selectedTaskIds.includes(task.id)}
                          onChange={() => handleToggleTask(task.id)}
                          className="mt-0.5 rounded border-slate-300 text-amber-600"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white truncate">
                            {task.title}
                          </span>
                          <span className="text-[11px] text-slate-500 shrink-0">
                            {FISCAL_TASK_STATUS_LABELS[task.status]}
                          </span>
                        </div>
                        <div className="text-slate-500 truncate">
                          {task.client_name} · vence {formatIsoDateShortBr(task.due_date)}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Client Portfolio */}
            <section className="space-y-2 pt-4 border-t border-slate-200 dark:border-slate-800">
              <h3 className="font-semibold text-slate-900 dark:text-white">
                Carteira Vinculada ({overview.portfolio.length})
              </h3>
              {overview.portfolio.length === 0 ? (
                <p className="text-slate-500">Nenhum cliente vinculado diretamente.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {overview.portfolio.map((item) => (
                    <li
                      key={`${item.client_id}-${item.department_id}-${item.role_type}`}
                      className="py-1.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white truncate">
                          {item.client_name}
                        </div>
                        <div className="text-slate-500">
                          {TAX_REGIME_LABELS[item.tax_regime]} · {item.department_name}
                        </div>
                      </div>
                      <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                        {item.role_type === 'primary' ? 'Titular' : 'Backup'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Recent Audit Activity */}
            {overview.recent_activity.length > 0 && (
              <section className="space-y-2 pt-4 border-t border-slate-200 dark:border-slate-800">
                <h3 className="font-semibold text-slate-900 dark:text-white">Atividade Recente</h3>
                <ul className="space-y-1.5">
                  {overview.recent_activity.slice(0, 6).map((act) => (
                    <li
                      key={act.id}
                      className="flex items-center justify-between gap-2 text-slate-600 dark:text-slate-400"
                    >
                      <span className="truncate">{formatAuditActionLabel(act.action)}</span>
                      <span className="font-mono text-[11px] text-slate-400 shrink-0">
                        {formatIsoDateShortBr(act.created_at)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        ) : null}
      </div>
    </aside>
  );
};
