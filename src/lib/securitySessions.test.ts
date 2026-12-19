import test from 'node:test';
import assert from 'node:assert/strict';
import type { SecurityEvent, UserSession } from '../types/crm';
import {
  classifySecurityAction,
  filterSecurityHistory,
  formatRevokedReasonLabel,
  getSecurityEventLabel,
  maskIpAddress,
  parseUserAgent,
  summarizeSecuritySessions,
} from './securitySessions';

test('parseUserAgent identifies desktop, mobile, tablet, browser and OS cleanly', () => {
  const winChrome = parseUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
  );
  assert.equal(winChrome.browser, 'Chrome');
  assert.equal(winChrome.os, 'Windows');
  assert.equal(winChrome.device_type, 'desktop');
  assert.equal(winChrome.device_label, 'Chrome · Windows');

  const iosSafari = parseUserAgent(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1',
  );
  assert.equal(iosSafari.browser, 'Safari');
  assert.equal(iosSafari.os, 'iOS');
  assert.equal(iosSafari.device_type, 'mobile');

  const ipad = parseUserAgent(
    'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Safari/604.1',
  );
  assert.equal(ipad.device_type, 'tablet');

  const empty = parseUserAgent('');
  assert.equal(empty.device_label, 'Navegador web');
});

test('maskIpAddress masks IPv4 and IPv6 addresses while labeling loopback safely', () => {
  assert.equal(maskIpAddress('189.45.120.88'), '189.45.120.•••');
  assert.equal(maskIpAddress('::ffff:10.20.30.40'), '10.20.30.•••');
  assert.equal(maskIpAddress('::1'), 'Local (127.0.0.1)');
  assert.equal(maskIpAddress('2001:db8:abcd:0012::1'), '2001:db8:••••');
  assert.equal(maskIpAddress(''), 'IP não informado');
});

test('classifySecurityAction, summarizeSecuritySessions, and filterSecurityHistory compute KPIs accurately', () => {
  const now = new Date('2026-12-18T12:00:00.000Z');
  assert.equal(classifySecurityAction('auth.login_2fa'), 'login');
  assert.equal(classifySecurityAction('auth.session_revoked'), 'session');
  assert.equal(classifySecurityAction('user.password_changed'), 'credential');
  assert.equal(getSecurityEventLabel('auth.sessions_revoked_others'), 'Outras sessões encerradas em lote');
  assert.equal(formatRevokedReasonLabel('user_revoked'), 'Encerrada manualmente');

  const sessions: UserSession[] = [
    {
      id: 's1',
      device_label: 'Chrome · Windows',
      browser: 'Chrome',
      os: 'Windows',
      device_type: 'desktop',
      ip_masked: '189.45.120.•••',
      created_at: '2026-12-18T10:00:00.000Z',
      last_active_at: '2026-12-18T11:55:00.000Z',
      expires_at: '2026-12-25T10:00:00.000Z',
      is_current: true,
      revoked: false,
      revoked_at: null,
      revoked_reason: null,
    },
    {
      id: 's2',
      device_label: 'Safari · iOS',
      browser: 'Safari',
      os: 'iOS',
      device_type: 'mobile',
      ip_masked: '177.90.12.•••',
      created_at: '2026-12-17T08:00:00.000Z',
      last_active_at: '2026-12-18T07:00:00.000Z',
      expires_at: '2026-12-24T08:00:00.000Z',
      is_current: false,
      revoked: false,
      revoked_at: null,
      revoked_reason: null,
    },
  ];
  const revoked: UserSession[] = [
    {
      ...sessions[1],
      id: 's3',
      revoked: true,
      revoked_at: '2026-12-15T09:00:00.000Z',
      revoked_reason: 'user_revoked',
    },
  ];
  const history: SecurityEvent[] = [
    {
      id: 'h1',
      action: 'auth.login_2fa',
      label: getSecurityEventLabel('auth.login_2fa'),
      category: 'login',
      ip_masked: '189.45.120.•••',
      device_label: 'Chrome · Windows',
      created_at: '2026-12-18T10:00:00.000Z',
    },
    {
      id: 'h2',
      action: 'user.totp_confirmed',
      label: getSecurityEventLabel('user.totp_confirmed'),
      category: 'credential',
      ip_masked: '189.45.120.•••',
      device_label: 'Chrome · Windows',
      created_at: '2026-12-01T10:00:00.000Z',
    },
  ];

  const summary = summarizeSecuritySessions({
    sessions,
    revokedSessions: revoked,
    history,
    totpEnabled: true,
    lastLoginAt: '2026-12-18T10:00:00.000Z',
    now,
  });
  assert.equal(summary.active_sessions, 2);
  assert.equal(summary.unique_devices, 2);
  assert.equal(summary.revoked_sessions_30d, 1);
  assert.equal(summary.logins_7d, 1);
  assert.equal(summary.security_events_7d, 1);

  assert.deepEqual(
    filterSecurityHistory(history, 'login').map((h) => h.id),
    ['h1'],
  );
  assert.deepEqual(
    filterSecurityHistory(history, 'ALL', '2 etapas').map((h) => h.id),
    ['h2'],
  );
});
