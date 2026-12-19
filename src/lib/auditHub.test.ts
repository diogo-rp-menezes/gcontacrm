import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAuditLogsCsv,
  categorizeAuditAction,
  classifyAuditSeverity,
  computeAuditDiff,
  filterAuditLogs,
  formatAuditActionLabel,
  formatEntityTypeLabel,
  redactSensitiveAuditData,
  sanitizeCsvCell,
  summarizeAuditLogs,
} from './auditHub';
import type { AuditLog } from '../types/crm';

const mockLogs: AuditLog[] = [
  {
    id: 'a1',
    actor_user_id: 'u1',
    actor_name: 'Marina Souza',
    action: 'request.status_changed',
    entity_type: 'request',
    entity_id: 'r1',
    before: { status: 'OPEN', priority: 'NORMAL' },
    after: { status: 'DONE', priority: 'HIGH', protocol: '2026-000001' },
    ip: '127.0.0.1',
    user_agent: 'ContaCRM-Web',
    created_at: '2026-12-18T14:00:00.000Z',
  },
  {
    id: 'a2',
    actor_user_id: 'u2',
    actor_name: 'Carlos Lima',
    action: 'document.deleted',
    entity_type: 'document',
    entity_id: 'd1',
    before: { name: 'Rascunho.pdf', smtp_pass: 'super-secret' },
    after: null,
    ip: '10.0.0.5',
    user_agent: 'ContaCRM-Web',
    created_at: '2026-12-17T10:30:00.000Z',
  },
  {
    id: 'a3',
    actor_user_id: 'u1',
    actor_name: 'Marina Souza',
    action: 'outbox.bulk_sent',
    entity_type: 'outbox_email',
    entity_id: 'o1',
    before: null,
    after: { sent_count: 3, subject: '=SUM(A1:A2)' },
    ip: '127.0.0.1',
    user_agent: 'ContaCRM-Web',
    created_at: '2026-12-18T16:15:00.000Z',
  },
];

test('categorizeAuditAction and classifyAuditSeverity map actions accurately', () => {
  assert.equal(categorizeAuditAction('request.status_changed', 'request'), 'SOLICITACOES');
  assert.equal(categorizeAuditAction('document.deleted', 'document'), 'DOCUMENTOS');
  assert.equal(categorizeAuditAction('outbox.bulk_sent', 'outbox_email'), 'COMUNICACAO');
  assert.equal(categorizeAuditAction('auth.login', 'auth'), 'SEGURANCA');
  assert.equal(categorizeAuditAction('form_submission.converted', 'form_submission'), 'FORMULARIOS');

  assert.equal(classifyAuditSeverity('document.deleted'), 'critical');
  assert.equal(classifyAuditSeverity('outbox.bulk_sent'), 'critical');
  assert.equal(classifyAuditSeverity('request.status_changed'), 'warning');
  assert.equal(classifyAuditSeverity('document.upload'), 'info');

  assert.equal(formatAuditActionLabel('outbox.bulk_sent'), 'Comunicados disparados em lote');
  assert.equal(formatEntityTypeLabel('outbox_email'), 'E-mail / Saída');
});

test('computeAuditDiff identifies added, modified, removed fields and redacts secrets', () => {
  const diff = computeAuditDiff(
    { status: 'OPEN', obsolete: true, password_hash: 'abc123' },
    { status: 'DONE', protocol: '2026-01', password_hash: 'xyz999' },
  );
  const byField = Object.fromEntries(diff.map((d) => [d.field, d]));
  assert.equal(byField.status.changeType, 'modified');
  assert.equal(byField.status.before, 'OPEN');
  assert.equal(byField.status.after, 'DONE');
  assert.equal(byField.obsolete.changeType, 'removed');
  assert.equal(byField.protocol.changeType, 'added');
  // Redacted identically on both sides -> no secret leaked, no bogus diff
  assert.equal(byField.password_hash, undefined);

  const redacted = redactSensitiveAuditData({ smtp_pass: '1234', safe: 'ok' }) as Record<string, unknown>;
  assert.equal(redacted.smtp_pass, '[OCULTADO]');
  assert.equal(redacted.safe, 'ok');
});

test('summarizeAuditLogs and filterAuditLogs compute KPIs and apply multi-criteria filters', () => {
  const summary = summarizeAuditLogs(mockLogs, new Date('2026-12-18T18:00:00.000Z'));
  assert.equal(summary.total, 3);
  assert.equal(summary.today_count, 2);
  assert.equal(summary.with_changes_count, 3);
  assert.equal(summary.unique_actors, 2);
  assert.equal(summary.critical_count, 2);

  assert.equal(filterAuditLogs(mockLogs, { actor_user_id: 'u2' }).length, 1);
  assert.equal(filterAuditLogs(mockLogs, { category: 'COMUNICACAO' }).length, 1);
  assert.equal(filterAuditLogs(mockLogs, { severity: 'critical' }).length, 2);
  assert.equal(filterAuditLogs(mockLogs, { date_from: '2026-12-18' }).length, 2);
  assert.equal(filterAuditLogs(mockLogs, { search: 'rascunho' }).length, 1);
});

test('sanitizeCsvCell and buildAuditLogsCsv prevent formula injection and redact secrets', () => {
  assert.equal(sanitizeCsvCell('=CMD|calc'), `"'=CMD|calc"`);
  assert.equal(sanitizeCsvCell('+1+1'), `"'+1+1"`);
  assert.equal(sanitizeCsvCell('Texto "normal"'), `"Texto ""normal"""`);

  const csv = buildAuditLogsCsv(mockLogs);
  assert.ok(csv.startsWith('\uFEFF'), 'Includes UTF-8 BOM for Excel compatibility');
  assert.ok(!csv.includes('super-secret'), 'Secrets redacted in exported CSV');
  assert.ok(csv.includes('[OCULTADO]'));
  assert.ok(csv.includes('Comunicados disparados em lote'));
});
