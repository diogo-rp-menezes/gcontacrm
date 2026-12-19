import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeShareStatus,
  filterShares,
  formatMaskIp,
  formatShareExpiryPt,
  summarizeSharesHub,
  validateMaxAccesses,
  validateSharePasscode,
} from './sharesHub';
import type { DocumentShare } from '../types/crm';

const NOW = new Date('2026-12-18T12:00:00Z');

function makeShare(overrides: Partial<DocumentShare>): DocumentShare {
  return {
    id: 's1',
    client_id: 'c1',
    client_name: 'Padaria Pão Quente',
    folder_id: 'f1',
    folder_name: 'Guias Fiscais 2026',
    token: 'tok-1',
    share_path: '/s/tok-1',
    recipient_email: 'contato@paoquente.com',
    role: 'reader',
    label: 'Link Guias 2026',
    expires_at: '2027-01-10T12:00:00Z',
    revoked: false,
    has_passcode: false,
    max_accesses: null,
    created_by: 'Marina Souza',
    created_at: '2026-12-01T12:00:00Z',
    access_count: 2,
    last_accessed_at: '2026-12-17T12:00:00Z',
    ...overrides,
  };
}

test('computeShareStatus identifies ACTIVE, EXPIRING_SOON, EXPIRED, LIMIT_REACHED and REVOKED accurately', () => {
  assert.equal(computeShareStatus(makeShare({}), NOW), 'ACTIVE');
  assert.equal(
    computeShareStatus(makeShare({ expires_at: '2026-12-20T12:00:00Z' }), NOW),
    'EXPIRING_SOON',
  );
  assert.equal(
    computeShareStatus(makeShare({ expires_at: '2026-12-17T12:00:00Z' }), NOW),
    'EXPIRED',
  );
  assert.equal(
    computeShareStatus(makeShare({ max_accesses: 5, access_count: 5 }), NOW),
    'LIMIT_REACHED',
  );
  assert.equal(
    computeShareStatus(makeShare({ revoked: true, expires_at: '2026-12-17T12:00:00Z' }), NOW),
    'REVOKED',
  );
});

test('formatShareExpiryPt formats clear Portuguese status labels', () => {
  assert.equal(formatShareExpiryPt(makeShare({ revoked: true }), NOW), 'Acesso revogado');
  assert.equal(
    formatShareExpiryPt(makeShare({ max_accesses: 3, access_count: 3 }), NOW),
    'Limite de acessos atingido',
  );
  assert.equal(formatShareExpiryPt(makeShare({ expires_at: null }), NOW), 'Sem data de expiração');
  assert.equal(
    formatShareExpiryPt(makeShare({ expires_at: '2026-12-19T12:00:00Z' }), NOW),
    'Expira amanhã',
  );
  assert.equal(
    formatShareExpiryPt(makeShare({ expires_at: '2026-12-16T12:00:00Z' }), NOW),
    'Expirado há 2 dias',
  );
});

test('summarizeSharesHub and filterShares compute matching counts and support accent-insensitive search', () => {
  const shares: DocumentShare[] = [
    makeShare({ id: 'a1', role: 'writer', has_passcode: true, access_count: 4 }),
    makeShare({ id: 'a2', expires_at: '2026-12-21T12:00:00Z', access_count: 3 }),
    makeShare({ id: 'e1', expires_at: '2026-12-10T12:00:00Z', access_count: 1 }),
    makeShare({ id: 'l1', max_accesses: 2, access_count: 2 }),
    makeShare({ id: 'r1', revoked: true, client_id: 'c2', client_name: 'Tech Soluções', access_count: 5 }),
  ];

  const summary = summarizeSharesHub(shares, NOW);
  assert.equal(summary.total, 5);
  assert.equal(summary.active, 2);
  assert.equal(summary.expiring_soon, 1);
  assert.equal(summary.expired_or_limit, 2);
  assert.equal(summary.revoked, 1);
  assert.equal(summary.total_accesses, 15);
  assert.equal(summary.writer_count, 1);
  assert.equal(summary.protected_count, 1);

  assert.equal(filterShares(shares, { status: 'ACTIVE' }, NOW).length, summary.active);
  assert.equal(filterShares(shares, { status: 'EXPIRING_SOON' }, NOW).length, summary.expiring_soon);
  assert.equal(filterShares(shares, { status: 'EXPIRED' }, NOW).length, summary.expired_or_limit);
  assert.equal(filterShares(shares, { status: 'REVOKED' }, NOW).length, summary.revoked);
  assert.equal(filterShares(shares, { protectedOnly: true }, NOW).length, 1);
  assert.equal(filterShares(shares, { role: 'writer' }, NOW).length, 1);
  assert.equal(filterShares(shares, { query: 'solucoes' }, NOW).length, 1);
  assert.equal(filterShares(shares, { query: 'pao quente' }, NOW).length, 4);
});

test('validators and formatMaskIp enforce bounds and privacy masking', () => {
  assert.equal(validateSharePasscode('').valid, true);
  assert.equal(validateSharePasscode('123').valid, false);
  assert.equal(validateSharePasscode('2026').valid, true);
  assert.equal(validateMaxAccesses(null).valid, true);
  assert.equal(validateMaxAccesses(0).valid, false);
  assert.equal(validateMaxAccesses(10).valid, true);
  assert.equal(validateMaxAccesses(2.5).valid, false);
  assert.equal(formatMaskIp('::ffff:191.12.34.56'), '191.12.***.***');
  assert.equal(formatMaskIp('127.0.0.1'), 'Local (dev)');
  assert.equal(formatMaskIp(''), '—');
});
