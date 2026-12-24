import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractAmountCents,
  extractCnpjOrCpf,
  extractCompetence,
  extractDueDate,
  matchDocumentToObligation,
} from './documentMatcher';

describe('Fiscal Fase 2 — Document Models & Smart Inbox Matcher', () => {
  it('extracts numeric CNPJ, RFB 2026 alphanumeric CNPJ, CPF, competence, due date and BRL amount', () => {
    const sampleDas = `
      DOCUMENTO DE ARRECADACAO DO SIMPLES NACIONAL - DAS
      CNPJ: 11.222.333/0001-81
      Periodo de Apuracao: 11/2026
      Data de Vencimento: 21/12/2026
      Valor Total do Documento: R$ 1.480,50
    `;
    assert.equal(extractCnpjOrCpf(sampleDas), '11222333000181');
    assert.equal(extractCompetence(sampleDas, 'DAS_11-2026.pdf'), '2026-11');
    assert.equal(extractDueDate(sampleDas), '2026-12-21');
    assert.equal(extractAmountCents(sampleDas), 148050);

    // RFB 2026 alphanumeric CNPJ
    assert.equal(extractCnpjOrCpf('CNPJ: 12.ABC.345/01DE-35'), '12ABC34501DE35');
    // Compact filename competence fallback
    assert.equal(extractCompetence('', 'GFD_112026_Atlas.pdf'), '2026-11');
  });

  it('matches model, client, and open obligation with 100% confidence', () => {
    const result = matchDocumentToObligation({
      filename: 'DAS_PaoQuente_11-2026.pdf',
      extractedText:
        'Documento de Arrecadacao do Simples Nacional DAS CNPJ 11.222.333/0001-81 Competencia 11/2026 Vencimento 21/12/2026 Valor a pagar R$ 1.480,50',
      models: [
        {
          id: 'm-das',
          code: 'DAS',
          name: 'Guia DAS',
          doc_kind: 'tax_guide',
          linked_template_id: 'tpl-das',
          vault_folder_name: 'Fiscal / Guias DAS',
          identifier_keywords: ['SIMPLES NACIONAL', 'DOCUMENTO DE ARRECADACAO'],
          active: true,
        },
        {
          id: 'm-hol',
          code: 'HOLERITE',
          name: 'Holerites Mensais',
          doc_kind: 'payroll_doc',
          linked_template_id: null,
          vault_folder_name: 'DP / Holerites',
          identifier_keywords: ['HOLERITE', 'CONTRACHEQUE'],
          active: true,
        },
      ],
      clients: [
        {
          id: 'c1',
          document: '11222333000181',
          legal_name: 'Padaria Pão Quente LTDA',
          trade_name: 'Pão Quente',
        },
      ],
      obligations: [
        {
          id: 'ob-1',
          client_id: 'c1',
          template_id: 'tpl-das',
          code: 'DAS',
          competence: '2026-11',
          due_date: '2026-12-21',
          status: 'pending',
          published_to_client_at: null,
        },
      ],
    });

    assert.equal(result.matched_model_id, 'm-das');
    assert.equal(result.matched_client_id, 'c1');
    assert.equal(result.matched_obligation_id, 'ob-1');
    assert.equal(result.is_rectification, false);
    assert.equal(result.extracted_competence, '2026-11');
    assert.equal(result.extracted_amount_cents, 148050);
    assert.equal(result.confidence_score, 100);
  });

  it('flags rectification when matching an already published obligation and recognizes payroll docs', () => {
    const res = matchDocumentToObligation({
      filename: 'Holerite_11-2026_TechSD.pdf',
      extractedText: 'Contracheque mensal Competencia 11/2026',
      models: [
        {
          id: 'm-hol',
          code: 'HOLERITE',
          name: 'Contracheques Mensais',
          doc_kind: 'payroll_doc',
          linked_template_id: 'tpl-hol',
          vault_folder_name: 'DP / Holerites',
          identifier_keywords: ['CONTRACHEQUE', 'HOLERITE'],
          active: true,
        },
      ],
      clients: [
        {
          id: 'c2',
          document: '12ABC34501DE35',
          legal_name: 'Tech Soluções Digitais S/A',
          trade_name: 'TechSD',
        },
      ],
      obligations: [
        {
          id: 'ob-hol-1',
          client_id: 'c2',
          template_id: 'tpl-hol',
          code: 'HOLERITE',
          competence: '2026-11',
          due_date: '2026-12-05',
          status: 'done',
          published_to_client_at: '2026-12-04T12:00:00Z',
        },
      ],
    });

    assert.equal(res.matched_model_id, 'm-hol');
    assert.equal(res.matched_client_id, 'c2');
    assert.equal(res.matched_obligation_id, 'ob-hol-1');
    assert.equal(res.is_rectification, true);
  });
});
