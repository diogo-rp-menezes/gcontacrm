import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClientActionItems,
  computeClientComplianceRate,
  filterClientActions,
  formatCategoryLabel,
  formatDueCountdownPt,
  formatMeetingSchedulePt,
  formatObligationTitle,
  summarizeClientPortal,
} from './clientPortal';
import type { ClientDashboardData } from '../types/crm';

const NOW = new Date('2026-12-18T12:00:00Z');

function makeFixture(): ClientDashboardData {
  return {
    client: {
      id: 'c1',
      document_type: 'CNPJ',
      document: '12345678000199',
      legal_name: 'Padaria Pão Quente LTDA',
      trade_name: 'Padaria Pão Quente',
      tax_regime: 'SIMPLES',
      company_size: 'ME',
      legal_nature: 'LTDA',
      main_cnae: '1091-1/02',
      secondary_cnaes: [],
      state_registration: '',
      municipal_registration: '',
      opened_at: '2020-01-10',
      email: 'contato@paoquente.com',
      phone: '11999999999',
      address: {},
      notes: '',
      status: 'active',
      assignments: [],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-12-18T00:00:00Z',
    },
    permissions: {
      can_view: true,
      can_upload: true,
      can_create_folder: true,
      can_delete: false,
    },
    active_shares_count: 1,
    documents_count: 5,
    open_requests: 2,
    waiting_client_requests: 1,
    pending_obligations: 1,
    late_obligations: 1,
    pending_documents: [
      {
        id: 'p-overdue',
        client_id: 'c1',
        title: 'Comprovante FGTS assinado',
        category: 'DP',
        competence: '2026-11',
        due_date: '2026-12-16',
        status: 'OPEN',
        note: 'Necessário para fechar folha',
        linked_document_id: null,
        linked_document_name: null,
        requested_by: 'u1',
        requested_by_name: 'Marina Souza',
        created_at: '2026-12-10T00:00:00Z',
        resolved_at: null,
        resolved_by_name: null,
      },
      {
        id: 'p-submitted',
        client_id: 'c1',
        title: 'Extrato Itaú Dezembro',
        category: 'FINANCEIRO',
        competence: '2026-12',
        due_date: '2026-12-20',
        status: 'SUBMITTED',
        note: 'Aguardando conferência',
        linked_document_id: 'doc-1',
        linked_document_name: 'Extrato_Itau.pdf',
        requested_by: 'u1',
        requested_by_name: 'Marina Souza',
        created_at: '2026-12-11T00:00:00Z',
        resolved_at: null,
        resolved_by_name: null,
      },
      {
        id: 'p-done',
        client_id: 'c1',
        title: 'Alvará Sanitário',
        category: 'SOCIETARIO',
        competence: null,
        due_date: '2026-11-30',
        status: 'RESOLVED',
        note: null,
        linked_document_id: 'doc-2',
        linked_document_name: 'Alvara.pdf',
        requested_by: 'u1',
        requested_by_name: 'Marina Souza',
        created_at: '2026-11-01T00:00:00Z',
        resolved_at: '2026-11-25T00:00:00Z',
        resolved_by_name: 'Marina Souza',
      },
    ],
    recent_requests: [
      {
        id: 'r-waiting',
        protocol: '2026-000003',
        client_id: 'c1',
        client_name: 'Padaria Pão Quente',
        request_type_id: 't5',
        request_type_name: 'Envio de movimento mensal',
        department_id: 'd2',
        department_name: 'Contábil',
        assignee_id: 'e3',
        assignee_name: 'Ana Silva',
        status: 'WAITING_CLIENT',
        priority: 'NORMAL',
        due_at: '2026-12-21T12:00:00Z',
        sla_status: 'paused',
        data: {},
        type_snapshot: { name: 'Envio de movimento mensal', sla_days: 3, fields: [] },
        created_by: 'u3',
        created_at: '2026-12-17T12:00:00Z',
        closed_at: null,
      },
      {
        id: 'r-done',
        protocol: '2026-000009',
        client_id: 'c1',
        client_name: 'Padaria Pão Quente',
        request_type_id: 't2',
        request_type_name: 'Emissão de certidão negativa',
        department_id: 'd1',
        department_name: 'Fiscal',
        assignee_id: 'e1',
        assignee_name: 'Marina Souza',
        status: 'DONE',
        priority: 'NORMAL',
        due_at: '2026-12-10T12:00:00Z',
        sla_status: 'on_time',
        data: {},
        type_snapshot: { name: 'Emissão de certidão negativa', sla_days: 2, fields: [] },
        created_by: 'u1',
        created_at: '2026-12-08T12:00:00Z',
        closed_at: '2026-12-09T12:00:00Z',
      },
    ],
    upcoming_obligations: [
      {
        id: 'ob-late',
        client_id: 'c1',
        client_name: 'Padaria Pão Quente',
        template_id: 'tpl1',
        code: 'DAS',
        name: 'Guia Simples Nacional',
        competence: '2026-11',
        due_date: '2026-12-15',
        status: 'late',
        scope: 'FEDERAL',
        jurisdiction: 'BR',
        done_at: null,
        done_by: null,
      },
      {
        id: 'ob-pending',
        client_id: 'c1',
        client_name: 'Padaria Pão Quente',
        template_id: 'tpl2',
        code: 'DCTF',
        name: 'Declaração Federal',
        competence: '2026-12',
        due_date: '2026-12-22',
        status: 'pending',
        scope: 'FEDERAL',
        jurisdiction: 'BR',
        done_at: null,
        done_by: null,
      },
      {
        id: 'ob-done',
        client_id: 'c1',
        client_name: 'Padaria Pão Quente',
        template_id: 'tpl3',
        code: 'PGDAS',
        name: 'Declaração PGDAS-D',
        competence: '2026-11',
        due_date: '2026-12-10',
        status: 'done',
        scope: 'FEDERAL',
        jurisdiction: 'BR',
        done_at: '2026-12-09T00:00:00Z',
        done_by: 'u1',
      },
    ],
    upcoming_meetings: [
      {
        request_id: 'r-mtg',
        protocol: '2026-000001',
        title: 'Alinhamento CND Federal',
        department_name: 'Fiscal',
        room_code: 'sala-2026-000001',
        starts_at: '2026-12-18T14:00:00Z',
        duration_min: 30,
        created_by: 'Marina Souza',
      },
    ],
    recent_documents: [],
    recent_reminders: [],
    primary_contact: { name: 'Marina Souza', email: 'marina@escritorio.com', department: 'Fiscal' },
    assigned_team: [
      { name: 'Marina Souza', email: 'marina@escritorio.com', department: 'Fiscal', role_title: 'Sócia / Líder Fiscal' },
    ],
    recent_notifications: [],
  };
}

test('formatDueCountdownPt handles singular, plural, today, tomorrow and missing dates', () => {
  assert.equal(formatDueCountdownPt('2026-12-16', NOW), 'Vencida há 2 dias');
  assert.equal(formatDueCountdownPt('2026-12-17', NOW), 'Vencida há 1 dia');
  assert.equal(formatDueCountdownPt('2026-12-18', NOW), 'Vence hoje');
  assert.equal(formatDueCountdownPt('2026-12-19', NOW), 'Vence amanhã');
  assert.equal(formatDueCountdownPt('2026-12-23', NOW), 'Em 5 dias');
  assert.equal(formatDueCountdownPt(null, NOW), 'Sem prazo definido');
});

test('formatMeetingSchedulePt formats schedule with duration', () => {
  const formatted = formatMeetingSchedulePt('2026-12-18T14:00:00Z', 30);
  assert.ok(formatted.includes('30 min'));
  assert.equal(formatMeetingSchedulePt(null, 30), 'Horário a confirmar');
});

test('buildClientActionItems excludes resolved by default and prioritizes overdue before waiting and due_soon', () => {
  const data = makeFixture();
  const items = buildClientActionItems(data, NOW);
  assert.equal(items.length, 6);
  assert.equal(items[0].urgency, 'overdue');
  assert.equal(items[0].source_id, 'ob-late');
  assert.equal(items[1].urgency, 'overdue');
  assert.equal(items[1].source_id, 'p-overdue');
  assert.equal(items.some((i) => i.source_id === 'p-done'), false);
  assert.equal(items.some((i) => i.source_id === 'r-done'), false);
  assert.equal(items.some((i) => i.source_id === 'ob-done'), false);

  const withResolved = buildClientActionItems(data, NOW, { includeResolved: true });
  assert.equal(withResolved.length, 9);
});

test('filterClientActions supports categories and accent-insensitive search', () => {
  const items = buildClientActionItems(makeFixture(), NOW);
  assert.equal(filterClientActions(items, 'DOCUMENTS', '').length, 2);
  assert.equal(filterClientActions(items, 'REQUESTS', '').length, 1);
  assert.equal(filterClientActions(items, 'OBLIGATIONS', '').length, 2);
  assert.equal(filterClientActions(items, 'MEETINGS', '').length, 1);
  assert.equal(filterClientActions(items, 'URGENT', '').length, summarizeClientPortal(makeFixture(), NOW).urgent_actions_count);
  assert.equal(filterClientActions(items, 'URGENT', '').length, 3);
  assert.equal(formatObligationTitle('DAS', 'DAS — Documento de Arrecadação'), 'DAS — Documento de Arrecadação');
  assert.equal(formatObligationTitle('DCTF', 'Declaração Federal'), 'DCTF — Declaração Federal');
  assert.equal(formatCategoryLabel('SOCIETARIO'), 'Societário');
  assert.equal(formatCategoryLabel('CONTABIL'), 'Contábil');
  assert.equal(filterClientActions(items, 'ALL', 'simples').length, 1);
  assert.equal(filterClientActions(items, 'ALL', 'itau').length, 1);
  assert.equal(filterClientActions(items, 'ALL', 'inexistente').length, 0);
});

test('summarizeClientPortal and computeClientComplianceRate calculate accurate KPIs', () => {
  const data = makeFixture();
  const summary = summarizeClientPortal(data, NOW);
  assert.equal(summary.open_document_pendencies, 1);
  assert.equal(summary.submitted_document_pendencies, 1);
  assert.equal(summary.overdue_document_pendencies, 1);
  assert.equal(summary.waiting_client_requests, 1);
  assert.equal(summary.late_obligations, 1);
  assert.equal(summary.pending_obligations, 1);
  assert.equal(summary.upcoming_obligations_7d, 1);
  assert.equal(summary.completed_obligations_total, 1);
  assert.equal(summary.upcoming_meetings_count, 1);
  assert.equal(summary.total_pending_actions, 4);
  assert.equal(summary.urgent_actions_count, 3);
  assert.equal(summary.compliance_rate_pct, 67);
  assert.equal(computeClientComplianceRate([]), null);
});
