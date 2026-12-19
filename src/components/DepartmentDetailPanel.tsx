import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Briefcase,
  Building2,
  CalendarClock,
  ClipboardList,
  ExternalLink,
  History,
  Pencil,
  Power,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { formatAuditActionLabel } from '../lib/auditHub';
import {
  computeDepartmentHealth,
  DEPARTMENT_HEALTH_LABELS,
  formatAvgDepartmentResolution,
  normalizeDepartmentColor,
} from '../lib/departmentsHub';
import {
  REQUEST_STATUS_LABELS,
  TAX_REGIME_LABELS,
  type Department,
  type DepartmentColorKey,
  type DepartmentOverview,
} from '../types/crm';

interface DepartmentDetailPanelProps {
  department: Department;
  isAdmin: boolean;
  refreshToken: number;
  onEdit: (dept: Department) => void;
  onToggleActive: (dept: Department) => void;
  onDelete: (dept: Department) => void;
  onOpenRequest?: (requestId: string) => void;
  onOpenTypes?: (departmentId: string) => void;
  onOpenTeam?: (departmentId: string) => void;
  onOpenClients?: () => void;
}

const HEALTH_BADGE_STYLE: Record<string, string> = {
  healthy: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  attention: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  critical: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  no_data: 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700',
};

const COLOR_TEXT: Record<DepartmentColorKey, string> = {
  amber: 'text-amber-600 dark:text-amber-400',
  sky: 'text-sky-600 dark:text-sky-400',
  emerald: 'text-emerald-600 dark:text-emerald-400',
  indigo: 'text-indigo-600 dark:text-indigo-400',
  rose: 'text-rose-600 dark:text-rose-400',
  slate: 'text-slate-600 dark:text-slate-400',
};

const TICKET_SLA_LABEL: Record<string, { label: string; cls: string }> = {
  on_time: { label: 'No prazo', cls: 'text-emerald-600 dark:text-emerald-400' },
  at_risk: { label: 'Em risco', cls: 'text-amber-600 dark:text-amber-400' },
  late: { label: 'Atrasada', cls: 'text-rose-600 dark:text-rose-400' },
  paused: { label: 'Pausado', cls: 'text-sky-600 dark:text-sky-400' },
};

export const DepartmentDetailPanel: React.FC<DepartmentDetailPanelProps> = ({
  department,
  isAdmin,
  refreshToken,
  onEdit,
  onToggleActive,
  onDelete,
  onOpenRequest,
  onOpenTypes,
  onOpenTeam,
  onOpenClients,
}) => {
  const [overview, setOverview] = useState<DepartmentOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getDepartmentOverview(department.id)
      .then((data) => {
        if (!cancelled) setOverview(data);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.detail : 'Erro ao carregar detalhes do departamento.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [department.id, refreshToken]);

  const dept = overview?.department || department;
  const colorKey = normalizeDepartmentColor(dept.color);
  const health = overview?.health || computeDepartmentHealth(dept);
  const compliance = dept.sla_compliance_pct;
  const targetPct = dept.sla_target_pct ?? 90;
  const barPct = compliance !== null && compliance !== undefined ? Math.max(0, Math.min(100, compliance)) : 0;
  const barColor =
    health === 'critical'
      ? 'bg-rose-500'
      : health === 'attention'
        ? 'bg-amber-500'
        : health === 'healthy'
          ? 'bg-emerald-500'
          : 'bg-slate-400';

  const hasHistory =
    Number(dept.employee_count ?? 0) > 0 ||
    Number(dept.request_types_count ?? 0) > 0 ||
    Number(dept.open_requests ?? 0) > 0 ||
    Number(dept.completed_requests ?? 0) > 0 ||
    Number(dept.open_fiscal_tasks ?? 0) > 0 ||
    Number(dept.portfolio_clients_count ?? 0) > 0;

  return (
    <aside
      data-testid="department-detail-panel"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col lg:sticky lg:top-4 max-h-[calc(100vh-140px)]"
    >
      {/* Header */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              {dept.code && (
                <span className={`font-mono text-[11px] font-bold ${COLOR_TEXT[colorKey]}`}>
                  {dept.code}
                </span>
              )}
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                  dept.active
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                    : 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700'
                }`}
              >
                {dept.active ? 'Ativo' : 'Inativo'}
              </span>
            </div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white mt-1 truncate">
              {dept.name}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Gerente: <strong className="text-slate-700 dark:text-slate-200">{dept.manager_name || 'Não definido'}</strong>
            </p>
          </div>
          <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border shrink-0 ${HEALTH_BADGE_STYLE[health]}`}>
            {DEPARTMENT_HEALTH_LABELS[health]}
          </span>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span>Meta SLA: {targetPct}%</span>
          <span>·</span>
          <span>{dept.portfolio_clients_count ?? 0} cliente(s) em carteira</span>
          <span>·</span>
          <span>{dept.obligation_templates_count ?? 0} obrigação(ões)</span>
        </div>

        {isAdmin ? (
          <div className="grid grid-cols-3 gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => onEdit(dept)}
              className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              Editar
            </button>
            <button
              type="button"
              onClick={() => onToggleActive(dept)}
              className="px-2 py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-[11px] font-semibold text-amber-700 dark:text-amber-300 flex items-center justify-center gap-1 cursor-pointer"
            >
              <Power className="w-3.5 h-3.5" />
              {dept.active ? 'Inativar' : 'Ativar'}
            </button>
            <button
              type="button"
              onClick={() => onDelete(dept)}
              className="px-2 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-[11px] font-semibold text-rose-700 dark:text-rose-300 flex items-center justify-center gap-1 cursor-pointer"
            >
              {hasHistory ? <Archive className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
              {hasHistory ? 'Arquivar' : 'Excluir'}
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 rounded-lg px-2.5 py-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span>Modo leitura — alterações estruturais restritas a administradores.</span>
          </div>
        )}
      </div>

      {/* Scrollable Body */}
      <div className="overflow-y-auto flex-1 divide-y divide-slate-200/80 dark:divide-slate-800 text-xs">
        {error && (
          <div className="p-4 flex items-center gap-2 text-rose-600 dark:text-rose-400 bg-rose-500/10">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* SLA Performance */}
        <section className="p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Desempenho de SLA
            </h3>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Tempo médio:{' '}
              <strong className="font-mono text-slate-800 dark:text-slate-200">
                {formatAvgDepartmentResolution(dept.avg_resolution_hours)}
              </strong>
            </span>
          </div>

          <div className="flex items-baseline justify-between">
            <span className="text-xl font-bold font-mono text-slate-900 dark:text-white">
              {compliance !== null && compliance !== undefined ? `${compliance}%` : '—'}
              <span className="text-[11px] font-sans font-normal text-slate-500 ml-1.5">
                dentro do prazo (meta {targetPct}%)
              </span>
            </span>
            <span className="text-[11px] text-slate-500 font-mono">
              {(dept.open_requests ?? 0) + (dept.completed_requests ?? 0)} total
            </span>
          </div>

          <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${barPct}%` }} />
          </div>

          <div className="grid grid-cols-3 gap-2 pt-1">
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 text-center">
              <div className="text-sm font-bold font-mono text-slate-900 dark:text-white">{dept.open_requests ?? 0}</div>
              <div className="text-[10px] text-slate-500">Abertas</div>
            </div>
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 text-center">
              <div className="text-sm font-bold font-mono text-amber-600 dark:text-amber-400">{dept.at_risk_requests ?? 0}</div>
              <div className="text-[10px] text-slate-500">Em risco</div>
            </div>
            <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 text-center">
              <div className="text-sm font-bold font-mono text-rose-600 dark:text-rose-400">{dept.late_requests ?? 0}</div>
              <div className="text-[10px] text-slate-500">Atrasadas</div>
            </div>
          </div>
        </section>

        {/* Description */}
        {dept.description && (
          <section className="p-4 space-y-1.5">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5" />
              Escopo do Departamento
            </h3>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{dept.description}</p>
          </section>
        )}

        {loading && !overview ? (
          <div className="p-6 text-center text-slate-400">Carregando indicadores detalhados...</div>
        ) : (
          <>
            {/* Team Members */}
            <section className="p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" />
                  Equipe Alocada ({overview?.team_members.length ?? dept.employee_count ?? 0})
                </h3>
                {onOpenTeam && (
                  <button
                    type="button"
                    onClick={() => onOpenTeam(dept.id)}
                    className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    Abrir Equipe
                    <ExternalLink className="w-3 h-3" />
                  </button>
                )}
              </div>
              {overview && overview.team_members.length > 0 ? (
                <ul className="space-y-1.5">
                  {overview.team_members.map((m) => (
                    <li
                      key={m.id}
                      className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-slate-900 dark:text-white truncate">{m.name}</span>
                          {m.is_manager && (
                            <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                              Gerente
                            </span>
                          )}
                          {m.absent && (
                            <span className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                              Ausente
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">{m.role_title}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono text-[11px] font-bold text-slate-800 dark:text-slate-200">
                          {m.total_workload}
                          {m.max_concurrent ? `/${m.max_concurrent}` : ''}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {m.open_requests} sol. · {m.open_fiscal_tasks} tar.
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-400">Nenhum colaborador ativo neste departamento.</p>
              )}
            </section>

            {/* Services */}
            <section className="p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <ClipboardList className="w-3.5 h-3.5" />
                  Serviços Vinculados ({overview?.services.length ?? dept.request_types_count ?? 0})
                </h3>
                {onOpenTypes && (
                  <button
                    type="button"
                    onClick={() => onOpenTypes(dept.id)}
                    className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    Catálogo
                    <ExternalLink className="w-3 h-3" />
                  </button>
                )}
              </div>
              {overview && overview.services.length > 0 ? (
                <ul className="space-y-1.5">
                  {overview.services.map((svc) => (
                    <li
                      key={svc.id}
                      className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {svc.code && (
                            <span className="font-mono text-[10px] font-bold text-amber-600 dark:text-amber-400">
                              {svc.code}
                            </span>
                          )}
                          <span className="font-semibold text-slate-900 dark:text-white truncate">
                            {svc.name}
                          </span>
                          {!svc.active && (
                            <span className="text-[10px] text-slate-400">(Inativo)</span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          SLA {svc.sla_days}d · {svc.fields_count} campo(s)
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {svc.open_requests} ab.
                        </div>
                        {svc.late_requests > 0 && (
                          <div className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                            {svc.late_requests} atr.
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-400">Nenhum tipo de serviço vinculado.</p>
              )}
            </section>

            {/* Recent Requests */}
            <section className="p-4 space-y-2.5">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Solicitações da Fila ({overview?.recent_requests.length ?? 0})
              </h3>
              {overview && overview.recent_requests.length > 0 ? (
                <ul className="space-y-1.5">
                  {overview.recent_requests.slice(0, 6).map((req) => {
                    const slaInfo = TICKET_SLA_LABEL[req.sla_status] || TICKET_SLA_LABEL.on_time;
                    return (
                      <li key={req.id}>
                        <button
                          type="button"
                          onClick={() => onOpenRequest?.(req.id)}
                          className="w-full text-left p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 hover:border-amber-500/50 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[11px] font-bold text-slate-900 dark:text-white">
                              #{req.protocol}
                            </span>
                            <span className={`text-[10px] font-semibold ${slaInfo.cls}`}>
                              {slaInfo.label}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                            {req.request_type_name} · {req.client_name}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {REQUEST_STATUS_LABELS[req.status]} · {req.assignee_name || 'Sem responsável'}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-slate-400">Nenhuma solicitação registrada neste departamento.</p>
              )}
            </section>

            {/* Open Fiscal Tasks */}
            {overview && overview.open_fiscal_tasks.length > 0 && (
              <section className="p-4 space-y-2.5">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <CalendarClock className="w-3.5 h-3.5" />
                  Tarefas Fiscais Abertas ({overview.open_fiscal_tasks.length})
                </h3>
                <ul className="space-y-1.5">
                  {overview.open_fiscal_tasks.slice(0, 5).map((task) => (
                    <li
                      key={task.id}
                      className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                          {task.title}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">
                          {task.client_name} · {task.assignee_name || 'Sem responsável'}
                        </div>
                      </div>
                      <span className="font-mono text-[10px] text-slate-500 shrink-0">
                        {task.due_date}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Portfolio Clients */}
            {overview && overview.portfolio_clients.length > 0 && (
              <section className="p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <Briefcase className="w-3.5 h-3.5" />
                    Carteira Ativa ({overview.portfolio_clients.length})
                  </h3>
                  {onOpenClients && (
                    <button
                      type="button"
                      onClick={onOpenClients}
                      className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      Ver clientes
                    </button>
                  )}
                </div>
                <ul className="space-y-1">
                  {overview.portfolio_clients.slice(0, 6).map((c) => (
                    <li
                      key={c.client_id}
                      className="flex items-center justify-between gap-2 py-1 text-[11px]"
                    >
                      <span className="text-slate-800 dark:text-slate-200 truncate">
                        {c.client_name}{' '}
                        <span className="text-slate-400">({TAX_REGIME_LABELS[c.tax_regime]})</span>
                      </span>
                      <span className="text-slate-500 shrink-0 truncate max-w-[120px]">
                        {c.primary_employee_name}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Audit Trail */}
            {overview && overview.recent_activity.length > 0 && (
              <section className="p-4 space-y-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5" />
                  Atividade Auditada
                </h3>
                <ul className="space-y-1.5">
                  {overview.recent_activity.slice(0, 6).map((log) => (
                    <li key={log.id} className="flex items-start justify-between gap-2 text-[11px]">
                      <div className="min-w-0">
                        <div className="text-slate-800 dark:text-slate-200 font-medium">
                          {formatAuditActionLabel(log.action)}
                        </div>
                        <div className="text-slate-400 truncate">{log.actor_name}</div>
                      </div>
                      <span className="font-mono text-[10px] text-slate-400 shrink-0">
                        {new Date(log.created_at).toLocaleDateString('pt-BR')}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  );
};
