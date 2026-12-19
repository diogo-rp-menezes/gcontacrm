import { computeSlaStatus, formatResolutionDuration } from './domain';
import type {
  DashboardSlaBreakdown,
  DepartmentResolutionMetric,
  RequestStatus,
} from '../types/crm';

export type SlaSortMode = 'avg_desc' | 'compliance_asc' | 'volume_desc';

export interface SlaBreakdownInputRequest {
  status: RequestStatus;
  due_at: string;
  closed_at: string | null;
}

export interface SlaDepartmentChartDatum {
  department_id: string;
  department_name: string;
  short_name: string;
  avg_hours: number;
  min_hours: number;
  max_hours: number;
  sla_target_hours: number;
  delta_hours: number;
  utilization_pct: number;
  sla_compliance_pct: number;
  completed_count: number;
  open_count: number;
  overdue_count: number;
  total_volume: number;
  bottleneck_level: 'normal' | 'attention' | 'critical';
  status_label: 'Saudável' | 'Atenção' | 'Crítico';
  bar_color: string;
  compliance_color: string;
}

export interface SlaDistributionDatum {
  key: 'on_time' | 'at_risk' | 'late' | 'paused';
  label: string;
  value: number;
  pct: number;
  color: string;
}

export interface SlaPerformanceSummary {
  overall_avg_hours: number;
  overall_compliance_pct: number;
  total_completed: number;
  total_open: number;
  total_overdue: number;
  departments_within_target: number;
  total_departments: number;
  fastest_department: DepartmentResolutionMetric | null;
  bottleneck_department: DepartmentResolutionMetric | null;
}

export function computeSlaBreakdown(
  requests: SlaBreakdownInputRequest[],
  now: Date = new Date(),
): DashboardSlaBreakdown {
  let onTime = 0;
  let atRisk = 0;
  let late = 0;
  let paused = 0;
  let completedOnTime = 0;
  let completedLate = 0;

  for (const r of requests) {
    if (r.status === 'CANCELLED') continue;

    if (r.status === 'DONE') {
      if (r.closed_at) {
        const closedMs = new Date(r.closed_at).getTime();
        const dueMs = new Date(r.due_at).getTime();
        if (!Number.isNaN(closedMs) && !Number.isNaN(dueMs)) {
          if (closedMs <= dueMs) {
            completedOnTime += 1;
          } else {
            completedLate += 1;
          }
        }
      }
      continue;
    }

    const sla = computeSlaStatus(r.status, r.due_at, now);
    if (sla === 'late') late += 1;
    else if (sla === 'at_risk') atRisk += 1;
    else if (sla === 'paused') paused += 1;
    else onTime += 1;
  }

  const totalOpen = onTime + atRisk + late + paused;
  const completedTotal = completedOnTime + completedLate;
  const overallCompliancePct =
    completedTotal > 0 ? Math.round((completedOnTime / completedTotal) * 100) : 100;

  return {
    on_time: onTime,
    at_risk: atRisk,
    late,
    paused,
    total_open: totalOpen,
    completed_on_time: completedOnTime,
    completed_late: completedLate,
    completed_total: completedTotal,
    overall_compliance_pct: overallCompliancePct,
  };
}

export function abbreviateDepartmentName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length <= 16) return trimmed;
  if (/^departamento\s+/i.test(trimmed)) {
    return trimmed.replace(/^departamento\s+/i, 'Depto. ');
  }
  return `${trimmed.slice(0, 14).trimEnd()}…`;
}

export function getBottleneckColor(level: 'normal' | 'attention' | 'critical'): string {
  if (level === 'critical') return '#e11d48';
  if (level === 'attention') return '#d97706';
  return '#10b981';
}

export function getComplianceColor(pct: number): string {
  if (pct >= 90) return '#10b981';
  if (pct >= 75) return '#d97706';
  return '#e11d48';
}

export function getBottleneckLabel(
  level: 'normal' | 'attention' | 'critical',
): 'Saudável' | 'Atenção' | 'Crítico' {
  if (level === 'critical') return 'Crítico';
  if (level === 'attention') return 'Atenção';
  return 'Saudável';
}

export function formatHoursCompact(hours: number): string {
  if (!Number.isFinite(hours) || hours <= 0) return '0,0h';
  return `${hours.toFixed(1).replace('.', ',')}h`;
}

export function formatDeltaHours(deltaHours: number): string {
  if (!Number.isFinite(deltaHours) || deltaHours === 0) return 'Na meta';
  const abs = Math.abs(deltaHours).toFixed(1).replace('.', ',');
  return deltaHours < 0 ? `-${abs}h da meta` : `+${abs}h acima`;
}

export function buildSlaDepartmentChartData(
  metrics: DepartmentResolutionMetric[],
  sortBy: SlaSortMode = 'avg_desc',
): SlaDepartmentChartDatum[] {
  const mapped: SlaDepartmentChartDatum[] = metrics.map((m) => {
    const target = m.sla_target_hours > 0 ? m.sla_target_hours : 72;
    const avg = Number.isFinite(m.avg_resolution_hours) ? m.avg_resolution_hours : 0;
    const delta =
      m.completed_count > 0 ? Math.round((avg - target) * 10) / 10 : 0;
    const utilization =
      m.completed_count > 0 && target > 0 ? Math.round((avg / target) * 100) : 0;

    return {
      department_id: m.department_id,
      department_name: m.department_name,
      short_name: abbreviateDepartmentName(m.department_name),
      avg_hours: avg,
      min_hours: m.min_resolution_hours,
      max_hours: m.max_resolution_hours,
      sla_target_hours: target,
      delta_hours: delta,
      utilization_pct: utilization,
      sla_compliance_pct: m.sla_compliance_pct,
      completed_count: m.completed_count,
      open_count: m.open_count,
      overdue_count: m.overdue_count,
      total_volume: m.completed_count + m.open_count,
      bottleneck_level: m.bottleneck_level,
      status_label: getBottleneckLabel(m.bottleneck_level),
      bar_color: getBottleneckColor(m.bottleneck_level),
      compliance_color: getComplianceColor(m.sla_compliance_pct),
    };
  });

  mapped.sort((a, b) => {
    if (sortBy === 'compliance_asc') {
      if (a.sla_compliance_pct !== b.sla_compliance_pct) {
        return a.sla_compliance_pct - b.sla_compliance_pct;
      }
      return b.avg_hours - a.avg_hours;
    }
    if (sortBy === 'volume_desc') {
      if (b.total_volume !== a.total_volume) {
        return b.total_volume - a.total_volume;
      }
      return b.avg_hours - a.avg_hours;
    }
    if (b.avg_hours !== a.avg_hours) {
      return b.avg_hours - a.avg_hours;
    }
    return b.overdue_count - a.overdue_count;
  });

  return mapped;
}

export function buildSlaDistributionChartData(
  breakdown?: DashboardSlaBreakdown | null,
): SlaDistributionDatum[] {
  const safe: DashboardSlaBreakdown = breakdown ?? {
    on_time: 0,
    at_risk: 0,
    late: 0,
    paused: 0,
    total_open: 0,
    completed_on_time: 0,
    completed_late: 0,
    completed_total: 0,
    overall_compliance_pct: 100,
  };

  const total = safe.total_open;
  const pctOf = (count: number) => (total > 0 ? Math.round((count / total) * 100) : 0);

  return [
    { key: 'on_time', label: 'No Prazo', value: safe.on_time, pct: pctOf(safe.on_time), color: '#10b981' },
    { key: 'at_risk', label: 'Em Risco (<24h)', value: safe.at_risk, pct: pctOf(safe.at_risk), color: '#d97706' },
    { key: 'late', label: 'SLA Vencido', value: safe.late, pct: pctOf(safe.late), color: '#e11d48' },
    { key: 'paused', label: 'SLA Pausado', value: safe.paused, pct: pctOf(safe.paused), color: '#64748b' },
  ];
}

export function summarizeSlaPerformance(
  metrics: DepartmentResolutionMetric[],
  overallAvgHours: number,
  breakdown?: DashboardSlaBreakdown | null,
): SlaPerformanceSummary {
  const totalCompleted = metrics.reduce((acc, m) => acc + m.completed_count, 0);
  const totalOpen = metrics.reduce((acc, m) => acc + m.open_count, 0);
  const totalOverdue = metrics.reduce((acc, m) => acc + m.overdue_count, 0);

  const weightedCompliance =
    breakdown && breakdown.completed_total > 0
      ? breakdown.overall_compliance_pct
      : totalCompleted > 0
        ? Math.round(
            metrics.reduce((acc, m) => acc + m.sla_compliance_pct * m.completed_count, 0) /
              totalCompleted,
          )
        : 100;

  const withCompleted = metrics.filter((m) => m.completed_count > 0 && m.avg_resolution_hours > 0);
  const fastest =
    withCompleted.length > 0
      ? [...withCompleted].sort((a, b) => a.avg_resolution_hours - b.avg_resolution_hours)[0]
      : null;

  const bottleneckOrder: Record<'critical' | 'attention' | 'normal', number> = {
    critical: 3,
    attention: 2,
    normal: 1,
  };
  const bottleneck =
    metrics.length > 0
      ? [...metrics].sort((a, b) => {
          const rankDiff = bottleneckOrder[b.bottleneck_level] - bottleneckOrder[a.bottleneck_level];
          if (rankDiff !== 0) return rankDiff;
          if (b.avg_resolution_hours !== a.avg_resolution_hours) {
            return b.avg_resolution_hours - a.avg_resolution_hours;
          }
          return b.overdue_count - a.overdue_count;
        })[0]
      : null;

  const withinTarget = metrics.filter(
    (m) => m.completed_count === 0 || m.avg_resolution_hours <= m.sla_target_hours,
  ).length;

  return {
    overall_avg_hours: overallAvgHours,
    overall_compliance_pct: weightedCompliance,
    total_completed: totalCompleted,
    total_open: totalOpen,
    total_overdue: totalOverdue,
    departments_within_target: withinTarget,
    total_departments: metrics.length,
    fastest_department: fastest,
    bottleneck_department: bottleneck,
  };
}

export function buildSlaCsvContent(metrics: DepartmentResolutionMetric[]): string {
  const header = [
    'Departamento',
    'Tempo Médio',
    'Tempo Médio (h)',
    'Tempo Mínimo (h)',
    'Tempo Máximo (h)',
    'Meta SLA (h)',
    'Cumprimento SLA (%)',
    'Finalizadas',
    'Em Aberto',
    'Vencidas',
    'Diagnóstico',
  ];

  const rows = metrics.map((r) => [
    r.department_name,
    formatResolutionDuration(r.avg_resolution_hours),
    r.avg_resolution_hours.toFixed(1).replace('.', ','),
    r.min_resolution_hours.toFixed(1).replace('.', ','),
    r.max_resolution_hours.toFixed(1).replace('.', ','),
    String(r.sla_target_hours),
    `${r.sla_compliance_pct}%`,
    String(r.completed_count),
    String(r.open_count),
    String(r.overdue_count),
    r.bottleneck_level === 'critical'
      ? 'Gargalo Crítico'
      : r.bottleneck_level === 'attention'
        ? 'Atenção'
        : 'Saudável',
  ]);

  return (
    '\uFEFF' +
    [header, ...rows]
      .map((cols) => cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(';'))
      .join('\n')
  );
}
