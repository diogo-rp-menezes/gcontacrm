import test from 'node:test';
import assert from 'node:assert/strict';
import type { NotificationItem } from '../types/crm';
import {
  filterNotifications,
  formatBulkNotificationResult,
  formatRelativeNotificationTime,
  getNotificationCategory,
  isNotificationCritical,
  resolveNotificationTarget,
  summarizeNotifications,
  validateBulkNotificationRequest,
} from './notificationsHub';
import { isWithinQuietHours, normalizePushPreferences, shouldDispatchPushNotification } from './pushLogic';

const BASE_ITEMS: NotificationItem[] = [
  {
    id: 'n1',
    user_id: 'u1',
    type: 'request_sla',
    title: 'SLA próximo do vencimento',
    body: 'Solicitação 2026-000001 vence em menos de 24h.',
    entity_type: 'request',
    entity_id: 'r1',
    read_at: null,
    archived_at: null,
    created_at: '2026-12-18T12:00:00.000Z',
  },
  {
    id: 'n2',
    user_id: 'u1',
    type: 'document_uploaded',
    title: 'Novo documento enviado',
    body: 'Extrato bancário disponível no cofre.',
    entity_type: 'document',
    entity_id: 'c1',
    read_at: null,
    archived_at: null,
    created_at: '2026-12-18T11:30:00.000Z',
  },
  {
    id: 'n3',
    user_id: 'u1',
    type: 'new_message',
    title: 'Nova mensagem do cliente',
    body: 'Resposta no chat da solicitação.',
    entity_type: 'request',
    entity_id: 'r1',
    read_at: '2026-12-18T11:45:00.000Z',
    archived_at: null,
    created_at: '2026-12-18T11:00:00.000Z',
  },
  {
    id: 'n4',
    user_id: 'u1',
    type: 'fiscal_reminder',
    title: 'Lembrete Fiscal: DAS',
    body: 'Guia DAS vence amanhã.',
    entity_type: 'obligation',
    entity_id: 'ob1',
    read_at: '2026-12-17T10:00:00.000Z',
    archived_at: '2026-12-17T12:00:00.000Z',
    created_at: '2026-12-17T09:00:00.000Z',
  },
];

test('getNotificationCategory and isNotificationCritical classify accounting alerts accurately', () => {
  assert.equal(getNotificationCategory(BASE_ITEMS[0]), 'deadline');
  assert.equal(getNotificationCategory(BASE_ITEMS[1]), 'document');
  assert.equal(getNotificationCategory(BASE_ITEMS[2]), 'message');
  assert.equal(getNotificationCategory({ type: 'request_assigned', entity_type: 'employee' }), 'team');
  assert.equal(getNotificationCategory({ type: 'request_created', entity_type: 'request' }), 'request');
  assert.equal(getNotificationCategory({ type: 'push_test', entity_type: 'notification' }), 'system');

  assert.equal(isNotificationCritical(BASE_ITEMS[0]), true);
  assert.equal(isNotificationCritical(BASE_ITEMS[1]), false);
  assert.equal(isNotificationCritical(BASE_ITEMS[3]), true);
});

test('summarizeNotifications and filterNotifications compute KPIs and honor archive boundaries', () => {
  const summary = summarizeNotifications(BASE_ITEMS);
  assert.equal(summary.total, 3);
  assert.equal(summary.unread, 2);
  assert.equal(summary.read, 1);
  assert.equal(summary.archived, 1);
  assert.equal(summary.critical_unread, 1);
  assert.equal(summary.by_category.deadline, 1);
  assert.equal(summary.by_category.document, 1);
  assert.equal(summary.by_category.message, 1);

  assert.deepEqual(
    filterNotifications(BASE_ITEMS, { status: 'UNREAD' }).map((n) => n.id),
    ['n1', 'n2'],
  );
  assert.deepEqual(
    filterNotifications(BASE_ITEMS, { status: 'READ' }).map((n) => n.id),
    ['n3'],
  );
  assert.deepEqual(
    filterNotifications(BASE_ITEMS, { status: 'ARCHIVED' }).map((n) => n.id),
    ['n4'],
  );
  assert.deepEqual(
    filterNotifications(BASE_ITEMS, { status: 'ALL', onlyCritical: true }).map((n) => n.id),
    ['n1'],
  );
  assert.deepEqual(
    filterNotifications(BASE_ITEMS, { status: 'ALL', search: 'extrato' }).map((n) => n.id),
    ['n2'],
  );
});

test('resolveNotificationTarget, relative time, and bulk validation work safely', () => {
  assert.deepEqual(resolveNotificationTarget(BASE_ITEMS[0]), {
    view: 'reqs',
    entityId: 'r1',
    label: 'Abrir Solicitação',
  });
  assert.deepEqual(resolveNotificationTarget(BASE_ITEMS[3]), {
    view: 'cal',
    label: 'Abrir Agenda Fiscal',
  });
  assert.deepEqual(resolveNotificationTarget(BASE_ITEMS[1]), {
    view: 'docs',
    entityId: 'c1',
    label: 'Abrir Cofre de Documentos',
  });
  // Client portal users never receive internal-only staff routes
  assert.equal(
    resolveNotificationTarget({ entity_type: 'employee', entity_id: 'e1' }, { isClientUser: true }),
    null,
  );

  const now = new Date('2026-12-18T12:15:00.000Z');
  assert.equal(formatRelativeNotificationTime('2026-12-18T12:14:40.000Z', now), 'Agora mesmo');
  assert.equal(formatRelativeNotificationTime('2026-12-18T12:00:00.000Z', now), 'há 15 min');
  assert.equal(formatRelativeNotificationTime('2026-12-18T09:00:00.000Z', now), 'há 3h');

  const invalid = validateBulkNotificationRequest([], 'read');
  assert.equal(invalid.ok, false);
  const invalidAction = validateBulkNotificationRequest(['n1'], 'destroy');
  assert.equal(invalidAction.ok, false);
  const valid = validateBulkNotificationRequest(['n1', 'n1', 'n2'], 'archive');
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.deepEqual(valid.ids, ['n1', 'n2']);
  }
  assert.match(formatBulkNotificationResult('archive', 2), /2 notificações arquivada/);
});

test('quiet hours and extended category toggles suppress push alerts accurately', () => {
  const prefs = normalizePushPreferences({
    quiet_hours_enabled: true,
    quiet_hours_start: '22:00',
    quiet_hours_end: '07:00',
    notify_documents: false,
  });

  // 23:30 is inside overnight quiet hours 22:00-07:00
  const lateNight = new Date(2026, 11, 18, 23, 30, 0);
  const morning = new Date(2026, 11, 18, 9, 0, 0);
  assert.equal(isWithinQuietHours(prefs, lateNight), true);
  assert.equal(isWithinQuietHours(prefs, morning), false);

  assert.equal(
    shouldDispatchPushNotification(BASE_ITEMS[0], prefs, { isDocumentHidden: true, now: lateNight }),
    false,
  );
  // Push test bypasses quiet hours
  assert.equal(
    shouldDispatchPushNotification(
      { id: 't1', type: 'push_test', read_at: null },
      prefs,
      { isDocumentHidden: false, now: lateNight },
    ),
    true,
  );
  // Document toggle disables document alerts even outside quiet hours
  assert.equal(
    shouldDispatchPushNotification(BASE_ITEMS[1], prefs, { isDocumentHidden: true, now: morning }),
    false,
  );
});
