import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  Clock,
  FileText,
  Filter,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../lib/api';
import {
  REQUEST_STATUS_LABELS,
  type ClientDashboardData,
  type DashboardData,
  type Me,
  type RequestType,
  type SlaStatus,
} from '../types/crm';
import { ClientPortalView } from './ClientPortalView';
import { SlaPerformanceSection } from './SlaPerformanceSection';
import { TeamActivityWidget } from './TeamActivityWidget';
import { TeamPresenceWidget } from './TeamPresenceWidget';

interface DashboardViewProps {
  user: Me;
  requestTypes?: RequestType[];
  departmentFilter?: string;
  onChangeDepartmentFilter?: (deptId: string) => void;
  onNavigate: (view: string) => void;
  onSelectRequest?: (requestId: string) => void;
  onToast?: (msg: string) => void;
}

function renderSlaBadge(sla: SlaStatus) {
  if (sla === 'late') {
    return (
      <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-rose-500/15 text-rose-600 dark:text-rose-400">
        SLA Vencido
      </span>
    );
  }
  if (sla === 'at_risk') {
    return (
      <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-500/15 text-amber-600 dark:text-amber-400">
        SLA &lt; 24h
      </span>
    );
  }
  if (sla === 'paused') {
    return (
      <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-slate-500/15 text-slate-500">
        SLA Pausado
      </span>
    );
  }
  return (
    <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
      No Prazo
    </span>
  );
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  requestTypes = [],
  departmentFilter = 'ALL',
  onChangeDepartmentFilter,
  onNavigate,
  onSelectRequest,
  onToast,
}) => {
  const [officeData, setOfficeData] = useState<DashboardData | null>(null);
  const [clientData, setClientData] = useState<ClientDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [chartMode, setChartMode] = useState<'cumulative' | 'daily'>('cumulative');

  const loadClientDashboardData = () => {
    return api
      .getClientDashboard()
      .then(setClientData)
      .catch(() => {});
  };

  useEffect(() => {
    setLoading(true);
    if (user.role === 'client_user') {
      loadClientDashboardData().finally(() => setLoading(false));
    } else {
      api
        .getDashboard(departmentFilter)
        .then(setOfficeData)
        .catch(() => {})
        .finally(() => setLoading(false));
    }
  }, [user.role, user.user_id, user.view_all_scope, departmentFilter]);

  if (loading) {
    return (
      <div className="p-12 text-center text-sm text-slate-500">
        Carregando indicadores operacionais...
      </div>
    );
  }

  /* ---- CLIENT PORTAL DASHBOARD ---- */
  if (user.role === 'client_user' && clientData) {
    return (
      <ClientPortalView
        data={clientData}
        requestTypes={requestTypes}
        userClientId={user.client_id}
        onRefresh={loadClientDashboardData}
        onNavigate={onNavigate}
        onSelectRequest={onSelectRequest}
        onToast={onToast}
      />
    );
  }

  /* ---- OFFICE INTERNAL DASHBOARD ---- */
  if (!officeData) return null;

  const perfSeries = officeData.performance_30d || [];
  const totalReceived30d =
    officeData.received_requests_30d ??
    perfSeries.reduce((acc, p) => acc + p.received, 0);
  const totalCompleted30d =
    officeData.completed_requests_30d ??
    perfSeries.reduce((acc, p) => acc + p.completed, 0);
  const completionRate30d =
    totalReceived30d > 0
      ? Math.round((totalCompleted30d / totalReceived30d) * 100)
      : 100;

  const departmentChartData = officeData.load_by_department.map((dep) => ({
    name: dep.name,
    Recebidas: dep.received_30d ?? dep.open_requests + (dep.completed_requests ?? 0),
    Finalizadas: dep.completed_30d ?? dep.completed_requests ?? 0,
    EmAberto: dep.open_requests,
  }));

  const resolutionReport = officeData.resolution_by_department || [];
  const overallAvgHours = officeData.overall_avg_resolution_hours ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
              Painel de Controle do Escritório Contábil
            </h1>
            {officeData.scoped_to_employee ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-semibold">
                <Filter className="w-3.5 h-3.5" />
                Filtrado pelo cadastro: {officeData.scoped_to_employee.employee_name}
                {officeData.scoped_to_employee.department_name
                  ? ` (${officeData.scoped_to_employee.department_name})`
                  : ''}
              </span>
            ) : officeData.filtered_department ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-sky-500/15 border border-sky-500/30 text-sky-700 dark:text-sky-300 text-xs font-semibold">
                <Building2 className="w-3.5 h-3.5" />
                Departamento: {officeData.filtered_department.name}
                {onChangeDepartmentFilter && (
                  <button
                    type="button"
                    onClick={() => onChangeDepartmentFilter('ALL')}
                    className="ml-1 underline hover:text-sky-900 dark:hover:text-sky-100 cursor-pointer"
                  >
                    Ver todos
                  </button>
                )}
              </span>
            ) : null}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {officeData.scoped_to_employee
              ? 'Exibindo exclusivamente clientes da sua carteira, solicitações atribuídas a você, obrigações e tarefas do seu departamento.'
              : officeData.filtered_department
                ? `Indicadores filtrados automaticamente pelo departamento ${officeData.filtered_department.name}. Use o seletor superior para visualizar todos os departamentos.`
                : 'Visão consolidada de SLAs, carteira de clientes, obrigações fiscais e distribuição de carga por departamento.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('reqs')}
            className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
          >
            Gerenciar Solicitações
          </button>
          <button
            type="button"
            onClick={() => onNavigate('native-hub')}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Comunicação e Agenda
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('clients')}
          className="text-left p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500/60 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-slate-500">
            <span>Clientes Ativos</span>
            <Building2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2">
            {officeData.clients}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            PF, MEI, Simples e Lucro Presumido/Real
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('reqs')}
          className="text-left p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-sky-500/60 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-slate-500">
            <span>Solicitações Abertas</span>
            <Clock className="w-4 h-4 text-sky-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2">
            {officeData.open_requests}
          </div>
          <div className="text-xs text-rose-500 mt-1">
            {officeData.late_requests} com SLA vencido • {officeData.at_risk_requests ?? 0} em risco
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('cal')}
          className="text-left p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-amber-500/60 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-slate-500">
            <span>Obrigações Pendentes</span>
            <AlertTriangle className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2">
            {officeData.pending_obligations}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            {officeData.reminders_sent_total ?? 0} alertas fiscais disparados
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('cal')}
          className="text-left p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-500/60 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-slate-500">
            <span>Tarefas Fiscais da Equipe</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-2">
            {officeData.open_fiscal_tasks ?? 0}
          </div>
          <div className="text-xs text-slate-400 mt-1">
            Geradas automaticamente antes do vencimento
          </div>
        </button>
      </div>

      {/* SLA Performance Charts by Department (Recharts) */}
      <SlaPerformanceSection
        resolutionByDepartment={resolutionReport}
        overallAvgResolutionHours={overallAvgHours}
        slaBreakdown={officeData.sla_breakdown}
        allDepartmentsResolution={officeData.all_departments_resolution}
        allDepartmentsAvgResolutionHours={officeData.all_departments_avg_resolution_hours}
        allDepartmentsSlaBreakdown={officeData.all_departments_sla_breakdown}
        filteredDepartment={officeData.filtered_department}
        onChangeDepartmentFilter={onChangeDepartmentFilter}
        onNavigate={onNavigate}
        onToast={onToast}
      />

      {/* Real-Time Team Online/Offline Availability (WebSocket) */}
      <TeamPresenceWidget
        employees={officeData.employees_workload || []}
        initialOnlineUserIds={officeData.team_presence?.online_user_ids || []}
        initialLastSeen={officeData.team_presence?.last_seen || {}}
        departmentFilter={departmentFilter || 'ALL'}
        departmentName={
          officeData.scoped_to_employee?.department_name ??
          officeData.filtered_department?.name ??
          null
        }
        currentUser={user}
        onNavigate={onNavigate}
      />

      {/* Live Team Activity Feed (Latest 5 Actions by Department) & Recent Requests */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5">
          <TeamActivityWidget
            initialItems={officeData.team_activity || []}
            departmentFilter={departmentFilter || 'ALL'}
            departmentName={
              officeData.scoped_to_employee?.department_name ??
              officeData.filtered_department?.name ??
              null
            }
            currentUser={user}
            onNavigate={onNavigate}
            onSelectRequest={onSelectRequest}
          />
        </div>

        <div className="lg:col-span-7 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FileText className="w-4 h-4 text-emerald-500" />
              Solicitações Recentes & SLA
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('reqs')}
              className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 cursor-pointer"
            >
              Abrir fila completa <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {(officeData.recent_requests || []).map((req) => (
              <button
                key={req.id}
                type="button"
                onClick={() => {
                  if (onSelectRequest) {
                    onSelectRequest(req.id);
                  } else {
                    onNavigate('reqs');
                  }
                }}
                className="w-full text-left py-3 flex flex-wrap items-center justify-between gap-3 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-lg transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-slate-400">#{req.protocol}</span>
                    <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {req.request_type_name}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {req.client_name} • Resp.: {req.assignee_name || 'Não atribuído'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {renderSlaBadge(req.sla_status)}
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {REQUEST_STATUS_LABELS[req.status] || req.status}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Comparative Performance Charts (Recharts - Last 30 Days) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-500" />
                Desempenho do Escritório (Últimos 30 Dias)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Comparativo de solicitações recebidas vs. finalizadas no período de 30 dias.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <div className="hidden sm:flex items-center gap-2 mr-1 text-xs">
                <span className="px-2.5 py-1 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 font-semibold">
                  Recebidas: {totalReceived30d}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold">
                  Finalizadas: {totalCompleted30d} ({completionRate30d}%)
                </span>
              </div>

              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 bg-slate-50 dark:bg-slate-950 text-xs">
                <button
                  type="button"
                  onClick={() => setChartMode('cumulative')}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    chartMode === 'cumulative'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Evolução Acumulada
                </button>
                <button
                  type="button"
                  onClick={() => setChartMode('daily')}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    chartMode === 'daily'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Volume Diário
                </button>
              </div>
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              {chartMode === 'cumulative' ? (
                <AreaChart data={perfSeries} margin={{ top: 10, right: 12, left: -16, bottom: 0 }}>
                  <defs>
                    <linearGradient id="colorReceived" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0284c7" stopOpacity={0.32} />
                      <stop offset="95%" stopColor="#0284c7" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="colorCompleted" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.2} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    interval={4}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#1e293b',
                      borderRadius: '0.5rem',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Area
                    type="monotone"
                    dataKey="cumulative_received"
                    name="Recebidas (Acumulado)"
                    stroke="#0284c7"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#colorReceived)"
                  />
                  <Area
                    type="monotone"
                    dataKey="cumulative_completed"
                    name="Finalizadas (Acumulado)"
                    stroke="#10b981"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#colorCompleted)"
                  />
                </AreaChart>
              ) : (
                <BarChart data={perfSeries} margin={{ top: 10, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.2} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    interval={4}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#1e293b',
                      borderRadius: '0.5rem',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="received"
                    name="Solicitações Recebidas"
                    fill="#0284c7"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="completed"
                    name="Solicitações Finalizadas"
                    fill="#10b981"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-4 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-amber-500" />
              Comparativo por Departamento (30d)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Volume recebido vs. finalizado em cada área contábil.
            </p>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={departmentChartData}
                margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.2} />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#1e293b',
                    borderRadius: '0.5rem',
                    color: '#f8fafc',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="Recebidas" name="Recebidas (30d)" fill="#0284c7" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Finalizadas" name="Finalizadas (30d)" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Department Load Overview */}
      <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-500" />
            Demanda por Departamento
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('deps')}
            className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 cursor-pointer"
          >
            Departamentos <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {officeData.load_by_department.map((dep) => (
            <button
              key={dep.department_id}
              type="button"
              onClick={() => onNavigate('reqs')}
              className="text-left p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 hover:border-emerald-500/50 transition-colors flex items-center justify-between cursor-pointer"
            >
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  {dep.name}
                </div>
                <div className="text-xs text-slate-500">
                  {dep.open_requests} solicitação(ões) ativa(s)
                </div>
              </div>
              {(dep.overdue_requests ?? 0) > 0 && (
                <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-400 text-xs font-semibold">
                  {dep.overdue_requests} vencida(s)
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
