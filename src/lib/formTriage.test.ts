import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSubmissionAnswerPreview,
  filterFormSubmissions,
  formatBulkSubmissionResult,
  normalizeSubmissionStatus,
  pruneSubmissionSelection,
  summarizeFormTriage,
  toggleAllSubmissionsSelection,
  toggleSubmissionSelection,
  validateConversionPayload,
} from './formTriage';
import type { FormSubmission, NativeFormItem } from '../types/crm';

const FORMS: NativeFormItem[] = [
  {
    id: 'f1',
    slug: 'coleta-mensal',
    title: 'Coleta Mensal de Movimento',
    description: 'Extratos e notas',
    share_path: '/f/coleta-mensal',
    questions: [],
    active: true,
    created_by: 'Marina',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'f2',
    slug: 'admissao-dp',
    title: 'Checklist de Admissão',
    description: 'Admissão DP',
    share_path: '/f/admissao-dp',
    questions: [],
    active: false,
    created_by: 'João',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
];

const SUBMISSIONS: FormSubmission[] = [
  {
    id: 's1',
    form_id: 'f1',
    form_title: 'Coleta Mensal de Movimento',
    request_id: null,
    client_id: 'c1',
    client_name: 'Pão Quente',
    respondent_name: 'João da Padaria',
    respondent_email: 'fin@paoquente.com',
    answers: [
      { question_id: 'q1', question_title: 'Competência', answer: '12/2026' },
      { question_id: 'q2', question_title: 'Obs', answer: 'Compra de forno industrial' },
    ],
    triage_status: 'NEW',
    submitted_at: '2026-12-18T10:00:00Z',
  },
  {
    id: 's2',
    form_id: 'f2',
    form_title: 'Checklist de Admissão',
    request_id: null,
    client_id: 'c2',
    client_name: 'TechSD',
    respondent_name: 'Fernanda',
    respondent_email: 'rh@techsd.com',
    answers: [{ question_id: 'q1', question_title: 'Colaborador', answer: 'Lucas Nogueira' }],
    triage_status: 'IN_REVIEW',
    submitted_at: '2026-12-18T12:00:00Z',
  },
  {
    id: 's3',
    form_id: 'f1',
    form_title: 'Coleta Mensal de Movimento',
    request_id: 'r1',
    request_protocol: '2026-000001',
    client_id: 'c1',
    client_name: 'Pão Quente',
    respondent_name: 'João da Padaria',
    respondent_email: 'fin@paoquente.com',
    answers: [{ question_id: 'q1', question_title: 'Competência', answer: '11/2026' }],
    triage_status: 'NEW', // request_id forces CONVERTED
    submitted_at: '2026-12-10T09:00:00Z',
  },
  {
    id: 's4',
    form_id: 'f1',
    form_title: 'Coleta Mensal de Movimento',
    request_id: null,
    client_id: null,
    client_name: null,
    respondent_name: 'Visitante Externo',
    respondent_email: 'lead@externo.com',
    answers: [{ question_id: 'q1', question_title: 'Obs', answer: 'Solicito proposta' }],
    triage_status: 'ARCHIVED',
    submitted_at: '2026-12-09T08:00:00Z',
  },
];

test('normalizeSubmissionStatus prioritizes linked request_id as CONVERTED', () => {
  assert.equal(normalizeSubmissionStatus('NEW', 'req-123'), 'CONVERTED');
  assert.equal(normalizeSubmissionStatus('IN_REVIEW', null), 'IN_REVIEW');
  assert.equal(normalizeSubmissionStatus('unknown', null), 'NEW');
});

test('summarizeFormTriage computes pending triage, conversion rate, and active forms', () => {
  const summary = summarizeFormTriage(FORMS, SUBMISSIONS);
  assert.equal(summary.total_submissions, 4);
  assert.equal(summary.new_count, 1);
  assert.equal(summary.in_review_count, 1);
  assert.equal(summary.pending_triage, 2);
  assert.equal(summary.converted_count, 1);
  assert.equal(summary.archived_count, 1);
  assert.equal(summary.conversion_rate_pct, 25);
  assert.equal(summary.active_forms, 1);
  assert.equal(summary.total_forms, 2);
});

test('filterFormSubmissions sorts NEW before IN_REVIEW, CONVERTED, ARCHIVED and filters accurately', () => {
  const all = filterFormSubmissions(SUBMISSIONS, {
    status: 'ALL',
    formId: 'ALL',
    clientId: 'ALL',
    search: '',
  });
  assert.deepEqual(
    all.map((s) => s.id),
    ['s1', 's2', 's3', 's4'],
  );

  const byAnswer = filterFormSubmissions(SUBMISSIONS, {
    status: 'ALL',
    formId: 'ALL',
    clientId: 'ALL',
    search: 'forno industrial',
  });
  assert.deepEqual(
    byAnswer.map((s) => s.id),
    ['s1'],
  );

  const unlinked = filterFormSubmissions(SUBMISSIONS, {
    status: 'ALL',
    formId: 'ALL',
    clientId: 'UNLINKED',
    search: '',
  });
  assert.deepEqual(
    unlinked.map((s) => s.id),
    ['s4'],
  );
});

test('conversion validation, answer preview, selection, and bulk message formatting work cleanly', () => {
  assert.equal(
    validateConversionPayload({ clientId: '', requestTypeId: 't1' }).valid,
    false,
  );
  assert.equal(
    validateConversionPayload({ clientId: 'c1', requestTypeId: '' }).valid,
    false,
  );
  assert.equal(
    validateConversionPayload({ clientId: 'c1', requestTypeId: 't1', alreadyConverted: true }).valid,
    false,
  );
  assert.equal(
    validateConversionPayload({ clientId: 'c1', requestTypeId: 't1' }).valid,
    true,
  );

  assert.equal(buildSubmissionAnswerPreview(SUBMISSIONS[0]), '12/2026 · Compra de forno industrial');

  const s1 = toggleSubmissionSelection(new Set(), 's1');
  assert.equal(s1.has('s1'), true);
  const all = toggleAllSubmissionsSelection(s1, ['s1', 's2']);
  assert.equal(all.size, 2);
  const pruned = pruneSubmissionSelection(all, ['s2']);
  assert.deepEqual(Array.from(pruned), ['s2']);

  assert.equal(
    formatBulkSubmissionResult({
      triage_status: 'IN_REVIEW',
      updated_count: 2,
      skipped_count: 1,
      updated: [],
      skipped: [],
    }),
    '2 resposta(s) marcada(s) como em análise (1 ignorada(s)).',
  );
});
