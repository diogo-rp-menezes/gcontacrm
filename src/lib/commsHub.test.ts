import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildContextFromClient,
  filterBulkTargetClients,
  filterOutboxEmails,
  formatBulkResendResultMessage,
  formatBulkSendResultMessage,
  pruneSelectionIds,
  renderEmailTemplate,
  sanitizeEmailSubject,
  summarizeCommsHub,
  toggleAllSelectionIds,
  toggleSelectionId,
  validateBulkSendPayload,
  validateTemplatePayload,
} from './commsHub';
import type { Client, EmailTemplate, OutboxEmail } from '../types/crm';

const mockClients: Client[] = [
  {
    id: 'c1',
    document: '12.345.678/0001-95',
    legal_name: 'Padaria Pão Quente Ltda',
    trade_name: 'Pão Quente',
    email: 'contato@paoquente.com',
    tax_regime: 'Simples Nacional',
    status: 'active',
  } as unknown as Client,
  {
    id: 'c2',
    document: '98.765.432/0001-10',
    legal_name: 'Tech Soluções Digitais S/A',
    trade_name: 'TechSD',
    email: 'financeiro@techsd.com.br',
    tax_regime: 'Lucro Presumido',
    status: 'active',
  } as unknown as Client,
  {
    id: 'c3',
    document: '11.222.333/0001-44',
    legal_name: 'Cliente Inativo ME',
    trade_name: 'Inativo',
    email: 'inativo@teste.com',
    tax_regime: 'Simples Nacional',
    status: 'inactive',
  } as unknown as Client,
];

const mockTemplates: EmailTemplate[] = [
  {
    id: 't1',
    name: 'Cobrança Mensal',
    category: 'CONTABIL',
    subject: 'Movimento {{competencia}} — {{cliente}}',
    body: 'Olá {{cliente}} ({{regime}}), envie os documentos de {{competencia}} para {{escritorio}}.',
    active: true,
    usage_count: 5,
    created_by: 'Marina Souza',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  },
  {
    id: 't2',
    name: 'Inativo',
    category: 'GERAL',
    subject: 'Teste',
    body: 'Corpo do modelo inativo.',
    active: false,
    usage_count: 0,
    created_by: 'Marina Souza',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
  },
];

const mockOutbox: OutboxEmail[] = [
  {
    id: 'o1',
    client_id: 'c1',
    client_name: 'Pão Quente',
    obligation_id: null,
    template_id: 't1',
    template_name: 'Cobrança Mensal',
    category: 'FISCAL',
    to_email: 'contato@paoquente.com',
    subject: 'Guia DAS 12/2026',
    body: 'Guia disponível no cofre.',
    signature: '',
    status: 'smtp_sent',
    provider: 'smtp',
    message_id: null,
    error_message: null,
    sent_by: 'Marina Souza',
    sent_at: '2026-12-18T14:00:00Z',
  },
  {
    id: 'o2',
    client_id: 'c2',
    client_name: 'TechSD',
    obligation_id: null,
    template_id: null,
    category: 'DP',
    to_email: 'financeiro@techsd.com.br',
    subject: 'Folha de Pagamento',
    body: 'Enviar apontamentos até dia 25.',
    signature: '',
    status: 'failed',
    provider: 'smtp',
    message_id: null,
    error_message: 'Timeout SMTP',
    sent_by: 'João Alves',
    sent_at: '2026-12-18T16:00:00Z',
  },
];

test('renderEmailTemplate interpolates client variables and sanitizes CR/LF in single-line subjects', () => {
  const ctx = buildContextFromClient(mockClients[0], '12/2026', 'Escritório Alfa');
  const renderedSubject = renderEmailTemplate(
    'Guia {{competencia}}\r\nBcc:evil@x.com — {{cliente}}',
    ctx,
    { singleLine: true },
  );
  assert.equal(renderedSubject, 'Guia 12/2026 Bcc:evil@x.com — Pão Quente');
  assert.ok(!renderedSubject.includes('\r') && !renderedSubject.includes('\n'));

  const renderedBody = renderEmailTemplate(
    'Olá {{cliente}} ({{razao_social}} - {{cnpj}}, {{regime}}). Competência {{competencia}} - {{escritorio}}.',
    ctx,
  );
  assert.equal(
    renderedBody,
    'Olá Pão Quente (Padaria Pão Quente Ltda - 12.345.678/0001-95, Simples Nacional). Competência 12/2026 - Escritório Alfa.',
  );
  assert.equal(sanitizeEmailSubject('Linha 1\n\rLinha 2'), 'Linha 1 Linha 2');
});

test('summarizeCommsHub and filterOutboxEmails compute metrics and sort newest first', () => {
  const summary = summarizeCommsHub(mockOutbox, mockTemplates, mockClients);
  assert.equal(summary.totalSent, 2);
  assert.equal(summary.smtpSent, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.activeTemplates, 1);
  assert.equal(summary.reachableClients, 2);

  const all = filterOutboxEmails(mockOutbox, {});
  assert.equal(all[0].id, 'o2'); // newest first

  const dpOnly = filterOutboxEmails(mockOutbox, { category: 'DP' });
  assert.equal(dpOnly.length, 1);
  assert.equal(dpOnly[0].id, 'o2');

  const searchPao = filterOutboxEmails(mockOutbox, { search: 'pão quente' });
  assert.equal(searchPao.length, 1);
  assert.equal(searchPao[0].id, 'o1');
});

test('filterBulkTargetClients excludes inactive clients and filters by tax regime & search', () => {
  const allActive = filterBulkTargetClients(mockClients, {});
  assert.equal(allActive.length, 2);

  const simplesOnly = filterBulkTargetClients(mockClients, { taxRegime: 'Simples Nacional' });
  assert.equal(simplesOnly.length, 1);
  assert.equal(simplesOnly[0].id, 'c1');

  const searchTech = filterBulkTargetClients(mockClients, { search: 'techsd' });
  assert.equal(searchTech.length, 1);
  assert.equal(searchTech[0].id, 'c2');
});

test('validation, selection, and batch message formatters work cleanly', () => {
  assert.equal(validateTemplatePayload({ name: 'Ok', category: 'FISCAL', subject: 'Abc', body: 'Mensagem válida aqui.' }).valid, false);
  assert.equal(
    validateTemplatePayload({
      name: 'Modelo Válido',
      category: 'FISCAL',
      subject: 'Assunto válido',
      body: 'Corpo de e-mail com mais de 10 caracteres.',
    }).valid,
    true,
  );

  assert.equal(validateBulkSendPayload({ clientIds: [], subject: 'Assunto', body: 'Corpo válido aqui' }).valid, false);
  assert.equal(validateBulkSendPayload({ clientIds: ['c1'], subject: 'Assunto', body: 'Corpo válido aqui' }).valid, true);

  let sel = new Set<string>();
  sel = toggleSelectionId(sel, 'o1');
  assert.equal(sel.has('o1'), true);
  sel = toggleAllSelectionIds(sel, ['o1', 'o2']);
  assert.equal(sel.size, 2);
  sel = pruneSelectionIds(sel, ['o2']);
  assert.deepEqual(Array.from(sel), ['o2']);

  assert.equal(
    formatBulkSendResultMessage({ sent_count: 3, skipped_count: 0, sent: [], skipped: [] }),
    '3 comunicado(s) disparado(s) com sucesso!',
  );
  assert.equal(
    formatBulkResendResultMessage({ resent_count: 2, skipped_count: 1, resent: [], skipped: [] }),
    '2 e-mail(s) reenviado(s) (1 ignorado(s)).',
  );
});
