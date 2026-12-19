import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTeamActivityItem,
  filterAndLimitTeamActivity,
  formatRelativeActivityTime,
  formatTeamActivitySummary,
  getActorInitials,
  isOperationalTeamAction,
  mergeLiveTeamActivity,
  TEAM_ACTIVITY_LIMIT,
} from './teamActivity';
import type { TeamActivityItem } from '../types/crm';

test('isOperationalTeamAction excludes auth/user/system noise and keeps operational actions', () => {
  assert.equal(isOperationalTeamAction('auth.login_2fa'), false);
  assert.equal(isOperationalTeamAction('auth.login'), false);
  assert.equal(isOperationalTeamAction('user.totp_confirmed'), false);
  assert.equal(isOperationalTeamAction('system.demo_reseeded'), false);
  assert.equal(isOperationalTeamAction('request.status_changed'), true);
  assert.equal(isOperationalTeamAction('document.upload'), true);
  assert.equal(isOperationalTeamAction('obligation.completed'), true);
  assert.equal(isOperationalTeamAction('fiscal_task.updated'), true);
});

test('formatTeamActivitySummary formats request completion, document upload, and fiscal tasks in Portuguese', () => {
  const finishedReq = formatTeamActivitySummary({
    action: 'request.status_changed',
    entity_type: 'request',
    entity_label: '2026-000012',
    after: { status: 'DONE' },
  });
  assert.equal(finishedReq.summary, 'finalizou a solicitação #2026-000012');
  assert.equal(finishedReq.category, 'request');

  const uploadedDoc = formatTeamActivitySummary({
    action: 'document.upload',
    entity_type: 'client',
    after: { file: 'DAS_11-2026.pdf' },
  });
  assert.equal(uploadedDoc.summary, 'enviou o documento DAS_11-2026.pdf');
  assert.equal(uploadedDoc.category, 'document');

  const finishedTask = formatTeamActivitySummary({
    action: 'fiscal_task.updated',
    entity_type: 'fiscal_task',
    entity_label: 'Apuração ICMS - Pão Quente',
    after: { status: 'DONE' },
  });
  assert.equal(finishedTask.summary, 'finalizou a tarefa Apuração ICMS - Pão Quente');
  assert.equal(finishedTask.category, 'obligation');

  const openedReq = formatTeamActivitySummary({
    action: 'request.created',
    entity_type: 'request',
    after: { protocol: '2026-000099' },
  });
  assert.equal(openedReq.summary, 'abriu a solicitação #2026-000099');
});

test('filterAndLimitTeamActivity filters by department, deduplicates by id, sorts newest-first, and caps at 5', () => {
  const makeItem = (id: string, dept: string, minute: number): TeamActivityItem =>
    buildTeamActivityItem({
      id,
      actor_user_id: 'u1',
      actor_name: dept === 'd1' ? 'Marina Souza' : 'João Alves',
      department_id: dept,
      department_name: dept === 'd1' ? 'Fiscal' : 'Departamento Pessoal',
      action: 'document.upload',
      entity_type: 'client',
      entity_id: 'c1',
      after: { file: `doc_${id}.pdf` },
      created_at: `2026-11-10T10:${String(minute).padStart(2, '0')}:00.000Z`,
    });

  const items: TeamActivityItem[] = [
    makeItem('a1', 'd1', 10),
    makeItem('a2', 'd1', 12),
    makeItem('a2', 'd1', 12), // duplicate id
    makeItem('a3', 'd1', 15),
    makeItem('a4', 'd1', 18),
    makeItem('a5', 'd1', 20),
    makeItem('a6', 'd1', 25),
    makeItem('b1', 'd3', 30), // different department
  ];

  const fiscalTop5 = filterAndLimitTeamActivity(items, 'd1', TEAM_ACTIVITY_LIMIT);
  assert.equal(fiscalTop5.length, 5);
  assert.deepEqual(
    fiscalTop5.map((i) => i.id),
    ['a6', 'a5', 'a4', 'a3', 'a2'],
  );

  const allTop5 = filterAndLimitTeamActivity(items, 'ALL', TEAM_ACTIVITY_LIMIT);
  assert.equal(allTop5.length, 5);
  assert.equal(allTop5[0].id, 'b1');
});

test('mergeLiveTeamActivity ignores other departments and prepends matching live event without duplicates', () => {
  const existing: TeamActivityItem[] = [
    buildTeamActivityItem({
      id: 'e1',
      actor_user_id: 'u1',
      actor_name: 'Marina Souza',
      department_id: 'd1',
      department_name: 'Fiscal',
      action: 'document.upload',
      entity_type: 'client',
      entity_id: 'c1',
      after: { file: 'guia_1.pdf' },
      created_at: '2026-11-10T10:00:00.000Z',
    }),
  ];

  const otherDeptEvent = buildTeamActivityItem({
    id: 'e2',
    actor_user_id: 'u4',
    actor_name: 'João Alves',
    department_id: 'd3',
    department_name: 'Departamento Pessoal',
    action: 'request.status_changed',
    entity_type: 'request',
    entity_id: 'r2',
    entity_label: '2026-000002',
    after: { status: 'DONE' },
    created_at: '2026-11-10T10:05:00.000Z',
  });

  const ignored = mergeLiveTeamActivity(existing, otherDeptEvent, 'd1');
  assert.deepEqual(
    ignored.map((i) => i.id),
    ['e1'],
  );

  const sameDeptEvent = buildTeamActivityItem({
    id: 'e3',
    actor_user_id: 'u2',
    actor_name: 'Carlos Lima',
    department_id: 'd1',
    department_name: 'Fiscal',
    action: 'request.status_changed',
    entity_type: 'request',
    entity_id: 'r1',
    entity_label: '2026-000001',
    after: { status: 'DONE' },
    created_at: '2026-11-10T10:06:00.000Z',
  });

  const merged = mergeLiveTeamActivity(existing, sameDeptEvent, 'd1');
  assert.deepEqual(
    merged.map((i) => i.id),
    ['e3', 'e1'],
  );

  // Idempotent on duplicate delivery
  const deduped = mergeLiveTeamActivity(merged, sameDeptEvent, 'd1');
  assert.deepEqual(
    deduped.map((i) => i.id),
    ['e3', 'e1'],
  );
});

test('formatRelativeActivityTime and getActorInitials format edge cases cleanly', () => {
  const now = new Date('2026-11-10T12:00:00.000Z');
  assert.equal(formatRelativeActivityTime('2026-11-10T11:59:30.000Z', now), 'agora');
  assert.equal(formatRelativeActivityTime('2026-11-10T11:45:00.000Z', now), 'há 15 min');
  assert.equal(formatRelativeActivityTime('2026-11-10T09:00:00.000Z', now), 'há 3h');
  assert.equal(formatRelativeActivityTime('2026-11-08T12:00:00.000Z', now), 'há 2d');

  assert.equal(getActorInitials('Marina Souza'), 'MS');
  assert.equal(getActorInitials('João'), 'JO');
  assert.equal(getActorInitials(''), 'EQ');
});
