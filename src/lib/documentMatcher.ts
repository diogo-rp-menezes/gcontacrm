import type {
  DocumentFieldMask,
  DocumentFieldRule,
  DocumentModelKind,
} from '../types/crm';

export interface MatcherModelInput {
  id: string;
  code: string;
  name: string;
  doc_kind: DocumentModelKind;
  linked_template_id: string | null;
  vault_folder_name: string | null;
  identifier_keywords: string[];
  field_rules?: DocumentFieldRule[];
  cnpj_regex?: string | null;
  competence_regex?: string | null;
  due_date_regex?: string | null;
  amount_regex?: string | null;
  active: boolean;
}

export interface MatcherClientInput {
  id: string;
  document: string;
  legal_name: string;
  trade_name?: string | null;
}

export interface MatcherObligationInput {
  id: string;
  client_id: string;
  template_id: string;
  code: string;
  competence: string;
  due_date: string;
  status: string;
  published_to_client_at?: string | null;
}

export interface DocumentMatchResult {
  matched_model_id: string | null;
  matched_client_id: string | null;
  matched_obligation_id: string | null;
  is_rectification: boolean;
  extracted_cnpj: string | null;
  extracted_competence: string | null;
  extracted_due_date: string | null;
  extracted_amount_cents: number | null;
  confidence_score: number;
  signals: string[];
}

const PT_MONTHS: Record<string, string> = {
  janeiro: '01',
  jan: '01',
  fevereiro: '02',
  fev: '02',
  marco: '03',
  mar: '03',
  abril: '04',
  abr: '04',
  maio: '05',
  mai: '05',
  junho: '06',
  jun: '06',
  julho: '07',
  jul: '07',
  agosto: '08',
  ago: '08',
  setembro: '09',
  set: '09',
  outubro: '10',
  out: '10',
  novembro: '11',
  nov: '11',
  dezembro: '12',
  dez: '12',
};

const PT_MONTH_PATTERN =
  '(?:janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)';

function normalizeAlnumDoc(raw: string): string {
  return raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

function normalizeForSearch(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tryCustomRegex(text: string, pattern: string | null | undefined): string | null {
  if (!pattern || !pattern.trim()) return null;
  try {
    const rx = new RegExp(pattern, 'i');
    const m = rx.exec(text);
    if (!m) return null;
    return (m[1] || m[0] || '').trim() || null;
  } catch {
    return null;
  }
}

function sliceAfterAnchor(text: string, anchor: string, windowSize = 140): string {
  if (!anchor.trim()) return text;
  const normText = normalizeForSearch(text);
  const normAnchor = normalizeForSearch(anchor).trim();
  const idx = normText.indexOf(normAnchor);
  if (idx === -1) return '';
  return text.slice(idx + normAnchor.length, idx + normAnchor.length + windowSize);
}

function normalizeCompetenceToken(raw: string): string | null {
  const clean = raw.trim().replace(/_/g, '-');
  const ymd = /^(20\d{2})[-/](0[1-9]|1[0-2])$/.exec(clean);
  if (ymd) return `${ymd[1]}-${ymd[2]}`;
  const mdy = /^(0[1-9]|1[0-2])[-/](20\d{2})$/.exec(clean);
  if (mdy) return `${mdy[2]}-${mdy[1]}`;
  const compact = /^(0[1-9]|1[0-2])(20\d{2})$/.exec(clean);
  if (compact) return `${compact[2]}-${compact[1]}`;

  // Portuguese month name: "Março/2024", "Outubro de 2026", "Outubro/2026"
  const norm = normalizeForSearch(clean);
  const ptMatch = new RegExp(`^(${PT_MONTH_PATTERN})(?:\\s+de\\s+|\\s*[/-]\\s*|\\s+)(20\\d{2})$`, 'i').exec(norm);
  if (ptMatch) {
    const mKey = normalizeForSearch(ptMatch[1]);
    const monthNum = PT_MONTHS[mKey];
    if (monthNum) return `${ptMatch[2]}-${monthNum}`;
  }
  return null;
}

function normalizeDateToken(raw: string): string | null {
  const iso = /^(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(raw.trim());
  if (iso) return raw.trim();
  const br = /^(0[1-9]|[12]\d|3[01])[/-](0[1-9]|1[0-2])[/-](20\d{2})$/.exec(raw.trim());
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return null;
}

function parseBrlCents(raw: string): number | null {
  const cleaned = raw.replace(/R\$/gi, '').trim().replace(/\./g, '').replace(',', '.');
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function extractByMask(haystack: string, mask: DocumentFieldMask | undefined): string | null {
  if (!haystack) return null;
  switch (mask) {
    case 'CNPJ_14': {
      const m =
        /\b[A-Z0-9]{2}\.[A-Z0-9]{3}\.[A-Z0-9]{3}\/[A-Z0-9]{4}-\d{2}\b/i.exec(haystack) ||
        /\b(\d{14})\b/.exec(haystack);
      return m ? normalizeAlnumDoc(m[0]) : null;
    }
    case 'CNPJ_ROOT_8': {
      const m = /\b\d{2}\.\d{3}\.\d{3}\b/.exec(haystack) || /\b(\d{8})\b/.exec(haystack);
      return m ? normalizeAlnumDoc(m[0]) : null;
    }
    case 'CPF_11': {
      const m = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/.exec(haystack) || /\b(\d{11})\b/.exec(haystack);
      return m ? normalizeAlnumDoc(m[0]) : null;
    }
    case 'MM/AAAA': {
      const m = /\b(0[1-9]|1[0-2])[/-](20\d{2})\b/.exec(haystack);
      return m ? `${m[2]}-${m[1]}` : null;
    }
    case 'AAAA-MM': {
      const m = /\b(20\d{2})[-/](0[1-9]|1[0-2])\b/.exec(haystack);
      return m ? `${m[1]}-${m[2]}` : null;
    }
    case 'MMAAAA': {
      const m = /(?:^|[^0-9])(0[1-9]|1[0-2])(20\d{2})(?:[^0-9]|$)/.exec(haystack);
      return m ? `${m[2]}-${m[1]}` : null;
    }
    case 'MMMM/AAAA': {
      const m = new RegExp(`\\b(${PT_MONTH_PATTERN})\\s*[/-]\\s*(20\\d{2})\\b`, 'i').exec(
        normalizeForSearch(haystack),
      );
      if (!m) return null;
      const monthNum = PT_MONTHS[normalizeForSearch(m[1])];
      return monthNum ? `${m[2]}-${monthNum}` : null;
    }
    case 'MMMM de AAAA': {
      const m = new RegExp(`\\b(${PT_MONTH_PATTERN})\\s+de\\s+(20\\d{2})\\b`, 'i').exec(
        normalizeForSearch(haystack),
      );
      if (!m) return null;
      const monthNum = PT_MONTHS[normalizeForSearch(m[1])];
      return monthNum ? `${m[2]}-${monthNum}` : null;
    }
    case 'DD/MM/AAAA': {
      const m = /\b((?:0[1-9]|[12]\d|3[01])[/-](?:0[1-9]|1[0-2])[/-]20\d{2})\b/.exec(haystack);
      return m ? normalizeDateToken(m[1]) : null;
    }
    case 'BRL_CURRENCY': {
      const m = /(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/.exec(haystack);
      return m ? m[1] : null;
    }
    default:
      return null;
  }
}

export function extractCnpjOrCpf(
  text: string,
  customRegex?: string | null,
  rules?: DocumentFieldRule[],
): string | null {
  // 1. Apply explicit item-by-item rules first
  for (const rule of rules || []) {
    if (rule.role !== 'cnpj_cpf') continue;
    const region = rule.anchor.trim() ? sliceAfterAnchor(text, rule.anchor, 90) : text;
    if (!region) continue;
    const hit = extractByMask(region, rule.mask || 'CNPJ_14');
    if (hit) return hit;
  }

  const custom = tryCustomRegex(text, customRegex);
  if (custom) return normalizeAlnumDoc(custom);

  // 2. Always prioritize full CNPJ (numeric or RFB 2026 alphanumeric) over employee CPFs
  const formattedCnpj = /\b[A-Z0-9]{2}\.[A-Z0-9]{3}\.[A-Z0-9]{3}\/[A-Z0-9]{4}-\d{2}\b/i.exec(text);
  if (formattedCnpj) return normalizeAlnumDoc(formattedCnpj[0]);

  const labeledCnpj = /(?:cnpj|inscricao|identificacao)[^\w]{0,12}([A-Z0-9]{12}\d{2})/i.exec(text);
  if (labeledCnpj) return normalizeAlnumDoc(labeledCnpj[1]);

  // 3. CNPJ Root (8 digits, e.g., FGTS Digital: "CPF/CNPJ do Empregador 41.238.799")
  const labeledRoot8 =
    /(?:cpf\/cnpj\s+do\s+empregador|cnpj\s+raiz|empregador)[^0-9]{0,24}(\d{2}\.\d{3}\.\d{3}|\d{8})\b/i.exec(
      text,
    );
  if (labeledRoot8) return normalizeAlnumDoc(labeledRoot8[1]);

  const formattedRoot8 = /\b\d{2}\.\d{3}\.\d{3}\b/.exec(text);
  if (formattedRoot8) return normalizeAlnumDoc(formattedRoot8[0]);

  // 4. Raw 14 digits standalone
  const raw14 = /\b(\d{14})\b/.exec(text);
  if (raw14) return raw14[1];

  // 5. Fallback to CPF only if no CNPJ / CNPJ root was found
  const formattedCpf = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/.exec(text);
  if (formattedCpf) return normalizeAlnumDoc(formattedCpf[0]);

  return null;
}

export function extractCompetence(
  text: string,
  filename: string,
  customRegex?: string | null,
  rules?: DocumentFieldRule[],
): string | null {
  const combined = `${text} ${filename}`;

  // 1. Explicit item-by-item competence rules
  for (const rule of rules || []) {
    if (rule.role !== 'competence') continue;
    const region = rule.anchor.trim() ? sliceAfterAnchor(combined, rule.anchor, 90) : combined;
    if (!region) continue;
    const hit = extractByMask(region, rule.mask || 'MM/AAAA');
    if (hit) return hit;
  }

  const custom = tryCustomRegex(combined, customRegex);
  if (custom) {
    const normalized = normalizeCompetenceToken(custom);
    if (normalized) return normalized;
  }

  // 2. Labeled competence (numeric OR Portuguese month name like "Período de Apuração: Março/2024" or "PA:03/2024")
  const normText = normalizeForSearch(text);
  const labeledNumeric =
    /(?:competencia|periodo(?:\s+de\s+apuracao)?|ref(?:erencia)?|pa)\s*[:\-]?\s*(\d{2}[/-]\d{4}|\d{4}[/-]\d{2})/i.exec(
      normText,
    );
  if (labeledNumeric) {
    const norm = normalizeCompetenceToken(labeledNumeric[1]);
    if (norm) return norm;
  }

  const labeledPtMonth = new RegExp(
    `(?:competencia|periodo(?:\\s+de\\s+apuracao)?|folha\\s+mensal|ref(?:erencia)?)\\s*[:\\-]?\\s*(${PT_MONTH_PATTERN}(?:\\s+de\\s+|\\s*[/-]\\s*)20\\d{2})`,
    'i',
  ).exec(normText);
  if (labeledPtMonth) {
    const norm = normalizeCompetenceToken(labeledPtMonth[1]);
    if (norm) return norm;
  }

  // 3. Standalone Portuguese month + year ("Outubro de 2026" in holerites, "Março/2024" in DARF)
  const ptMonthAny = new RegExp(
    `\\b(${PT_MONTH_PATTERN}(?:\\s+de\\s+|\\s*[/-]\\s*)20\\d{2})\\b`,
    'i',
  ).exec(normText);
  if (ptMonthAny) {
    const norm = normalizeCompetenceToken(ptMonthAny[1]);
    if (norm) return norm;
  }

  // 4. Generic MM/YYYY or YYYY-MM
  const anyMatch = /\b(20\d{2}[-/](?:0[1-9]|1[0-2])|(?:0[1-9]|1[0-2])[-/_]20\d{2})\b/.exec(combined);
  if (anyMatch) {
    const norm = normalizeCompetenceToken(anyMatch[1]);
    if (norm) return norm;
  }

  // 5. Compact MMYYYY in filename (e.g. GFD_112026_Atlas.pdf)
  const compact = /(?:^|[^0-9])(0[1-9]|1[0-2])(20\d{2})(?:[^0-9]|$)/.exec(filename);
  if (compact) {
    return `${compact[2]}-${compact[1]}`;
  }

  return null;
}

export function extractDueDate(
  text: string,
  customRegex?: string | null,
  rules?: DocumentFieldRule[],
  docKind?: DocumentModelKind,
): string | null {
  // 1. Explicit item-by-item due date rules
  for (const rule of rules || []) {
    if (rule.role !== 'due_date') continue;
    const region = rule.anchor.trim() ? sliceAfterAnchor(text, rule.anchor, 90) : text;
    if (!region) continue;
    const hit = extractByMask(region, rule.mask || 'DD/MM/AAAA');
    if (hit) return hit;
  }

  const custom = tryCustomRegex(text, customRegex);
  if (custom) {
    const iso = normalizeDateToken(custom);
    if (iso) return iso;
  }

  // 2. Strongly anchored due dates (DARF: "Pagar este documento até", "Data de Vencimento", "Pagar até", GFD: "Pagar este documento até")
  const normText = normalizeForSearch(text);
  const labeled =
    /(?:pagar\s+este\s+documento\s+ate|data\s+de\s+vencimento|pagar\s+ate|vencimento|data\s+limite|vence\s+em)[^0-9]{0,35}(\d{2}[/-]\d{2}[/-]20\d{2}|20\d{2}-\d{2}-\d{2})/i.exec(
      normText,
    );
  if (labeled) {
    const iso = normalizeDateToken(labeled[1]);
    if (iso) return iso;
  }

  // Payroll / accounting reports shouldn't guess admission/emission dates as tax due dates
  if (docKind === 'payroll_doc' || docKind === 'accounting_report') {
    return null;
  }

  const anyDate = /\b(\d{2}\/\d{2}\/20\d{2})\b/.exec(text);
  if (anyDate) {
    return normalizeDateToken(anyDate[1]);
  }

  return null;
}

export function extractAmountCents(
  text: string,
  customRegex?: string | null,
  rules?: DocumentFieldRule[],
): number | null {
  // 1. Explicit item-by-item amount rules
  for (const rule of rules || []) {
    if (rule.role !== 'amount') continue;
    const region = rule.anchor.trim() ? sliceAfterAnchor(text, rule.anchor, 80) : text;
    if (!region) continue;
    const hit = extractByMask(region, rule.mask || 'BRL_CURRENCY');
    if (hit) {
      const cents = parseBrlCents(hit);
      if (cents !== null) return cents;
    }
  }

  const custom = tryCustomRegex(text, customRegex);
  if (custom) {
    const cents = parseBrlCents(custom);
    if (cents !== null) return cents;
  }

  // 2. Anchored amounts (with or without "R$", supporting DARF "Valor Total do Documento 653,39", GFD "Valor a recolher 499,22", Folha "Líquido Geral: 8.419,24")
  const normText = normalizeForSearch(text);
  const labeled =
    /(?:valor\s+total\s+do\s+documento|valor\s+a\s+recolher|valor\s+a\s+pagar|valor\s+da\s+guia|total\s+a\s+recolher|liquido\s+geral|valor\s+total|valor)\s*[:\-]?\s*(?:r\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/i.exec(
      normText,
    );
  if (labeled) {
    return parseBrlCents(labeled[1]);
  }

  const brl = /R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/i.exec(text);
  if (brl) {
    return parseBrlCents(brl[1]);
  }

  return null;
}

function findClientByExtractedDoc(
  clients: MatcherClientInput[],
  extractedDoc: string,
): { client: MatcherClientInput; matchType: 'exact' | 'root8' } | null {
  // Exact 14-digit CNPJ or 11-digit CPF match
  const exact = clients.find((c) => normalizeAlnumDoc(c.document) === extractedDoc);
  if (exact) return { client: exact, matchType: 'exact' };

  // 8-digit CNPJ root match (e.g., FGTS Digital "41.238.799" -> "41238799000136")
  if (extractedDoc.length === 8) {
    const rootMatches = clients.filter((c) => {
      const d = normalizeAlnumDoc(c.document);
      return d.length === 14 && d.startsWith(extractedDoc);
    });
    if (rootMatches.length > 0) {
      // Prefer headquarters (/0001) if multiple branches share the same root
      const hq = rootMatches.find((c) => normalizeAlnumDoc(c.document).slice(8, 12) === '0001');
      return { client: hq || rootMatches[0], matchType: 'root8' };
    }
  }

  return null;
}

export function matchDocumentToObligation(params: {
  filename: string;
  extractedText: string;
  models: MatcherModelInput[];
  clients: MatcherClientInput[];
  obligations: MatcherObligationInput[];
}): DocumentMatchResult {
  const { filename, extractedText, models, clients, obligations } = params;
  const signals: string[] = [];
  let score = 0;

  const normText = normalizeForSearch(extractedText);
  const normFilename = normalizeForSearch(filename);
  const haystack = `${normFilename} ${normText}`;

  // 1. Identify Document Model (using both field_rules[role=model_identifier] and identifier_keywords)
  let matchedModel: MatcherModelInput | null = null;
  let bestModelHits = 0;
  for (const model of models) {
    if (!model.active) continue;
    let hits = 0;
    const codeNorm = normalizeForSearch(model.code);
    if (
      codeNorm.length >= 2 &&
      new RegExp(`\\b${escapeRegex(codeNorm)}\\b`, 'i').test(haystack)
    ) {
      hits += 2;
    }
    for (const kw of model.identifier_keywords || []) {
      const k = normalizeForSearch(kw).trim();
      if (k && haystack.includes(k)) {
        hits += k.length >= 12 ? 4 : 2;
      }
    }
    for (const rule of model.field_rules || []) {
      if (rule.role === 'model_identifier' && rule.anchor.trim()) {
        const k = normalizeForSearch(rule.anchor).trim();
        if (k && haystack.includes(k)) {
          hits += 5;
        }
      }
    }
    if (hits > bestModelHits) {
      bestModelHits = hits;
      matchedModel = model;
    }
  }

  if (matchedModel) {
    score += 35;
    signals.push(`Modelo ${matchedModel.code} identificado`);
  }

  // 2. Extract fields using matched model's field_rules & custom regexes
  const rules = matchedModel?.field_rules || [];
  const extractedCnpj = extractCnpjOrCpf(
    `${extractedText} ${filename}`,
    matchedModel?.cnpj_regex,
    rules,
  );
  const extractedCompetence = extractCompetence(
    extractedText,
    filename,
    matchedModel?.competence_regex,
    rules,
  );
  const extractedDueDate = extractDueDate(
    extractedText,
    matchedModel?.due_date_regex,
    rules,
    matchedModel?.doc_kind,
  );
  const extractedAmountCents = extractAmountCents(
    extractedText,
    matchedModel?.amount_regex,
    rules,
  );

  // 3. Match Client by CNPJ/CPF (exact or CNPJ Root 8 digits), then fallback by trade/legal name
  let matchedClient: MatcherClientInput | null = null;
  if (extractedCnpj) {
    const found = findClientByExtractedDoc(clients, extractedCnpj);
    if (found) {
      matchedClient = found.client;
      score += 35;
      signals.push(
        found.matchType === 'root8'
          ? `CNPJ Raiz ${extractedCnpj} casado com ${matchedClient.trade_name || matchedClient.legal_name}`
          : `CNPJ/CPF ${extractedCnpj} casado com ${matchedClient.trade_name || matchedClient.legal_name}`,
      );
    }
  }

  if (!matchedClient) {
    for (const c of clients) {
      const trade = normalizeForSearch(c.trade_name || '').trim();
      const legal = normalizeForSearch(c.legal_name || '').trim();
      const firstLegalToken = legal.split(/\s+/).filter((w) => w.length >= 4)[0] || '';
      if (
        (trade.length >= 4 && haystack.includes(trade)) ||
        (legal.length >= 6 && haystack.includes(legal)) ||
        (firstLegalToken.length >= 5 && normFilename.includes(firstLegalToken))
      ) {
        matchedClient = c;
        score += 25;
        signals.push(`Cliente identificado por nome (${c.trade_name || c.legal_name})`);
        break;
      }
    }
  }

  if (extractedCompetence) {
    score += 20;
    signals.push(`Competência ${extractedCompetence}`);
  }

  // 4. Match Obligation in Agenda Fiscal (client + linked template/code + competence)
  let matchedObligation: MatcherObligationInput | null = null;
  let isRectification = false;

  if (matchedClient && matchedModel) {
    const candidates = obligations.filter((o) => {
      if (o.client_id !== matchedClient!.id) return false;
      const sameTemplate = matchedModel!.linked_template_id
        ? o.template_id === matchedModel!.linked_template_id
        : normalizeForSearch(o.code) === normalizeForSearch(matchedModel!.code);
      if (!sameTemplate) return false;
      if (extractedCompetence && o.competence !== extractedCompetence) return false;
      return true;
    });

    matchedObligation =
      candidates.find((o) => o.status !== 'done') ||
      candidates[0] ||
      null;

    if (matchedObligation) {
      score += 10;
      isRectification = Boolean(
        matchedObligation.published_to_client_at || matchedObligation.status === 'done',
      );
      signals.push(
        isRectification
          ? `Obrigação ${matchedObligation.code} (${matchedObligation.competence}) já entregue — modo Retificação`
          : `Obrigação ${matchedObligation.code} (${matchedObligation.competence}) encontrada em aberto`,
      );
    }
  }

  return {
    matched_model_id: matchedModel?.id || null,
    matched_client_id: matchedClient?.id || null,
    matched_obligation_id: matchedObligation?.id || null,
    is_rectification: isRectification,
    extracted_cnpj: extractedCnpj,
    extracted_competence: extractedCompetence,
    extracted_due_date: extractedDueDate,
    extracted_amount_cents: extractedAmountCents,
    confidence_score: Math.min(100, score),
    signals,
  };
}
