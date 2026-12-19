import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Download,
  Gauge,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatResolutionDuration } from '../lib/domain';
import {
  buildSlaCsvContent,
  buildSlaDepartmentChartData,
  buildSlaDistributionChartData,
  formatDeltaHours,
  formatHoursCompact,
  summarizeSlaPerformance,
  type SlaDepartmentChartDatum,
  type SlaDistributionDatum,
  type SlaSortMode,
} from '../lib/slaAnalytics';
import type {
  DashboardSlaBreakdown,
  DepartmentResolutionMetric,
} from '../types/crm';

interface SlaPerformanceSectionProps {
  resolutionByDepartment: DepartmentResolutionMetric[];
  overallAvgResolutionHours: number;
  slaBreakdown?: DashboardSlaBreakdown;
  allDepartmentsResolution?: DepartmentResolutionMetric[];
  allDepartmentsAvgResolutionHours?: number;
  allDepartmentsSlaBreakdown?: DashboardSlaBreakdown;
  filteredDepartment?: { id: string; name: string } | null;
  onChangeDepartmentFilter?: (deptId: string) => void;
  onNavigate: (view: string) => void;
  onToast?: (msg: string) => void;
}

interface TooltipEntry<T> {
  payload?: T;
  value?: number;
  name?: string;
}

interface CustomTooltipProps<T> {
  active?: boolean;
  payload?: TooltipEntry<T>[];
}

const SlaTimeTooltip: React.FC<CustomTooltipProps<SlaDepartmentChartDatum>> = ({
  active,
  payload,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  const statusTone =
    row.bottleneck_level === 'critical'
      ? 'text-rose-600 dark:text-rose-400'
      : row.bottleneck_level === 'attention'
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-emerald-600 dark:text-emerald-400';

  return (
    <div className="min-w-[220px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 shadow-lg text-xs text-slate-700 dark:text-slate-200">
      <div className="flex items-center justify-between gap-3 pb-2 border-b border-slate-200 dark:border-slate-800">
        <span className="font-bold text-slate-900 dark:text-white">{row.department_name}</span>
        <span className={`font-semibold ${statusTone}`}>{row.status_label}</span>
      </div>
      <div className="mt-2 space-y-1.5 font-mono tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="font-sans text-slate-500 dark:text-slate-400">Tempo Médio</span>
          <span className="font-bold text-slate-900 dark:text-white">
            {formatResolutionDuration(row.avg_hours)} ({formatHoursCompact(row.avg_hours)})
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="font-sans text-slate-500 dark:text-slate-400">Meta de SLA</span>
          <span className="text-slate-700 dark:text-slate-300">{row.sla_target_hours}h</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="font-sans text-slate-500 dark:text-slate-400">Desvio</span>
          <span className={row.delta_hours > 0 ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-emerald-600 dark:text-emerald-400 font-semibold'}>
            {row.completed_count > 0 ? formatDeltaHours(row.delta_hours) : 'Sem concluídas'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="font-sans text-slate-500 dark:text-slate-400">Mín / Máx</span>
          <span className="text-slate-600 dark:text-slate-300">
            {row.completed_count > 0
              ? `${formatResolutionDuration(row.min_hours)} / ${formatResolutionDuration(row.max_hours)}`
              : '—'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4 pt-1.5 border-t border-slate-200 dark:border-slate-800">
          <span className="font-sans text-slate-500 dark:text-slate-400">Cumprimento SLA</span>
          <span className="font-semibold text-slate-900 dark:text-white">
            {row.sla_compliance_pct}%
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="font-sans text-slate-500 dark:text-slate-400">Volume</span>
          <span className="text-slate-600 dark:text-slate-300">
            {row.completed_count} concl. · {row.open_count} abertas
            {row.overdue_count > 0 ? ` · ${row.overdue_count} venc.` : ''}
          </span>
        </div>
      </div>
    </div>
  );
};

const SlaComplianceTooltip: React.FC<CustomTooltipProps<SlaDepartmentChartDatum>> = ({
  active,
  payload,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  return (
    <div className="min-w-[200px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 shadow-lg text-xs text-slate-700 dark:text-slate-200">
      <div className="font-bold text-slate-900 dark:text-white pb-1.5 border-b border-slate-200 dark:border-slate-800">
        {row.department_name}
      </div>
      <div className="mt-1.5 space-y-1 font-mono tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="font-sans text-slate-500 dark:text-slate-400">No Prazo (SLA)</span>
          <span className="font-bold text-slate-900 dark:text-white">{row.sla_compliance_pct}%</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="font-sans text-slate-500 dark:text-slate-400">Uso da Meta</span>
          <span>{row.utilization_pct}%</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="font-sans text-slate-500 dark:text-slate-400">Finalizadas</span>
          <span>{row.completed_count}</span>
        </div>
      </div>
    </div>
  );
};

const SlaDistributionTooltip: React.FC<CustomTooltipProps<SlaDistributionDatum>> = ({
  active,
  payload,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0]?.payload;
  if (!item) return null;

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 shadow-lg text-xs text-slate-700 dark:text-slate-200">
      <div className="font-semibold text-slate-900 dark:text-white">{item.label}</div>
      <div className="mt-0.5 font-mono tabular-nums text-slate-600 dark:text-slate-300">
        {item.value} solicitação(ões) · {item.pct}%
      </div>
    </div>
  );
};

export const SlaPerformanceSection: React.FC<SlaPerformanceSectionProps> = ({
  resolutionByDepartment,
  overallAvgResolutionHours,
  slaBreakdown,
  allDepartmentsResolution,
  allDepartmentsAvgResolutionHours,
  allDepartmentsSlaBreakdown,
  filteredDepartment,
  onChangeDepartmentFilter,
  onNavigate,
  onToast,
}) => {
  const canCompareAll =
    Array.isArray(allDepartmentsResolution) && allDepartmentsResolution.length > 1;
  const isFilteredToSingleDept = Boolean(filteredDepartment && canCompareAll);

  const [scopeMode, setScopeMode] = useState<'all' | 'filtered'>('all');
  const [sortMode, setSortMode] = useState<SlaSortMode>('avg_desc');
  const [companionView, setCompanionView] = useState<'compliance' | 'distribution'>('compliance');

  const activeScope: 'all' | 'filtered' =
    canCompareAll && (scopeMode === 'all' || !filteredDepartment) ? 'all' : 'filtered';

  const activeMetrics = useMemo(() => {
    if (activeScope === 'all' && allDepartmentsResolution) {
      return allDepartmentsResolution;
    }
    return resolutionByDepartment;
  }, [activeScope, allDepartmentsResolution, resolutionByDepartment]);

  const activeOverallAvg =
    activeScope === 'all' && typeof allDepartmentsAvgResolutionHours === 'number'
      ? allDepartmentsAvgResolutionHours
      : overallAvgResolutionHours;

  const activeBreakdown =
    activeScope === 'all' && allDepartmentsSlaBreakdown
      ? allDepartmentsSlaBreakdown
      : slaBreakdown;

  const chartData = useMemo(
    () => buildSlaDepartmentChartData(activeMetrics, sortMode),
    [activeMetrics, sortMode],
  );

  const distributionData = useMemo(
    () => buildSlaDistributionChartData(activeBreakdown),
    [activeBreakdown],
  );

  const nonZeroDistribution = useMemo(
    () => distributionData.filter((item) => item.value > 0),
    [distributionData],
  );

  const summary = useMemo(
    () => summarizeSlaPerformance(activeMetrics, activeOverallAvg, activeBreakdown),
    [activeMetrics, activeOverallAvg, activeBreakdown],
  );

  const handleExportCsv = () => {
    if (activeMetrics.length === 0) return;
    const csv = buildSlaCsvContent(activeMetrics);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `desempenho-sla-departamentos-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onToast?.('Relatório de desempenho de SLA exportado em CSV!');
  };

  const handleSelectDepartment = (deptId: string) => {
    if (canCompareAll && onChangeDepartmentFilter) {
      const nextDept = filteredDepartment?.id === deptId ? 'ALL' : deptId;
      onChangeDepartmentFilter(nextDept);
      return;
    }
    onNavigate('reqs');
  };

  const complianceTone =
    summary.overall_compliance_pct >= 90
      ? 'text-emerald-600 dark:text-emerald-400'
      : summary.overall_compliance_pct >= 75
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-rose-600 dark:text-rose-400';

  return (
    <section
      aria-labelledby="sla-performance-heading"
      data-testid="sla-performance-section"
      className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden"
    >
      {/* Top Header Bar */}
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-[240px] flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Gauge className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <h2
              id="sla-performance-heading"
              className="text-sm font-bold text-slate-900 dark:text-white tracking-tight"
            >
              Desempenho de SLA por Departamento
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Tempo médio de atendimento vs. meta de SLA e cumprimento por área.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isFilteredToSingleDept && (
            <div
              role="group"
              aria-label="Escopo do comparativo de SLA"
              className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 bg-slate-50 dark:bg-slate-950 text-xs"
            >
              <button
                type="button"
                aria-pressed={activeScope === 'all'}
                onClick={() => setScopeMode('all')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  activeScope === 'all'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Todos os Deptos
              </button>
              <button
                type="button"
                aria-pressed={activeScope === 'filtered'}
                onClick={() => setScopeMode('filtered')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  activeScope === 'filtered'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Somente {filteredDepartment?.name}
              </button>
            </div>
          )}

          <label className="sr-only" htmlFor="sla-sort-select">
            Ordenar departamentos
          </label>
          <select
            id="sla-sort-select"
            aria-label="Ordenar departamentos"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SlaSortMode)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <option value="avg_desc">Ordenar: Maior Tempo Médio</option>
            <option value="compliance_asc">Ordenar: Menor SLA (%)</option>
            <option value="volume_desc">Ordenar: Maior Volume</option>
          </select>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={activeMetrics.length === 0}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            Exportar CSV
          </button>
        </div>
      </div>

      {/* Empty State */}
      {chartData.length === 0 ? (
        <div className="p-8 text-center space-y-2">
          <p className="text-sm font-semibold text-slate-900 dark:text-white">
            Ainda não há dados de SLA para os filtros selecionados
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Assim que solicitações forem abertas ou concluídas neste escopo, o tempo médio de atendimento por departamento será exibido aqui.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('reqs')}
            className="mt-2 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
          >
            Abrir Fila de Solicitações
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : (
        <>
          {/* Compact Tabular KPI Strip (hairline dividers, no nested card boxes) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40">
            <div className="px-5 py-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Tempo Médio Geral
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {formatResolutionDuration(summary.overall_avg_hours)}
                </span>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {formatHoursCompact(summary.overall_avg_hours)}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {summary.total_completed} concluída(s) · {summary.total_open} em aberto
              </div>
            </div>

            <div className="px-5 py-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Cumprimento de SLA
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className={`text-xl font-bold font-mono tabular-nums ${complianceTone}`}>
                  {summary.overall_compliance_pct}%
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">meta 90%</span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {summary.departments_within_target}/{summary.total_departments} depto(s) dentro da meta
              </div>
            </div>

            <div className="px-5 py-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Departamento Mais Ágil
              </div>
              <div className="mt-1 flex items-baseline gap-2 min-w-0">
                <span className="text-base font-bold text-slate-900 dark:text-white truncate">
                  {summary.fastest_department?.department_name || '—'}
                </span>
                {summary.fastest_department && (
                  <span className="text-xs font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                    {formatHoursCompact(summary.fastest_department.avg_resolution_hours)}
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {summary.fastest_department
                  ? `Meta ${summary.fastest_department.sla_target_hours}h · ${summary.fastest_department.sla_compliance_pct}% no prazo`
                  : 'Sem atendimentos finalizados'}
              </div>
            </div>

            <div className="px-5 py-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Ponto de Atenção
              </div>
              <div className="mt-1 flex items-baseline gap-2 min-w-0">
                <span className="text-base font-bold text-slate-900 dark:text-white truncate">
                  {summary.bottleneck_department?.department_name || '—'}
                </span>
                {summary.bottleneck_department && (
                  <span
                    className={`text-xs font-semibold shrink-0 ${
                      summary.bottleneck_department.bottleneck_level === 'critical'
                        ? 'text-rose-600 dark:text-rose-400'
                        : summary.bottleneck_department.bottleneck_level === 'attention'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {summary.bottleneck_department.bottleneck_level === 'critical'
                      ? 'Crítico'
                      : summary.bottleneck_department.bottleneck_level === 'attention'
                        ? 'Atenção'
                        : 'Saudável'}
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                {summary.bottleneck_department
                  ? `${formatHoursCompact(summary.bottleneck_department.avg_resolution_hours)} vs meta ${summary.bottleneck_department.sla_target_hours}h · ${summary.bottleneck_department.overdue_count} venc.`
                  : 'Sem gargalos detectados'}
              </div>
            </div>
          </div>

          {/* Primary & Companion Recharts Grid */}
          <div className="p-5 grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Primary Chart: Avg Service Time vs SLA Target by Department */}
            <div className="xl:col-span-7 space-y-3 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    Tempo Médio de Atendimento vs. Meta de SLA (horas)
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {canCompareAll
                      ? 'Clique em uma barra para filtrar o painel por departamento.'
                      : 'Comparação direta entre o tempo médio real e o prazo de SLA.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
                    Saudável
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
                    Atenção
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-rose-600" />
                    Crítico
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-slate-400/70" />
                    Meta SLA
                  </span>
                </div>
              </div>

              <div className="h-[270px] w-full min-w-0" data-testid="sla-avg-time-chart">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <ComposedChart
                    data={chartData}
                    margin={{ top: 18, right: 80, left: -6, bottom: 8 }}
                    barGap={6}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke="#64748b"
                      opacity={0.2}
                    />
                    <XAxis
                      dataKey="short_name"
                      tick={{ fontSize: 12, fill: '#64748b', fontWeight: 500 }}
                      axisLine={{ stroke: '#475569', opacity: 0.3 }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      axisLine={false}
                      tickLine={false}
                      unit="h"
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
                      content={<SlaTimeTooltip />}
                    />
                    {summary.overall_avg_hours > 0 && (
                      <ReferenceLine
                        y={summary.overall_avg_hours}
                        stroke="#0284c7"
                        strokeDasharray="5 4"
                        strokeWidth={1.5}
                        label={{
                          value: `Média ${formatHoursCompact(summary.overall_avg_hours)}`,
                          position: 'right',
                          fill: '#0284c7',
                          fontSize: 11,
                          fontWeight: 600,
                        }}
                      />
                    )}
                    <Bar
                      dataKey="avg_hours"
                      name="Tempo Médio (h)"
                      maxBarSize={42}
                      radius={[5, 5, 0, 0]}
                      className="cursor-pointer"
                      onClick={(entry) => {
                        const raw = entry as unknown as {
                          department_id?: string;
                          payload?: SlaDepartmentChartDatum;
                        };
                        const deptId = raw?.department_id ?? raw?.payload?.department_id;
                        if (deptId) handleSelectDepartment(deptId);
                      }}
                    >
                      {chartData.map((entry) => (
                        <Cell
                          key={entry.department_id}
                          fill={entry.bar_color}
                        />
                      ))}
                    </Bar>
                    <Bar
                      dataKey="sla_target_hours"
                      name="Meta SLA (h)"
                      maxBarSize={42}
                      fill="#94a3b8"
                      fillOpacity={0.5}
                      radius={[5, 5, 0, 0]}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Companion Chart: Compliance Rate (%) OR SLA Status Distribution */}
            <div className="xl:col-span-5 space-y-3 min-w-0 xl:border-l xl:border-slate-200 xl:dark:border-slate-800 xl:pl-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  {companionView === 'compliance'
                    ? 'Cumprimento de SLA (%)'
                    : 'Saúde da Fila Ativa (SLA)'}
                </h3>

                <div
                  role="tablist"
                  aria-label="Alternar gráfico complementar de SLA"
                  className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 bg-slate-50 dark:bg-slate-950 text-[11px]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={companionView === 'compliance'}
                    onClick={() => setCompanionView('compliance')}
                    className={`px-2 py-1 rounded font-semibold transition-colors cursor-pointer ${
                      companionView === 'compliance'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Cumprimento %
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={companionView === 'distribution'}
                    onClick={() => setCompanionView('distribution')}
                    className={`px-2 py-1 rounded font-semibold transition-colors cursor-pointer ${
                      companionView === 'distribution'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Status da Fila
                  </button>
                </div>
              </div>

              <div className="h-[270px] w-full min-w-0" data-testid="sla-companion-chart">
                {companionView === 'compliance' ? (
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <BarChart
                      data={chartData}
                      layout="vertical"
                      margin={{ top: 14, right: 20, left: 6, bottom: 8 }}
                    >
                      <CartesianGrid
                        strokeDasharray="3 3"
                        horizontal={false}
                        stroke="#64748b"
                        opacity={0.2}
                      />
                      <XAxis
                        type="number"
                        domain={[0, 100]}
                        tick={{ fontSize: 11, fill: '#64748b' }}
                        axisLine={false}
                        tickLine={false}
                        unit="%"
                      />
                      <YAxis
                        type="category"
                        dataKey="short_name"
                        width={96}
                        tick={{ fontSize: 11, fill: '#64748b', fontWeight: 500 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
                        content={<SlaComplianceTooltip />}
                      />
                      <ReferenceLine
                        x={90}
                        stroke="#10b981"
                        strokeDasharray="4 4"
                        strokeWidth={1.5}
                        label={{
                          value: '90%',
                          position: 'top',
                          fill: '#10b981',
                          fontSize: 10,
                          fontWeight: 600,
                        }}
                      />
                      <Bar
                        dataKey="sla_compliance_pct"
                        name="Cumprimento SLA (%)"
                        barSize={22}
                        radius={[0, 5, 5, 0]}
                      >
                        {chartData.map((entry) => (
                          <Cell key={entry.department_id} fill={entry.compliance_color} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : nonZeroDistribution.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center px-4">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      Fila ativa zerada
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Não há solicitações em aberto neste escopo no momento.
                    </span>
                  </div>
                ) : (
                  <div className="h-full grid grid-cols-1 sm:grid-cols-12 items-center gap-3">
                    <div className="sm:col-span-6 h-[210px] w-full relative">
                      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                        <PieChart>
                          <Pie
                            data={nonZeroDistribution}
                            dataKey="value"
                            nameKey="label"
                            cx="50%"
                            cy="50%"
                            innerRadius={52}
                            outerRadius={78}
                            paddingAngle={3}
                            stroke="none"
                          >
                            {nonZeroDistribution.map((segment) => (
                              <Cell key={segment.key} fill={segment.color} />
                            ))}
                          </Pie>
                          <Tooltip content={<SlaDistributionTooltip />} />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                        <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                          {activeBreakdown?.total_open ?? summary.total_open}
                        </span>
                        <span className="text-[10px] uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400">
                          Em aberto
                        </span>
                      </div>
                    </div>

                    <div className="sm:col-span-6 space-y-2.5">
                      {distributionData.map((segment) => (
                        <div
                          key={segment.key}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-sm shrink-0"
                              style={{ backgroundColor: segment.color }}
                            />
                            <span className="text-slate-700 dark:text-slate-300 truncate">
                              {segment.label}
                            </span>
                          </div>
                          <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white shrink-0">
                            {segment.value}{' '}
                            <span className="font-normal text-slate-500 dark:text-slate-400">
                              ({segment.pct}%)
                            </span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* High-Density Department SLA Table */}
          <div className="border-t border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pl-5 pr-3 font-semibold">Departamento</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Tempo Médio</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Mín / Máx</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Meta SLA</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Desvio</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Cumprimento</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Fila Ativa</th>
                  <th className="py-2.5 pl-3 pr-5 font-semibold text-right">Diagnóstico</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
                {chartData.map((row) => {
                  const isActiveFilter = filteredDepartment?.id === row.department_id;
                  const statusTone =
                    row.bottleneck_level === 'critical'
                      ? 'text-rose-600 dark:text-rose-400'
                      : row.bottleneck_level === 'attention'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400';

                  return (
                    <tr
                      key={row.department_id}
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${
                        isActiveFilter ? 'bg-sky-50/60 dark:bg-sky-950/20' : ''
                      }`}
                    >
                      <td className="py-2.5 pl-5 pr-3">
                        <button
                          type="button"
                          onClick={() => handleSelectDepartment(row.department_id)}
                          className="text-left group cursor-pointer"
                        >
                          <div className="font-semibold text-slate-900 dark:text-white group-hover:text-emerald-600 dark:group-hover:text-emerald-400 transition-colors flex items-center gap-1.5">
                            <span>{row.department_name}</span>
                            {isActiveFilter && (
                              <span className="text-[10px] font-medium text-sky-600 dark:text-sky-400">
                                · Filtro ativo
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            {row.completed_count} finalizada(s)
                          </div>
                        </button>
                      </td>

                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div className="font-bold text-slate-900 dark:text-white">
                          {formatResolutionDuration(row.avg_hours)}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          {formatHoursCompact(row.avg_hours)}
                        </div>
                      </td>

                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {row.completed_count > 0
                          ? `${formatResolutionDuration(row.min_hours)} / ${formatResolutionDuration(row.max_hours)}`
                          : '—'}
                      </td>

                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {row.sla_target_hours}h
                      </td>

                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-medium ${
                          row.completed_count === 0
                            ? 'text-slate-400'
                            : row.delta_hours > 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {row.completed_count > 0 ? formatDeltaHours(row.delta_hours) : '—'}
                      </td>

                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <div className="w-14 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.min(100, Math.max(0, row.sla_compliance_pct))}%`,
                                backgroundColor: row.compliance_color,
                              }}
                            />
                          </div>
                          <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200 w-9 text-right">
                            {row.sla_compliance_pct}%
                          </span>
                        </div>
                      </td>

                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {row.open_count}
                        </span>
                        {row.overdue_count > 0 && (
                          <span className="ml-1.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                            · {row.overdue_count} venc.
                          </span>
                        )}
                      </td>

                      <td className={`py-2.5 pl-3 pr-5 text-right font-semibold ${statusTone}`}>
                        {row.status_label}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
};
