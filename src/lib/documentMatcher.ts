import type { DocumentModelKind } from '../types/crm';

export interface MatcherModelInput {
  id: string;
  code: string;
  name: string;
  doc_kind: DocumentModelKind;
  linked_template_id: string | null;
  vault_folder_name: string | null;
  identifier_keywords: string[];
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

function normalizeAlnumDoc(raw: string): string {
  return raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

function normalizeForSearch(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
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

export function extractCnpjOrCpf(text: string, customRegex?: string | null): string | null {
  const custom = tryCustomRegex(text, customRegex);
  if (custom) return normalizeAlnumDoc(custom);

  // Formatted numeric or RFB 2026 alphanumeric CNPJ: XX.XXX.XXX/XXXX-XX
  const formattedCnpj = /\b[A-Z0-9]{2}\.[A-Z0-9]{3}\.[A-Z0-9]{3}\/[A-Z0-9]{4}-\d{2}\b/i.exec(text);
  if (formattedCnpj) return normalizeAlnumDoc(formattedCnpj[0]);

  // Formatted CPF: XXX.XXX.XXX-XX
  const formattedCpf = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/.exec(text);
  if (formattedCpf) return normalizeAlnumDoc(formattedCpf[0]);

  // Unformatted 14-digit CNPJ near label
  const labeledCnpj = /(?:cnpj|inscricao|identificacao)[^\w]{0,12}([A-Z0-9]{12}\d{2})/i.exec(text);
  if (labeledCnpj) return normalizeAlnumDoc(labeledCnpj[1]);

  // Raw 14 digits standalone
  const raw14 = /\b(\d{14})\b/.exec(text);
  if (raw14) return raw14[1];

  return null;
}

export function extractCompetence(text: string, filename: string, customRegex?: string | null): string | null {
  const combined = `${text} ${filename}`;
  const custom = tryCustomRegex(combined, customRegex);
  if (custom) {
    const normalized = normalizeCompetenceToken(custom);
    if (normalized) return normalized;
  }

  // Labeled competence first (e.g., "Competência: 11/2026" or "PA: 11/2026")
  const labeled =
    /(?:compet[eê]ncia|per[ií]odo(?:\s+de\s+apura[cç][aã]o)?|ref(?:er[eê]ncia)?|pa)\s*[:\-]?\s*(\d{2}[/-]\d{4}|\d{4}[/-]\d{2})/i.exec(
      text,
    );
  if (labeled) {
    const norm = normalizeCompetenceToken(labeled[1]);
    if (norm) return norm;
  }

  // MM/YYYY or MM-YYYY or YYYY-MM in text or filename
  const anyMatch = /\b(20\d{2}[-/](?:0[1-9]|1[0-2])|(?:0[1-9]|1[0-2])[-/_]20\d{2})\b/.exec(combined);
  if (anyMatch) {
    const norm = normalizeCompetenceToken(anyMatch[1]);
    if (norm) return norm;
  }

  // Compact MMYYYY in filename (e.g., GFD_112026_Atlas.pdf)
  const compact = /(?:^|[^0-9])(0[1-9]|1[0-2])(20\d{2})(?:[^0-9]|$)/.exec(filename);
  if (compact) {
    return `${compact[2]}-${compact[1]}`;
  }

  return null;
}

function normalizeCompetenceToken(raw: string): string | null {
  const clean = raw.trim().replace(/_/g, '-');
  const ymd = /^(20\d{2})[-/](0[1-9]|1[0-2])$/.exec(clean);
  if (ymd) return `${ymd[1]}-${ymd[2]}`;
  const mdy = /^(0[1-9]|1[0-2])[-/](20\d{2})$/.exec(clean);
  if (mdy) return `${mdy[2]}-${mdy[1]}`;
  return null;
}

export function extractDueDate(text: string, customRegex?: string | null): string | null {
  const custom = tryCustomRegex(text, customRegex);
  if (custom) {
    const iso = normalizeDateToken(custom);
    if (iso) return iso;
  }

  // Prefer date near "Vencimento" / "Pagar até"
  const labeled =
    /(?:vencimento|pagar\s+at[eé]|data\s+limite|vence\s+em)\s*[:\-]?\s*(\d{2}[/-]\d{2}[/-]20\d{2}|20\d{2}-\d{2}-\d{2})/i.exec(
      text,
    );
  if (labeled) {
    const iso = normalizeDateToken(labeled[1]);
    if (iso) return iso;
  }

  const anyDate = /\b(\d{2}\/\d{2}\/20\d{2})\b/.exec(text);
  if (anyDate) {
    return normalizeDateToken(anyDate[1]);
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

export function extractAmountCents(text: string, customRegex?: string | null): number | null {
  const custom = tryCustomRegex(text, customRegex);
  if (custom) {
    const cents = parseBrlCents(custom);
    if (cents !== null) return cents;
  }

  const labeled =
    /(?:valor\s+(?:total|a\s+pagar|do\s+documento|da\s+guia|principal)|total\s+a\s+recolher|total)\s*[:\-]?\s*(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})/i.exec(
      text,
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

function parseBrlCents(raw: string): number | null {
  const cleaned = raw.replace(/R\$/gi, '').trim().replace(/\./g, '').replace(',', '.');
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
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

  // 1. Identify Document Model
  let matchedModel: MatcherModelInput | null = null;
  let bestModelHits = 0;
  for (const model of models) {
    if (!model.active) continue;
    let hits = 0;
    const codeNorm = normalizeForSearch(model.code);
    if (codeNorm.length >= 2 && new RegExp(`\\b${codeNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(haystack)) {
      hits += 2;
    }
    for (const kw of model.identifier_keywords || []) {
      const k = normalizeForSearch(kw).trim();
      if (k && haystack.includes(k)) {
        hits += 2;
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

  // 2. Extract fields (using model custom regexes if present)
  const extractedCnpj = extractCnpjOrCpf(`${extractedText} ${filename}`, matchedModel?.cnpj_regex);
  const extractedCompetence = extractCompetence(extractedText, filename, matchedModel?.competence_regex);
  const extractedDueDate = extractDueDate(extractedText, matchedModel?.due_date_regex);
  const extractedAmountCents = extractAmountCents(extractedText, matchedModel?.amount_regex);

  // 3. Match Client by CNPJ/CPF first, then fallback by trade/legal name in filename or text
  let matchedClient: MatcherClientInput | null = null;
  if (extractedCnpj) {
    matchedClient =
      clients.find((c) => normalizeAlnumDoc(c.document) === extractedCnpj) || null;
    if (matchedClient) {
      score += 35;
      signals.push(`CNPJ/CPF ${extractedCnpj} casado com ${matchedClient.trade_name || matchedClient.legal_name}`);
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

    // Prefer open obligation first; otherwise pick already-published one (rectification!)
    matchedObligation =
      candidates.find((o) => o.status !== 'done') ||
      candidates[0] ||
      null;

    if (matchedObligation) {
      score += 10;
      isRectification = Boolean(matchedObligation.published_to_client_at || matchedObligation.status === 'done');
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
