import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildClientCsvTemplate,
  buildDefaultOnboardingTemplate,
  computeOnboardingProgress,
  escapeCsvCell,
  filterOnboardingClients,
  parseClientCsv,
  summarizeOnboardingHub,
} from './clientOnboarding';
import type { ClientOnboardingSummaryItem } from '../types/crm';

test('buildDefaultOnboardingTemplate tailors steps per tax regime', () => {
  const mei = buildDefaultOnboardingTemplate('MEI');
  const simples = buildDefaultOnboardingTemplate('SIMPLES');
  const presumido = buildDefaultOnboardingTemplate('PRESUMIDO');
  const pf = buildDefaultOnboardingTemplate('PF');

  assert.ok(mei.some((s) => s.code === 'MEI_DAS'));
  assert.ok(simples.some((s) => s.code === 'SIMPLES_PGDAS'));
  assert.ok(presumido.some((s) => s.code === 'SPED_SETUP'));
  assert.ok(pf.some((s) => s.code === 'PF_CARNE_LEAO'));
  assert.ok(
    [mei, simples, presumido, pf].every((tpl) =>
      tpl.some((s) => s.code === 'CONTRACT_SIGNED') &&
      tpl.some((s) => s.code === 'PORTAL_WELCOME'),
    ),
  );
});

test('computeOnboardingProgress calculates status, overdue steps and percentages accurately', () => {
  const empty = computeOnboardingProgress([], '2026-12-18');
  assert.equal(empty.onboarding_status, 'NOT_STARTED');
  assert.equal(empty.progress_pct, 0);

  const inProg = computeOnboardingProgress(
    [
      { status: 'DONE', required: true, due_date: '2026-12-10' },
      { status: 'SKIPPED', required: false, due_date: '2026-12-12' },
      { status: 'PENDING', required: true, due_date: '2026-12-15' },
      { status: 'PENDING', required: false, due_date: '2026-12-25' },
    ],
    '2026-12-18',
  );
  assert.equal(inProg.onboarding_status, 'IN_PROGRESS');
  assert.equal(inProg.done_steps, 1);
  assert.equal(inProg.skipped_steps, 1);
  assert.equal(inProg.pending_steps, 2);
  assert.equal(inProg.required_pending, 1);
  assert.equal(inProg.overdue_steps, 1);
  assert.equal(inProg.progress_pct, 50);
  assert.equal(inProg.next_due_date, '2026-12-15');

  const done = computeOnboardingProgress(
    [
      { status: 'DONE', required: true, due_date: '2026-12-10' },
      { status: 'SKIPPED', required: false, due_date: null },
    ],
    '2026-12-18',
  );
  assert.equal(done.onboarding_status, 'COMPLETED');
  assert.equal(done.progress_pct, 100);
  assert.equal(done.overdue_steps, 0);
});

test('summarizeOnboardingHub and filterOnboardingClients keep KPI counts aligned', () => {
  const items: ClientOnboardingSummaryItem[] = [
    {
      client_id: 'c1',
      legal_name: 'Padaria Pão Quente Ltda',
      trade_name: 'Pão Quente',
      document: '11222333000181',
      document_type: 'CNPJ',
      tax_regime: 'SIMPLES',
      email: 'contato@paoquente.com',
      status: 'active',
      created_at: '2026-12-01T00:00:00.000Z',
      onboarding_status: 'IN_PROGRESS',
      total_steps: 6,
      done_steps: 3,
      skipped_steps: 0,
      pending_steps: 3,
      required_pending: 2,
      overdue_steps: 1,
      progress_pct: 50,
      next_due_date: '2026-12-10',
    },
    {
      client_id: 'c2',
      legal_name: 'Tech Soluções Digitais SA',
      trade_name: 'TechSD',
      document: '12345678000195',
      document_type: 'CNPJ',
      tax_regime: 'PRESUMIDO',
      email: 'contato@techsd.com',
      status: 'active',
      created_at: '2026-11-20T00:00:00.000Z',
      onboarding_status: 'COMPLETED',
      total_steps: 6,
      done_steps: 6,
      skipped_steps: 0,
      pending_steps: 0,
      required_pending: 0,
      overdue_steps: 0,
      progress_pct: 100,
      next_due_date: null,
    },
  ];

  const summary = summarizeOnboardingHub(items);
  assert.equal(summary.total_clients, 2);
  assert.equal(summary.completed, 1);
  assert.equal(summary.in_progress, 1);
  assert.equal(summary.overdue_clients, 1);
  assert.equal(summary.avg_progress_pct, 75);

  assert.equal(filterOnboardingClients(items, { status: 'OVERDUE' }).length, 1);
  assert.equal(filterOnboardingClients(items, { query: 'pao quente' }).length, 1);
  assert.equal(filterOnboardingClients(items, { regime: 'PRESUMIDO' }).length, 1);
});

test('parseClientCsv supports semicolons, detects duplicates, invalid docs and prevents CSV formula injection', () => {
  const csv = [
    'documento;razao_social;nome_fantasia;regime;email;cidade;uf',
    '11.222.333/0001-81;Alfa Ltda;Alfa;SIMPLES;a@alfa.com;Curitiba;PR',
    '11222333000181;Alfa Dup Ltda;Alfa Dup;SIMPLES;dup@alfa.com;Curitiba;PR',
    '529.982.247-25;Existente PF;Existente;PF;exist@pf.com;SP;SP',
    '00000000000000;Invalida Ltda;Inv;REAL;bad-email;RJ;RJ',
  ].join('\n');

  const preview = parseClientCsv(csv, ['52998224725']);
  assert.equal(preview.delimiter, ';');
  assert.equal(preview.summary.total_rows, 4);
  assert.equal(preview.summary.valid_count, 1);
  assert.equal(preview.summary.duplicate_count, 2);
  assert.equal(preview.summary.error_count, 1);

  assert.equal(preview.rows[0].status, 'VALID');
  assert.equal(preview.rows[1].status, 'DUPLICATE');
  assert.equal(preview.rows[2].status, 'DUPLICATE');
  assert.equal(preview.rows[3].status, 'ERROR');
  assert.ok(preview.rows[3].errors.length >= 2);

  const tpl = buildClientCsvTemplate();
  assert.ok(tpl.includes('tipo_documento;documento;razao_social'));
  assert.equal(escapeCsvCell('=CMD|"/c calc"!A0'), `"'=CMD|""/c calc""!A0"`);
});
