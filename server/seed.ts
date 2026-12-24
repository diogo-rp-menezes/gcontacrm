import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { addBusinessDays } from '../src/lib/domain';
import {
  createNotification,
  db,
  dropAuditImmutabilityTriggers,
  ensureAuditImmutabilityTriggers,
  initSchema,
  newId,
  newSecureToken,
  runFiscalAutomations,
  syncObligationsForClients,
  UPLOADS_DIR,
  writeAuditLog,
} from './db';
import { encryptSecret } from './crypto';
import { hashPassword } from './nativeServices';
import { generateTotpSecret } from './totp';
import { buildDefaultOnboardingTemplate } from '../src/lib/clientOnboarding';

export const DEMO_DEFAULT_PASSWORD = 'ContaCRM@2026';

function writeSeedSamples(): {
  sample1Storage: string;
  sample2Storage: string;
  sample3Storage: string;
} {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const sample1Storage = 'seed-das-pao-quente.txt';
  const sample2Storage = 'seed-contrato-social.txt';
  const sample3Storage = 'seed-balancete-techsd.csv';

  fs.writeFileSync(
    path.join(UPLOADS_DIR, sample1Storage),
    'ContaCRM - Guia DAS Simples Nacional\nCliente: Padaria Pão Quente LTDA\nCNPJ: 11.222.333/0001-81\nCompetência: 11/2026\nValor: R$ 2.845,90\nVencimento: 20/12/2026\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(UPLOADS_DIR, sample2Storage),
    'Contrato Social Consolidado - Padaria Pão Quente LTDA\nCapital Social: R$ 150.000,00\nSede: Curitiba/PR\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(UPLOADS_DIR, sample3Storage),
    'Conta,Descricao,Saldo_Anterior,Debito,Credito,Saldo_Atual\n1.1.01,Caixa e Bancos,185000.00,92400.00,41200.00,236200.00\n3.1.01,Receita de Servicos,0.00,0.00,148500.00,148500.00\n',
    'utf8',
  );

  return { sample1Storage, sample2Storage, sample3Storage };
}

function populateDemoDataset(): void {
  const now = new Date();
  const iso = now.toISOString();
  const demoPassHash = hashPassword(DEMO_DEFAULT_PASSWORD);

  // Departments
  const d1 = '10000000-0000-4000-8000-000000000001'; // Fiscal
  const d2 = '10000000-0000-4000-8000-000000000002'; // Contábil
  const d3 = '10000000-0000-4000-8000-000000000003'; // Departamento Pessoal

  const e1 = '20000000-0000-4000-8000-000000000001'; // Marina Souza (Admin + Gerente Fiscal)
  const e2 = '20000000-0000-4000-8000-000000000002'; // Carlos Lima (Analista Fiscal)
  const e3 = '20000000-0000-4000-8000-000000000003'; // Paula Reis (Gerente Contábil)
  const e4 = '20000000-0000-4000-8000-000000000004'; // João Alves (Gerente DP)

  const u1 = '30000000-0000-4000-8000-000000000001';
  const u2 = '30000000-0000-4000-8000-000000000002';
  const u3 = '30000000-0000-4000-8000-000000000003';
  const u4 = '30000000-0000-4000-8000-000000000004';
  const uc1 = '30000000-0000-4000-8000-000000000011';
  const uc2 = '30000000-0000-4000-8000-000000000012';
  const uc3 = '30000000-0000-4000-8000-000000000013';

  const c1 = '40000000-0000-4000-8000-000000000001';
  const c2 = '40000000-0000-4000-8000-000000000002';
  const c3 = '40000000-0000-4000-8000-000000000003';

  const nf1 = '80000000-0000-4000-8000-000000000001';
  const nf2 = '80000000-0000-4000-8000-000000000002';

  const t1 = '50000000-0000-4000-8000-000000000001';
  const t2 = '50000000-0000-4000-8000-000000000002';
  const t3 = '50000000-0000-4000-8000-000000000003';
  const t4 = '50000000-0000-4000-8000-000000000004';
  const t5 = '50000000-0000-4000-8000-000000000005';

  const r1 = '60000000-0000-4000-8000-000000000001';
  const r2 = '60000000-0000-4000-8000-000000000002';
  const r3 = '60000000-0000-4000-8000-000000000003';

  const { sample1Storage, sample2Storage, sample3Storage } = writeSeedSamples();

  const tx = db.transaction(() => {
    // Office Native Config
    db.prepare(
      `INSERT INTO office_config (
         id, office_name, office_email, default_email_signature,
         smtp_host, smtp_port, smtp_secure, smtp_user, smtp_pass, smtp_from,
         ical_token, demo_mode, demo_totp_code, updated_at, updated_by
       ) VALUES (?, ?, ?, ?, '', 587, 0, '', '', '', ?, 1, '123456', ?, 'Seed do Sistema')
       ON CONFLICT(id) DO UPDATE SET
         office_name = excluded.office_name,
         office_email = excluded.office_email,
         default_email_signature = excluded.default_email_signature,
         ical_token = excluded.ical_token,
         demo_mode = 1,
         demo_totp_code = '123456',
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`,
    ).run(
      'default',
      'ContaCRM Escritório Contábil',
      'matriz@contacrm.com.br',
      'Atenciosamente, Equipe Contábil ContaCRM',
      newSecureToken(18),
      iso,
    );

    // Users (each receives scrypt salted password hash + RFC 6238 Base32 TOTP secret + personal iCal token)
    const insUser = db.prepare(
      `INSERT INTO users (id, email, name, password_hash, role, totp_enabled, totp_secret, ical_token, status, last_login_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, 'active', ?, ?, ?)`,
    );
    insUser.run(u1, 'marina@escritorio.com', 'Marina Souza', demoPassHash, 'admin', encryptSecret(generateTotpSecret()), newSecureToken(18), iso, iso, iso);
    insUser.run(u2, 'carlos@escritorio.com', 'Carlos Lima', demoPassHash, 'employee', encryptSecret(generateTotpSecret()), newSecureToken(18), iso, iso, iso);
    insUser.run(u3, 'paula@escritorio.com', 'Paula Reis', demoPassHash, 'employee', encryptSecret(generateTotpSecret()), newSecureToken(18), iso, iso, iso);
    insUser.run(u4, 'joao@escritorio.com', 'João Alves', demoPassHash, 'employee', encryptSecret(generateTotpSecret()), newSecureToken(18), iso, iso, iso);
    insUser.run(uc1, 'contato@paoquente.com', 'Padaria Pão Quente', demoPassHash, 'client_user', encryptSecret(generateTotpSecret()), newSecureToken(18), iso, iso, iso);
    insUser.run(uc2, 'fin@techsd.com', 'Tech Soluções Digitais', demoPassHash, 'client_user', encryptSecret(generateTotpSecret()), newSecureToken(18), iso, iso, iso);
    insUser.run(uc3, 'ana@design.com', 'Ana Beatriz Fontes', demoPassHash, 'client_user', encryptSecret(generateTotpSecret()), newSecureToken(18), iso, iso, iso);

    // Departments
    const insDep = db.prepare(
      `INSERT INTO departments (id, code, name, description, color, sla_target_pct, manager_id, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    );
    insDep.run(
      d1,
      'FIS',
      'Fiscal',
      'Apuração tributária, emissão de guias, certidões negativas e obrigações acessórias federais, estaduais e municipais.',
      'amber',
      90,
      e1,
      iso,
      iso,
    );
    insDep.run(
      d2,
      'CTB',
      'Contábil',
      'Conciliação bancária, fechamento de balancetes, demonstrações contábeis e rotinas societárias.',
      'emerald',
      90,
      e3,
      iso,
      iso,
    );
    insDep.run(
      d3,
      'DP',
      'Departamento Pessoal',
      'Admissões, rescisões, folha de pagamento, encargos trabalhistas e transmissões ao eSocial.',
      'sky',
      90,
      e4,
      iso,
      iso,
    );

    // Employees
    const addDaysIso = (days: number) => {
      const d = new Date(now);
      d.setUTCDate(d.getUTCDate() + days);
      return d.toISOString().slice(0, 10);
    };
    const insEmp = db.prepare(
      `INSERT INTO employees (
         id, user_id, name, email, phone, department_id, role_title,
         crc_number, crc_uf, crc_status, crc_expires_at,
         absent, absence_reason, absence_until, max_concurrent, active, last_assigned_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    );
    insEmp.run(e1, u1, 'Marina Souza', 'marina@escritorio.com', '(41) 99100-1001', d1, 'Sócia / Gerente Fiscal', '045812/O-1', 'PR', 'ACTIVE', addDaysIso(240), 0, null, null, 10, iso, iso, iso);
    insEmp.run(e2, u2, 'Carlos Lima', 'carlos@escritorio.com', '(41) 99100-1002', d1, 'Analista Fiscal Sênior', '068234/O-7', 'PR', 'ACTIVE', addDaysIso(16), 0, null, null, 4, null, iso, iso);
    insEmp.run(e3, u3, 'Paula Reis', 'paula@escritorio.com', '(41) 99100-1003', d2, 'Gerente Contábil', '052910/O-3', 'PR', 'ACTIVE', addDaysIso(320), 0, null, null, 8, iso, iso, iso);
    insEmp.run(e4, u4, 'João Alves', 'joao@escritorio.com', '(41) 99100-1004', d3, 'Gerente de Departamento Pessoal', null, null, 'NOT_REQUIRED', null, 0, null, null, 8, iso, iso, iso);

    // Clients (numeric CNPJ, RFB 2026 alphanumeric CNPJ, and CPF)
    const insCli = db.prepare(
      `INSERT INTO clients (id, document_type, document, legal_name, trade_name, tax_regime, company_size, legal_nature, main_cnae, secondary_cnaes, state_registration, municipal_registration, opened_at, email, phone, address_json, notes, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
    );
    insCli.run(
      c1,
      'CNPJ',
      '11222333000181',
      'Padaria Pão Quente LTDA',
      'Pão Quente',
      'SIMPLES',
      'ME',
      '206-2',
      '1091-1/02',
      JSON.stringify(['4721-1/02']),
      '123.456.789',
      '55120',
      '2019-03-12',
      'contato@paoquente.com',
      '(41) 3333-1000',
      JSON.stringify({
        cep: '80010-000',
        logradouro: 'Rua XV de Novembro',
        numero: '100',
        bairro: 'Centro',
        cidade: 'Curitiba',
        uf: 'PR',
      }),
      'Cliente atendido desde 2019. Entrega mensal de DAS até dia 18.',
      iso,
      iso,
    );
    insCli.run(
      c2,
      'CNPJ',
      '12ABC34501DE35',
      'Tech Soluções Digitais S/A',
      'TechSD',
      'PRESUMIDO',
      'EPP',
      '205-4',
      '6201-5/01',
      JSON.stringify(['6204-0/00']),
      'Isento',
      '88900',
      '2017-08-01',
      'fin@techsd.com',
      '(41) 3222-9000',
      JSON.stringify({
        cep: '80420-000',
        logradouro: 'Av. do Batel',
        numero: '900',
        bairro: 'Batel',
        cidade: 'Curitiba',
        uf: 'PR',
      }),
      'CNPJ alfanumérico padrão RFB. Apuração trimestral de IRPJ/CSLL.',
      iso,
      iso,
    );
    insCli.run(
      c3,
      'CPF',
      '52998224725',
      'Ana Beatriz Fontes (MEI)',
      'Ana Design',
      'MEI',
      'MEI',
      '213-5',
      '7410-2/02',
      JSON.stringify([]),
      'Isento',
      '',
      '2022-05-20',
      'ana@design.com',
      '(41) 99999-0000',
      JSON.stringify({
        cep: '82000-000',
        logradouro: 'Rua das Flores',
        numero: '45',
        bairro: 'Santa Felicidade',
        cidade: 'Curitiba',
        uf: 'PR',
      }),
      'Prestadora de serviços de design gráfico.',
      iso,
      iso,
    );

    // Client users
    const insCU = db.prepare(
      `INSERT INTO client_users (id, client_id, user_id, name, phone, is_primary) VALUES (?, ?, ?, ?, ?, 1)`,
    );
    insCU.run(newId(), c1, uc1, 'Roberto Mendes (Pão Quente)', '(41) 3333-1000');
    insCU.run(newId(), c2, uc2, 'Fernanda Costa (TechSD)', '(41) 3222-9000');
    insCU.run(newId(), c3, uc3, 'Ana Beatriz Fontes', '(41) 99999-0000');

    // Partners (QSA)
    const insPartner = db.prepare(
      `INSERT INTO client_partners (id, client_id, name, cpf, role, share_pct, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    insPartner.run(newId(), c1, 'Roberto Mendes', '52998224725', 'Sócio-Administrador', 60, iso);
    insPartner.run(newId(), c1, 'Helena Mendes', '11144477735', 'Sócia Quotista', 40, iso);
    insPartner.run(newId(), c2, 'Fernanda Costa', '52998224725', 'Diretora Financeira', 100, iso);

    // Client Assignments
    const insAsg = db.prepare(
      `INSERT INTO client_assignments (id, client_id, department_id, employee_id, backup_employee_id, starts_at, ends_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL)`,
    );
    insAsg.run(newId(), c1, d1, e1, e2, iso);
    insAsg.run(newId(), c1, d2, e3, null, iso);
    insAsg.run(newId(), c1, d3, e4, null, iso);
    insAsg.run(newId(), c2, d1, e2, e1, iso);
    insAsg.run(newId(), c2, d3, e4, null, iso);
    insAsg.run(newId(), c3, d1, e1, null, iso);
    insAsg.run(newId(), c3, d2, e3, null, iso);

    // Client Document Permissions (RBAC)
    const insPerm = db.prepare(
      `INSERT INTO client_permissions (client_id, can_view, can_upload, can_create_folder, can_delete) VALUES (?, ?, ?, ?, ?)`,
    );
    insPerm.run(c1, 1, 1, 1, 0);
    insPerm.run(c2, 1, 1, 0, 0);
    insPerm.run(c3, 1, 0, 0, 0);

    // Seed Folders & Documents (open standard inode/directory for folders)
    const folderGuiasId = '70000000-0000-4000-8000-000000000001';
    const folderContratosId = '70000000-0000-4000-8000-000000000002';
    const folderInternoId = '70000000-0000-4000-8000-000000000003';
    const folderTechGuiasId = '70000000-0000-4000-8000-000000000004';
    const folderTechInternoId = '70000000-0000-4000-8000-000000000005';

    const curComp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const prevDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevComp = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
    const duePastIso = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const dueSoonIso = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const dueNextIso = new Date(now.getTime() + 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const insDoc = db.prepare(
      `INSERT INTO documents (
         id, client_id, parent_folder_id, name, mime_type, size, is_folder, client_visible,
         review_status, review_note, reviewed_by, reviewed_by_name, reviewed_at,
         category, competence, storage_name, uploaded_by, uploaded_by_name, modified_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insDoc.run(folderGuiasId, c1, null, 'Guias Fiscais 2026', 'inode/directory', 0, 1, 1, 'APPROVED', null, null, null, null, 'FISCAL', null, null, u1, 'Marina Souza', iso);
    insDoc.run(folderContratosId, c1, null, 'Contratos e Societário', 'inode/directory', 0, 1, 1, 'APPROVED', null, null, null, null, 'SOCIETARIO', null, null, u1, 'Marina Souza', iso);
    insDoc.run(folderInternoId, c1, null, 'Papéis de Trabalho (Interno)', 'inode/directory', 0, 1, 0, 'APPROVED', null, null, null, null, 'CONTABIL', null, null, u1, 'Marina Souza', iso);

    const docDasC1 = newId();
    const docExtratoC1 = newId();
    const docFolhaC1 = newId();
    const docFgtsC2 = newId();
    const docXmlC2 = newId();
    const docReciboC3 = newId();

    insDoc.run(docDasC1, c1, null, 'DAS_11-2026.pdf', 'text/plain', 176, 0, 1, 'APPROVED', 'Guia conferida e liberada no portal.', u1, 'Marina Souza', iso, 'FISCAL', prevComp, sample1Storage, u1, 'Marina Souza', iso);
    insDoc.run(newId(), c1, folderContratosId, 'Contrato_Social.pdf', 'text/plain', 108, 0, 1, 'APPROVED', 'Versão consolidada validada.', u1, 'Marina Souza', iso, 'SOCIETARIO', null, sample2Storage, u1, 'Marina Souza', iso);
    insDoc.run(newId(), c1, folderGuiasId, 'Comprovante_DAS_10-2026.pdf', 'text/plain', 176, 0, 1, 'APPROVED', null, u1, 'Marina Souza', iso, 'FISCAL', prevComp, sample1Storage, u1, 'Marina Souza', iso);
    insDoc.run(newId(), c1, folderInternoId, 'Conferencia_Interna_Fiscal.txt', 'text/plain', 176, 0, 0, 'APPROVED', null, u1, 'Marina Souza', iso, 'FISCAL', curComp, sample1Storage, u1, 'Marina Souza', iso);
    insDoc.run(docExtratoC1, c1, folderGuiasId, 'Extrato_Itau_12-2026.pdf', 'application/pdf', 248000, 0, 1, 'PENDING_REVIEW', null, null, null, null, 'FINANCEIRO', curComp, sample1Storage, uc1, 'João da Padaria', iso);
    insDoc.run(docFolhaC1, c1, null, 'Folha_Ponto_Funcionarios.pdf', 'application/pdf', 184200, 0, 1, 'PENDING_REVIEW', null, null, null, null, 'DP', curComp, sample2Storage, uc1, 'João da Padaria', iso);

    insDoc.run(folderTechGuiasId, c2, null, 'Guias Fiscais 2026', 'inode/directory', 0, 1, 1, 'APPROVED', null, null, null, null, 'FISCAL', null, null, u2, 'Carlos Lima', iso);
    insDoc.run(folderTechInternoId, c2, null, 'Papéis de Trabalho (Interno)', 'inode/directory', 0, 1, 0, 'APPROVED', null, null, null, null, 'CONTABIL', null, null, u2, 'Carlos Lima', iso);
    insDoc.run(newId(), c2, null, 'Balancete_11-2026.csv', 'text/csv', 165, 0, 1, 'APPROVED', 'Balancete fechado sem divergências.', u2, 'Carlos Lima', iso, 'CONTABIL', prevComp, sample3Storage, u2, 'Carlos Lima', iso);
    insDoc.run(docXmlC2, c2, folderTechGuiasId, 'Notas_Fiscais_Saida_12-2026.pdf', 'application/pdf', 412500, 0, 1, 'PENDING_REVIEW', null, null, null, null, 'FISCAL', curComp, sample1Storage, uc2, 'Fernanda TechSD', iso);
    insDoc.run(docFgtsC2, c2, folderTechGuiasId, 'Comprovante_FGTS_11-2026.pdf', 'application/pdf', 98400, 0, 1, 'REJECTED', 'Arquivo cortado na autenticação bancária; favor reenviar PDF completo da guia paga.', u2, 'Carlos Lima', iso, 'DP', prevComp, sample2Storage, uc2, 'Fernanda TechSD', iso);

    insDoc.run(docReciboC3, c3, null, 'Relatorio_Receitas_MEI_12-2026.pdf', 'application/pdf', 132000, 0, 1, 'PENDING_REVIEW', null, null, null, null, 'FINANCEIRO', curComp, sample3Storage, uc3, 'Ana Paula', iso);

    // Seed Client Document Pendencies
    const insPendency = db.prepare(
      `INSERT INTO document_pendencies (
         id, client_id, title, category, competence, due_date, status, note,
         linked_document_id, requested_by, requested_by_name, created_at, resolved_at, resolved_by_name
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insPendency.run(
      newId(),
      c2,
      'Reenviar Comprovante FGTS autenticado',
      'DP',
      prevComp,
      duePastIso,
      'OPEN',
      'Necessário para fechar conciliação da folha e liberar CND.',
      docFgtsC2,
      u2,
      'Carlos Lima',
      iso,
      null,
      null,
    );
    insPendency.run(
      newId(),
      c2,
      'Extrato Bancário Bradesco (Conta PJ)',
      'FINANCEIRO',
      curComp,
      dueSoonIso,
      'OPEN',
      'Enviar em PDF ou OFX do mês completo.',
      null,
      u1,
      'Marina Souza',
      iso,
      null,
      null,
    );
    insPendency.run(
      newId(),
      c1,
      'Extrato Bancário Itaú para Conciliação',
      'FINANCEIRO',
      curComp,
      dueSoonIso,
      'SUBMITTED',
      'Cliente anexou arquivo — aguardando validação na fila de triagem.',
      docExtratoC1,
      u1,
      'Marina Souza',
      iso,
      null,
      null,
    );
    insPendency.run(
      newId(),
      c1,
      'Comprovante de Pagamento FGTS (Guia Mensal)',
      'DP',
      prevComp,
      duePastIso,
      'OPEN',
      'Envie o comprovante autenticado para encerrarmos a conferência trabalhista.',
      null,
      u1,
      'Marina Souza',
      iso,
      null,
      null,
    );
    insPendency.run(
      newId(),
      c1,
      'Relatório de Vendas Maquininha / PIX',
      'FISCAL',
      curComp,
      dueSoonIso,
      'OPEN',
      'Necessário para apuração mensal do Simples Nacional sem divergências.',
      null,
      u1,
      'Marina Souza',
      iso,
      null,
      null,
    );
    insPendency.run(
      newId(),
      c3,
      'Notas Fiscais de Serviços Prestados (NFS-e)',
      'FISCAL',
      curComp,
      dueNextIso,
      'OPEN',
      'Relatório mensal para conferência do teto MEI.',
      null,
      u1,
      'Marina Souza',
      iso,
      null,
      null,
    );

    // Seed realistic native secure share links & access events
    const shareMainId = newId();
    const shareProtectedId = newId();
    const shareExpiredId = newId();
    const shareRevokedId = newId();

    const insShare = db.prepare(
      `INSERT INTO document_shares (id, client_id, folder_id, token, recipient_email, role, label, expires_at, revoked, revoked_at, revoked_by_name, passcode_hash, max_accesses, note, created_by, created_at, updated_at, access_count, last_accessed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insShareEv = db.prepare(
      `INSERT INTO document_share_events (id, share_id, client_id, event_type, actor_label, detail, ip_address, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    insShare.run(
      shareMainId,
      c1,
      folderGuiasId,
      'pao-quente-guias-2026',
      'contato@paoquente.com',
      'writer',
      'Pasta Guias Fiscais 2026 (Diretoria)',
      new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      0,
      null,
      null,
      null,
      null,
      'Link oficial para envio e download mensal das guias do Simples Nacional.',
      'Marina Souza',
      iso,
      iso,
      2,
      iso,
    );
    insShareEv.run(newId(), shareMainId, c1, 'CREATED', 'Marina Souza', 'Leitura e upload', '127.0.0.1', '', new Date(now.getTime() - 6 * 86400_000).toISOString());
    insShareEv.run(newId(), shareMainId, c1, 'VIEW', 'contato@paoquente.com', 'Visualização da sala de documentos.', '191.24.10.12', 'Chrome/131 Windows', new Date(now.getTime() - 2 * 86400_000).toISOString());
    insShareEv.run(newId(), shareMainId, c1, 'DOWNLOAD', 'contato@paoquente.com', 'Download: Comprovante_DAS_10-2026.pdf', '191.24.10.12', 'Chrome/131 Windows', new Date(now.getTime() - 1 * 86400_000).toISOString());

    insShare.run(
      shareProtectedId,
      c1,
      folderContratosId,
      'pao-quente-contrato-pin',
      'juridico@paoquente.com',
      'reader',
      'Contrato Social Consolidado (Banco)',
      new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString(),
      0,
      null,
      null,
      hashPassword('2026'),
      10,
      'Enviado ao gerente do banco para renovação cadastral. Código demo: 2026.',
      'Marina Souza',
      new Date(now.getTime() - 10 * 86400_000).toISOString(),
      new Date(now.getTime() - 10 * 86400_000).toISOString(),
      3,
      new Date(now.getTime() - 6 * 3600_000).toISOString(),
    );
    insShareEv.run(newId(), shareProtectedId, c1, 'CREATED', 'Marina Souza', 'Somente leitura • Protegido por código', '127.0.0.1', '', new Date(now.getTime() - 10 * 86400_000).toISOString());
    insShareEv.run(newId(), shareProtectedId, c1, 'DENIED_PIN', 'juridico@paoquente.com', 'Código de acesso incorreto informado na sala pública.', '200.145.32.18', 'Safari/18 macOS', new Date(now.getTime() - 8 * 3600_000).toISOString());
    insShareEv.run(newId(), shareProtectedId, c1, 'VIEW', 'juridico@paoquente.com', 'Visualização da sala de documentos.', '200.145.32.18', 'Safari/18 macOS', new Date(now.getTime() - 6 * 3600_000).toISOString());

    insShare.run(
      shareExpiredId,
      c2,
      folderTechGuiasId,
      'techsd-balancete-q3',
      'auditoria@techsd.com',
      'reader',
      'Auditoria Externa — Guias Q3',
      new Date(now.getTime() - 4 * 24 * 60 * 60 * 1000).toISOString(),
      0,
      null,
      null,
      null,
      null,
      'Acesso temporário liberado para auditoria externa.',
      'Carlos Lima',
      new Date(now.getTime() - 34 * 86400_000).toISOString(),
      new Date(now.getTime() - 34 * 86400_000).toISOString(),
      4,
      new Date(now.getTime() - 5 * 86400_000).toISOString(),
    );
    insShareEv.run(newId(), shareExpiredId, c2, 'EXPIRED_ATTEMPT', 'auditoria@techsd.com', 'Tentativa de acesso após vencimento do link.', '189.40.12.90', 'Edge/131 Windows', new Date(now.getTime() - 2 * 86400_000).toISOString());

    insShare.run(
      shareRevokedId,
      c3,
      null,
      'ana-design-antigo',
      'financeiro@anadesign.com',
      'reader',
      'Pasta Geral — Link Anterior',
      new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000).toISOString(),
      1,
      new Date(now.getTime() - 3 * 86400_000).toISOString(),
      'Marina Souza',
      null,
      null,
      'Revogado após troca de responsável financeiro do cliente.',
      'Marina Souza',
      new Date(now.getTime() - 20 * 86400_000).toISOString(),
      new Date(now.getTime() - 3 * 86400_000).toISOString(),
      1,
      new Date(now.getTime() - 12 * 86400_000).toISOString(),
    );
    insShareEv.run(newId(), shareRevokedId, c3, 'REVOKED', 'Marina Souza', 'Acesso externo encerrado imediatamente.', '127.0.0.1', '', new Date(now.getTime() - 3 * 86400_000).toISOString());

    // Seed Client Onboarding Checklists & sample import batch
    const insOnb = db.prepare(
      `INSERT INTO client_onboarding_steps (
        id, client_id, code, title, description, category, required, status,
        owner_department_id, due_date, note, completed_by_name, completed_at,
        sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const seedOnboardingFor = (
      cid: string,
      regime: 'SIMPLES' | 'PRESUMIDO' | 'MEI',
      mode: 'in_progress' | 'completed' | 'not_started',
    ) => {
      const tpl = buildDefaultOnboardingTemplate(regime);
      tpl.forEach((step, idx) => {
        let status: 'PENDING' | 'DONE' | 'SKIPPED' = 'PENDING';
        let completedBy: string | null = null;
        let completedAt: string | null = null;
        let note: string | null = null;
        let dueOffset = step.due_offset_days;

        if (mode === 'completed') {
          status = 'DONE';
          completedBy = 'Marina Souza';
          completedAt = new Date(now.getTime() - (12 - idx) * 86400_000).toISOString();
          note = idx === 0 ? 'Assinado digitalmente e arquivado.' : null;
          dueOffset = -10 + idx;
        } else if (mode === 'in_progress') {
          if (idx < 3) {
            status = 'DONE';
            completedBy = idx === 1 ? 'Carlos Lima' : 'Marina Souza';
            completedAt = new Date(now.getTime() - (5 - idx) * 86400_000).toISOString();
          } else if (idx === 3) {
            // 1 overdue step so attention/overdue filters show realistic data
            dueOffset = -3;
            note = 'Aguardando confirmação do extrato RBT12 do contador anterior.';
          }
        }

        const dueDate = new Date(now.getTime() + dueOffset * 86400_000)
          .toISOString()
          .slice(0, 10);
        const ownerDept = step.category === 'DOCUMENTOS' ? d2 : d1;
        insOnb.run(
          newId(),
          cid,
          step.code,
          step.title,
          step.description,
          step.category,
          step.required ? 1 : 0,
          status,
          ownerDept,
          dueDate,
          note,
          completedBy,
          completedAt,
          step.sort_order,
          new Date(now.getTime() - 15 * 86400_000).toISOString(),
          iso,
        );
      });
    };

    seedOnboardingFor(c1, 'SIMPLES', 'in_progress');
    seedOnboardingFor(c2, 'PRESUMIDO', 'completed');
    seedOnboardingFor(c3, 'MEI', 'not_started');

    db.prepare(
      `INSERT INTO client_import_batches (
        id, filename, total_rows, created_count, skipped_count, error_count,
        imported_by_id, imported_by_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      newId(),
      'carteira-inicial-q4-2026.csv',
      4,
      3,
      1,
      0,
      u1,
      'Marina Souza',
      new Date(now.getTime() - 14 * 86400_000).toISOString(),
    );

    // Seed Native Forms Catalog
    const nf1Questions = [
      {
        id: 'q-comp',
        title: 'Competência de referência (MM/AAAA)',
        description: 'Informe o mês e o ano do movimento declarado.',
        type: 'SHORT_TEXT',
        required: true,
        options: [],
      },
      {
        id: 'q-nf',
        title: 'Houve movimentação ou emissão de notas fiscais?',
        type: 'MULTIPLE_CHOICE',
        required: true,
        options: ['Sim, anexei os XMLs/PDFs no Cofre', 'Sem movimento no período'],
      },
      {
        id: 'q-docs',
        title: 'Documentos enviados nesta competência',
        type: 'CHECKBOX',
        required: false,
        options: ['Extratos bancários', 'Notas fiscais de entrada/saída', 'Folha de pagamento e ponto', 'Comprovantes de impostos'],
      },
      {
        id: 'q-obs',
        title: 'Observações financeiras para o contador',
        type: 'PARAGRAPH',
        required: false,
        options: [],
      },
    ];

    const nf2Questions = [
      {
        id: 'q-nome',
        title: 'Nome completo do novo colaborador',
        type: 'SHORT_TEXT',
        required: true,
        options: [],
      },
      {
        id: 'q-data',
        title: 'Data prevista de admissão',
        type: 'DATE',
        required: true,
        options: [],
      },
      {
        id: 'q-regime',
        title: 'Modalidade de contratação',
        type: 'DROPDOWN',
        required: true,
        options: ['CLT Integral', 'Estágio', 'Jovem Aprendiz', 'Pró-Labore'],
      },
    ];

    db.prepare(
      `INSERT INTO native_forms (id, slug, title, description, questions_json, active, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    ).run(
      nf1,
      'coleta-mensal-movimento',
      'Coleta Mensal de Movimento Contábil',
      'Formulário nativo padrão para declaração de movimento mensal, extratos e observações contábeis.',
      JSON.stringify(nf1Questions),
      'Marina Souza',
      iso,
      iso,
    );

    const nf3 = '93000000-0000-4000-8000-000000000003';
    const nf3Questions = [
      {
        id: 'q-empresa',
        title: 'Razão social ou nome fantasia da empresa',
        type: 'SHORT_TEXT',
        required: true,
        options: [],
      },
      {
        id: 'q-regime',
        title: 'Regime tributário pretendido ou atual',
        type: 'DROPDOWN',
        required: true,
        options: ['Simples Nacional', 'Lucro Presumido', 'Lucro Real', 'MEI'],
      },
      {
        id: 'q-prioridade',
        title: 'Serviços prioritários na entrada',
        type: 'CHECKBOX',
        required: false,
        options: ['Migração fiscal', 'Folha de pagamento', 'Alteração contratual', 'Certificado digital'],
      },
      {
        id: 'q-detalhes',
        title: 'Contexto e prazos importantes',
        type: 'PARAGRAPH',
        required: false,
        options: [],
      },
    ];

    db.prepare(
      `INSERT INTO native_forms (id, slug, title, description, questions_json, active, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    ).run(
      nf2,
      'checklist-admissao-dp',
      'Checklist de Admissão (Departamento Pessoal)',
      'Dados iniciais do colaborador para envio ao eSocial e agendamento de exame admissional.',
      JSON.stringify(nf2Questions),
      'João Alves',
      iso,
      iso,
    );

    db.prepare(
      `INSERT INTO native_forms (id, slug, title, description, questions_json, active, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    ).run(
      nf3,
      'onboarding-fiscal-societario',
      'Onboarding Fiscal e Societário',
      'Levantamento cadastral inicial para novos clientes ou alterações societárias.',
      JSON.stringify(nf3Questions),
      'Marina Souza',
      iso,
      iso,
    );

    // Request Types & Fields
    const insType = db.prepare(
      `INSERT INTO request_types (id, code, name, description, instructions, department_id, sla_days, default_priority, client_visible, active, native_form_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`,
    );
    const insField = db.prepare(
      `INSERT INTO request_type_fields (id, request_type_id, key, label, field_type, options_json, required, position)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );

    insType.run(
      t1,
      'SOC-01',
      'Abertura de empresa',
      'Constituição societária, registro na Junta Comercial e inscrições fiscais.',
      'Informe ao menos duas opções de razão social caso a primeira já possua colidência na Junta Comercial.',
      d2,
      5,
      'NORMAL',
      null,
      iso,
      iso,
    );
    insField.run(newId(), t1, 'razao_social_pretendida', 'Razão social pretendida', 'text', '[]', 1, 1);
    insField.run(newId(), t1, 'capital_social', 'Capital social (R$)', 'number', '[]', 1, 2);
    insField.run(newId(), t1, 'documento_socios', 'Documento dos sócios', 'file', '[]', 0, 3);

    insType.run(
      t2,
      'FIS-01',
      'Emissão de certidão negativa',
      'Emissão de CND Federal, Estadual ou Municipal para bancos e licitações.',
      'Indique a esfera da certidão e a finalidade (licitação, banco ou cadastro) para priorização.',
      d1,
      2,
      'HIGH',
      null,
      iso,
      iso,
    );
    insField.run(newId(), t2, 'tipo_certidao', 'Tipo de certidão', 'select', JSON.stringify(['Federal', 'Estadual', 'Municipal']), 1, 1);
    insField.run(newId(), t2, 'observacoes', 'Finalidade / observações', 'textarea', '[]', 0, 2);

    insType.run(
      t3,
      'DP-01',
      'Admissão de funcionário',
      'Registro em carteira, eSocial e exame admissional.',
      'Envie os dados com pelo menos 2 dias úteis de antecedência da data de admissão para registro no eSocial.',
      d3,
      3,
      'HIGH',
      nf2,
      iso,
      iso,
    );
    insField.run(newId(), t3, 'nome_colaborador', 'Nome do colaborador', 'text', '[]', 1, 1);
    insField.run(newId(), t3, 'data_admissao', 'Data de admissão', 'date', '[]', 1, 2);
    insField.run(newId(), t3, 'salario', 'Salário bruto (R$)', 'number', '[]', 1, 3);

    insType.run(
      t4,
      'SOC-02',
      'Alteração contratual',
      'Mudança de endereço, quadro societário, atividades (CNAE) ou capital.',
      'Descreva claramente as cláusulas a alterar (endereço, sócios, CNAEs ou capital social).',
      d2,
      7,
      'NORMAL',
      null,
      iso,
      iso,
    );
    insField.run(newId(), t4, 'descricao_alteracao', 'Descrição da alteração desejada', 'textarea', '[]', 1, 1);

    insType.run(
      t5,
      'CTB-01',
      'Envio de movimento mensal',
      'Coleta mensal de extratos, notas e declarações com formulário nativo integrado.',
      'Anexe extratos bancários e notas fiscais do mês encerrado ou preencha o formulário vinculado.',
      d2,
      3,
      'NORMAL',
      nf1,
      iso,
      iso,
    );
    insField.run(newId(), t5, 'competencia', 'Competência (MM/AAAA)', 'text', '[]', 1, 1);

    // Seed Requests
    const dueR1 = new Date(now.getTime() + 2.5 * 60 * 60 * 1000).toISOString(); // expiring within 4 hours
    const dueR2 = new Date(now.getTime() - 28 * 60 * 60 * 1000).toISOString(); // overdue
    const dueR3 = addBusinessDays(now, 2).toISOString();

    const insReq = db.prepare(
      `INSERT INTO requests (id, protocol, client_id, request_type_id, department_id, assignee_id, status, priority, due_at, data_json, type_snapshot_json, meeting_room_code, meeting_title, meeting_starts_at, meeting_duration_min, meeting_external_url, meeting_created_by, created_by, created_at, closed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL)`,
    );
    insReq.run(
      r1,
      `${now.getFullYear()}-000001`,
      c1,
      t2,
      d1,
      e1,
      'IN_PROGRESS',
      'HIGH',
      dueR1,
      JSON.stringify({ tipo_certidao: 'Federal', observacoes: 'Para participação em licitação municipal' }),
      JSON.stringify({
        name: 'Emissão de certidão negativa',
        sla_days: 2,
        fields: [
          { key: 'tipo_certidao', label: 'Tipo de certidão', field_type: 'select', options: ['Federal', 'Estadual', 'Municipal'], required: true, position: 1 },
          { key: 'observacoes', label: 'Finalidade / observações', field_type: 'textarea', required: false, position: 2 },
        ],
        native_form: null,
      }),
      `sala-${now.getFullYear()}-000001`,
      `Alinhamento CND Federal — Pão Quente`,
      new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString(),
      30,
      'Marina Souza',
      uc1,
      new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString(),
    );
    insReq.run(
      r2,
      `${now.getFullYear()}-000002`,
      c2,
      t3,
      d3,
      e4,
      'OPEN',
      'NORMAL',
      dueR2,
      JSON.stringify({ nome_colaborador: 'Pedro Nunes', data_admissao: '2026-12-10', salario: 4500 }),
      JSON.stringify({
        name: 'Admissão de funcionário',
        sla_days: 3,
        fields: [
          { key: 'nome_colaborador', label: 'Nome do colaborador', field_type: 'text', required: true, position: 1 },
          { key: 'data_admissao', label: 'Data de admissão', field_type: 'date', required: true, position: 2 },
          { key: 'salario', label: 'Salário bruto (R$)', field_type: 'number', required: true, position: 3 },
        ],
        native_form: {
          id: nf2,
          slug: 'checklist-admissao-dp',
          title: 'Checklist de Admissão (Departamento Pessoal)',
          description: 'Dados iniciais do colaborador para envio ao eSocial e agendamento de exame admissional.',
          share_path: '/f/checklist-admissao-dp',
          questions: nf2Questions,
        },
      }),
      null,
      null,
      null,
      45,
      null,
      uc2,
      new Date(now.getTime() - 72 * 60 * 60 * 1000).toISOString(),
    );
    insReq.run(
      r3,
      `${now.getFullYear()}-000003`,
      c1,
      t5,
      d2,
      e3,
      'WAITING_CLIENT',
      'NORMAL',
      dueR3,
      JSON.stringify({ competencia: `${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}` }),
      JSON.stringify({
        name: 'Envio de movimento mensal',
        sla_days: 3,
        fields: [{ key: 'competencia', label: 'Competência (MM/AAAA)', field_type: 'text', required: true, position: 1 }],
        native_form: {
          id: nf1,
          slug: 'coleta-mensal-movimento',
          title: 'Coleta Mensal de Movimento Contábil',
          description: 'Formulário nativo padrão para declaração de movimento mensal, extratos e observações contábeis.',
          share_path: '/f/coleta-mensal-movimento',
          questions: nf1Questions,
        },
      }),
      null,
      null,
      null,
      45,
      null,
      u3,
      new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString(),
    );

    // Additional historical requests over the last 30 days (received & completed) for comparative performance analytics
    const insHistReq = db.prepare(
      `INSERT INTO requests (id, protocol, client_id, request_type_id, department_id, assignee_id, status, priority, due_at, data_json, type_snapshot_json, created_by, created_at, closed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const histSamples = [
      { daysAgoCreated: 26, daysAgoClosed: 24, client: c1, type: t2, typeName: 'Emissão de certidão negativa', dept: d1, emp: e1, status: 'DONE', prio: 'NORMAL', actor: uc1 },
      { daysAgoCreated: 22, daysAgoClosed: 19, client: c2, type: t5, typeName: 'Envio de movimento mensal', dept: d2, emp: e2, status: 'DONE', prio: 'NORMAL', actor: uc2 },
      { daysAgoCreated: 18, daysAgoClosed: 16, client: c3, type: t3, typeName: 'Admissão de funcionário', dept: d3, emp: e4, status: 'DONE', prio: 'HIGH', actor: u4 },
      { daysAgoCreated: 15, daysAgoClosed: 14, client: c1, type: t2, typeName: 'Emissão de certidão negativa', dept: d1, emp: e1, status: 'DONE', prio: 'NORMAL', actor: uc1 },
      { daysAgoCreated: 12, daysAgoClosed: 9, client: c3, type: t4, typeName: 'Alteração contratual', dept: d2, emp: e3, status: 'DONE', prio: 'NORMAL', actor: u2 },
      { daysAgoCreated: 9, daysAgoClosed: 7, client: c2, type: t2, typeName: 'Emissão de certidão negativa', dept: d1, emp: e1, status: 'DONE', prio: 'HIGH', actor: uc2 },
      { daysAgoCreated: 6, daysAgoClosed: 4, client: c1, type: t3, typeName: 'Admissão de funcionário', dept: d3, emp: e4, status: 'DONE', prio: 'NORMAL', actor: uc1 },
      { daysAgoCreated: 4, daysAgoClosed: 1, client: c3, type: t5, typeName: 'Envio de movimento mensal', dept: d2, emp: e2, status: 'DONE', prio: 'NORMAL', actor: u2 },
    ];

    histSamples.forEach((h, idx) => {
      const createdIso = new Date(now.getTime() - h.daysAgoCreated * 24 * 60 * 60 * 1000).toISOString();
      const closedIso = new Date(now.getTime() - h.daysAgoClosed * 24 * 60 * 60 * 1000).toISOString();
      const dueIso = new Date(now.getTime() - (h.daysAgoCreated - 3) * 24 * 60 * 60 * 1000).toISOString();
      insHistReq.run(
        `60000000-0000-4000-8000-00000000001${idx + 1}`,
        `${now.getFullYear()}-0000${idx + 10}`,
        h.client,
        h.type,
        h.dept,
        h.emp,
        h.status,
        h.prio,
        dueIso,
        JSON.stringify({ observacoes: 'Atendimento concluído dentro do prazo regulamentar.' }),
        JSON.stringify({ name: h.typeName, sla_days: 3, fields: [], native_form: null }),
        h.actor,
        createdIso,
        closedIso,
      );
    });

    // Seed Request Messages & Events (including 1 internal office note on r1)
    const insMsg = db.prepare(
      `INSERT INTO messages (id, request_id, sender_user_id, sender_name, sender_role, body, is_internal, created_at, read_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    );
    insMsg.run(
      newId(),
      r1,
      uc1,
      'Padaria Pão Quente',
      'client_user',
      'Preciso da CND Federal atualizada para anexar no edital de licitação de sexta-feira.',
      0,
      new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString(),
    );
    insMsg.run(
      newId(),
      r1,
      u1,
      'Marina Souza',
      'admin',
      'Nota interna: Conferir pendência antiga do parcelamento PERT antes de emitir a CND definitiva.',
      1,
      new Date(now.getTime() - 2.5 * 60 * 60 * 1000).toISOString(),
    );
    insMsg.run(
      newId(),
      r1,
      u1,
      'Marina Souza',
      'admin',
      'Recebido! Já conferi a regularidade na Receita Federal e estou emitindo a certidão. Disponibilizo no seu cofre ainda hoje.',
      0,
      new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString(),
    );
    insMsg.run(
      newId(),
      r3,
      u3,
      'Paula Reis',
      'employee',
      'Preencha o formulário nativo mensal logo abaixo para iniciarmos o fechamento contábil da competência.',
      0,
      new Date(now.getTime() - 10 * 60 * 60 * 1000).toISOString(),
    );

    const insEvt = db.prepare(
      `INSERT INTO request_events (id, request_id, type, actor_user_id, actor_name, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    insEvt.run(newId(), r1, 'created', uc1, 'Padaria Pão Quente', JSON.stringify({ protocol: `${now.getFullYear()}-000001` }), new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString());
    insEvt.run(newId(), r1, 'assigned', u1, 'Sistema (Roteamento)', JSON.stringify({ assignee: 'Marina Souza', reason: 'portfolio_primary' }), new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString());
    insEvt.run(newId(), r1, 'status_changed', u1, 'Marina Souza', JSON.stringify({ from: 'OPEN', to: 'IN_PROGRESS' }), new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString());
    insEvt.run(newId(), r2, 'created', uc2, 'Tech Soluções Digitais', JSON.stringify({ protocol: `${now.getFullYear()}-000002` }), new Date(now.getTime() - 72 * 60 * 60 * 1000).toISOString());
    insEvt.run(newId(), r2, 'assigned', u4, 'Sistema (Roteamento)', JSON.stringify({ assignee: 'João Alves', reason: 'portfolio_primary' }), new Date(now.getTime() - 72 * 60 * 60 * 1000).toISOString());
    insEvt.run(newId(), r3, 'created', u3, 'Paula Reis', JSON.stringify({ protocol: `${now.getFullYear()}-000003` }), new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString());
    insEvt.run(newId(), r3, 'assigned', u3, 'Sistema (Roteamento)', JSON.stringify({ assignee: 'Paula Reis', reason: 'portfolio_primary' }), new Date(now.getTime() - 12 * 60 * 60 * 1000).toISOString());

    // Seed Form Submissions for Triage & Conversion Workflow
    const insSub = db.prepare(
      `INSERT INTO form_submissions (
        id, form_id, request_id, client_id, respondent_name, respondent_email,
        answers_json, triage_status, triage_note, triaged_by, triaged_by_name, triaged_at,
        submitted_by_user_id, submitted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const compLabel = `${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
    const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevCompLabel = `${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}/${prevMonthDate.getFullYear()}`;

    insSub.run(
      '94000000-0000-4000-8000-000000000001',
      nf1,
      null,
      c1,
      'João da Padaria',
      'financeiro@paoquente.com.br',
      JSON.stringify([
        { question_id: 'q-comp', question_title: 'Competência de referência (MM/AAAA)', answer: compLabel },
        { question_id: 'q-nf', question_title: 'Houve movimentação ou emissão de notas fiscais?', answer: 'Sim, anexei os XMLs/PDFs no Cofre' },
        { question_id: 'q-docs', question_title: 'Documentos enviados nesta competência', answer: 'Extratos bancários, Folha de pagamento e ponto' },
        { question_id: 'q-obs', question_title: 'Observações financeiras para o contador', answer: 'Houve compra de forno industrial parcelada em 12x; notas já estão no cofre.' },
      ]),
      'NEW',
      null,
      null,
      null,
      null,
      uc1,
      new Date(now.getTime() - 55 * 60 * 1000).toISOString(),
    );

    insSub.run(
      '94000000-0000-4000-8000-000000000002',
      nf2,
      null,
      c2,
      'Fernanda TechSD',
      'rh@techsd.com.br',
      JSON.stringify([
        { question_id: 'q-nome', question_title: 'Nome completo do novo colaborador', answer: 'Lucas Henrique Nogueira' },
        { question_id: 'q-data', question_title: 'Data prevista de admissão', answer: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-26` },
        { question_id: 'q-regime', question_title: 'Modalidade de contratação', answer: 'CLT Integral' },
      ]),
      'NEW',
      null,
      null,
      null,
      null,
      uc2,
      new Date(now.getTime() - 2.5 * 60 * 60 * 1000).toISOString(),
    );

    insSub.run(
      '94000000-0000-4000-8000-000000000003',
      nf1,
      null,
      c3,
      'Ana Beatriz Fontes',
      'ana@anadesign.com.br',
      JSON.stringify([
        { question_id: 'q-comp', question_title: 'Competência de referência (MM/AAAA)', answer: compLabel },
        { question_id: 'q-nf', question_title: 'Houve movimentação ou emissão de notas fiscais?', answer: 'Sim, anexei os XMLs/PDFs no Cofre' },
        { question_id: 'q-docs', question_title: 'Documentos enviados nesta competência', answer: 'Extratos bancários, Comprovantes de impostos' },
        { question_id: 'q-obs', question_title: 'Observações financeiras para o contador', answer: 'Faturamento próximo do limite anual MEI — avaliar migração para ME.' },
      ]),
      'IN_REVIEW',
      'Validando faturamento acumulado do ano antes de abrir solicitação de desenquadramento.',
      u3,
      'Paula Reis',
      new Date(now.getTime() - 90 * 60 * 1000).toISOString(),
      uc3,
      new Date(now.getTime() - 5 * 60 * 60 * 1000).toISOString(),
    );

    insSub.run(
      '94000000-0000-4000-8000-000000000004',
      nf3,
      null,
      null,
      'Marcos Oliveira (Link Público)',
      'marcos@oliveiracomercio.com.br',
      JSON.stringify([
        { question_id: 'q-empresa', question_title: 'Razão social ou nome fantasia da empresa', answer: 'Oliveira Comércio de Materiais ME' },
        { question_id: 'q-regime', question_title: 'Regime tributário pretendido ou atual', answer: 'Simples Nacional' },
        { question_id: 'q-prioridade', question_title: 'Serviços prioritários na entrada', answer: 'Migração fiscal, Folha de pagamento' },
        { question_id: 'q-detalhes', question_title: 'Contexto e prazos importantes', answer: 'Transferência de contabilidade para início na próxima competência.' },
      ]),
      'NEW',
      null,
      null,
      null,
      null,
      null,
      new Date(now.getTime() - 8 * 60 * 60 * 1000).toISOString(),
    );

    insSub.run(
      '94000000-0000-4000-8000-000000000005',
      nf1,
      r1,
      c1,
      'João da Padaria',
      'financeiro@paoquente.com.br',
      JSON.stringify([
        { question_id: 'q-comp', question_title: 'Competência de referência (MM/AAAA)', answer: prevCompLabel },
        { question_id: 'q-nf', question_title: 'Houve movimentação ou emissão de notas fiscais?', answer: 'Sim, anexei os XMLs/PDFs no Cofre' },
        { question_id: 'q-docs', question_title: 'Documentos enviados nesta competência', answer: 'Extratos bancários, Notas fiscais de entrada/saída, Comprovantes de impostos' },
        { question_id: 'q-obs', question_title: 'Observações financeiras para o contador', answer: 'Movimento completo entregue dentro do prazo.' },
      ]),
      'CONVERTED',
      'Convertido automaticamente para atendimento da guia e certidão do cliente.',
      u1,
      'Marina Souza',
      new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString(),
      uc1,
      new Date(now.getTime() - 26 * 60 * 60 * 1000).toISOString(),
    );

    // Obligation Templates
    const insTpl = db.prepare(
      `INSERT INTO obligation_templates (
         id, code, name, scope, jurisdiction, department_id, due_rule_json, regimes_json,
         reminder_days_before, reminder_channels_json, auto_task_days_before,
         delivery_mode, competence_offset, target_scope, target_client_ids_json, vault_folder_name, client_reminder_days_before,
         active, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    );
    insTpl.run(
      newId(),
      'DAS',
      'DAS — Documento de Arrecadação do Simples Nacional',
      'FEDERAL',
      'Receita Federal / CGSN',
      d1,
      JSON.stringify({ day: 20, frequency: 'monthly', business_day_adjust: 'next' }),
      JSON.stringify(['MEI', 'SIMPLES']),
      5,
      JSON.stringify(['email', 'whatsapp']),
      7,
      'client_tax',
      -1,
      'by_regime',
      '[]',
      'Fiscal / Guias DAS',
      3,
      iso,
    );
    insTpl.run(
      newId(),
      'PGDAS-D',
      'PGDAS-D — Declaração Mensal do Simples Nacional',
      'FEDERAL',
      'Receita Federal',
      d1,
      JSON.stringify({ day: 20, frequency: 'monthly', business_day_adjust: 'next' }),
      JSON.stringify(['SIMPLES']),
      5,
      JSON.stringify(['email', 'whatsapp']),
      7,
      'internal',
      -1,
      'by_regime',
      '[]',
      null,
      3,
      iso,
    );
    insTpl.run(
      newId(),
      'DCTF',
      'DCTFWeb — Declaração de Débitos e Créditos Tributários',
      'FEDERAL',
      'Receita Federal',
      d1,
      JSON.stringify({ day: 15, frequency: 'monthly', business_day_adjust: 'previous' }),
      JSON.stringify(['PRESUMIDO', 'REAL']),
      5,
      JSON.stringify(['email', 'whatsapp']),
      7,
      'internal',
      -1,
      'by_regime',
      '[]',
      null,
      3,
      iso,
    );
    insTpl.run(
      newId(),
      'EFD-Contrib',
      'EFD-Contribuições (PIS/COFINS)',
      'FEDERAL',
      'SPED Federal',
      d1,
      JSON.stringify({ day: 10, frequency: 'monthly', business_day_adjust: 'previous' }),
      JSON.stringify(['PRESUMIDO', 'REAL']),
      5,
      JSON.stringify(['email', 'whatsapp']),
      7,
      'internal',
      -1,
      'by_regime',
      '[]',
      null,
      3,
      iso,
    );
    insTpl.run(
      newId(),
      'eSocial/FGTS',
      'eSocial / FGTS Digital',
      'TRABALHISTA',
      'MTE / Caixa',
      d3,
      JSON.stringify({ day: 7, frequency: 'monthly', business_day_adjust: 'previous' }),
      JSON.stringify(['MEI', 'SIMPLES', 'PRESUMIDO', 'REAL']),
      5,
      JSON.stringify(['email', 'whatsapp']),
      7,
      'internal',
      -1,
      'by_regime',
      '[]',
      null,
      3,
      iso,
    );

    // Manual fiscal task
    db.prepare(
      `INSERT INTO fiscal_tasks (id, obligation_id, client_id, department_id, assignee_id, title, description, due_date, status, priority, auto_generated, routing_reason, created_at, completed_at, completed_by)
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 'TODO', 'HIGH', 0, 'manual', ?, NULL, NULL)`,
    ).run(
      newId(),
      c2,
      d2,
      e3,
      'Conferência de Balancete Trimestral — TechSD',
      'Validar conciliação bancária e apuração de IRPJ/CSLL do trimestre.',
      addBusinessDays(now, 4).toISOString().slice(0, 10),
      iso,
    );

    // Seed Reusable Accounting Email Templates
    const tpl1 = '95000000-0000-4000-8000-000000000001';
    const tpl2 = '95000000-0000-4000-8000-000000000002';
    const tpl3 = '95000000-0000-4000-8000-000000000003';
    const tpl4 = '95000000-0000-4000-8000-000000000004';
    const tpl5 = '95000000-0000-4000-8000-000000000005';
    const insEmailTpl = db.prepare(
      `INSERT INTO email_templates (id, name, category, subject, body, active, usage_count, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
    );
    insEmailTpl.run(
      tpl1,
      'Cobrança de Movimento Mensal',
      'CONTABIL',
      'Envio de movimento contábil {{competencia}} — {{cliente}}',
      'Olá, equipe {{cliente}} ({{regime}})!\n\nLembramos que o envio dos extratos bancários, notas fiscais e comprovantes referentes à competência {{competencia}} está aberto no Cofre de Documentos do Portal ContaCRM.\n\nPor favor, encaminhe os arquivos até o dia 05 para garantirmos o fechamento no prazo.\n\nQualquer dúvida, conte com a equipe da {{escritorio}}.',
      12,
      'Marina Souza',
      iso,
      iso,
    );
    insEmailTpl.run(
      tpl2,
      'Guia DAS / Impostos Disponível no Cofre',
      'FISCAL',
      'Guia fiscal {{competencia}} disponível no Cofre — {{cliente}}',
      'Prezado(a) responsável pela {{cliente}} (CNPJ {{cnpj}}),\n\nA guia de recolhimento da competência {{competencia}} ({{regime}}) já foi conferida pela nossa equipe fiscal e está disponível na pasta Guias Fiscais no Portal ContaCRM.\n\nRecomendamos conferir a data de vencimento e realizar o agendamento bancário com antecedência.',
      18,
      'Marina Souza',
      iso,
      iso,
    );
    insEmailTpl.run(
      tpl3,
      'Fechamento de Folha e eSocial',
      'DP',
      'Prazo para apontamentos da folha {{competencia}} — {{cliente}}',
      'Olá, {{cliente}}!\n\nPara fecharmos a folha de pagamento e os eventos do eSocial da competência {{competencia}} sem atrasos, informe até o dia 25 todas as horas extras, faltas, atestados, férias ou admissões do período.\n\nVocê também pode enviar os dados diretamente pela aba Solicitações no Portal.',
      9,
      'João Alves',
      iso,
      iso,
    );
    insEmailTpl.run(
      tpl4,
      'Alerta de Renovação de Certificado Digital A1',
      'SOCIETARIO',
      'Atenção: renovação do Certificado Digital — {{cliente}}',
      'Prezado(a) gestor(a) da {{razao_social}},\n\nIdentificamos que o Certificado Digital e-CNPJ da empresa está próximo da data de renovação. Para evitar interrupções na emissão de notas fiscais e transmissões à Receita Federal, providencie a emissão do novo arquivo A1 e compartilhe no Cofre Seguro.',
      4,
      'Paula Reis',
      iso,
      iso,
    );
    insEmailTpl.run(
      tpl5,
      'Comunicado Geral de Prazos e Feriados',
      'GERAL',
      'Comunicado {{escritorio}} — Calendário de atendimento {{competencia}}',
      'Prezado cliente {{cliente}},\n\nInformamos que o calendário fiscal e o atendimento da {{escritorio}} para a competência {{competencia}} seguem normalmente pelo Portal ContaCRM.\n\nDemandas urgentes devem ser abertas com prioridade Alta para roteamento imediato.',
      6,
      'Marina Souza',
      iso,
      iso,
    );

    // Seed sample Outbox Emails across clients and categories
    const ob1 = '96000000-0000-4000-8000-000000000001';
    const ob2 = '96000000-0000-4000-8000-000000000002';
    const ob3 = '96000000-0000-4000-8000-000000000003';
    const insOutbox = db.prepare(
      `INSERT INTO outbox_emails (
         id, client_id, obligation_id, template_id, category,
         to_email, subject, body, signature, status, provider, message_id, error_message, sent_by, sent_at
       ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    );
    insOutbox.run(
      ob1,
      c1,
      tpl2,
      'FISCAL',
      'contato@paoquente.com',
      'Guia fiscal 12/2026 disponível no Cofre — Pão Quente',
      'Prezado(a) responsável pela Pão Quente,\n\nA guia DAS da competência 12/2026 (Simples Nacional) já foi conferida e está disponível na pasta Guias Fiscais 2026 do seu portal ContaCRM.',
      'Atenciosamente, Equipe Contábil ContaCRM',
      'outbox_stored',
      'outbox',
      `<outbox-${ob1}@contacrm.local>`,
      'Marina Souza',
      iso,
    );
    insOutbox.run(
      ob2,
      c2,
      tpl3,
      'DP',
      'financeiro@techsd.com.br',
      'Prazo para apontamentos da folha 12/2026 — TechSD',
      'Olá, TechSD!\n\nInforme até o dia 25 os apontamentos da folha de pagamento e eventos de eSocial da competência 12/2026.',
      'Atenciosamente, Equipe Contábil ContaCRM',
      'outbox_stored',
      'outbox',
      `<outbox-${ob2}@contacrm.local>`,
      'João Alves',
      new Date(now.getTime() - 3600_000 * 6).toISOString(),
    );
    insOutbox.run(
      ob3,
      c3,
      tpl1,
      'CONTABIL',
      'ana@anadesign.com.br',
      'Envio de movimento contábil 12/2026 — Ana Design',
      'Olá, equipe Ana Design (Simples Nacional)!\n\nLembramos que o envio dos extratos bancários e notas fiscais da competência 12/2026 está aberto no Cofre de Documentos.',
      'Atenciosamente, Equipe Contábil ContaCRM',
      'outbox_stored',
      'outbox',
      `<outbox-${ob3}@contacrm.local>`,
      'Paula Reis',
      new Date(now.getTime() - 3600_000 * 24).toISOString(),
    );

    // Seed Notifications & Audit Logs
    createNotification({
      userId: u1,
      type: 'request_sla',
      title: 'SLA próximo do vencimento',
      body: `A solicitação ${now.getFullYear()}-000001 (Pão Quente) vence em menos de 24 horas.`,
      entityType: 'request',
      entityId: r1,
    });
    createNotification({
      userId: u1,
      type: 'fiscal_reminder',
      title: 'Lembrete Fiscal: EFD-Contribuições',
      body: 'Entrega obrigatória para Tech Soluções Digitais vence nesta competência. Revise a apuração antes do envio.',
      entityType: 'obligation',
      entityId: ob3,
    });
    createNotification({
      userId: u1,
      type: 'document_uploaded',
      title: 'Novo documento aguardando triagem',
      body: 'Padaria Pão Quente enviou o extrato bancário consolidado no Cofre de Documentos.',
      entityType: 'document',
      entityId: c1,
    });
    createNotification({
      userId: u1,
      type: 'new_message',
      title: 'Nova mensagem do cliente',
      body: `Pão Quente enviou uma dúvida no chat da solicitação ${now.getFullYear()}-000001.`,
      entityType: 'request',
      entityId: r1,
    });
    const readNotifId = newId();
    db.prepare(
      `INSERT INTO notifications (id, user_id, type, title, body, entity_type, entity_id, read_at, archived_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    ).run(
      readNotifId,
      u1,
      'request_assigned',
      'Demandas da semana revisadas',
      'Alocação de carteira fiscal confirmada para Marina Souza e Carlos Lima.',
      'employee',
      e1,
      new Date(now.getTime() - 3600_000 * 6).toISOString(),
      new Date(now.getTime() - 3600_000 * 10).toISOString(),
    );
    createNotification({
      userId: u4,
      type: 'request_assigned',
      title: 'Nova solicitação encaminhada',
      body: `Solicitação ${now.getFullYear()}-000002 (Admissão de funcionário - TechSD) atribuída a você.`,
      entityType: 'request',
      entityId: r2,
    });
    createNotification({
      userId: uc1,
      type: 'new_message',
      title: 'Nova mensagem do escritório',
      body: 'Marina Souza respondeu na solicitação de Emissão de certidão negativa.',
      entityType: 'request',
      entityId: r1,
    });

    const minsAgo = (m: number) => new Date(now.getTime() - m * 60 * 1000).toISOString();

    // Seed internal office notes for Client 360
    const insNote = db.prepare(
      `INSERT OR IGNORE INTO client_notes (id, client_id, author_user_id, author_name, category, content, pinned, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    insNote.run(
      '70000000-0000-4000-8000-000000000001',
      c1,
      u1,
      'Marina Souza',
      'fiscal',
      'Cliente prefere receber a guia DAS com 2 dias de antecedência para aprovação do sócio.',
      1,
      minsAgo(320),
      minsAgo(320),
    );
    insNote.run(
      '70000000-0000-4000-8000-000000000002',
      c2,
      u4,
      'João Alves',
      'risco',
      'Admissão urgente pendente de documento complementar do colaborador; acompanhar prazo de eSocial.',
      1,
      minsAgo(180),
      minsAgo(180),
    );
    insNote.run(
      '70000000-0000-4000-8000-000000000003',
      c2,
      u3,
      'Paula Reis',
      'alinhamento',
      'Reunião de fechamento trimestral de IRPJ/CSLL alinhada com diretoria financeira para a próxima semana.',
      0,
      minsAgo(95),
      minsAgo(95),
    );
    insNote.run(
      '70000000-0000-4000-8000-000000000004',
      c3,
      u3,
      'Paula Reis',
      'geral',
      'Faturamento anual do MEI sob monitoramento para avaliar eventual desenquadramento para ME em 2027.',
      0,
      minsAgo(210),
      minsAgo(210),
    );

    writeAuditLog({
      actorUserId: u1,
      actorName: 'Marina Souza',
      action: 'auth.login_2fa',
      entityType: 'user',
      entityId: u1,
      after: { method: 'native_password_totp' },
      createdAt: minsAgo(240),
    });
    // Fiscal (d1): Marina Souza & Carlos Lima
    writeAuditLog({
      actorUserId: u1,
      actorName: 'Marina Souza',
      action: 'document.folder_created',
      entityType: 'client',
      entityId: c1,
      after: { folder_id: folderGuiasId, name: 'Guias Fiscais 2026', client_visible: true },
      createdAt: minsAgo(160),
    });
    writeAuditLog({
      actorUserId: u1,
      actorName: 'Marina Souza',
      action: 'client.permissions_updated',
      entityType: 'client',
      entityId: c1,
      after: { can_view: true, can_upload: true, can_create_folder: true, can_delete: false },
      createdAt: minsAgo(115),
    });
    writeAuditLog({
      actorUserId: u2,
      actorName: 'Carlos Lima',
      action: 'request.status_changed',
      entityType: 'request',
      entityId: '60000000-0000-4000-8000-000000000011',
      before: { status: 'IN_PROGRESS' },
      after: { status: 'DONE', protocol: `${now.getFullYear()}-000010` },
      createdAt: minsAgo(55),
    });
    writeAuditLog({
      actorUserId: u1,
      actorName: 'Marina Souza',
      action: 'document.upload',
      entityType: 'client',
      entityId: c1,
      after: { file: 'DAS_11-2026.pdf', client_visible: true },
      createdAt: minsAgo(28),
    });
    writeAuditLog({
      actorUserId: u1,
      actorName: 'Marina Souza',
      action: 'request.status_changed',
      entityType: 'request',
      entityId: r1,
      before: { status: 'OPEN' },
      after: { status: 'IN_PROGRESS' },
      createdAt: minsAgo(12),
    });

    // Contábil (d2): Paula Reis
    writeAuditLog({
      actorUserId: u3,
      actorName: 'Paula Reis',
      action: 'document.upload',
      entityType: 'client',
      entityId: c2,
      after: { file: 'Balancete_10-2026.pdf', client_visible: true },
      createdAt: minsAgo(90),
    });
    writeAuditLog({
      actorUserId: u3,
      actorName: 'Paula Reis',
      action: 'request.status_changed',
      entityType: 'request',
      entityId: r3,
      before: { status: 'IN_PROGRESS' },
      after: { status: 'WAITING_CLIENT' },
      createdAt: minsAgo(35),
    });
    writeAuditLog({
      actorUserId: u3,
      actorName: 'Paula Reis',
      action: 'client.updated',
      entityType: 'client',
      entityId: c2,
      after: { trade_name: 'TechSD' },
      createdAt: minsAgo(16),
    });

    // Departamento Pessoal (d3): João Alves
    writeAuditLog({
      actorUserId: u4,
      actorName: 'João Alves',
      action: 'document.upload',
      entityType: 'client',
      entityId: c2,
      after: { file: 'Folha_Pagamento_11-2026.pdf', client_visible: true },
      createdAt: minsAgo(75),
    });
    writeAuditLog({
      actorUserId: u4,
      actorName: 'João Alves',
      action: 'request.created',
      entityType: 'request',
      entityId: r2,
      after: { protocol: `${now.getFullYear()}-000002`, client_id: c2 },
      createdAt: minsAgo(22),
    });
    writeAuditLog({
      actorUserId: u4,
      actorName: 'João Alves',
      action: 'request.status_changed',
      entityType: 'request',
      entityId: '60000000-0000-4000-8000-000000000013',
      before: { status: 'IN_PROGRESS' },
      after: { status: 'DONE', protocol: `${now.getFullYear()}-000012` },
      createdAt: minsAgo(8),
    });
  });

  tx();

  const curYear = now.getFullYear();
  const curMonth = now.getMonth() + 1;
  syncObligationsForClients(curYear, curMonth);
  const nextMonthDate = new Date(curYear, curMonth, 1);
  syncObligationsForClients(nextMonthDate.getFullYear(), nextMonthDate.getMonth() + 1);

  // Publish one sample DAS guide for Padaria Pão Quente so the Client Portal shows a realistic tax guide
  db.prepare(
    `UPDATE client_obligations
     SET status = 'done', done_at = ?, done_by = 'Marina Souza',
         document_id = (SELECT id FROM documents WHERE client_id = ? AND name = 'DAS_11-2026.pdf' LIMIT 1),
         published_to_client_at = ?, tax_amount_cents = 148050,
         completion_note = 'Guia DAS conferida e disponível para pagamento.'
     WHERE client_id = ?
       AND template_id = (SELECT id FROM obligation_templates WHERE code = 'DAS' LIMIT 1)
       AND id = (
         SELECT o2.id FROM client_obligations o2
         JOIN obligation_templates t2 ON t2.id = o2.template_id
         WHERE o2.client_id = ? AND t2.code = 'DAS'
         ORDER BY o2.due_date ASC LIMIT 1
       )`,
  ).run(iso, c1, iso, c1, c1);

  // Seed starter Document Models (tax guides + DP/accounting documents with item-by-item field rules)
  const dasTplRow = db
    .prepare(`SELECT id FROM obligation_templates WHERE code = 'DAS' LIMIT 1`)
    .get() as { id: string } | undefined;
  const insModel = db.prepare(
    `INSERT OR IGNORE INTO document_models (
       id, code, name, doc_kind, department_id, linked_template_id, vault_folder_name,
       identifier_keywords_json, field_rules_json, auto_publish_on_high_confidence, active, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`,
  );
  insModel.run(
    newId(),
    'DAS',
    'Guia DAS — Simples Nacional',
    'tax_guide',
    d1,
    dasTplRow?.id || null,
    'Fiscal / Guias DAS',
    JSON.stringify(['DAS', 'SIMPLES NACIONAL', 'DOCUMENTO DE ARRECADACAO']),
    JSON.stringify([
      { id: 'r1', role: 'model_identifier', data_type: 'text', anchor: 'Documento de Arrecadação do Simples Nacional', mask: 'text_contains' },
      { id: 'r2', role: 'cnpj_cpf', data_type: 'cnpj_cpf', anchor: 'CNPJ', mask: 'CNPJ_14' },
      { id: 'r3', role: 'competence', data_type: 'date', anchor: 'Período de Apuração', mask: 'MMMM/AAAA' },
      { id: 'r4', role: 'due_date', data_type: 'date', anchor: 'Pagar este documento até', mask: 'DD/MM/AAAA' },
      { id: 'r5', role: 'amount', data_type: 'currency', anchor: 'Valor Total do Documento', mask: 'BRL_CURRENCY' },
    ]),
    iso,
    iso,
  );
  insModel.run(
    newId(),
    'GFD',
    'Guia GFD — FGTS Digital',
    'tax_guide',
    d3,
    null,
    'DP / Guias FGTS',
    JSON.stringify(['GFD', 'FGTS DIGITAL', 'GUIA DO FGTS']),
    JSON.stringify([
      { id: 'g1', role: 'model_identifier', data_type: 'text', anchor: 'GFD - Guia do FGTS Digital', mask: 'text_contains' },
      { id: 'g2', role: 'cnpj_cpf', data_type: 'cnpj_cpf', anchor: 'CPF/CNPJ do Empregador', mask: 'CNPJ_ROOT_8' },
      { id: 'g3', role: 'competence', data_type: 'date', anchor: 'Competência', mask: 'MM/AAAA' },
      { id: 'g4', role: 'due_date', data_type: 'date', anchor: 'Pagar este documento até', mask: 'DD/MM/AAAA' },
      { id: 'g5', role: 'amount', data_type: 'currency', anchor: 'Valor a recolher', mask: 'BRL_CURRENCY' },
    ]),
    iso,
    iso,
  );
  insModel.run(
    newId(),
    'HOLERITE',
    'Contracheques / Holerites Mensais',
    'payroll_doc',
    d3,
    null,
    'DP / Holerites',
    JSON.stringify(['HOLERITE', 'CONTRACHEQUE', 'RECIBO DE PAGAMENTO', 'FOLHA MENSAL']),
    JSON.stringify([
      { id: 'h1', role: 'model_identifier', data_type: 'text', anchor: 'Declaro ter recebido a importância líquida discriminada neste recibo', mask: 'text_contains' },
      { id: 'h2', role: 'cnpj_cpf', data_type: 'cnpj_cpf', anchor: 'CNPJ:', mask: 'CNPJ_14' },
      { id: 'h3', role: 'competence', data_type: 'date', anchor: 'Folha Mensal', mask: 'MMMM de AAAA' },
    ]),
    iso,
    iso,
  );
  insModel.run(
    newId(),
    'PONTO',
    'Espelho / Folha de Ponto Mensal',
    'payroll_doc',
    d3,
    null,
    'DP / Folha de Ponto',
    JSON.stringify(['FOLHA DE PONTO', 'ESPELHO DE PONTO', 'CARTAO DE PONTO', 'PONTO']),
    JSON.stringify([
      { id: 'p1', role: 'model_identifier', data_type: 'text', anchor: 'FOLHA DE PONTO', mask: 'text_contains' },
      { id: 'p2', role: 'cnpj_cpf', data_type: 'cnpj_cpf', anchor: 'CNPJ', mask: 'CNPJ_14' },
      { id: 'p3', role: 'competence', data_type: 'date', anchor: 'Competência', mask: 'MM/AAAA' },
    ]),
    iso,
    iso,
  );

  runFiscalAutomations('system', 'Automação Fiscal');
}

export function seedIfEmpty(): void {
  initSchema();
  const existing = db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number };
  if (existing.c > 0) {
    // Ensure any legacy seeded accounts missing password_hash get the native demo hash
    const missingPass = db
      .prepare(`SELECT id FROM users WHERE password_hash IS NULL OR trim(password_hash) = ''`)
      .all() as { id: string }[];
    if (missingPass.length > 0) {
      const demoHash = hashPassword(DEMO_DEFAULT_PASSWORD);
      const upd = db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`);
      for (const u of missingPass) {
        upd.run(demoHash, u.id);
      }
    }
    ensureSeededDepartmentActivity();
    ensureSeededSecuritySessions();
    return;
  }
  resetAndReseedDatabase();
}

function ensureSeededDepartmentActivity(): void {
  const demoActors = [
    {
      email: 'carlos@escritorio.com',
      action: 'request.status_changed',
      entityType: 'request',
      fallbackFile: 'Guia_ICMS_11-2026.pdf',
      statusAfter: 'DONE',
      minutesAgo: 42,
    },
    {
      email: 'paula@escritorio.com',
      action: 'document.upload',
      entityType: 'client',
      fallbackFile: 'Balancete_10-2026.pdf',
      statusAfter: null,
      minutesAgo: 31,
    },
    {
      email: 'joao@escritorio.com',
      action: 'request.status_changed',
      entityType: 'request',
      fallbackFile: 'Folha_Pagamento_11-2026.pdf',
      statusAfter: 'DONE',
      minutesAgo: 18,
    },
  ];

  const nowMs = Date.now();
  for (const item of demoActors) {
    const emp = db
      .prepare(
        `SELECT u.id as user_id, u.name, e.department_id
         FROM users u
         INNER JOIN employees e ON e.user_id = u.id AND e.active = 1
         WHERE u.email = ? LIMIT 1`,
      )
      .get(item.email) as { user_id: string; name: string; department_id: string } | undefined;
    if (!emp) continue;

    const existingCount = db
      .prepare(
        `SELECT COUNT(*) as c FROM audit_logs
         WHERE actor_user_id = ? AND action NOT LIKE 'auth.%' AND action NOT LIKE 'user.%'`,
      )
      .get(emp.user_id) as { c: number };
    if (existingCount.c > 0) continue;

    const reqRow = db
      .prepare(`SELECT id, protocol FROM requests WHERE department_id = ? ORDER BY created_at DESC LIMIT 1`)
      .get(emp.department_id) as { id: string; protocol: string } | undefined;
    const cliRow = db
      .prepare(`SELECT id FROM clients ORDER BY created_at ASC LIMIT 1`)
      .get() as { id: string } | undefined;

    if (item.entityType === 'request' && reqRow && item.statusAfter) {
      writeAuditLog({
        actorUserId: emp.user_id,
        actorName: emp.name,
        action: 'request.status_changed',
        entityType: 'request',
        entityId: reqRow.id,
        before: { status: 'IN_PROGRESS' },
        after: { status: item.statusAfter, protocol: reqRow.protocol },
        createdAt: new Date(nowMs - item.minutesAgo * 60 * 1000).toISOString(),
      });
    } else if (cliRow) {
      writeAuditLog({
        actorUserId: emp.user_id,
        actorName: emp.name,
        action: 'document.upload',
        entityType: 'client',
        entityId: cliRow.id,
        after: { file: item.fallbackFile, client_visible: true },
        createdAt: new Date(nowMs - item.minutesAgo * 60 * 1000).toISOString(),
      });
    }
  }

  // Enrich audit trail with realistic before/after diff examples if sparse
  const totalAudits = db.prepare(`SELECT COUNT(*) as c FROM audit_logs`).get() as { c: number };
  if (totalAudits.c < 8) {
    const marina = db
      .prepare(`SELECT id, name FROM users WHERE email = 'marina@escritorio.com' LIMIT 1`)
      .get() as { id: string; name: string } | undefined;
    const paula = db
      .prepare(`SELECT id, name FROM users WHERE email = 'paula@escritorio.com' LIMIT 1`)
      .get() as { id: string; name: string } | undefined;
    const firstClient = db
      .prepare(`SELECT id, trade_name FROM clients ORDER BY created_at ASC LIMIT 1`)
      .get() as { id: string; trade_name: string } | undefined;

    if (marina && firstClient) {
      writeAuditLog({
        actorUserId: marina.id,
        actorName: marina.name,
        action: 'client.permissions_updated',
        entityType: 'client',
        entityId: firstClient.id,
        before: { can_upload: false, can_create_folder: false, can_delete: false },
        after: { can_upload: true, can_create_folder: true, can_delete: false },
        createdAt: new Date(nowMs - 140 * 60 * 1000).toISOString(),
      });
      writeAuditLog({
        actorUserId: marina.id,
        actorName: marina.name,
        action: 'outbox.bulk_sent',
        entityType: 'outbox_email',
        entityId: '95000000-0000-4000-8000-000000000001',
        before: null,
        after: { sent_count: 3, skipped_count: 0, category: 'CONTABIL', competence: '12/2026' },
        createdAt: new Date(nowMs - 95 * 60 * 1000).toISOString(),
      });
      writeAuditLog({
        actorUserId: marina.id,
        actorName: marina.name,
        action: 'office.config_updated',
        entityType: 'office_config',
        entityId: 'default',
        before: { office_name: 'ContaCRM', demo_mode: true },
        after: { office_name: 'ContaCRM Escritório Contábil', demo_mode: true, smtp_port: 587 },
        createdAt: new Date(nowMs - 26 * 3600 * 1000).toISOString(),
      });
    }
    if (paula && firstClient) {
      writeAuditLog({
        actorUserId: paula.id,
        actorName: paula.name,
        action: 'document.reviewed',
        entityType: 'document',
        entityId: '71000000-0000-4000-8000-000000000001',
        before: { review_status: 'PENDING_REVIEW', category: 'GERAL' },
        after: {
          review_status: 'APPROVED',
          category: 'FINANCEIRO',
          review_note: 'Conferido com conciliação bancária de 12/2026.',
        },
        createdAt: new Date(nowMs - 64 * 60 * 1000).toISOString(),
      });
      writeAuditLog({
        actorUserId: paula.id,
        actorName: paula.name,
        action: 'obligation.bulk_completed',
        entityType: 'obligation',
        entityId: firstClient.id,
        before: { status: 'pending', count: 2 },
        after: { status: 'done', count: 2, competence: '2026-11' },
        createdAt: new Date(nowMs - 28 * 3600 * 1000).toISOString(),
      });
    }
  }
}

function ensureSeededSecuritySessions(): void {
  const marina = db
    .prepare(`SELECT id, name FROM users WHERE email = 'marina@escritorio.com' LIMIT 1`)
    .get() as { id: string; name: string } | undefined;
  if (!marina) return;

  const existingSeeded = db
    .prepare(`SELECT COUNT(*) as c FROM refresh_tokens WHERE user_id = ? AND session_id LIKE 'seed-sess-%'`)
    .get(marina.id) as { c: number };
  if (existingSeeded.c > 0) return;

  const nowMs = Date.now();
  const fakeHash = (tag: string) =>
    crypto.createHash('sha256').update(`seed-session:${tag}:${crypto.randomUUID()}`).digest('hex');

  const insSess = db.prepare(
    `INSERT INTO refresh_tokens (
       token_hash, user_id, session_id, ip, user_agent, device_label,
       last_active_at, expires_at, revoked, revoked_at, revoked_reason, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  // Active secondary mobile session (iOS Safari)
  insSess.run(
    fakeHash('marina-ios'),
    marina.id,
    'seed-sess-marina-ios',
    '189.45.120.42',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1',
    'Safari · iOS',
    new Date(nowMs - 38 * 60 * 1000).toISOString(),
    new Date(nowMs + 5 * 24 * 3600 * 1000).toISOString(),
    0,
    null,
    null,
    new Date(nowMs - 2 * 24 * 3600 * 1000).toISOString(),
  );

  // Active secondary tablet session (Android Chrome)
  insSess.run(
    fakeHash('marina-tablet'),
    marina.id,
    'seed-sess-marina-tablet',
    '177.90.44.18',
    'Mozilla/5.0 (Linux; Android 14; SM-X910) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
    'Chrome · Android',
    new Date(nowMs - 4 * 3600 * 1000).toISOString(),
    new Date(nowMs + 6 * 24 * 3600 * 1000).toISOString(),
    0,
    null,
    null,
    new Date(nowMs - 20 * 3600 * 1000).toISOString(),
  );

  // Recently revoked session
  insSess.run(
    fakeHash('marina-revoked'),
    marina.id,
    'seed-sess-marina-old-win',
    '201.18.77.109',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0',
    'Firefox · Windows',
    new Date(nowMs - 3 * 24 * 3600 * 1000).toISOString(),
    new Date(nowMs + 2 * 24 * 3600 * 1000).toISOString(),
    1,
    new Date(nowMs - 2 * 24 * 3600 * 1000).toISOString(),
    'user_revoked',
    new Date(nowMs - 5 * 24 * 3600 * 1000).toISOString(),
  );

  // Realistic security/login audit events if sparse
  const secEvents = db
    .prepare(
      `SELECT COUNT(*) as c FROM audit_logs
       WHERE actor_user_id = ? AND (action LIKE 'auth.%' OR action LIKE 'user.%')`,
    )
    .get(marina.id) as { c: number };

  if (secEvents.c < 3) {
    writeAuditLog({
      actorUserId: marina.id,
      actorName: marina.name,
      action: 'auth.login_2fa',
      entityType: 'user',
      entityId: marina.id,
      ip: '189.45.120.42',
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1',
      after: { totp_verified: true, mode: 'rfc6238_totp' },
      createdAt: new Date(nowMs - 2 * 24 * 3600 * 1000).toISOString(),
    });
    writeAuditLog({
      actorUserId: marina.id,
      actorName: marina.name,
      action: 'auth.session_revoked',
      entityType: 'user',
      entityId: marina.id,
      ip: '189.45.120.42',
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      after: { device_label: 'Firefox · Windows', is_current: false },
      createdAt: new Date(nowMs - 49 * 3600 * 1000).toISOString(),
    });
    writeAuditLog({
      actorUserId: marina.id,
      actorName: marina.name,
      action: 'user.totp_confirmed',
      entityType: 'user',
      entityId: marina.id,
      ip: '177.90.44.18',
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      after: { totp_enabled: true },
      createdAt: new Date(nowMs - 4 * 24 * 3600 * 1000).toISOString(),
    });
  }
}

export function clearDatabaseForProduction(): void {
  initSchema();

  const clearTx = db.transaction(() => {
    dropAuditImmutabilityTriggers();
    db.prepare(`DELETE FROM protocol_counters`).run();
    db.prepare(`DELETE FROM idempotency_keys`).run();
    db.prepare(`DELETE FROM refresh_tokens`).run();
    db.prepare(`DELETE FROM audit_logs`).run();
    db.prepare(`DELETE FROM notifications`).run();
    db.prepare(`DELETE FROM request_events`).run();
    db.prepare(`DELETE FROM messages`).run();
    db.prepare(`DELETE FROM request_attachments`).run();
    db.prepare(`DELETE FROM requests`).run();
    db.prepare(`DELETE FROM request_type_fields`).run();
    db.prepare(`DELETE FROM request_types`).run();
    db.prepare(`DELETE FROM form_submissions`).run();
    db.prepare(`DELETE FROM native_forms`).run();
    db.prepare(`DELETE FROM outbox_emails`).run();
    db.prepare(`DELETE FROM email_templates`).run();
    db.prepare(`DELETE FROM fiscal_tasks`).run();
    db.prepare(`DELETE FROM obligation_reminders`).run();
    db.prepare(`DELETE FROM smart_inbox_items`).run();
    db.prepare(`DELETE FROM document_models`).run();
    db.prepare(`DELETE FROM client_obligations`).run();
    db.prepare(`DELETE FROM obligation_templates`).run();
    db.prepare(`DELETE FROM document_pendencies`).run();
    db.prepare(`DELETE FROM document_share_events`).run();
    db.prepare(`DELETE FROM document_shares`).run();
    db.prepare(`DELETE FROM documents`).run();
    db.prepare(`DELETE FROM client_onboarding_steps`).run();
    db.prepare(`DELETE FROM client_import_batches`).run();
    db.prepare(`DELETE FROM client_notes`).run();
    db.prepare(`DELETE FROM client_permissions`).run();
    db.prepare(`DELETE FROM client_assignments`).run();
    db.prepare(`DELETE FROM client_partners`).run();
    db.prepare(`DELETE FROM client_users`).run();
    db.prepare(`DELETE FROM clients`).run();
    db.prepare(`UPDATE departments SET manager_id = NULL`).run();
    db.prepare(`DELETE FROM employees`).run();
    db.prepare(`DELETE FROM departments`).run();
    db.prepare(`DELETE FROM users`).run();
    db.prepare(`DELETE FROM tenants WHERE id != 'default'`).run();
    db.prepare(
      `UPDATE office_config SET demo_mode = 0, demo_totp_code = NULL WHERE id = 'default'`,
    ).run();
  });

  clearTx();
  ensureAuditImmutabilityTriggers();

  if (fs.existsSync(UPLOADS_DIR)) {
    for (const file of fs.readdirSync(UPLOADS_DIR)) {
      const target = path.resolve(UPLOADS_DIR, file);
      if (target.startsWith(UPLOADS_DIR + path.sep) && fs.statSync(target).isFile()) {
        fs.unlinkSync(target);
      }
    }
  }
}

export function resetAndReseedDatabase(actor?: { user_id: string; name: string }): void {
  clearDatabaseForProduction();
  populateDemoDataset();
  ensureSeededSecuritySessions();

  if (actor) {
    writeAuditLog({
      actorUserId: actor.user_id,
      actorName: actor.name,
      action: 'system.demo_reseeded',
      entityType: 'office',
      entityId: 'default',
      after: { restored_at: new Date().toISOString() },
    });
  }
}
