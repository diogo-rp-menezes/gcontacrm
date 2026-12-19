import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateClientHealth,
  filterAndSortClientsByHealth,
  isValidClientNoteCategory,
  summarizePortfolioHealth,
} from './clientHealth';
import type { Client, ClientHealthMetrics, ClientHealthSummary } from '../types/crm';

function makeMetrics(overrides: Partial<ClientHealthMetrics> = {}): ClientHealthMetrics {
  return {
    open_requests: 0,
    late_requests: 0,
    at_risk_requests: 0,
    waiting_client_requests: 0,
    pending_obligations: 0,
    late_obligations: 0,
    upcoming_obligations_7d: 0,
    open_fiscal_tasks: 0,
    urgent_fiscal_tasks: 0,
    documents_count: 2,
    active_shares_count: 1,
    missing_departments_count: 0,
    notes_count: 0,
    last_activity_at: null,
    ...overrides,
  };
}

function makeClient(overrides: Partial<Client>): Client {
  return {
    id: overrides.id || 'c1',
    document_type: 'CNPJ',
    document: '11222333000181',
    legal_name: overrides.legal_name || 'Empresa Teste LTDA',
    trade_name: overrides.trade_name || 'Empresa Teste',
    tax_regime: overrides.tax_regime || 'SIMPLES',
    company_size: 'ME',
    legal_nature: '206-2',
    main_cnae: '6201-5/01',
    secondary_cnaes: [],
    state_registration: '',
    municipal_registration: '',
    opened_at: '2020-01-01',
    email: overrides.email || 'contato@teste.com',
    phone: '(41) 3333-0000',
    address: { cidade: 'Curitiba', uf: 'PR' },
    notes: '',
    status: 'active',
    assignments: [],
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('evaluateClientHealth classifies critical, attention, and healthy clients accurately', () => {
  const critical = evaluateClientHealth(
    'c1',
    makeMetrics({
      open_requests: 2,
      late_requests: 1,
      late_obligations: 1,
      pending_obligations: 1,
    }),
  );
  assert.equal(critical.level, 'critical');
  assert.equal(critical.label, 'Crítico');
  assert.equal(critical.pending_total, 4);
  assert.equal(critical.risk_flags[0].code, 'late_obligations');
  assert.equal(critical.risk_flags[1].code, 'late_requests');

  const attention = evaluateClientHealth(
    'c2',
    makeMetrics({
      open_requests: 1,
      at_risk_requests: 1,
      upcoming_obligations_7d: 2,
      pending_obligations: 2,
    }),
  );
  assert.equal(attention.level, 'attention');
  assert.equal(attention.label, 'Atenção');
  assert.equal(attention.pending_total, 3);
  assert.ok(critical.priority_weight > attention.priority_weight);

  const healthy = evaluateClientHealth('c3', makeMetrics());
  assert.equal(healthy.level, 'healthy');
  assert.equal(healthy.label, 'Em dia');
  assert.equal(healthy.risk_flags.length, 0);
  assert.equal(healthy.pending_total, 0);
});

test('summarizePortfolioHealth aggregates client health counts and totals cleanly', () => {
  const c1 = makeClient({ id: 'c1', trade_name: 'Alfa' });
  const c2 = makeClient({ id: 'c2', trade_name: 'Beta' });
  const c3 = makeClient({ id: 'c3', trade_name: 'Gama' });

  const healthById: Record<string, ClientHealthSummary> = {
    c1: evaluateClientHealth('c1', makeMetrics({ late_requests: 1, open_requests: 2, late_obligations: 1 })),
    c2: evaluateClientHealth('c2', makeMetrics({ at_risk_requests: 1, open_requests: 1, pending_obligations: 2, open_fiscal_tasks: 1 })),
    c3: evaluateClientHealth('c3', makeMetrics()),
  };

  const totals = summarizePortfolioHealth([c1, c2, c3], healthById);
  assert.equal(totals.total_clients, 3);
  assert.equal(totals.critical_clients, 1);
  assert.equal(totals.attention_clients, 1);
  assert.equal(totals.healthy_clients, 1);
  assert.equal(totals.total_open_requests, 3);
  assert.equal(totals.total_late_requests, 1);
  assert.equal(totals.total_late_obligations, 1);
  assert.equal(totals.total_pending_obligations, 2);
  assert.equal(totals.total_open_fiscal_tasks, 1);
});

test('filterAndSortClientsByHealth filters by health/regime/search and orders by risk priority', () => {
  const c1 = makeClient({ id: 'c1', trade_name: 'Zeta', tax_regime: 'SIMPLES' });
  const c2 = makeClient({ id: 'c2', trade_name: 'Alfa', tax_regime: 'PRESUMIDO' });
  const c3 = makeClient({ id: 'c3', trade_name: 'Beta', tax_regime: 'MEI' });

  const healthById: Record<string, ClientHealthSummary> = {
    c1: evaluateClientHealth('c1', makeMetrics()),
    c2: evaluateClientHealth('c2', makeMetrics({ late_requests: 1, open_requests: 2 })),
    c3: evaluateClientHealth('c3', makeMetrics({ waiting_client_requests: 1, open_requests: 1 })),
  };

  const byRisk = filterAndSortClientsByHealth([c1, c2, c3], healthById, { sortBy: 'risk_desc' });
  assert.deepEqual(
    byRisk.map((c) => c.id),
    ['c2', 'c3', 'c1'],
  );

  const onlyPending = filterAndSortClientsByHealth([c1, c2, c3], healthById, {
    healthFilter: 'with_pending',
  });
  assert.deepEqual(
    onlyPending.map((c) => c.id),
    ['c2', 'c3'],
  );

  const onlyCritical = filterAndSortClientsByHealth([c1, c2, c3], healthById, {
    healthFilter: 'critical',
  });
  assert.deepEqual(
    onlyCritical.map((c) => c.id),
    ['c2'],
  );

  const byName = filterAndSortClientsByHealth([c1, c2, c3], healthById, { sortBy: 'name_asc' });
  assert.deepEqual(
    byName.map((c) => c.id),
    ['c2', 'c3', 'c1'],
  );
});

test('isValidClientNoteCategory validates allowed internal note categories strictly', () => {
  assert.equal(isValidClientNoteCategory('geral'), true);
  assert.equal(isValidClientNoteCategory('fiscal'), true);
  assert.equal(isValidClientNoteCategory('financeiro'), true);
  assert.equal(isValidClientNoteCategory('risco'), true);
  assert.equal(isValidClientNoteCategory('alinhamento'), true);
  assert.equal(isValidClientNoteCategory('admin_override'), false);
  assert.equal(isValidClientNoteCategory(null), false);
});
