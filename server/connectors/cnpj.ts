import { normalizeDocument, validateCNPJ } from '../../src/lib/domain';
import type { CompanySize, TaxRegime } from '../../src/types/crm';

export interface CnpjLookupPartner {
  name: string;
  role: string;
  entry_date: string;
}

export interface CnpjLookupResult {
  document: string;
  legal_name: string;
  trade_name: string;
  legal_nature: string;
  main_cnae: string;
  secondary_cnaes: string[];
  opened_at: string;
  email: string;
  phone: string;
  company_size: CompanySize;
  suggested_tax_regime: TaxRegime;
  status_rfb: string;
  address: {
    street: string;
    number: string;
    complement: string;
    neighborhood: string;
    city: string;
    state: string;
    zip_code: string;
  };
  partners: CnpjLookupPartner[];
  source: 'brasilapi' | 'receitaws';
  cached: boolean;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const CACHE_TTL_MS = 15 * 60 * 1000;
const LOOKUP_TIMEOUT_MS = 8000;
const cnpjCache = new Map<string, { expiresAt: number; data: Omit<CnpjLookupResult, 'cached'> }>();

export function clearCnpjLookupCache(): void {
  cnpjCache.clear();
}

function mapCompanySize(rawPorte: unknown, isMei: boolean): CompanySize {
  if (isMei) return 'MEI';
  const text = String(rawPorte || '').toUpperCase();
  if (text.includes('MEI')) return 'MEI';
  if (text.includes('EPP') || text.includes('PEQUENO')) return 'EPP';
  if (text.includes('MICRO') || text === 'ME' || text === '01') return 'ME';
  if (text.includes('MEDIO') || text.includes('MÉDIO')) return 'MEDIO';
  if (text.includes('GRANDE') || text.includes('DEMAIS') || text === '05') return 'GRANDE';
  return 'ME';
}

function normalizeBrasilApi(cnpj: string, payload: Record<string, any>): Omit<CnpjLookupResult, 'cached'> {
  const isMei = Boolean(payload.opcao_pelo_mei);
  const isSimples = Boolean(payload.opcao_pelo_simples);
  const mainCnaeCode = payload.cnae_fiscal ? String(payload.cnae_fiscal) : '';
  const mainCnaeDesc = payload.cnae_fiscal_descricao ? String(payload.cnae_fiscal_descricao) : '';
  const mainCnae = mainCnaeCode && mainCnaeDesc ? `${mainCnaeCode} - ${mainCnaeDesc}` : mainCnaeCode || mainCnaeDesc;

  const secondaryCnaes: string[] = Array.isArray(payload.cnaes_secundarios)
    ? payload.cnaes_secundarios
        .map((item: any) =>
          item?.codigo && item?.descricao
            ? `${item.codigo} - ${item.descricao}`
            : String(item?.codigo || item?.descricao || '').trim(),
        )
        .filter(Boolean)
    : [];

  const partners: CnpjLookupPartner[] = Array.isArray(payload.qsa)
    ? payload.qsa
        .map((p: any) => ({
          name: String(p?.nome_socio || '').trim(),
          role: String(p?.qualificacao_socio || 'Sócio').trim(),
          entry_date: String(p?.data_entrada_sociedade || '').trim(),
        }))
        .filter((p: CnpjLookupPartner) => Boolean(p.name))
    : [];

  return {
    document: cnpj,
    legal_name: String(payload.razao_social || '').trim(),
    trade_name: String(payload.nome_fantasia || payload.razao_social || '').trim(),
    legal_nature: String(payload.natureza_juridica || '').trim(),
    main_cnae: mainCnae,
    secondary_cnaes: secondaryCnaes,
    opened_at: String(payload.data_inicio_atividade || '').trim(),
    email: String(payload.email || '').trim().toLowerCase(),
    phone: String(payload.ddd_telefone_1 || payload.ddd_telefone_2 || '').trim(),
    company_size: mapCompanySize(payload.porte, isMei),
    suggested_tax_regime: isMei ? 'MEI' : isSimples ? 'SIMPLES' : 'PRESUMIDO',
    status_rfb: String(payload.descricao_situacao_cadastral || 'ATIVA').trim(),
    address: {
      street: [payload.descricao_tipo_de_logradouro, payload.logradouro].filter(Boolean).join(' ').trim(),
      number: String(payload.numero || '').trim(),
      complement: String(payload.complemento || '').trim(),
      neighborhood: String(payload.bairro || '').trim(),
      city: String(payload.municipio || '').trim(),
      state: String(payload.uf || '').trim().toUpperCase(),
      zip_code: String(payload.cep || '').trim(),
    },
    partners,
    source: 'brasilapi',
  };
}

function normalizeReceitaWs(cnpj: string, payload: Record<string, any>): Omit<CnpjLookupResult, 'cached'> {
  const mainActivity = Array.isArray(payload.atividade_principal) ? payload.atividade_principal[0] : null;
  const mainCnae = mainActivity
    ? `${mainActivity.code || ''} - ${mainActivity.text || ''}`.replace(/^\s*-\s*|\s*-\s*$/g, '').trim()
    : '';
  const secondaryCnaes: string[] = Array.isArray(payload.atividades_secundarias)
    ? payload.atividades_secundarias
        .map((a: any) => `${a?.code || ''} - ${a?.text || ''}`.replace(/^\s*-\s*|\s*-\s*$/g, '').trim())
        .filter(Boolean)
    : [];

  const partners: CnpjLookupPartner[] = Array.isArray(payload.qsa)
    ? payload.qsa
        .map((p: any) => ({
          name: String(p?.nome || '').trim(),
          role: String(p?.qual || 'Sócio').trim(),
          entry_date: '',
        }))
        .filter((p: CnpjLookupPartner) => Boolean(p.name))
    : [];

  const isSimples = Boolean(payload.simples?.optante);
  const isMei = Boolean(payload.simei?.optante);

  return {
    document: cnpj,
    legal_name: String(payload.nome || '').trim(),
    trade_name: String(payload.fantasia || payload.nome || '').trim(),
    legal_nature: String(payload.natureza_juridica || '').trim(),
    main_cnae: mainCnae,
    secondary_cnaes: secondaryCnaes,
    opened_at: String(payload.abertura || '').trim(),
    email: String(payload.email || '').trim().toLowerCase(),
    phone: String(payload.telefone || '').trim(),
    company_size: mapCompanySize(payload.porte, isMei),
    suggested_tax_regime: isMei ? 'MEI' : isSimples ? 'SIMPLES' : 'PRESUMIDO',
    status_rfb: String(payload.situacao || 'ATIVA').trim(),
    address: {
      street: String(payload.logradouro || '').trim(),
      number: String(payload.numero || '').trim(),
      complement: String(payload.complemento || '').trim(),
      neighborhood: String(payload.bairro || '').trim(),
      city: String(payload.municipio || '').trim(),
      state: String(payload.uf || '').trim().toUpperCase(),
      zip_code: String(payload.cep || '').trim(),
    },
    partners,
    source: 'receitaws',
  };
}

async function fetchJsonWithTimeout(
  url: string,
  fetcher: FetchLike,
): Promise<{ ok: boolean; status: number; body: Record<string, any> | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT_MS);
  try {
    const res = await fetcher(url, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'ContaCRM/1.0' },
      signal: controller.signal,
    });
    const body = (await res.json().catch(() => null)) as Record<string, any> | null;
    return { ok: res.ok, status: res.status, body };
  } catch {
    return { ok: false, status: 503, body: null };
  } finally {
    clearTimeout(timer);
  }
}

export async function lookupCnpj(
  rawCnpj: string,
  fetcher: FetchLike = fetch,
): Promise<{ ok: true; data: CnpjLookupResult } | { ok: false; status: number; detail: string }> {
  const cnpj = normalizeDocument(rawCnpj);
  if (!validateCNPJ(cnpj)) {
    return { ok: false, status: 422, detail: 'CNPJ inválido. Verifique os 14 dígitos informados.' };
  }

  const cached = cnpjCache.get(cnpj);
  if (cached && cached.expiresAt > Date.now()) {
    return { ok: true, data: { ...cached.data, cached: true } };
  }

  const brasilApi = await fetchJsonWithTimeout(
    `https://brasilapi.com.br/api/cnpj/v1/${encodeURIComponent(cnpj)}`,
    fetcher,
  );
  if (brasilApi.ok && brasilApi.body && brasilApi.body.razao_social) {
    const normalized = normalizeBrasilApi(cnpj, brasilApi.body);
    cnpjCache.set(cnpj, { expiresAt: Date.now() + CACHE_TTL_MS, data: normalized });
    return { ok: true, data: { ...normalized, cached: false } };
  }

  const receitaWs = await fetchJsonWithTimeout(
    `https://receitaws.com.br/v1/cnpj/${encodeURIComponent(cnpj)}`,
    fetcher,
  );
  if (receitaWs.ok && receitaWs.body && receitaWs.body.status !== 'ERROR' && receitaWs.body.nome) {
    const normalized = normalizeReceitaWs(cnpj, receitaWs.body);
    cnpjCache.set(cnpj, { expiresAt: Date.now() + CACHE_TTL_MS, data: normalized });
    return { ok: true, data: { ...normalized, cached: false } };
  }

  if (brasilApi.status === 404 || receitaWs.status === 404) {
    return { ok: false, status: 404, detail: 'CNPJ não encontrado na base pública da Receita Federal.' };
  }

  return {
    ok: false,
    status: 502,
    detail: 'Serviços públicos de consulta CNPJ (BrasilAPI/ReceitaWS) temporariamente indisponíveis.',
  };
}
