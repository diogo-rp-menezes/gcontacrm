import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canDropRequestInColumn,
  formatBulkResultMessage,
  getAllowedTargetStatuses,
  groupRequestsByKanbanColumn,
  previewBulkStatusTransition,
  pruneSelection,
  toggleSelectAllVisible,
  toggleSelectionId,
} from './requestsBoard';
import type { ServiceRequest } from '../types/crm';

function makeReq(overrides: Partial<ServiceRequest>): ServiceRequest {
  return {
    id: overrides.id ?? 'req-1',
    protocol: overrides.protocol ?? '2026-000001',
    client_id: 'c-1',
    client_name: 'Pão Quente',
    request_type_id: 'rt-1',
    request_type_name: 'Emissão de CND',
    department_id: 'd-1',
    department_name: 'Fiscal',
    assignee_id: 'e-1',
    assignee_name: 'Marina Souza',
    status: 'OPEN',
    priority: 'NORMAL',
    due_at: '2026-12-20T12:00:00.000Z',
    sla_status: 'on_time',
    data: {},
    type_snapshot: { name: 'Emissão de CND', sla_days: 2, fields: [] },
    created_by: 'u-1',
    created_at: '2026-12-18T10:00:00.000Z',
    closed_at: null,
    ...overrides,
  };
}

test('groupRequestsByKanbanColumn groups by status, sorts urgent SLA first, and optionally includes CANCELLED', () => {
  const requests: ServiceRequest[] = [
    makeReq({ id: 'r-normal', status: 'OPEN', sla_status: 'on_time', priority: 'LOW', due_at: '2026-12-22T12:00:00.000Z' }),
    makeReq({ id: 'r-late', status: 'OPEN', sla_status: 'late', priority: 'NORMAL', due_at: '2026-12-17T12:00:00.000Z' }),
    makeReq({ id: 'r-risk', status: 'OPEN', sla_status: 'at_risk', priority: 'HIGH', due_at: '2026-12-19T08:00:00.000Z' }),
    makeReq({ id: 'r-prog', status: 'IN_PROGRESS', sla_status: 'on_time' }),
    makeReq({ id: 'r-wait', status: 'WAITING_CLIENT', sla_status: 'paused' }),
    makeReq({ id: 'r-done-old', status: 'DONE', closed_at: '2026-12-15T10:00:00.000Z' }),
    makeReq({ id: 'r-done-new', status: 'DONE', closed_at: '2026-12-18T15:00:00.000Z' }),
    makeReq({ id: 'r-cancel', status: 'CANCELLED', closed_at: '2026-12-16T10:00:00.000Z' }),
  ];

  const primary = groupRequestsByKanbanColumn(requests, false);
  assert.equal(primary.length, 4);
  assert.deepEqual(
    primary[0].items.map((r) => r.id),
    ['r-late', 'r-risk', 'r-normal'],
  );
  assert.equal(primary[0].overdueCount, 1);
  assert.equal(primary[0].atRiskCount, 1);
  assert.equal(primary[0].highPriorityCount, 1);

  // DONE sorts newest closed first
  assert.deepEqual(
    primary[3].items.map((r) => r.id),
    ['r-done-new', 'r-done-old'],
  );

  const withCancelled = groupRequestsByKanbanColumn(requests, true);
  assert.equal(withCancelled.length, 5);
  assert.equal(withCancelled[4].items.length, 1);
  assert.equal(withCancelled[4].items[0].id, 'r-cancel');
});

test('canDropRequestInColumn and getAllowedTargetStatuses enforce lifecycle rules', () => {
  assert.equal(canDropRequestInColumn({ status: 'OPEN' }, 'OPEN'), false);
  assert.equal(canDropRequestInColumn({ status: 'OPEN' }, 'IN_PROGRESS'), true);
  assert.equal(canDropRequestInColumn({ status: 'DONE' }, 'IN_PROGRESS'), true);
  assert.equal(canDropRequestInColumn({ status: 'DONE' }, 'OPEN'), false);
  assert.equal(canDropRequestInColumn({ status: 'CANCELLED' }, 'IN_PROGRESS'), false);

  assert.deepEqual(getAllowedTargetStatuses('DONE'), ['IN_PROGRESS']);
  assert.deepEqual(getAllowedTargetStatuses('CANCELLED'), []);
  assert.deepEqual(getAllowedTargetStatuses('WAITING_CLIENT'), ['IN_PROGRESS', 'DONE', 'CANCELLED']);
});

test('selection helpers toggle individual IDs, toggle all visible, and prune removed IDs', () => {
  let sel: string[] = [];
  sel = toggleSelectionId(sel, 'a');
  sel = toggleSelectionId(sel, 'b');
  assert.deepEqual(sel, ['a', 'b']);

  sel = toggleSelectionId(sel, 'a');
  assert.deepEqual(sel, ['b']);

  const visible = [{ id: 'b' }, { id: 'c' }];
  sel = toggleSelectAllVisible(sel, visible);
  assert.deepEqual(sel, ['b', 'c']);

  // Calling again when all visible are selected unselects visible items
  sel = toggleSelectAllVisible(sel, visible);
  assert.deepEqual(sel, []);

  // Prune removes stale IDs
  assert.deepEqual(pruneSelection(['a', 'b', 'x'], [{ id: 'b' }, { id: 'c' }]), ['b']);
});

test('previewBulkStatusTransition classifies eligible, unchanged, and blocked tickets accurately', () => {
  const preview = previewBulkStatusTransition(
    [
      { status: 'OPEN' },
      { status: 'IN_PROGRESS' },
      { status: 'DONE' },
      { status: 'CANCELLED' },
    ],
    'DONE',
  );
  assert.equal(preview.total, 4);
  assert.equal(preview.eligibleCount, 2); // OPEN & IN_PROGRESS -> DONE
  assert.equal(preview.alreadyInTargetCount, 1); // DONE
  assert.equal(preview.blockedCount, 1); // CANCELLED -> DONE blocked
});

test('formatBulkResultMessage builds clear Portuguese status messages', () => {
  assert.equal(
    formatBulkResultMessage({ updated_count: 3, skipped_count: 0, updated: [], skipped: [] }),
    '3 solicitação(ões) atualizada(s) em massa com sucesso!',
  );
  assert.equal(
    formatBulkResultMessage({ updated_count: 2, skipped_count: 1, updated: [], skipped: [{ id: '1', reason: 'Transição inválida' }] }),
    '2 solicitação(ões) atualizada(s) em massa (1 ignorada(s)).',
  );
  assert.equal(
    formatBulkResultMessage({ updated_count: 0, skipped_count: 2, updated: [], skipped: [{ id: '1', reason: 'Sem permissão' }] }),
    'Nenhuma solicitação atualizada (2 ignorada(s): Sem permissão).',
  );
});
