import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterRequestsByMobileChip,
  getMobileInboxChips,
  getQuickRepliesForContext,
  sortRequestsForMobileInbox,
} from './mobileQuickReplies';
import type { ServiceRequest } from '../types/crm';

function makeReq(overrides: Partial<ServiceRequest>): ServiceRequest {
  return {
    id: 'req-1',
    protocol: 'SOL-2026-0001',
    client_id: 'cli-1',
    client_name: 'Atlas Logística Ltda',
    request_type_id: 'rt-1',
    request_type_name: 'Recálculo Guia DAS',
    department_id: 'dep-fiscal',
    department_name: 'Fiscal',
    assignee_id: 'emp-1',
    assignee_name: 'Mariana Souza',
    status: 'OPEN',
    priority: 'NORMAL',
    due_at: '2026-12-23T12:00:00.000Z',
    sla_status: 'on_time',
    data: {},
    type_snapshot: {
      name: 'Recálculo Guia DAS',
      sla_days: 2,
      fields: [],
    },
    created_by: 'usr-1',
    created_at: '2026-12-22T08:00:00.000Z',
    closed_at: null,
    ...overrides,
  };
}

const FIXED_NOW = new Date('2026-12-22T10:00:00.000Z');

test('getMobileInboxChips computes accurate counts for office and client roles', () => {
  const list = [
    makeReq({ id: 'r1', status: 'OPEN', sla_status: 'late' }),
    makeReq({ id: 'r2', status: 'IN_PROGRESS', sla_status: 'at_risk' }),
    makeReq({ id: 'r3', status: 'WAITING_CLIENT', sla_status: 'paused' }),
    makeReq({ id: 'r4', status: 'DONE', sla_status: 'on_time', closed_at: '2026-12-22T09:00:00.000Z' }),
  ];

  const officeChips = getMobileInboxChips(list, 'employee', FIXED_NOW);
  assert.deepEqual(
    officeChips.map((c) => [c.id, c.count]),
    [
      ['ALL', 4],
      ['ACTION', 2],
      ['SLA', 2],
      ['WAITING', 1],
      ['DONE', 1],
    ],
  );

  const clientChips = getMobileInboxChips(list, 'client_user', FIXED_NOW);
  assert.deepEqual(
    clientChips.map((c) => [c.id, c.count]),
    [
      ['ALL', 4],
      ['ACTION', 1],
      ['ACTIVE', 2],
      ['DONE', 1],
    ],
  );
});

test('filterRequestsByMobileChip filters by chip, URGENT_TAB, and search query', () => {
  const list = [
    makeReq({
      id: 'r1',
      protocol: 'SOL-2026-0412',
      client_name: 'Atlas Logística',
      status: 'OPEN',
      sla_status: 'on_time',
    }),
    makeReq({
      id: 'r2',
      protocol: 'SOL-2026-0409',
      client_name: 'Clínica Vida Plena',
      request_type_name: 'Certidão Negativa',
      status: 'WAITING_CLIENT',
      sla_status: 'paused',
    }),
    makeReq({
      id: 'r3',
      protocol: 'SOL-2026-0398',
      client_name: 'Atlas Logística',
      status: 'DONE',
      sla_status: 'late',
    }),
  ];

  const urgent = filterRequestsByMobileChip(list, 'URGENT_TAB', 'employee', '', FIXED_NOW);
  assert.deepEqual(
    urgent.map((r) => r.id),
    ['r1'],
  );

  const searchMatches = filterRequestsByMobileChip(
    list,
    'ALL',
    'employee',
    'certidão',
    FIXED_NOW,
  );
  assert.deepEqual(
    searchMatches.map((r) => r.id),
    ['r2'],
  );
});

test('sortRequestsForMobileInbox surfaces actionable and urgent tickets first per role', () => {
  const rDone = makeReq({ id: 'done', status: 'DONE', sla_status: 'late' });
  const rWaiting = makeReq({ id: 'wait', status: 'WAITING_CLIENT', sla_status: 'paused' });
  const rOpen = makeReq({ id: 'open', status: 'OPEN', sla_status: 'on_time' });
  const rLate = makeReq({ id: 'late', status: 'IN_PROGRESS', sla_status: 'late' });
  const rSoon = makeReq({
    id: 'soon',
    status: 'IN_PROGRESS',
    sla_status: 'on_time',
    due_at: '2026-12-22T12:00:00.000Z', // 2h from FIXED_NOW
  });

  const officeSorted = sortRequestsForMobileInbox(
    [rDone, rWaiting, rOpen, rSoon, rLate],
    'employee',
    FIXED_NOW,
  );
  assert.deepEqual(
    officeSorted.map((r) => r.id),
    ['late', 'soon', 'open', 'wait', 'done'],
  );

  const clientSorted = sortRequestsForMobileInbox(
    [rDone, rOpen, rWaiting],
    'client_user',
    FIXED_NOW,
  );
  assert.deepEqual(
    clientSorted.map((r) => r.id),
    ['wait', 'open', 'done'],
  );
});

test('getQuickRepliesForContext returns role and status specific replies', () => {
  const clientWaiting = getQuickRepliesForContext('client_user', 'WAITING_CLIENT');
  assert.ok(clientWaiting.length >= 3);
  assert.ok(clientWaiting.some((r) => r.toLowerCase().includes('anexo')));

  const officeOpen = getQuickRepliesForContext('employee', 'OPEN');
  assert.ok(officeOpen.length >= 3);
  assert.ok(officeOpen.some((r) => r.toLowerCase().includes('analisando')));

  const officeDone = getQuickRepliesForContext('admin', 'DONE');
  assert.ok(officeDone.some((r) => r.toLowerCase().includes('concluído')));
});
