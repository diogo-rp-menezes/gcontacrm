import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMonthlyCalendarGrid,
  buildObligationMatrix,
  filterObligations,
  formatBulkObligationResult,
  getCompetenceOptions,
  resolveDefaultCalendarMonth,
  shiftMonthKey,
  summarizeFiscalCompetence,
  toggleObligationGroupSelection,
  toggleObligationSelection,
} from './fiscalSchedule';
import type { Obligation } from '../types/crm';

function makeOb(overrides: Partial<Obligation>): Obligation {
  return {
    id: overrides.id || 'ob-1',
    client_id: overrides.client_id || 'c1',
    client_name: overrides.client_name || 'TechSD',
    client_regime: overrides.client_regime || 'PRESUMIDO',
    template_id: overrides.template_id || 'tpl-1',
    code: overrides.code || 'DCTFWeb',
    name: overrides.name || 'Declaração de Débitos e Créditos',
    scope: overrides.scope || 'FEDERAL',
    jurisdiction: overrides.jurisdiction || 'Nacional',
    competence: overrides.competence || '2026-12',
    due_date: overrides.due_date || '2026-12-20',
    status: overrides.status || 'pending',
    done_at: overrides.done_at ?? null,
  };
}

test('summarizeFiscalCompetence and filterObligations classify late, due_soon, pending, and done accurately', () => {
  const todayIso = '2026-12-15';
  const obs: Obligation[] = [
    makeOb({ id: '1', client_id: 'c1', client_name: 'TechSD', code: 'EFD-Reinf', due_date: '2026-12-10', status: 'late' }),
    makeOb({ id: '2', client_id: 'c1', client_name: 'TechSD', code: 'DCTFWeb', due_date: '2026-12-20', status: 'pending' }),
    makeOb({ id: '3', client_id: 'c2', client_name: 'Pão Quente', code: 'PGDAS-D', due_date: '2026-12-28', status: 'pending' }),
    makeOb({ id: '4', client_id: 'c2', client_name: 'Pão Quente', code: 'FGTS', scope: 'TRABALHISTA', due_date: '2026-12-07', status: 'done', done_at: '2026-12-05T10:00:00Z' }),
  ];

  const summary = summarizeFiscalCompetence(obs, todayIso);
  assert.equal(summary.total, 4);
  assert.equal(summary.done, 1);
  assert.equal(summary.late, 1);
  assert.equal(summary.due_soon, 1);
  assert.equal(summary.pending, 2);
  assert.equal(summary.completion_pct, 25);
  assert.equal(summary.clients_total, 2);
  assert.equal(summary.clients_with_late, 1);

  assert.deepEqual(
    filterObligations(obs, { statusFilter: 'due_soon', todayIso }).map((o) => o.id),
    ['2'],
  );
  assert.deepEqual(
    filterObligations(obs, { scopeFilter: 'TRABALHISTA', todayIso }).map((o) => o.id),
    ['4'],
  );
  assert.deepEqual(
    filterObligations(obs, { search: 'pão', todayIso }).map((o) => o.id),
    ['3', '4'],
  );
});

test('buildObligationMatrix orders columns by earliest due date and rows by overdue risk', () => {
  const todayIso = '2026-12-15';
  const obs: Obligation[] = [
    makeOb({ id: '1', client_id: 'c2', client_name: 'Alpha Ltda', code: 'DCTFWeb', due_date: '2026-12-20', status: 'done' }),
    makeOb({ id: '2', client_id: 'c1', client_name: 'Zeta Tech', code: 'EFD-Reinf', due_date: '2026-12-10', status: 'late' }),
    makeOb({ id: '3', client_id: 'c1', client_name: 'Zeta Tech', code: 'DCTFWeb', due_date: '2026-12-20', status: 'pending' }),
  ];

  const matrix = buildObligationMatrix(obs, todayIso);
  assert.deepEqual(
    matrix.columns.map((c) => c.code),
    ['EFD-Reinf', 'DCTFWeb'],
  );
  assert.deepEqual(
    matrix.rows.map((r) => r.client_name),
    ['Zeta Tech', 'Alpha Ltda'],
  );
  assert.equal(matrix.rows[1].cells['EFD-Reinf'], null);
  assert.equal(matrix.rows[0].cells['EFD-Reinf']?.id, '2');
});

test('buildMonthlyCalendarGrid and resolveDefaultCalendarMonth place obligations on exact due dates', () => {
  const todayIso = '2026-12-18';
  const obs: Obligation[] = [
    makeOb({ id: '1', code: 'FGTS', due_date: '2026-12-07', status: 'done' }),
    makeOb({ id: '2', code: 'DCTFWeb', due_date: '2026-12-20', status: 'pending' }),
    makeOb({ id: '3', code: 'PGDAS-D', due_date: '2026-12-20', status: 'late' }),
  ];

  const defaultMonth = resolveDefaultCalendarMonth('2026-11', obs);
  assert.equal(defaultMonth, '2026-12');
  assert.equal(shiftMonthKey('2026-12', 1), '2027-01');
  assert.equal(shiftMonthKey('2026-01', -1), '2025-12');

  const grid = buildMonthlyCalendarGrid('2026-12', obs, todayIso);
  assert.equal(grid.totalInMonth, 3);
  assert.equal(grid.days.length % 7, 0);
  const dec20 = grid.days.find((d) => d.dateIso === '2026-12-20');
  assert.ok(dec20, 'Dec 20 cell exists');
  assert.equal(dec20.obligations.length, 2);
  assert.equal(dec20.obligations[0].status, 'late', 'Late obligations sort first inside day cell');
  assert.equal(dec20.lateCount, 1);
  assert.equal(dec20.dueSoonCount, 1);
});

test('selection helpers, competence options, and bulk result formatter work cleanly', () => {
  const opts = getCompetenceOptions(new Date(2026, 11, 18), 1, 2);
  assert.deepEqual(
    opts.map((o) => o.value),
    ['2026-11', '2026-12', '2027-01', '2027-02'],
  );

  let sel = new Set<string>();
  sel = toggleObligationSelection(sel, 'a');
  assert.equal(sel.has('a'), true);
  sel = toggleObligationGroupSelection(sel, ['a', 'b', 'c']);
  assert.deepEqual([...sel].sort(), ['a', 'b', 'c']);
  sel = toggleObligationGroupSelection(sel, ['a', 'b', 'c']);
  assert.equal(sel.size, 0);

  assert.equal(
    formatBulkObligationResult({
      action: 'complete',
      updated_count: 3,
      skipped_count: 1,
      reminders_sent: 0,
      updated: [],
      skipped: [{ id: 'x', reason: 'Já entregue' }],
    }),
    '3 obrigações baixada(s) com sucesso. 1 item(ns) ignorado(s).',
  );
  assert.equal(
    formatBulkObligationResult({
      action: 'remind',
      updated_count: 0,
      skipped_count: 0,
      reminders_sent: 2,
      updated: [],
      skipped: [],
    }),
    '2 lembretes fiscais enviados e registrados na Caixa de Saída.',
  );
});
