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

  it('parses the 4 real Brazilian accounting PDFs (DARF, GFD with 8-digit CNPJ root, Folha Extrato with employee CPFs, and Holerite Outubro de 2026)', () => {
    const gcontaClient = {
      id: 'c-gconta',
      document: '41238799000136',
      legal_name: 'GCONTA GESTAO CONTABIL LTDA',
      trade_name: 'GConta',
    };

    const models = [
      {
        id: 'm-darf',
        code: 'DARF',
        name: 'DARF Previdenciário',
        doc_kind: 'tax_guide' as const,
        linked_template_id: null,
        vault_folder_name: 'Fiscal / DARF',
        identifier_keywords: ['Documento de Arrecadação de Receitas Federais'],
        field_rules: [
          { id: '1', role: 'model_identifier' as const, data_type: 'text' as const, anchor: 'Documento de Arrecadação de Receitas Federais', mask: 'text_contains' as const },
          { id: '2', role: 'cnpj_cpf' as const, data_type: 'cnpj_cpf' as const, anchor: '', mask: 'CNPJ_14' as const },
          { id: '3', role: 'competence' as const, data_type: 'date' as const, anchor: 'Março/2024', mask: 'MMMM/AAAA' as const },
          { id: '4', role: 'due_date' as const, data_type: 'date' as const, anchor: 'Pagar este documento até', mask: 'DD/MM/AAAA' as const },
          { id: '5', role: 'amount' as const, data_type: 'currency' as const, anchor: 'Valor Total do Documento', mask: 'BRL_CURRENCY' as const },
        ],
        active: true,
      },
      {
        id: 'm-gfd',
        code: 'GFD',
        name: 'GFD - Guia do FGTS Digital',
        doc_kind: 'tax_guide' as const,
        linked_template_id: null,
        vault_folder_name: 'DP / Guias FGTS',
        identifier_keywords: ['GFD - Guia do FGTS Digital'],
        field_rules: [
          { id: 'g1', role: 'model_identifier' as const, data_type: 'text' as const, anchor: 'GFD - Guia do FGTS Digital', mask: 'text_contains' as const },
          { id: 'g2', role: 'cnpj_cpf' as const, data_type: 'cnpj_cpf' as const, anchor: 'CPF/CNPJ do Empregador', mask: 'CNPJ_ROOT_8' as const },
          { id: 'g3', role: 'competence' as const, data_type: 'date' as const, anchor: 'Competência', mask: 'MM/AAAA' as const },
          { id: 'g4', role: 'due_date' as const, data_type: 'date' as const, anchor: 'Pagar este documento até', mask: 'DD/MM/AAAA' as const },
          { id: 'g5', role: 'amount' as const, data_type: 'currency' as const, anchor: 'Valor a recolher', mask: 'BRL_CURRENCY' as const },
        ],
        active: true,
      },
      {
        id: 'm-extrato',
        code: 'EXTRATO-FOLHA',
        name: 'Extrato Mensal da Folha',
        doc_kind: 'payroll_doc' as const,
        linked_template_id: null,
        vault_folder_name: 'DP / Folha',
        identifier_keywords: ['EXTRATO MENSAL'],
        field_rules: [
          { id: 'e1', role: 'model_identifier' as const, data_type: 'text' as const, anchor: 'EXTRATO MENSAL', mask: 'text_contains' as const },
          { id: 'e2', role: 'cnpj_cpf' as const, data_type: 'cnpj_cpf' as const, anchor: '', mask: 'CNPJ_14' as const },
          { id: 'e3', role: 'competence' as const, data_type: 'date' as const, anchor: '', mask: 'MM/AAAA' as const },
        ],
        active: true,
      },
      {
        id: 'm-holerite',
        code: 'HOLERITE',
        name: 'Recibos de Pagamento',
        doc_kind: 'payroll_doc' as const,
        linked_template_id: null,
        vault_folder_name: 'DP / Holerites',
        identifier_keywords: ['Declaro ter recebido a importância líquida discriminada neste recibo'],
        field_rules: [
          { id: 'h1', role: 'model_identifier' as const, data_type: 'text' as const, anchor: 'Declaro ter recebido a importância líquida discriminada neste recibo', mask: 'text_contains' as const },
          { id: 'h2', role: 'cnpj_cpf' as const, data_type: 'cnpj_cpf' as const, anchor: 'CNPJ:', mask: 'CNPJ_14' as const },
          { id: 'h3', role: 'competence' as const, data_type: 'date' as const, anchor: 'Folha Mensal', mask: 'MMMM de AAAA' as const },
        ],
        active: true,
      },
    ];

    // 1. DARF Previdenciário (MMMM/AAAA + valor sem R$)
    const darfRes = matchDocumentToObligation({
      filename: 'DARF.pdf',
      extractedText:
        'Documento de Arrecadação de Receitas Federais 41.238.799/0001-36 GCONTA GESTAO CONTABIL LTDA Período de Apuração Março/2024 Pagar este documento até 19/04/2024 Valor Total do Documento 653,39 SENDA 25/03/2024',
      models,
      clients: [gcontaClient],
      obligations: [],
    });
    assert.equal(darfRes.matched_model_id, 'm-darf');
    assert.equal(darfRes.matched_client_id, 'c-gconta');
    assert.equal(darfRes.extracted_competence, '2024-03');
    assert.equal(darfRes.extracted_due_date, '2024-04-19');
    assert.equal(darfRes.extracted_amount_cents, 65339);

    // 2. GFD FGTS Digital (8-digit CNPJ root 41.238.799 -> matches 41238799000136!)
    const gfdRes = matchDocumentToObligation({
      filename: 'guia_fgts.pdf',
      extractedText:
        'CPF/CNPJ do Empregador 41.238.799 Nome/Razão Social GCONTA GESTAO CONTABIL LTDA GFD - Guia do FGTS Digital Pagar este documento até Observações 19/04/2024 Valor a recolher 499,22 Competência 03/2024 Data de geração da Guia: 16/04/2024',
      models,
      clients: [gcontaClient],
      obligations: [],
    });
    assert.equal(gfdRes.matched_model_id, 'm-gfd');
    assert.equal(gfdRes.matched_client_id, 'c-gconta');
    assert.equal(gfdRes.extracted_cnpj, '41238799');
    assert.equal(gfdRes.extracted_competence, '2024-03');
    assert.equal(gfdRes.extracted_due_date, '2024-04-19');
    assert.equal(gfdRes.extracted_amount_cents, 49922);

    // 3. Extrato Mensal de Folha (CNPJ + multiple employee CPFs; must NOT confuse emission date as due date)
    const extratoRes = matchDocumentToObligation({
      filename: 'folha.pdf',
      extractedText:
        'Emissão: 21/10/2026 EXTRATO MENSAL 10/2026 Cálculo: Folha Mensal 41.238.799/0001-36 Empr.: 5 DIOGO CPF: 981.013.401-06 Líquido Geral: 8.419,24',
      models,
      clients: [gcontaClient],
      obligations: [],
    });
    assert.equal(extratoRes.matched_model_id, 'm-extrato');
    assert.equal(extratoRes.matched_client_id, 'c-gconta');
    assert.equal(extratoRes.extracted_cnpj, '41238799000136');
    assert.equal(extratoRes.extracted_competence, '2026-10');
    assert.equal(extratoRes.extracted_due_date, null);
    assert.equal(extratoRes.extracted_amount_cents, 841924);

    // 4. Holerite ("Outubro de 2026", must NOT confuse Admissão 19/08/2024 as due date)
    const holRes = matchDocumentToObligation({
      filename: 'recibos.pdf',
      extractedText:
        'GCONTA GESTAO CONTABIL LTDA CNPJ: 41.238.799/0001-36 Folha Mensal Outubro de 2026 Admissão: 19/08/2024 Declaro ter recebido a importância líquida discriminada neste recibo.',
      models,
      clients: [gcontaClient],
      obligations: [],
    });
    assert.equal(holRes.matched_model_id, 'm-holerite');
    assert.equal(holRes.matched_client_id, 'c-gconta');
    assert.equal(holRes.extracted_competence, '2026-10');
    assert.equal(holRes.extracted_due_date, null);
  });
});
