import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterTriageDocuments,
  formatBulkReviewResult,
  groupClientDocumentReadiness,
  isPendencyOverdue,
  pruneDocumentSelection,
  summarizeDocumentTriage,
  toggleAllDocumentsSelection,
  toggleDocumentSelection,
  validateReviewSubmission,
} from './documentTriage';
import type { Client, DocumentItem, DocumentPendency } from '../types/crm';

const CLIENTS: Client[] = [
  {
    id: 'c1',
    document_type: 'CNPJ',
    document: '12345678000190',
    legal_name: 'Padaria Pão Quente Ltda',
    trade_name: 'Pão Quente',
    tax_regime: 'SIMPLES',
    company_size: 'ME',
    legal_nature: 'Sociedade Empresária Limitada',
    main_cnae: '4721-1/02',
    secondary_cnaes: [],
    state_registration: '',
    municipal_registration: '',
    opened_at: '2020-01-10',
    email: 'contato@paoquente.com',
    phone: '41999990001',
    address: {},
    notes: '',
    status: 'active',
    assignments: [],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'c2',
    document_type: 'CNPJ',
    document: '98765432000110',
    legal_name: 'TechSD Sistemas Ltda',
    trade_name: 'TechSD',
    tax_regime: 'PRESUMIDO',
    company_size: 'EPP',
    legal_nature: 'Sociedade Empresária Limitada',
    main_cnae: '6201-5/01',
    secondary_cnaes: [],
    state_registration: '',
    municipal_registration: '',
    opened_at: '2021-05-15',
    email: 'fin@techsd.com',
    phone: '41999990002',
    address: {},
    notes: '',
    status: 'active',
    assignments: [],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
];

const DOCS: DocumentItem[] = [
  {
    id: 'f1',
    client_id: 'c1',
    parent_folder_id: null,
    name: 'Guias 2026',
    mime_type: 'inode/directory',
    size: 0,
    is_folder: true,
    client_visible: true,
    modified_at: '2026-12-10T10:00:00Z',
    uploaded_by: 'u1',
  },
  {
    id: 'd1',
    client_id: 'c1',
    client_name: 'Pão Quente',
    parent_folder_id: null,
    name: 'Extrato_Itau_12-2026.pdf',
    mime_type: 'application/pdf',
    size: 2048,
    is_folder: false,
    client_visible: true,
    review_status: 'PENDING_REVIEW',
    category: 'FINANCEIRO',
    competence: '2026-12',
    modified_at: '2026-12-18T14:00:00Z',
    uploaded_by: 'u-client',
    uploaded_by_name: 'João Cliente',
  },
  {
    id: 'd2',
    client_id: 'c2',
    client_name: 'TechSD',
    parent_folder_id: null,
    name: 'Comprovante_FGTS_11-2026.pdf',
    mime_type: 'application/pdf',
    size: 1024,
    is_folder: false,
    client_visible: true,
    review_status: 'REJECTED',
    review_note: 'PDF cortado na linha digitável.',
    category: 'DP',
    competence: '2026-11',
    modified_at: '2026-12-17T09:00:00Z',
    uploaded_by: 'u-client-2',
    uploaded_by_name: 'Ana Financeiro',
  },
  {
    id: 'd3',
    client_id: 'c1',
    client_name: 'Pão Quente',
    parent_folder_id: null,
    name: 'DAS_11-2026.pdf',
    mime_type: 'application/pdf',
    size: 512,
    is_folder: false,
    client_visible: true,
    review_status: 'APPROVED',
    category: 'FISCAL',
    competence: '2026-11',
    modified_at: '2026-12-15T09:00:00Z',
    uploaded_by: 'u1',
    uploaded_by_name: 'Marina Souza',
  },
];

const PENDENCIES: DocumentPendency[] = [
  {
    id: 'p1',
    client_id: 'c2',
    client_name: 'TechSD',
    title: 'Extrato Bancário Bradesco 12/2026',
    category: 'FINANCEIRO',
    competence: '2026-12',
    due_date: '2026-12-15',
    status: 'OPEN',
    note: 'Necessário para conciliação contábil.',
    linked_document_id: null,
    requested_by: 'u1',
    requested_by_name: 'Marina Souza',
    created_at: '2026-12-10T10:00:00Z',
    resolved_at: null,
    resolved_by_name: null,
  },
  {
    id: 'p2',
    client_id: 'c1',
    client_name: 'Pão Quente',
    title: 'Notas Fiscais de Entrada 12/2026',
    category: 'FISCAL',
    competence: '2026-12',
    due_date: '2026-12-22',
    status: 'SUBMITTED',
    note: null,
    linked_document_id: 'd1',
    requested_by: 'u1',
    requested_by_name: 'Marina Souza',
    created_at: '2026-12-12T10:00:00Z',
    resolved_at: null,
    resolved_by_name: null,
  },
  {
    id: 'p3',
    client_id: 'c1',
    client_name: 'Pão Quente',
    title: 'Contrato Social Consolidado',
    category: 'SOCIETARIO',
    competence: null,
    due_date: '2026-11-30',
    status: 'RESOLVED',
    note: null,
    linked_document_id: 'd3',
    requested_by: 'u1',
    requested_by_name: 'Marina Souza',
    created_at: '2026-11-15T10:00:00Z',
    resolved_at: '2026-11-20T10:00:00Z',
    resolved_by_name: 'Marina Souza',
  },
];

test('summarizeDocumentTriage ignores folders and aggregates review statuses and pendencies accurately', () => {
  const summary = summarizeDocumentTriage(DOCS, PENDENCIES, '2026-12-18');
  assert.equal(summary.total_files, 3);
  assert.equal(summary.pending_review, 1);
  assert.equal(summary.rejected, 1);
  assert.equal(summary.approved, 1);
  assert.equal(summary.clients_pending, 2);
  assert.equal(summary.open_pendencies, 2);
  assert.equal(summary.overdue_pendencies, 1);
  assert.equal(summary.submitted_pendencies, 1);
  assert.equal(summary.approval_rate_pct, 33);
  assert.equal(isPendencyOverdue(PENDENCIES[0], '2026-12-18'), true);
  assert.equal(isPendencyOverdue(PENDENCIES[2], '2026-12-18'), false);
});

test('filterTriageDocuments filters by status, category, client, and search while sorting PENDING_REVIEW first', () => {
  const all = filterTriageDocuments(DOCS, {});
  assert.deepEqual(
    all.map((d) => d.id),
    ['d1', 'd2', 'd3'],
  );

  const rejectedOnly = filterTriageDocuments(DOCS, { reviewStatus: 'REJECTED' });
  assert.deepEqual(
    rejectedOnly.map((d) => d.id),
    ['d2'],
  );

  const searchItau = filterTriageDocuments(DOCS, { search: 'itau' });
  assert.deepEqual(
    searchItau.map((d) => d.id),
    ['d1'],
  );

  const dpOnly = filterTriageDocuments(DOCS, { category: 'DP', clientId: 'c2' });
  assert.deepEqual(
    dpOnly.map((d) => d.id),
    ['d2'],
  );
});

test('groupClientDocumentReadiness ranks clients with overdue pendencies and pending reviews first', () => {
  const readiness = groupClientDocumentReadiness(CLIENTS, DOCS, PENDENCIES, '2026-12-18');
  assert.equal(readiness.length, 2);
  // TechSD has 1 overdue pendency (10) + 1 rejected (4) + 1 open pendency (2) = 16
  // Pão Quente has 1 pending review (5) + 1 open pendency (2) = 7
  assert.equal(readiness[0].client_id, 'c2');
  assert.equal(readiness[0].overdue_pendencies, 1);
  assert.equal(readiness[1].client_id, 'c1');
  assert.equal(readiness[1].pending_review, 1);
});

test('validateReviewSubmission enforces rejection reason and selection/formatting helpers work cleanly', () => {
  assert.equal(validateReviewSubmission('REJECTED', '  ').valid, false);
  assert.equal(validateReviewSubmission('REJECTED', 'ab').valid, false);
  assert.equal(validateReviewSubmission('REJECTED', 'Arquivo cortado').valid, true);
  assert.equal(validateReviewSubmission('APPROVED', '').valid, true);

  let sel = new Set<string>();
  sel = toggleDocumentSelection(sel, 'd1');
  assert.equal(sel.has('d1'), true);
  sel = toggleAllDocumentsSelection(sel, ['d1', 'd2']);
  assert.deepEqual(Array.from(sel).sort(), ['d1', 'd2']);
  sel = pruneDocumentSelection(sel, ['d2']);
  assert.deepEqual(Array.from(sel), ['d2']);

  assert.equal(
    formatBulkReviewResult({
      review_status: 'APPROVED',
      updated_count: 2,
      skipped_count: 1,
      updated: [],
      skipped: [],
    }),
    '2 documento(s) aprovado(s) · 1 ignorado(s).',
  );
});
