import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canEmployeeAccessFiscalTaskRecord,
  canEmployeeAccessObligationRecord,
  canEmployeeAccessRequestRecord,
  computeDepartmentResolutionMetrics,
  computeObligationDueDate,
  computeSlaStatus,
  deriveShareRoleFromPermissions,
  filterByDepartment,
  filterClientsByDepartment,
  filterRequestMessages,
  filterServiceRequests,
  formatBrazilianDocument,
  formatResolutionDuration,
  getDefaultDepartmentFilter,
  getInitials,
  hasUnrestrictedEmployeeScope,
  isNightHour,
  isScopedEmployee,
  isSlaExpiringWithinHours,
  resolveThemeIsDark,
  shouldDispatchReminder,
  slugifyFormTitle,
  validateAlphanumericCnpj,
  validateBrazilianDocument,
  validateCpf,
  validateNativeFormSubmission,
} from './domain.ts';

test('validateCpf validates valid and rejects invalid CPFs', () => {
  assert.equal(validateCpf('390.533.447-05'), true);
  assert.equal(validateCpf('111.111.111-11'), false);
  assert.equal(validateCpf('390.533.447-00'), false);
});

test('validateAlphanumericCnpj validates numeric and RFB 2026 alphanumeric CNPJs (IN RFB 2.229/2024)', () => {
  assert.equal(validateAlphanumericCnpj('11.222.333/0001-81'), true);
  assert.equal(validateAlphanumericCnpj('12.ABC.345/01DE-35'), true);
  assert.equal(validateAlphanumericCnpj('12.ABC.345/01DE-00'), false);
});

test('validateBrazilianDocument and formatBrazilianDocument handle CPF and CNPJ', () => {
  const cnpjCheck = validateBrazilianDocument('12ABC34501DE35');
  assert.equal(cnpjCheck.valid, true);
  assert.equal(cnpjCheck.type, 'PJ');
  assert.equal(formatBrazilianDocument('12ABC34501DE35'), '12.ABC.345/01DE-35');
});

test('computeSlaStatus classifies on_time, at_risk, late, and paused', () => {
  const now = new Date('2026-10-15T12:00:00Z');
  assert.equal(computeSlaStatus('OPEN', '2026-10-17T12:00:00Z', now), 'on_time');
  assert.equal(computeSlaStatus('IN_PROGRESS', '2026-10-15T15:00:00Z', now), 'at_risk');
  assert.equal(computeSlaStatus('OPEN', '2026-10-15T10:00:00Z', now), 'late');
  assert.equal(computeSlaStatus('WAITING_CLIENT', '2026-10-15T10:00:00Z', now), 'paused');
  assert.equal(computeSlaStatus('DONE', '2026-10-15T10:00:00Z', now), 'on_time');

  assert.equal(isSlaExpiringWithinHours('IN_PROGRESS', '2026-10-15T14:30:00Z', 4, now), true);
  assert.equal(isSlaExpiringWithinHours('OPEN', '2026-10-15T18:00:00Z', 4, now), false);
  assert.equal(isSlaExpiringWithinHours('OPEN', '2026-10-15T10:00:00Z', 4, now), false);
  assert.equal(isSlaExpiringWithinHours('DONE', '2026-10-15T13:00:00Z', 4, now), false);
});

test('deriveShareRoleFromPermissions maps native vault permissions to share roles', () => {
  assert.equal(
    deriveShareRoleFromPermissions({ can_view: true, can_upload: true, can_create_folder: true }),
    'writer'
  );
  assert.equal(
    deriveShareRoleFromPermissions({ can_view: true, can_upload: false, can_create_folder: false }),
    'reader'
  );
  assert.equal(
    deriveShareRoleFromPermissions({ can_view: false, can_upload: false, can_create_folder: false }),
    'none'
  );
});

test('shouldDispatchReminder and computeObligationDueDate work accurately', () => {
  const dueDate = computeObligationDueDate(2026, 11, 20, 'none');
  assert.equal(dueDate, '2026-11-20');

  const check5 = shouldDispatchReminder('2026-11-20', [5, 2, 0], new Date('2026-11-15T12:00:00Z'));
  assert.equal(check5, 5);

  const checkNone = shouldDispatchReminder('2026-11-20', [5, 2, 0], new Date('2026-11-10T12:00:00Z'));
  assert.equal(checkNone, null);
});

test('slugifyFormTitle and validateNativeFormSubmission validate native form schemas', () => {
  assert.equal(slugifyFormTitle('Coleta Mensal de Movimento & Notas!'), 'coleta-mensal-de-movimento-notas');

  const validation = validateNativeFormSubmission(
    [
      { id: 'q1', title: 'Competência', type: 'SHORT_TEXT', required: true },
      { id: 'q2', title: 'Observação', type: 'PARAGRAPH', required: false },
    ],
    { q1: '' }
  );
  assert.equal(validation.valid, false);
  assert.equal(validation.errors.length, 1);
});

test('isNightHour and resolveThemeIsDark switch between light and dark based on OS time', () => {
  const morning = new Date(2026, 10, 15, 9, 30, 0);
  const evening = new Date(2026, 10, 15, 19, 15, 0);
  const earlyMorning = new Date(2026, 10, 15, 4, 45, 0);

  assert.equal(isNightHour(morning), false);
  assert.equal(isNightHour(evening), true);
  assert.equal(isNightHour(earlyMorning), true);

  assert.equal(resolveThemeIsDark('light', evening), false);
  assert.equal(resolveThemeIsDark('dark', morning), true);
  assert.equal(resolveThemeIsDark('auto_time', morning), false);
  assert.equal(resolveThemeIsDark('auto_time', evening), true);
});

test('computeDepartmentResolutionMetrics calculates average resolution hours and identifies bottlenecks', () => {
  const now = new Date('2026-11-20T12:00:00Z');
  const report = computeDepartmentResolutionMetrics(
    [
      { department_id: 'd1', name: 'Fiscal' },
      { department_id: 'd2', name: 'Contábil' },
    ],
    [
      {
        department_id: 'd1',
        status: 'DONE',
        created_at: '2026-11-10T10:00:00Z',
        closed_at: '2026-11-11T10:00:00Z', // 24h
        due_at: '2026-11-13T10:00:00Z',
        sla_days: 3,
      },
      {
        department_id: 'd2',
        status: 'DONE',
        created_at: '2026-11-10T10:00:00Z',
        closed_at: '2026-11-14T10:00:00Z', // 96h (> 72h target)
        due_at: '2026-11-13T10:00:00Z',
        sla_days: 3,
      },
    ],
    now,
  );

  assert.equal(report.overall_avg_resolution_hours, 60);
  assert.equal(report.by_department[0].department_name, 'Contábil');
  assert.equal(report.by_department[0].avg_resolution_hours, 96);
  assert.equal(report.by_department[0].bottleneck_level, 'critical');
  assert.equal(report.by_department[1].department_name, 'Fiscal');
  assert.equal(report.by_department[1].bottleneck_level, 'normal');
  assert.equal(formatResolutionDuration(30), '1d 6h');
  assert.equal(formatResolutionDuration(12.5), '12,5h');
});

test('getInitials, filterRequestMessages, and filterServiceRequests support exclusive request chat', () => {
  assert.equal(getInitials('Marina Souza'), 'MS');
  assert.equal(getInitials('Carlos'), 'CA');
  assert.equal(getInitials(''), '?');

  const msgs = [
    { id: '1', is_internal: false },
    { id: '2', is_internal: true },
    { id: '3', is_internal: false },
  ];
  assert.equal(filterRequestMessages(msgs, 'all').length, 3);
  assert.equal(filterRequestMessages(msgs, 'public').length, 2);
  assert.equal(filterRequestMessages(msgs, 'internal').length, 1);

  const now = new Date('2026-11-20T12:00:00Z');
  const queue = [
    {
      protocol: '2026-000001',
      status: 'IN_PROGRESS' as const,
      department_id: 'd1',
      due_at: '2026-11-20T14:30:00Z',
      request_type_name: 'Emissão de certidão negativa',
      client_name: 'Pão Quente',
      department_name: 'Fiscal',
      assignee_name: 'Marina Souza',
    },
    {
      protocol: '2026-000002',
      status: 'OPEN' as const,
      department_id: 'd2',
      due_at: '2026-11-22T12:00:00Z',
      request_type_name: 'Admissão de funcionário',
      client_name: 'TechSD',
      department_name: 'Departamento Pessoal',
      assignee_name: 'Paula Reis',
    },
  ];

  assert.equal(
    filterServiceRequests(
      queue,
      { statusFilter: 'ALL', departmentFilter: 'ALL', expiring4hOnly: true, searchQuery: '' },
      now,
    ).length,
    1,
  );
  assert.equal(
    filterServiceRequests(
      queue,
      { statusFilter: 'ALL', departmentFilter: 'ALL', expiring4hOnly: false, searchQuery: 'techsd' },
      now,
    )[0]?.protocol,
    '2026-000002',
  );
});

test('employee scoping restricts regular employees while exempting admins, managers, and explicit view_all_scope', () => {
  const admin = { user_id: 'u1', role: 'admin' as const, is_manager: false, view_all_scope: false, employee_id: 'e1', department_id: 'd1' };
  const manager = { user_id: 'u2', role: 'employee' as const, is_manager: true, view_all_scope: false, employee_id: 'e2', department_id: 'd2' };
  const regular = { user_id: 'u3', role: 'employee' as const, is_manager: false, view_all_scope: false, employee_id: 'e3', department_id: 'd1' };
  const unlocked = { user_id: 'u3', role: 'employee' as const, is_manager: false, view_all_scope: true, employee_id: 'e3', department_id: 'd1' };
  const clientUser = { user_id: 'uc1', role: 'client_user' as const, is_manager: false, view_all_scope: true, employee_id: null, client_id: 'c1' };

  assert.equal(hasUnrestrictedEmployeeScope(admin), true);
  assert.equal(hasUnrestrictedEmployeeScope(manager), true);
  assert.equal(hasUnrestrictedEmployeeScope(regular), false);
  assert.equal(hasUnrestrictedEmployeeScope(unlocked), true);
  assert.equal(hasUnrestrictedEmployeeScope(clientUser), false);

  assert.equal(isScopedEmployee(regular), true);
  assert.equal(isScopedEmployee(unlocked), false);
  assert.equal(isScopedEmployee(manager), false);
  assert.equal(isScopedEmployee(admin), false);

  const portfolio = new Set(['c1']);

  // Regular employee sees request assigned to them, created by them, or unassigned in their dept + portfolio
  assert.equal(canEmployeeAccessRequestRecord(regular, { client_id: 'c2', department_id: 'd2', assignee_id: 'e3', created_by: 'uc2' }, portfolio), true);
  assert.equal(canEmployeeAccessRequestRecord(regular, { client_id: 'c2', department_id: 'd2', assignee_id: 'e1', created_by: 'u3' }, portfolio), true);
  assert.equal(canEmployeeAccessRequestRecord(regular, { client_id: 'c1', department_id: 'd1', assignee_id: null, created_by: 'uc1' }, portfolio), true);
  // Regular employee cannot see request on their portfolio client assigned to someone else
  assert.equal(canEmployeeAccessRequestRecord(regular, { client_id: 'c1', department_id: 'd1', assignee_id: 'e1', created_by: 'uc1' }, portfolio), false);
  // Unlocked employee sees all requests
  assert.equal(canEmployeeAccessRequestRecord(unlocked, { client_id: 'c2', department_id: 'd3', assignee_id: 'e4', created_by: 'uc2' }, portfolio), true);

  // Fiscal task scoping
  assert.equal(canEmployeeAccessFiscalTaskRecord(regular, { client_id: 'c1', department_id: 'd1', assignee_id: 'e3' }, portfolio), true);
  assert.equal(canEmployeeAccessFiscalTaskRecord(regular, { client_id: 'c1', department_id: 'd1', assignee_id: 'e1' }, portfolio), false);
  assert.equal(canEmployeeAccessFiscalTaskRecord(regular, { client_id: 'c1', department_id: 'd1', assignee_id: null }, portfolio), true);
  assert.equal(canEmployeeAccessFiscalTaskRecord(unlocked, { client_id: 'c2', department_id: 'd3', assignee_id: 'e4' }, portfolio), true);

  // Obligation scoping (portfolio client + matching department)
  assert.equal(canEmployeeAccessObligationRecord(regular, { client_id: 'c1', department_id: 'd1' }, portfolio), true);
  assert.equal(canEmployeeAccessObligationRecord(regular, { client_id: 'c1', department_id: 'd3' }, portfolio), false);
  assert.equal(canEmployeeAccessObligationRecord(regular, { client_id: 'c2', department_id: 'd1' }, portfolio), false);
  assert.equal(canEmployeeAccessObligationRecord(unlocked, { client_id: 'c2', department_id: 'd3' }, portfolio), true);
});

test('getDefaultDepartmentFilter, filterByDepartment, and filterClientsByDepartment auto-filter by active employee department', () => {
  assert.equal(getDefaultDepartmentFilter({ role: 'admin', department_id: 'd1' }), 'd1');
  assert.equal(getDefaultDepartmentFilter({ role: 'employee', department_id: 'd2' }, ['d1', 'd2']), 'd2');
  assert.equal(getDefaultDepartmentFilter({ role: 'employee', department_id: 'd3' }, ['d1', 'd2']), 'ALL');
  assert.equal(getDefaultDepartmentFilter({ role: 'client_user', department_id: 'd1' }), 'ALL');
  assert.equal(getDefaultDepartmentFilter({ role: 'employee', department_id: null }), 'ALL');

  const records = [
    { id: '1', department_id: 'd1' },
    { id: '2', department_id: 'd2' },
    { id: '3', department_id: null },
  ];
  assert.deepEqual(
    filterByDepartment(records, 'd1').map((r) => r.id),
    ['1'],
  );
  assert.deepEqual(
    filterByDepartment(records, 'd1', true).map((r) => r.id),
    ['1', '3'],
  );
  assert.equal(filterByDepartment(records, 'ALL').length, 3);

  const clients = [
    { id: 'c1', assignments: [{ department_id: 'd1' }, { department_id: 'd2' }] },
    { id: 'c2', assignments: [{ department_id: 'd1' }, { department_id: 'd3' }] },
  ];
  assert.deepEqual(
    filterClientsByDepartment(clients, 'd2').map((c) => c.id),
    ['c1'],
  );
  assert.equal(filterClientsByDepartment(clients, 'ALL').length, 2);
});
