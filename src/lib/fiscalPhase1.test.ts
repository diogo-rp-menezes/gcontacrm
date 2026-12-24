import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCompetenceForDueMonth,
  doesTemplateApplyToClient,
  evaluateDeadlineAutomations,
  generateObligationsForClient,
  resolveDefaultFiscalView,
  resolveDefaultStartView,
} from './domain';

describe('Fiscal Fase 1 — Competence Offset, Target Scope & 2-Stage Automations', () => {
  it('computes competence_offset correctly across year boundaries', () => {
    assert.equal(computeCompetenceForDueMonth(2026, 12, -1), '2026-11');
    assert.equal(computeCompetenceForDueMonth(2027, 1, -1), '2026-12');
    assert.equal(computeCompetenceForDueMonth(2026, 12, 0), '2026-12');
    assert.equal(computeCompetenceForDueMonth(2027, 3, -12), '2026');
  });

  it('applies templates by regime or by selected_clients', () => {
    assert.equal(
      doesTemplateApplyToClient(
        { target_scope: 'by_regime', regimes: ['SIMPLES', 'MEI'] },
        'c1',
        'SIMPLES',
      ),
      true,
    );
    assert.equal(
      doesTemplateApplyToClient(
        { target_scope: 'by_regime', regimes: ['SIMPLES'] },
        'c2',
        'PRESUMIDO',
      ),
      false,
    );
    assert.equal(
      doesTemplateApplyToClient(
        { target_scope: 'selected_clients', regimes: [], target_client_ids: ['c2', 'c9'] },
        'c2',
        'PRESUMIDO',
      ),
      true,
    );
    assert.equal(
      doesTemplateApplyToClient(
        { target_scope: 'selected_clients', regimes: ['SIMPLES'], target_client_ids: ['c2'] },
        'c1',
        'SIMPLES',
      ),
      false,
    );
  });

  it('generates recurring obligations with competence_offset and skips once frequency', () => {
    const items = generateObligationsForClient({
      clientId: 'c1',
      taxRegime: 'SIMPLES',
      year: 2027,
      month1Based: 1,
      templates: [
        {
          id: 't-das',
          code: 'DAS',
          name: 'DAS Mensal',
          day: 20,
          frequency: 'monthly',
          business_day_adjust: 'next',
          regimes: ['SIMPLES'],
          competence_offset: -1,
          target_scope: 'by_regime',
          active: true,
        },
        {
          id: 't-once',
          code: 'AVULSA',
          name: 'Tarefa Avulsa',
          day: 15,
          frequency: 'once',
          business_day_adjust: 'none',
          regimes: ['SIMPLES'],
          target_scope: 'selected_clients',
          target_client_ids: ['c1'],
          active: true,
        },
      ],
    });

    assert.equal(items.length, 1);
    assert.equal(items[0].template_id, 't-das');
    assert.equal(items[0].competence, '2026-12');
  });

  it('enforces 2-stage automation rule for internal, unpublished tax, published tax, and paid tax', () => {
    const base = {
      template_id: 'tpl-1',
      client_id: 'c1',
      client_name: 'Padaria Pão Quente',
      client_email: 'contato@paoquente.com',
      client_phone: '41999990000',
      department_id: 'd1',
      department_manager_id: null,
      competence: '2026-11',
      due_date: '2026-12-20',
      reminder_days_before: 5,
      reminder_channels: ['email' as const],
      auto_task_days_before: 7,
      client_reminder_days_before: 3,
    };

    const res = evaluateDeadlineAutomations({
      todayIso: '2026-12-18',
      obligations: [
        // 1. Internal routine -> task only, ZERO client reminders
        {
          ...base,
          id: 'ob-internal',
          code: 'PGDAS-D',
          name: 'Transmitir PGDAS-D',
          status: 'pending',
          delivery_mode: 'internal',
          published_to_client_at: null,
          client_paid_at: null,
        },
        // 2. Client tax NOT YET published -> task only, ZERO client reminders
        {
          ...base,
          id: 'ob-tax-unpub',
          code: 'DAS',
          name: 'Guia DAS',
          status: 'pending',
          delivery_mode: 'client_tax',
          published_to_client_at: null,
          client_paid_at: null,
        },
        // 3. Client tax PUBLISHED & UNPAID -> client reminder sent!
        {
          ...base,
          id: 'ob-tax-pub',
          code: 'GFD',
          name: 'Guia FGTS Digital',
          status: 'done',
          delivery_mode: 'client_tax',
          published_to_client_at: '2026-12-15T10:00:00Z',
          client_paid_at: null,
        },
        // 4. Client tax PUBLISHED & ALREADY PAID -> ZERO reminders
        {
          ...base,
          id: 'ob-tax-paid',
          code: 'DARF',
          name: 'Guia DARF',
          status: 'done',
          delivery_mode: 'client_tax',
          published_to_client_at: '2026-12-15T10:00:00Z',
          client_paid_at: '2026-12-16T12:00:00Z',
        },
      ],
      existingReminderKeys: new Set(),
      existingTaskObligationIds: new Set(),
      employees: [],
      assignments: [],
    });

    assert.deepEqual(
      res.tasks.map((t) => t.obligation_id).sort(),
      ['ob-internal', 'ob-tax-unpub'],
    );
    assert.deepEqual(
      res.reminders.map((r) => r.obligation_id),
      ['ob-tax-pub'],
    );
  });

  it('resolves parameterized default start view and fiscal calendar view by role or explicit preference', () => {
    // Auto defaults
    assert.equal(resolveDefaultStartView({ role: 'employee', is_manager: false }), 'cal');
    assert.equal(resolveDefaultFiscalView({ role: 'employee', is_manager: false }), 'calendar');
    assert.equal(resolveDefaultStartView({ role: 'employee', is_manager: true }), 'dash');
    assert.equal(resolveDefaultFiscalView({ role: 'employee', is_manager: true }), 'matrix');
    assert.equal(resolveDefaultStartView({ role: 'admin', is_manager: true }), 'dash');
    assert.equal(resolveDefaultStartView({ role: 'client_user', default_start_view: 'cal' }), 'dash');

    // Explicit per-employee overrides
    assert.equal(
      resolveDefaultStartView({ role: 'employee', is_manager: false, default_start_view: 'reqs' }),
      'reqs',
    );
    assert.equal(
      resolveDefaultFiscalView({ role: 'admin', is_manager: true, default_fiscal_view: 'calendar' }),
      'calendar',
    );
  });
});
