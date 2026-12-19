import test from 'node:test';
import assert from 'node:assert/strict';
import type { Employee } from '../types/crm';
import {
  buildTeamPresenceSnapshot,
  extractPresenceStateFromEvent,
  getMemberInitials,
  resolveTeamMemberPresence,
} from './teamPresence';

function makeEmployee(overrides: Partial<Employee>): Employee {
  return {
    id: 'emp-1',
    user_id: 'usr-1',
    name: 'Marina Souza',
    email: 'marina@escritorio.com',
    department_id: 'dep-fiscal',
    department_name: 'Fiscal',
    absent: false,
    max_concurrent: 8,
    active: true,
    is_manager: true,
    open_requests: 2,
    ...overrides,
  };
}

test('resolveTeamMemberPresence classifies available, busy, absent, and offline states accurately', () => {
  const available = resolveTeamMemberPresence(
    makeEmployee({ user_id: 'u1', open_requests: 2, max_concurrent: 8 }),
    new Set(['u1']),
  );
  assert.equal(available.is_online, true);
  assert.equal(available.status_label, 'Online');
  assert.equal(available.availability, 'available');
  assert.equal(available.availability_label, 'Disponível agora');
  assert.equal(available.workload_pct, 25);

  const busy = resolveTeamMemberPresence(
    makeEmployee({ user_id: 'u2', open_requests: 8, max_concurrent: 8 }),
    new Set(['u2']),
  );
  assert.equal(busy.is_online, true);
  assert.equal(busy.availability, 'busy');
  assert.equal(busy.availability_label, 'Carga máxima');

  const absentOnline = resolveTeamMemberPresence(
    makeEmployee({ user_id: 'u3', absent: true, open_requests: 0 }),
    new Set(['u3']),
  );
  assert.equal(absentOnline.is_online, true);
  assert.equal(absentOnline.availability, 'absent');

  const offline = resolveTeamMemberPresence(
    makeEmployee({ user_id: 'u4', open_requests: 1 }),
    new Set(['u1']),
    { u4: '2026-12-05T10:00:00.000Z' },
  );
  assert.equal(offline.is_online, false);
  assert.equal(offline.status_label, 'Offline');
  assert.equal(offline.availability, 'offline');
  assert.equal(offline.last_seen_at, '2026-12-05T10:00:00.000Z');
});

test('buildTeamPresenceSnapshot sorts online-available first by lowest workload and supports department/status filters', () => {
  const employees: Employee[] = [
    makeEmployee({ id: 'e1', user_id: 'u1', name: 'Carlos Lima', department_id: 'dep-dp', department_name: 'DP', open_requests: 1 }),
    makeEmployee({ id: 'e2', user_id: 'u2', name: 'Marina Souza', department_id: 'dep-fiscal', department_name: 'Fiscal', open_requests: 5 }),
    makeEmployee({ id: 'e3', user_id: 'u3', name: 'João Mendes', department_id: 'dep-fiscal', department_name: 'Fiscal', open_requests: 1 }),
    makeEmployee({ id: 'e4', user_id: 'u4', name: 'Paula Reis', department_id: 'dep-contabil', department_name: 'Contábil', open_requests: 8, max_concurrent: 8 }),
    makeEmployee({ id: 'e5', user_id: 'u5', name: 'Inativo Teste', active: false }),
  ];

  const allSnap = buildTeamPresenceSnapshot(employees, ['u2', 'u3', 'u4']);
  assert.equal(allSnap.total, 4);
  assert.equal(allSnap.online_count, 3);
  assert.equal(allSnap.offline_count, 1);
  assert.equal(allSnap.available_now_count, 2);
  // João (online, available, 1 req) -> Marina (online, available, 5 req) -> Paula (online, busy) -> Carlos (offline)
  assert.deepEqual(
    allSnap.members.map((m) => m.name),
    ['João Mendes', 'Marina Souza', 'Paula Reis', 'Carlos Lima'],
  );

  const onlineOnly = buildTeamPresenceSnapshot(employees, ['u2', 'u3', 'u4'], { statusFilter: 'online' });
  assert.equal(onlineOnly.members.length, 3);
  assert.equal(onlineOnly.offline_count, 1);

  const fiscalOnly = buildTeamPresenceSnapshot(employees, ['u2', 'u3', 'u4'], { departmentId: 'dep-fiscal' });
  assert.equal(fiscalOnly.total, 2);
  assert.deepEqual(
    fiscalOnly.members.map((m) => m.name),
    ['João Mendes', 'Marina Souza'],
  );
});

test('extractPresenceStateFromEvent deduplicates online user IDs and ignores unrelated messages', () => {
  assert.equal(extractPresenceStateFromEvent({ type: 'pong' }), null);
  assert.equal(extractPresenceStateFromEvent(null), null);

  const parsed = extractPresenceStateFromEvent({
    type: 'team:presence',
    online_user_ids: ['u1', 'u2', 'u1', '', 123],
    last_seen: { u3: '2026-12-05T12:00:00.000Z' },
  });
  assert.deepEqual(parsed, {
    onlineUserIds: ['u1', 'u2'],
    lastSeen: { u3: '2026-12-05T12:00:00.000Z' },
  });
});

test('getMemberInitials extracts two-letter initials cleanly', () => {
  assert.equal(getMemberInitials('Marina Souza'), 'MS');
  assert.equal(getMemberInitials('João'), 'JO');
  assert.equal(getMemberInitials(''), 'EQ');
});
