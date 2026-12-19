import test from 'node:test';
import assert from 'node:assert/strict';
import {
  abbreviateDepartmentName,
  buildSlaCsvContent,
  buildSlaDepartmentChartData,
  buildSlaDistributionChartData,
  computeSlaBreakdown,
  formatDeltaHours,
  formatHoursCompact,
  summarizeSlaPerformance,
} from './slaAnalytics';
import type { DepartmentResolutionMetric } from '../types/crm';

const SAMPLE_METRICS: DepartmentResolutionMetric[] = [
  {
    department_id: 'd-fiscal',
    department_name: 'Fiscal',
    completed_count: 6,
    open_count: 3,
    overdue_count: 0,
    avg_resolution_hours: 34.5,
    min_resolution_hours: 12.0,
    max_resolution_hours: 52.0,
    sla_target_hours: 48,
    sla_compliance_pct: 100,
    bottleneck_level: 'normal',
  },
  {
    department_id: 'd-contabil',
    department_name: 'Contábil',
    completed_count: 4,
    open_count: 2,
    overdue_count: 0,
    avg_resolution_hours: 60.0,
    min_resolution_hours: 42.0,
    max_resolution_hours: 72.0,
    sla_target_hours: 72,
    sla_compliance_pct: 85,
    bottleneck_level: 'attention',
  },
  {
    department_id: 'd-dp',
    department_name: 'Departamento Pessoal',
    completed_count: 3,
    open_count: 4,
    overdue_count: 2,
    avg_resolution_hours: 78.4,
    min_resolution_hours: 48.0,
    max_resolution_hours: 96.0,
    sla_target_hours: 72,
    sla_compliance_pct: 67,
    bottleneck_level: 'critical',
  },
];

test('computeSlaBreakdown classifies active open tickets and completed SLA compliance accurately', () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const breakdown = computeSlaBreakdown(
    [
      // Open & on time (> 24h left)
      { status: 'OPEN', due_at: '2026-12-17T12:00:00.000Z', closed_at: null },
      // In progress & at risk (< 24h left)
      { status: 'IN_PROGRESS', due_at: '2026-12-14T20:00:00.000Z', closed_at: null },
      // Open & late (due in the past)
      { status: 'OPEN', due_at: '2026-12-13T10:00:00.000Z', closed_at: null },
      // Waiting client -> paused
      { status: 'WAITING_CLIENT', due_at: '2026-12-13T10:00:00.000Z', closed_at: null },
      // Completed on time
      {
        status: 'DONE',
        due_at: '2026-12-12T12:00:00.000Z',
        closed_at: '2026-12-11T12:00:00.000Z',
      },
      // Completed on time (exact boundary)
      {
        status: 'DONE',
        due_at: '2026-12-12T12:00:00.000Z',
        closed_at: '2026-12-12T12:00:00.000Z',
      },
      // Completed late
      {
        status: 'DONE',
        due_at: '2026-12-10T12:00:00.000Z',
        closed_at: '2026-12-11T12:00:00.000Z',
      },
      // Cancelled should be ignored
      { status: 'CANCELLED', due_at: '2026-12-01T12:00:00.000Z', closed_at: null },
    ],
    now,
  );

  assert.equal(breakdown.on_time, 1);
  assert.equal(breakdown.at_risk, 1);
  assert.equal(breakdown.late, 1);
  assert.equal(breakdown.paused, 1);
  assert.equal(breakdown.total_open, 4);
  assert.equal(breakdown.completed_on_time, 2);
  assert.equal(breakdown.completed_late, 1);
  assert.equal(breakdown.completed_total, 3);
  assert.equal(breakdown.overall_compliance_pct, 67);
});

test('buildSlaDepartmentChartData sorts by avg_desc, compliance_asc, and volume_desc', () => {
  const byAvg = buildSlaDepartmentChartData(SAMPLE_METRICS, 'avg_desc');
  assert.deepEqual(
    byAvg.map((d) => d.department_id),
    ['d-dp', 'd-contabil', 'd-fiscal'],
  );
  assert.equal(byAvg[0].short_name, 'Depto. Pessoal');
  assert.equal(byAvg[0].delta_hours, 6.4);
  assert.equal(byAvg[0].status_label, 'Crítico');
  assert.equal(byAvg[2].delta_hours, -13.5);
  assert.equal(byAvg[2].status_label, 'Saudável');

  const byCompliance = buildSlaDepartmentChartData(SAMPLE_METRICS, 'compliance_asc');
  assert.deepEqual(
    byCompliance.map((d) => d.department_id),
    ['d-dp', 'd-contabil', 'd-fiscal'],
  );

  const byVolume = buildSlaDepartmentChartData(SAMPLE_METRICS, 'volume_desc');
  // Fiscal: 6+3=9, DP: 3+4=7, Contábil: 4+2=6
  assert.deepEqual(
    byVolume.map((d) => d.department_id),
    ['d-fiscal', 'd-dp', 'd-contabil'],
  );
});

test('buildSlaDistributionChartData returns percentage breakdown and handles zero total safely', () => {
  const empty = buildSlaDistributionChartData(null);
  assert.equal(empty.length, 4);
  assert.deepEqual(
    empty.map((s) => s.pct),
    [0, 0, 0, 0],
  );

  const populated = buildSlaDistributionChartData({
    on_time: 5,
    at_risk: 2,
    late: 2,
    paused: 1,
    total_open: 10,
    completed_on_time: 8,
    completed_late: 2,
    completed_total: 10,
    overall_compliance_pct: 80,
  });
  assert.deepEqual(
    populated.map((s) => s.pct),
    [50, 20, 20, 10],
  );
});

test('summarizeSlaPerformance identifies fastest department, top bottleneck, and counts within target', () => {
  const summary = summarizeSlaPerformance(SAMPLE_METRICS, 52.3);
  assert.equal(summary.overall_avg_hours, 52.3);
  assert.equal(summary.total_completed, 13);
  assert.equal(summary.total_open, 9);
  assert.equal(summary.total_overdue, 2);
  assert.equal(summary.departments_within_target, 2);
  assert.equal(summary.total_departments, 3);
  assert.equal(summary.fastest_department?.department_id, 'd-fiscal');
  assert.equal(summary.bottleneck_department?.department_id, 'd-dp');
});

test('formatting helpers and CSV builder produce clean pt-BR output', () => {
  assert.equal(abbreviateDepartmentName('Departamento Pessoal'), 'Depto. Pessoal');
  assert.equal(abbreviateDepartmentName('Fiscal'), 'Fiscal');
  assert.equal(formatHoursCompact(34.5), '34,5h');
  assert.equal(formatHoursCompact(0), '0,0h');
  assert.equal(formatDeltaHours(-12.5), '-12,5h da meta');
  assert.equal(formatDeltaHours(4.2), '+4,2h acima');
  assert.equal(formatDeltaHours(0), 'Na meta');

  const csv = buildSlaCsvContent(SAMPLE_METRICS);
  assert.ok(csv.startsWith('\uFEFF"Departamento";'));
  assert.ok(csv.includes('"Departamento Pessoal"'));
  assert.ok(csv.includes('"Gargalo Crítico"'));
});
