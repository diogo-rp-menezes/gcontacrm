import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampPollIntervalSec,
  classifyNotificationCategory,
  DEFAULT_PUSH_PREFERENCES,
  formatPushNotificationPayload,
  isValidPushEndpointUrl,
  mergeIncrementalNotifications,
  normalizePushPreferences,
  shouldDispatchPushNotification,
} from './pushLogic';
import type { NotificationItem } from '../types/crm';

test('clampPollIntervalSec and normalizePushPreferences sanitize bounds and defaults', () => {
  assert.equal(clampPollIntervalSec(2), 5);
  assert.equal(clampPollIntervalSec(300), 120);
  assert.equal(clampPollIntervalSec('invalid', 15), 15);
  assert.equal(clampPollIntervalSec(20), 20);

  const normalized = normalizePushPreferences({
    push_enabled: 1,
    notify_new_requests: 0,
    background_only: 1,
    poll_interval_sec: 1,
  });
  assert.equal(normalized.push_enabled, true);
  assert.equal(normalized.notify_new_requests, false);
  assert.equal(normalized.notify_messages, true);
  assert.equal(normalized.background_only, true);
  assert.equal(normalized.poll_interval_sec, 5);
});

test('shouldDispatchPushNotification enforces preferences, background-only mode, and deduplication', () => {
  const seen = new Set<string>(['n-seen']);
  const reqNotif = { id: 'n-1', type: 'request_assigned', read_at: null };
  const msgNotif = { id: 'n-2', type: 'request_message', read_at: null };
  const testNotif = { id: 'n-3', type: 'push_test', read_at: null };

  assert.equal(classifyNotificationCategory('request_assigned'), 'request');
  assert.equal(classifyNotificationCategory('new_request'), 'request');
  assert.equal(classifyNotificationCategory('fiscal_reminder'), 'deadline');
  assert.equal(classifyNotificationCategory('push_test'), 'test');

  // Default preferences dispatch while tab is visible or hidden
  assert.equal(
    shouldDispatchPushNotification(reqNotif, DEFAULT_PUSH_PREFERENCES, {
      isDocumentHidden: false,
      seenIds: seen,
    }),
    true,
  );

  // Already-seen notification is skipped
  assert.equal(
    shouldDispatchPushNotification(
      { id: 'n-seen', type: 'request_assigned', read_at: null },
      DEFAULT_PUSH_PREFERENCES,
      { isDocumentHidden: true, seenIds: seen },
    ),
    false,
  );

  // Read notification is skipped
  assert.equal(
    shouldDispatchPushNotification(
      { id: 'n-read', type: 'request_assigned', read_at: '2026-12-04T10:00:00Z' },
      DEFAULT_PUSH_PREFERENCES,
      { isDocumentHidden: true, seenIds: seen },
    ),
    false,
  );

  // background_only suppresses foreground dispatch for regular alerts, but allows background and explicit tests
  const bgOnly = { ...DEFAULT_PUSH_PREFERENCES, background_only: true };
  assert.equal(
    shouldDispatchPushNotification(reqNotif, bgOnly, { isDocumentHidden: false }),
    false,
  );
  assert.equal(
    shouldDispatchPushNotification(reqNotif, bgOnly, { isDocumentHidden: true }),
    true,
  );
  assert.equal(
    shouldDispatchPushNotification(testNotif, bgOnly, { isDocumentHidden: false }),
    true,
  );

  // Category toggle disables message notifications without blocking new requests
  const noMsgs = { ...DEFAULT_PUSH_PREFERENCES, notify_messages: false };
  assert.equal(
    shouldDispatchPushNotification(msgNotif, noMsgs, { isDocumentHidden: true }),
    false,
  );
  assert.equal(
    shouldDispatchPushNotification(reqNotif, noMsgs, { isDocumentHidden: true }),
    true,
  );
});

test('formatPushNotificationPayload builds safe deep-link URLs and mergeIncrementalNotifications deduplicates', () => {
  const payload = formatPushNotificationPayload({
    id: 'n1',
    type: 'request_assigned',
    title: 'Nova solicitação #2026-000010',
    body: 'Emissão de certidão negativa atribuída a você.',
    entity_type: 'request',
    entity_id: 'req-abc_123',
    created_at: '2026-12-04T15:00:00.000Z',
  });
  assert.equal(payload.url, '/?openRequest=req-abc_123');
  assert.equal(payload.tag, 'contacrm-n1');

  // Sanitizes malicious characters out of entity_id
  const sanitized = formatPushNotificationPayload({
    id: 'n2',
    type: 'request_assigned',
    title: 'Teste',
    body: 'Corpo',
    entity_type: 'request',
    entity_id: 'abc/../../evil?x=1',
    created_at: '2026-12-04T15:01:00.000Z',
  });
  assert.equal(sanitized.entity_id, 'abcevilx1');
  assert.equal(sanitized.url, '/?openRequest=abcevilx1');

  const existing: NotificationItem[] = [
    {
      id: '1',
      user_id: 'u1',
      type: 'request_assigned',
      title: 'Antiga',
      body: 'A',
      entity_type: 'request',
      entity_id: 'r1',
      read_at: null,
      created_at: '2026-12-04T10:00:00.000Z',
    },
  ];
  const incoming: NotificationItem[] = [
    {
      id: '2',
      user_id: 'u1',
      type: 'new_request',
      title: 'Nova',
      body: 'B',
      entity_type: 'request',
      entity_id: 'r2',
      read_at: null,
      created_at: '2026-12-04T11:00:00.000Z',
    },
    existing[0],
  ];
  const merged = mergeIncrementalNotifications(existing, incoming);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, '2');
  assert.equal(merged[1].id, '1');
});

test('isValidPushEndpointUrl accepts HTTPS push services and blocks HTTP, loopback, and private IPs', () => {
  assert.equal(
    isValidPushEndpointUrl('https://fcm.googleapis.com/fcm/send/abc123token'),
    true,
  );
  assert.equal(
    isValidPushEndpointUrl('https://updates.push.services.mozilla.com/wpush/v2/xyz'),
    true,
  );
  assert.equal(isValidPushEndpointUrl('http://fcm.googleapis.com/fcm/send/abc'), false);
  assert.equal(isValidPushEndpointUrl('https://localhost:3000/push'), false);
  assert.equal(isValidPushEndpointUrl('https://127.0.0.1/push'), false);
  assert.equal(isValidPushEndpointUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isValidPushEndpointUrl('https://10.0.0.5/internal'), false);
  assert.equal(isValidPushEndpointUrl('https://192.168.1.10/push'), false);
  assert.equal(isValidPushEndpointUrl('javascript:alert(1)'), false);
});
