import { validateDocument } from './domain';
import type {
  ClientOnboardingStep,
  ClientOnboardingSummaryItem,
  CompanySize,
  CsvImportPreviewResponse,
  CsvImportPreviewRow,
  DocumentType,
  OnboardingHubSummary,
  OnboardingStatus,
  OnboardingStepCategory,
  OnboardingStepStatus,
  TaxRegime,
} from '../types/crm';

export const ONBOARDING_STATUS_LABELS: Record<OnboardingStatus, string> = {
  NOT_STARTED: 'Não iniciado',
  IN_PROGRESS: 'Em andamento',
  COMPLETED: 'Concluído',
};

export const ONBOARDING_STEP_STATUS_LABELS: Record<OnboardingStepStatus, string> = {
  PENDING: 'Pendente',
  DONE: 'Concluída',
  SKIPPED: 'Dispensada',
};

export const ONBOARDING_CATEGORY_LABELS: Record<OnboardingStepCategory, string> = {
  CONTRATO: 'Contrato',
  DOCUMENTOS: 'Documentos',
  ACESSOS: 'Acessos e Procurações',
  FISCAL: 'Parametrização Fiscal',
  PORTAL: 'Portal do Cliente',
};

export interface OnboardingTemplateStep {
  code: string;
  title: string;
  description: string;
  category: OnboardingStepCategory;
  required: boolean;
  due_offset_days: number;
  sort_order: number;
}

const VALID_REGIMES = new Set<TaxRegime>([
  'SIMPLES',
  'PRESUMIDO',
  'REAL',
  'MEI',
  'PF',
]);

const VALID_SIZES = new Set<CompanySize>([
  'MEI',
  'ME',
  'EPP',
  'MEDIO',
  'GRANDE',
]);

export function buildDefaultOnboardingTemplate(
  taxRegime: TaxRegime,
): OnboardingTemplateStep[] {
  const base: OnboardingTemplateStep[] = [
    {
      code: 'CONTRACT_SIGNED',
      title: 'Contrato de prestação de serviços assinado',
      description:
        'Confirmar assinatura digital do contrato, honorários e escopo mensal.',
      category: 'CONTRATO',
      required: true,
      due_offset_days: 2,
      sort_order: 10,
    },
    {
      code: 'BASE_DOCS',
      title:
        taxRegime === 'PF'
          ? 'Documento de identificação e comprovante de endereço'
          : 'Contrato social consolidado / cartão CNPJ e documentos dos sócios',
      description:
        'Arquivar documentação societária atualizada no Cofre de Documentos.',
      category: 'DOCUMENTOS',
      required: true,
      due_offset_days: 4,
      sort_order: 20,
    },
    {
      code: 'ECAC_ACCESS',
      title: 'Procuração eletrônica / acesso e-CAC ativo',
      description:
        'Validar procuração na Receita Federal e certificado digital (quando aplicável).',
      category: 'ACESSOS',
      required: true,
      due_offset_days: 5,
      sort_order: 30,
    },
  ];

  const regimeSpecific: OnboardingTemplateStep[] = [];
  if (taxRegime === 'MEI') {
    regimeSpecific.push(
      {
        code: 'MEI_CCMEI',
        title: 'Emissão do CCMEI e conferência do limite anual',
        description:
          'Conferir enquadramento MEI, CNAEs permitidos e teto proporcional de receita.',
        category: 'FISCAL',
        required: true,
        due_offset_days: 6,
        sort_order: 40,
      },
      {
        code: 'MEI_DAS',
        title: 'Parametrização das guias mensais DAS-MEI',
        description:
          'Validar geração recorrente no calendário fiscal e avisos automáticos.',
        category: 'FISCAL',
        required: true,
        due_offset_days: 7,
        sort_order: 50,
      },
    );
  } else if (taxRegime === 'SIMPLES') {
    regimeSpecific.push(
      {
        code: 'SIMPLES_PGDAS',
        title: 'Diagnóstico do Simples Nacional e parametrização PGDAS-D',
        description:
          'Conferir histórico dos últimos 12 meses (RBT12), anexos e pendências na RFB.',
        category: 'FISCAL',
        required: true,
        due_offset_days: 6,
        sort_order: 40,
      },
      {
        code: 'CITY_NFSE',
        title: 'Acesso à prefeitura / emissor de NFS-e e NF-e',
        description:
          'Validar credenciais municipais/estaduais para captura e conferência de notas.',
        category: 'ACESSOS',
        required: true,
        due_offset_days: 7,
        sort_order: 50,
      },
      {
        code: 'DP_PROLABORE',
        title: 'Alinhamento de folha, pró-labore e eSocial',
        description:
          'Coletar dados de funcionários ativos, férias em aberto e sócios com pró-labore.',
        category: 'DOCUMENTOS',
        required: false,
        due_offset_days: 10,
        sort_order: 60,
      },
    );
  } else if (taxRegime === 'PRESUMIDO' || taxRegime === 'REAL') {
    regimeSpecific.push(
      {
        code: 'OPENING_BALANCE',
        title: 'Balancete e razão de abertura do exercício',
        description:
          'Receber saldos iniciais, plano de contas e conciliações do contador anterior.',
        category: 'DOCUMENTOS',
        required: true,
        due_offset_days: 7,
        sort_order: 40,
      },
      {
        code: 'SPED_SETUP',
        title: 'Habilitação de obrigações SPED / EFD Contribuições',
        description:
          'Configurar escrituração digital, EFD-Reinf, DCTFWeb e certificados de envio.',
        category: 'FISCAL',
        required: true,
        due_offset_days: 10,
        sort_order: 50,
      },
      {
        code: 'TAX_CALENDAR_RULES',
        title: 'Parametrização de apuração IRPJ/CSLL, PIS/COFINS e ICMS/ISS',
        description:
          'Conferir alíquotas, benefícios fiscais e prazos no calendário fiscal.',
        category: 'FISCAL',
        required: true,
        due_offset_days: 12,
        sort_order: 60,
      },
    );
  } else {
    regimeSpecific.push(
      {
        code: 'PF_IRPF_PREV',
        title: 'Declaração de IRPF do exercício anterior',
        description:
          'Obter última declaração e recibo para continuidade patrimonial.',
        category: 'DOCUMENTOS',
        required: true,
        due_offset_days: 6,
        sort_order: 40,
      },
      {
        code: 'PF_CARNE_LEAO',
        title: 'Configuração de Carnê-Leão e livro-caixa',
        description:
          'Definir rotina mensal de recebimentos, deduções e emissão de DARF.',
        category: 'FISCAL',
        required: false,
        due_offset_days: 9,
        sort_order: 50,
      },
    );
  }

  const closing: OnboardingTemplateStep[] = [
    {
      code: 'PORTAL_WELCOME',
      title: 'Acesso ao Portal do Cliente e reunião de boas-vindas',
      description:
        'Confirmar primeiro acesso do cliente, envio de documentos e canais de atendimento.',
      category: 'PORTAL',
      required: true,
      due_offset_days: 14,
      sort_order: 90,
    },
  ];

  return [...base, ...regimeSpecific, ...closing];
}

export interface OnboardingProgressStats {
  total_steps: number;
  done_steps: number;
  skipped_steps: number;
  pending_steps: number;
  required_pending: number;
  overdue_steps: number;
  progress_pct: number;
  onboarding_status: OnboardingStatus;
  next_due_date: string | null;
}

export function computeOnboardingProgress(
  steps: Array<Pick<ClientOnboardingStep, 'status' | 'required' | 'due_date'>>,
  todayIso: string = new Date().toISOString().slice(0, 10),
): OnboardingProgressStats {
  const total = steps.length;
  if (total === 0) {
    return {
      total_steps: 0,
      done_steps: 0,
      skipped_steps: 0,
      pending_steps: 0,
      required_pending: 0,
      overdue_steps: 0,
      progress_pct: 0,
      onboarding_status: 'NOT_STARTED',
      next_due_date: null,
    };
  }

  let done = 0;
  let skipped = 0;
  let pending = 0;
  let requiredPending = 0;
  let overdue = 0;
  let nextDueDate: string | null = null;

  for (const s of steps) {
    if (s.status === 'DONE') {
      done += 1;
    } else if (s.status === 'SKIPPED') {
      skipped += 1;
    } else {
      pending += 1;
      if (s.required) requiredPending += 1;
      if (s.due_date) {
        const d = s.due_date.slice(0, 10);
        if (d < todayIso) overdue += 1;
        if (!nextDueDate || d < nextDueDate) nextDueDate = d;
      }
    }
  }

  const resolved = done + skipped;
  const progressPct = Math.round((resolved / total) * 100);

  let status: OnboardingStatus = 'IN_PROGRESS';
  if (resolved === 0) status = 'NOT_STARTED';
  else if (pending === 0) status = 'COMPLETED';

  return {
    total_steps: total,
    done_steps: done,
    skipped_steps: skipped,
    pending_steps: pending,
    required_pending: requiredPending,
    overdue_steps: overdue,
    progress_pct: progressPct,
    onboarding_status: status,
    next_due_date: nextDueDate,
  };
}

export function summarizeOnboardingHub(
  items: ClientOnboardingSummaryItem[],
): OnboardingHubSummary {
  if (items.length === 0) {
    return {
      total_clients: 0,
      completed: 0,
      in_progress: 0,
      not_started: 0,
      overdue_clients: 0,
      avg_progress_pct: 0,
    };
  }

  let completed = 0;
  let inProgress = 0;
  let notStarted = 0;
  let overdueClients = 0;
  let sumPct = 0;

  for (const item of items) {
    if (item.onboarding_status === 'COMPLETED') completed += 1;
    else if (item.onboarding_status === 'IN_PROGRESS') inProgress += 1;
    else notStarted += 1;

    if (item.overdue_steps > 0) overdueClients += 1;
    sumPct += item.progress_pct;
  }

  return {
    total_clients: items.length,
    completed,
    in_progress: inProgress,
    not_started: notStarted,
    overdue_clients: overdueClients,
    avg_progress_pct: Math.round(sumPct / items.length),
  };
}

function normalizeSearch(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export type OnboardingStatusFilter =
  | 'ALL'
  | 'IN_PROGRESS'
  | 'NOT_STARTED'
  | 'COMPLETED'
  | 'OVERDUE';

export function filterOnboardingClients(
  items: ClientOnboardingSummaryItem[],
  opts: {
    status?: OnboardingStatusFilter;
    regime?: string;
    query?: string;
  },
): ClientOnboardingSummaryItem[] {
  const statusFilter = opts.status || 'ALL';
  const regimeFilter = opts.regime || 'ALL';
  const q = normalizeSearch(opts.query || '');

  return items.filter((item) => {
    if (statusFilter === 'OVERDUE' && item.overdue_steps <= 0) return false;
    if (
      statusFilter !== 'ALL' &&
      statusFilter !== 'OVERDUE' &&
      item.onboarding_status !== statusFilter
    ) {
      return false;
    }
    if (regimeFilter !== 'ALL' && item.tax_regime !== regimeFilter) {
      return false;
    }
    if (!q) return true;
    const hay = normalizeSearch(
      [item.legal_name, item.trade_name, item.document, item.email].join(' '),
    );
    return hay.includes(q);
  });
}

/* ---- CSV Parsing, Validation & Safe Export ---- */

function detectDelimiter(headerLine: string): ',' | ';' {
  let commas = 0;
  let semis = 0;
  let inQuotes = false;
  for (let i = 0; i < headerLine.length; i++) {
    const ch = headerLine[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch === ',') commas += 1;
    else if (!inQuotes && ch === ';') semis += 1;
  }
  return semis > commas ? ';' : ',';
}

function splitCsvLine(line: string, delimiter: ',' | ';'): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === delimiter) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

const HEADER_ALIASES: Record<string, string> = {
  tipo: 'document_type',
  tipo_documento: 'document_type',
  document_type: 'document_type',
  documento: 'document',
  cnpj_cpf: 'document',
  cpf_cnpj: 'document',
  cnpj: 'document',
  cpf: 'document',
  document: 'document',
  razao_social: 'legal_name',
  legal_name: 'legal_name',
  nome: 'legal_name',
  nome_completo: 'legal_name',
  empresa: 'legal_name',
  nome_fantasia: 'trade_name',
  fantasia: 'trade_name',
  trade_name: 'trade_name',
  regime: 'tax_regime',
  regime_tributario: 'tax_regime',
  tax_regime: 'tax_regime',
  porte: 'company_size',
  company_size: 'company_size',
  email: 'email',
  e_mail: 'email',
  telefone: 'phone',
  phone: 'phone',
  celular: 'phone',
  cidade: 'cidade',
  municipio: 'cidade',
  uf: 'uf',
  estado: 'uf',
  cnae: 'main_cnae',
  cnae_principal: 'main_cnae',
  main_cnae: 'main_cnae',
  observacoes: 'notes',
  observacao: 'notes',
  notas: 'notes',
  notes: 'notes',
};

function normalizeHeaderKey(raw: string): string {
  const slug = normalizeSearch(raw).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return HEADER_ALIASES[slug] || slug;
}

function normalizeRegimeInput(raw: string): TaxRegime | null {
  const val = normalizeSearch(raw).replace(/[^a-z]/g, '');
  if (!val) return 'SIMPLES';
  if (val.includes('simples')) return 'SIMPLES';
  if (val.includes('presum')) return 'PRESUMIDO';
  if (val.includes('real')) return 'REAL';
  if (val === 'mei') return 'MEI';
  if (val === 'pf' || val.includes('fisica')) return 'PF';
  const upper = val.toUpperCase() as TaxRegime;
  return VALID_REGIMES.has(upper) ? upper : null;
}

function normalizeSizeInput(raw: string, regime: TaxRegime): CompanySize {
  const upper = normalizeSearch(raw).toUpperCase().replace(/[^A-Z]/g, '') as CompanySize;
  if (VALID_SIZES.has(upper)) return upper;
  if (regime === 'MEI') return 'MEI';
  return 'ME';
}

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const MAX_CSV_IMPORT_ROWS = 500;

export function parseClientCsv(
  rawCsv: string,
  existingDocuments: string[] = [],
): CsvImportPreviewResponse {
  const cleaned = String(rawCsv || '').replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    return {
      rows: [],
      summary: { total_rows: 0, valid_count: 0, duplicate_count: 0, error_count: 0 },
      delimiter: ';',
    };
  }

  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return {
      rows: [],
      summary: { total_rows: 0, valid_count: 0, duplicate_count: 0, error_count: 0 },
      delimiter: detectDelimiter(lines[0] || ';'),
    };
  }

  const delimiter = detectDelimiter(lines[0]);
  const headers = splitCsvLine(lines[0], delimiter).map(normalizeHeaderKey);
  const existingSet = new Set(
    existingDocuments.map((d) => String(d || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase()),
  );
  const seenInCsv = new Set<string>();

  const rows: CsvImportPreviewRow[] = [];
  const dataLines = lines.slice(1, MAX_CSV_IMPORT_ROWS + 1);

  for (let i = 0; i < dataLines.length; i++) {
    const cells = splitCsvLine(dataLines[i], delimiter);
    const rec: Record<string, string> = {};
    headers.forEach((key, idx) => {
      if (key) rec[key] = cells[idx] || '';
    });

    const rawDoc = (rec.document || '').trim();
    const docStripped = rawDoc.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    const rawType = (rec.document_type || '').trim().toUpperCase();
    const documentType: DocumentType =
      rawType === 'CPF' || (!rawType && docStripped.length === 11) ? 'CPF' : 'CNPJ';

    const errors: string[] = [];
    const docCheck = validateDocument(documentType, rawDoc);
    if (!docCheck.valid) {
      errors.push(docCheck.error || 'CPF/CNPJ inválido.');
    }

    const legalName = (rec.legal_name || '').trim();
    if (!legalName) errors.push('Razão social / nome é obrigatório.');

    const email = (rec.email || '').trim().toLowerCase();
    if (!email || !SIMPLE_EMAIL_RE.test(email)) {
      errors.push('E-mail inválido ou ausente.');
    }

    const regimeParsed = normalizeRegimeInput(rec.tax_regime || '');
    const taxRegime: TaxRegime = regimeParsed || 'SIMPLES';
    if (!regimeParsed) {
      errors.push('Regime tributário inválido (use SIMPLES, PRESUMIDO, REAL, MEI ou PF).');
    }

    const companySize = normalizeSizeInput(rec.company_size || '', taxRegime);
    const uf = (rec.uf || '').trim().toUpperCase().slice(0, 2);

    const isDuplicate =
      docCheck.valid &&
      (existingSet.has(docCheck.normalized) || seenInCsv.has(docCheck.normalized));

    let status: CsvImportPreviewRow['status'] = 'VALID';
    if (errors.length > 0) status = 'ERROR';
    else if (isDuplicate) status = 'DUPLICATE';

    if (docCheck.valid && status === 'VALID') {
      seenInCsv.add(docCheck.normalized);
    }

    rows.push({
      row_number: i + 2,
      document_type: documentType,
      document: docCheck.valid ? docCheck.normalized : rawDoc,
      legal_name: legalName,
      trade_name: (rec.trade_name || '').trim(),
      tax_regime: taxRegime,
      company_size: companySize,
      email,
      phone: (rec.phone || '').trim(),
      cidade: (rec.cidade || '').trim(),
      uf,
      main_cnae: (rec.main_cnae || '').trim(),
      notes: (rec.notes || '').trim(),
      status,
      errors: isDuplicate && errors.length === 0
        ? [
            existingSet.has(docCheck.normalized)
              ? 'Já existe um cliente cadastrado com este CPF/CNPJ.'
              : 'Documento duplicado dentro deste arquivo CSV.',
          ]
        : errors,
    });
  }

  let validCount = 0;
  let duplicateCount = 0;
  let errorCount = 0;
  for (const r of rows) {
    if (r.status === 'VALID') validCount += 1;
    else if (r.status === 'DUPLICATE') duplicateCount += 1;
    else errorCount += 1;
  }

  return {
    rows,
    summary: {
      total_rows: rows.length,
      valid_count: validCount,
      duplicate_count: duplicateCount,
      error_count: errorCount,
    },
    delimiter,
  };
}

export function escapeCsvCell(value: unknown): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[;"\n\r,]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildClientCsvTemplate(): string {
  const header = [
    'tipo_documento',
    'documento',
    'razao_social',
    'nome_fantasia',
    'regime_tributario',
    'porte',
    'email',
    'telefone',
    'cidade',
    'uf',
    'cnae',
    'observacoes',
  ].join(';');

  const sample1 = [
    'CNPJ',
    '11.222.333/0001-81',
    'Alfa Comércio de Alimentos Ltda',
    'Alfa Alimentos',
    'SIMPLES',
    'ME',
    'financeiro@alfaalimentos.com.br',
    '(41) 3333-4444',
    'Curitiba',
    'PR',
    '4711-3/02',
    'Cliente vindo de migração',
  ]
    .map(escapeCsvCell)
    .join(';');

  const sample2 = [
    'CPF',
    '529.982.247-25',
    'Ricardo Mendes Arquitetura',
    'RM Arquitetura',
    'PF',
    'MEI',
    'ricardo@rmarquitetura.com.br',
    '(41) 99999-1234',
    'Florianópolis',
    'SC',
    '7111-1/00',
    'Profissional liberal',
  ]
    .map(escapeCsvCell)
    .join(';');

  return `\uFEFF${header}\n${sample1}\n${sample2}\n`;
}
