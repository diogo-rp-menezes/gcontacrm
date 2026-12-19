import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDepartmentHealth,
  filterDepartments,
  formatAvgDepartmentResolution,
  normalizeDepartmentCode,
  normalizeDepartmentColor,
  summarizeDepartments,
  validateDepartmentInput,
} from './departmentsHub';
import type { Department } from '../types/crm';

const SAMPLE_DEPARTMENTS: Department[] = [
  {
    id: 'd1',
    code: 'FIS',
    name: 'Fiscal',
    description: 'Apuração tributária e obrigações acessórias.',
    color: 'amber',
    sla_target_pct: 90,
    manager_id: 'e1',
    manager_name: 'Marina Souza',
    active: true,
    employee_count: 2,
    absent_employees_count: 0,
    request_types_count: 1,
    active_request_types_count: 1,
    open_requests: 3,
    completed_requests: 4,
    late_requests: 0,
    at_risk_requests: 0,
    open_fiscal_tasks: 2,
    sla_compliance_pct: 100,
    avg_resolution_hours: 18,
  },
  {
    id: 'd2',
    code: 'DP',
    name: 'Departamento Pessoal',
    description: 'Folha, admissões e eSocial.',
    color: 'rose',
    sla_target_pct: 90,
    manager_id: 'e4',
    manager_name: 'João Alves',
    active: true,
    employee_count: 1,
    absent_employees_count: 1,
    request_types_count: 1,
    active_request_types_count: 1,
    open_requests: 2,
    completed_requests: 3,
    late_requests: 1,
    at_risk_requests: 0,
    open_fiscal_tasks: 1,
    sla_compliance_pct: 67,
    avg_resolution_hours: 48,
  },
  {
    id: 'd3',
    code: 'CTB',
    name: 'Contábil',
    description: 'Conciliação e balancetes.',
    color: 'emerald',
    sla_target_pct: 90,
    manager_id: null,
    manager_name: null,
    active: true,
    employee_count: 1,
    absent_employees_count: 0,
    request_types_count: 3,
    active_request_types_count: 3,
    open_requests: 0,
    completed_requests: 0,
    late_requests: 0,
    at_risk_requests: 0,
    open_fiscal_tasks: 0,
    sla_compliance_pct: null,
    avg_resolution_hours: null,
  },
  {
    id: 'd4',
    code: 'LEG',
    name: 'Legalização Antiga',
    color: 'slate',
    sla_target_pct: 85,
    manager_id: null,
    active: false,
    employee_count: 0,
    open_requests: 0,
    completed_requests: 0,
    late_requests: 0,
    at_risk_requests: 0,
    sla_compliance_pct: null,
  },
];

test('normalizeDepartmentCode and normalizeDepartmentColor sanitize inputs safely', () => {
  assert.equal(normalizeDepartmentCode('fiscál-01!'), 'FISCAL-01');
  assert.equal(normalizeDepartmentCode('Departamento Muito Longo 123'), 'DEPARTAMENTO');
  assert.equal(normalizeDepartmentColor('EMERALD'), 'emerald');
  assert.equal(normalizeDepartmentColor('neon-purple'), 'amber');
});

test('validateDepartmentInput enforces name, code, SLA bounds, and color allowlist', () => {
  assert.equal(validateDepartmentInput({ name: 'A' }), 'Informe o nome do departamento (mínimo 2 caracteres).');
  assert.equal(validateDepartmentInput({ name: 'Fiscal', code: 'A' }), 'A sigla do departamento deve ter ao menos 2 letras ou números.');
  assert.equal(validateDepartmentInput({ name: 'Fiscal', sla_target_pct: 40 }), 'A meta de SLA deve estar entre 50% e 100%.');
  assert.equal(validateDepartmentInput({ name: 'Fiscal', sla_target_pct: 105 }), 'A meta de SLA deve estar entre 50% e 100%.');
  assert.equal(validateDepartmentInput({ name: 'Fiscal', color: 'pink' }), 'Cor de identificação inválida.');
  assert.equal(
    validateDepartmentInput({
      name: 'Fiscal',
      code: 'FIS',
      description: 'Obrigações acessórias.',
      sla_target_pct: 92,
      color: 'amber',
    }),
    null,
  );
});

test('computeDepartmentHealth and formatAvgDepartmentResolution classify metrics accurately', () => {
  assert.equal(computeDepartmentHealth(SAMPLE_DEPARTMENTS[0]), 'healthy');
  assert.equal(computeDepartmentHealth(SAMPLE_DEPARTMENTS[1]), 'critical');
  assert.equal(computeDepartmentHealth(SAMPLE_DEPARTMENTS[2]), 'no_data');
  assert.equal(
    computeDepartmentHealth({
      open_requests: 1,
      completed_requests: 4,
      late_requests: 0,
      at_risk_requests: 1,
      sla_target_pct: 90,
      sla_compliance_pct: 88,
    }),
    'attention',
  );
  assert.equal(formatAvgDepartmentResolution(null), '—');
  assert.equal(formatAvgDepartmentResolution(18), '18h');
  assert.equal(formatAvgDepartmentResolution(48), '2,0d');
});

test('summarizeDepartments and filterDepartments aggregate KPIs and prioritize alerts', () => {
  const summary = summarizeDepartments(SAMPLE_DEPARTMENTS);
  assert.equal(summary.total_departments, 4);
  assert.equal(summary.active_count, 3);
  assert.equal(summary.inactive_count, 1);
  assert.equal(summary.without_manager_count, 1);
  assert.equal(summary.total_employees, 4);
  assert.equal(summary.total_absent_employees, 1);
  assert.equal(summary.total_services, 5);
  assert.equal(summary.total_open_requests, 5);
  assert.equal(summary.total_late_requests, 1);
  assert.equal(summary.total_open_fiscal_tasks, 3);
  assert.equal(summary.sla_alert_count, 1);
  assert.equal(summary.avg_sla_compliance_pct, 84);

  const byPriority = filterDepartments(SAMPLE_DEPARTMENTS, { sort: 'priority' });
  assert.deepEqual(
    byPriority.map((d) => d.id),
    ['d2', 'd3', 'd1', 'd4'],
  );

  const alertsOnly = filterDepartments(SAMPLE_DEPARTMENTS, { health: 'ALERT' });
  assert.deepEqual(alertsOnly.map((d) => d.id), ['d2']);

  const noManager = filterDepartments(SAMPLE_DEPARTMENTS, { status: 'NO_MANAGER' });
  assert.deepEqual(noManager.map((d) => d.id), ['d3']);

  const searchRes = filterDepartments(SAMPLE_DEPARTMENTS, { search: 'esocial' });
  assert.deepEqual(searchRes.map((d) => d.id), ['d2']);

  const byWorkload = filterDepartments(SAMPLE_DEPARTMENTS, { status: 'ACTIVE', sort: 'workload' });
  assert.deepEqual(byWorkload.map((d) => d.id), ['d1', 'd2', 'd3']);
});
