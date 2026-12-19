import test from 'node:test';
import assert from 'node:assert/strict';
import type { Employee } from '../types/crm';
import {
  computeCrcAlert,
  computeWorkloadMetrics,
  filterTeamMembers,
  findReassignmentCandidates,
  formatCrcDisplay,
  summarizeTeamHub,
  validateEmployeeInput,
} from './teamHub';

const TODAY = '2026-12-18';

function makeEmployee(overrides: Partial<Employee>): Employee {
  return {
    id: overrides.id || 'emp-1',
    user_id: overrides.user_id || 'usr-1',
    name: overrides.name || 'Colaborador Teste',
    email: overrides.email || 'teste@escritorio.com',
    department_id: overrides.department_id || 'dep-fiscal',
    department_name: overrides.department_name || 'Fiscal',
    role: overrides.role || 'employee',
    system_role: overrides.system_role || 'employee',
    role_title: overrides.role_title || 'Analista Fiscal',
    crc_number: overrides.crc_number ?? null,
    crc_uf: overrides.crc_uf ?? null,
    crc_status: overrides.crc_status ?? 'NOT_REQUIRED',
    crc_expires_at: overrides.crc_expires_at ?? null,
    absent: Boolean(overrides.absent),
    max_concurrent: overrides.max_concurrent !== undefined ? overrides.max_concurrent : 8,
    active: overrides.active !== undefined ? overrides.active : true,
    is_manager: Boolean(overrides.is_manager),
    view_all_scope: Boolean(overrides.view_all_scope),
    open_requests: overrides.open_requests ?? 0,
    open_fiscal_tasks: overrides.open_fiscal_tasks ?? 0,
    portfolio_count: overrides.portfolio_count ?? 0,
  };
}

test('computeWorkloadMetrics classifies available, balanced, high and overloaded accurately', () => {
  assert.equal(
    computeWorkloadMetrics({ open_requests: 1, open_fiscal_tasks: 1, max_concurrent: 10 }).level,
    'available',
  );
  assert.equal(
    computeWorkloadMetrics({ open_requests: 3, open_fiscal_tasks: 2, max_concurrent: 10 }).level,
    'balanced',
  );
  const high = computeWorkloadMetrics({ open_requests: 4, open_fiscal_tasks: 2, max_concurrent: 8 });
  assert.equal(high.level, 'high');
  assert.equal(high.utilization_pct, 75);

  const overloaded = computeWorkloadMetrics({ open_requests: 5, open_fiscal_tasks: 4, max_concurrent: 8 });
  assert.equal(overloaded.level, 'overloaded');
  assert.equal(overloaded.total_load, 9);
  assert.equal(overloaded.utilization_pct, 113);
});

test('computeCrcAlert and formatCrcDisplay detect expired, expiring soon, pending and regular CRCs', () => {
  const expired = computeCrcAlert(
    { crc_number: '012345/O-1', crc_status: 'ACTIVE', crc_expires_at: '2026-12-10' },
    TODAY,
  );
  assert.equal(expired.level, 'expired');
  assert.equal(expired.label, 'Vencido há 8d');

  const soon = computeCrcAlert(
    { crc_number: '068234/O-7', crc_status: 'ACTIVE', crc_expires_at: '2027-01-05' },
    TODAY,
  );
  assert.equal(soon.level, 'expiring_soon');
  assert.equal(soon.days_until_expiry, 18);

  const pending = computeCrcAlert(
    { crc_number: '099111/O-2', crc_status: 'PENDING', crc_expires_at: null },
    TODAY,
  );
  assert.equal(pending.level, 'pending');

  const regular = computeCrcAlert(
    { crc_number: '045812/O-1', crc_status: 'ACTIVE', crc_expires_at: '2027-08-31' },
    TODAY,
  );
  assert.equal(regular.level, 'ok');

  assert.equal(
    formatCrcDisplay({ crc_number: '045812/O-1', crc_uf: 'PR', crc_status: 'ACTIVE' }),
    'CRC-PR 045812/O-1',
  );
  assert.equal(
    formatCrcDisplay({ crc_number: 'CRC-SP 1SP123', crc_uf: 'SP', crc_status: 'ACTIVE' }),
    'CRC-SP 1SP123',
  );
  assert.equal(
    formatCrcDisplay({ crc_number: null, crc_uf: null, crc_status: 'NOT_REQUIRED' }),
    'Não exigido',
  );
});

test('summarizeTeamHub and filterTeamMembers aggregate KPIs and prioritize alerts', () => {
  const list = [
    makeEmployee({
      id: 'e1',
      name: 'Marina Souza',
      is_manager: true,
      role: 'admin',
      system_role: 'admin',
      crc_number: '045812/O-1',
      crc_uf: 'PR',
      crc_status: 'ACTIVE',
      crc_expires_at: '2027-08-31',
      max_concurrent: 10,
      open_requests: 2,
      open_fiscal_tasks: 2,
    }),
    makeEmployee({
      id: 'e2',
      name: 'Carlos Lima',
      crc_number: '068234/O-7',
      crc_uf: 'PR',
      crc_status: 'ACTIVE',
      crc_expires_at: '2027-01-05',
      max_concurrent: 4,
      open_requests: 2,
      open_fiscal_tasks: 3,
    }),
    makeEmployee({
      id: 'e3',
      name: 'Paula Reis',
      department_id: 'dep-contabil',
      department_name: 'Contábil',
      is_manager: true,
      crc_number: '052910/O-3',
      crc_uf: 'PR',
      crc_status: 'ACTIVE',
      crc_expires_at: '2026-12-01',
      max_concurrent: 8,
      open_requests: 1,
      open_fiscal_tasks: 1,
      absent: true,
    }),
    makeEmployee({
      id: 'e4',
      name: 'Inativo Ex',
      active: false,
      open_requests: 0,
      open_fiscal_tasks: 0,
    }),
  ];

  const summary = summarizeTeamHub(list, TODAY);
  assert.equal(summary.total_active, 3);
  assert.equal(summary.total_inactive, 1);
  assert.equal(summary.overloaded_count, 1);
  assert.equal(summary.crc_alert_count, 2);
  assert.equal(summary.crc_expired_count, 1);
  assert.equal(summary.crc_expiring_soon_count, 1);
  assert.equal(summary.absent_count, 1);
  assert.equal(summary.total_open_workload, 11);

  const alertsOnly = filterTeamMembers(list, { crc_filter: 'alerts' }, TODAY);
  assert.deepEqual(
    alertsOnly.map((e) => e.id),
    ['e3', 'e2'],
  );

  const scopedOnly = filterTeamMembers(list, { scope: 'scoped' }, TODAY);
  assert.deepEqual(
    scopedOnly.map((e) => e.id),
    ['e2', 'e4'],
  );

  const searchCrc = filterTeamMembers(list, { search: '068234' }, TODAY);
  assert.equal(searchCrc.length, 1);
  assert.equal(searchCrc[0].id, 'e2');
});

test('findReassignmentCandidates and validateEmployeeInput enforce operational constraints', () => {
  const staff = [
    makeEmployee({ id: 'src', name: 'Origem', department_id: 'd1', open_requests: 8, max_concurrent: 8 }),
    makeEmployee({ id: 'same-busy', name: 'Fiscal Cheio', department_id: 'd1', open_requests: 6, max_concurrent: 8 }),
    makeEmployee({ id: 'same-free', name: 'Fiscal Livre', department_id: 'd1', open_requests: 1, max_concurrent: 8 }),
    makeEmployee({ id: 'absent', name: 'Ausente', department_id: 'd1', absent: true, open_requests: 0 }),
    makeEmployee({ id: 'other-free', name: 'Contabil Livre', department_id: 'd2', open_requests: 0, max_concurrent: 8 }),
  ];

  const candidates = findReassignmentCandidates('src', 'd1', staff);
  assert.deepEqual(
    candidates.map((c) => c.id),
    ['same-free', 'same-busy', 'other-free'],
  );

  assert.equal(
    validateEmployeeInput({ isEdit: false, name: '', email: 'a@b.com', department_id: 'd1' }),
    'Informe o nome completo do colaborador.',
  );
  assert.equal(
    validateEmployeeInput({ isEdit: false, name: 'Ana', email: 'invalido', department_id: 'd1' }),
    'Informe um e-mail corporativo válido.',
  );
  assert.equal(
    validateEmployeeInput({ isEdit: true, name: 'Ana', department_id: 'd1', crc_uf: 'XX' }),
    'UF do CRC inválida.',
  );
  assert.equal(
    validateEmployeeInput({ isEdit: true, name: 'Ana', department_id: 'd1', crc_expires_at: '2026-02-31' }),
    'Data de validade do CRC inválida (use AAAA-MM-DD).',
  );
  assert.equal(
    validateEmployeeInput({
      isEdit: true,
      name: 'Ana',
      department_id: 'd1',
      crc_status: 'ACTIVE',
      crc_uf: 'PR',
      crc_expires_at: '2027-06-30',
      max_concurrent: 10,
    }),
    null,
  );
});
