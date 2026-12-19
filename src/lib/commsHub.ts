import type {
  BulkEmailResendResult,
  BulkEmailSendResult,
  Client,
  EmailTemplate,
  EmailTemplateCategory,
  EmailTemplatePayload,
  OutboxEmail,
} from '../types/crm';

export const EMAIL_TEMPLATE_CATEGORIES: EmailTemplateCategory[] = [
  'FISCAL',
  'CONTABIL',
  'DP',
  'SOCIETARIO',
  'GERAL',
];

export const EMAIL_TEMPLATE_CATEGORY_LABELS: Record<EmailTemplateCategory, string> = {
  FISCAL: 'Fiscal',
  CONTABIL: 'Contábil',
  DP: 'Depto. Pessoal',
  SOCIETARIO: 'Societário',
  GERAL: 'Geral',
};

export interface TemplateVariableDescriptor {
  token: string;
  label: string;
  example: string;
}

export const TEMPLATE_VARIABLES: TemplateVariableDescriptor[] = [
  { token: '{{cliente}}', label: 'Nome do Cliente', example: 'Pão Quente' },
  { token: '{{razao_social}}', label: 'Razão Social', example: 'Padaria Pão Quente Ltda' },
  { token: '{{cnpj}}', label: 'CNPJ / CPF', example: '12.345.678/0001-95' },
  { token: '{{regime}}', label: 'Regime Tributário', example: 'Simples Nacional' },
  { token: '{{competencia}}', label: 'Competência', example: '12/2026' },
  { token: '{{escritorio}}', label: 'Escritório', example: 'ContaCRM Escritório Contábil' },
];

export interface TemplateRenderContext {
  clientName?: string;
  legalName?: string;
  cnpj?: string;
  taxRegime?: string;
  competence?: string;
  officeName?: string;
}

export function sanitizeEmailSubject(subject: string): string {
  return String(subject || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function renderEmailTemplate(
  rawText: string,
  context: TemplateRenderContext,
  options?: { singleLine?: boolean },
): string {
  const map: Record<string, string> = {
    '{{cliente}}': context.clientName?.trim() || context.legalName?.trim() || 'Cliente',
    '{{razao_social}}': context.legalName?.trim() || context.clientName?.trim() || 'Empresa',
    '{{cnpj}}': context.cnpj?.trim() || 'Não informado',
    '{{regime}}': context.taxRegime?.trim() || 'Regime Padrão',
    '{{competencia}}': context.competence?.trim() || getDefaultCompetenceLabel(),
    '{{escritorio}}': context.officeName?.trim() || 'ContaCRM Escritório Contábil',
  };

  let output = String(rawText || '');
  for (const [token, value] of Object.entries(map)) {
    output = output.split(token).join(value);
  }
  return options?.singleLine ? sanitizeEmailSubject(output) : output.trim();
}

export function getDefaultCompetenceLabel(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const year = now.getFullYear();
  return `${month}/${year}`;
}

export function buildContextFromClient(
  client: Pick<Client, 'trade_name' | 'legal_name' | 'document' | 'tax_regime'> | null | undefined,
  competence?: string,
  officeName?: string,
): TemplateRenderContext {
  return {
    clientName: client ? client.trade_name || client.legal_name : undefined,
    legalName: client?.legal_name,
    cnpj: client?.document,
    taxRegime: client?.tax_regime,
    competence: competence?.trim() || getDefaultCompetenceLabel(),
    officeName: officeName?.trim() || 'ContaCRM Escritório Contábil',
  };
}

export interface CommsHubSummary {
  totalSent: number;
  smtpSent: number;
  localStored: number;
  failed: number;
  activeTemplates: number;
  totalTemplates: number;
  reachableClients: number;
  totalClients: number;
}

export function summarizeCommsHub(
  outbox: OutboxEmail[],
  templates: EmailTemplate[],
  clients: Client[],
): CommsHubSummary {
  let smtpSent = 0;
  let localStored = 0;
  let failed = 0;
  for (const item of outbox) {
    if (item.status === 'smtp_sent') smtpSent++;
    else if (item.status === 'failed') failed++;
    else localStored++;
  }
  const activeTemplates = templates.filter((t) => t.active).length;
  const reachableClients = clients.filter(
    (c) => c.status !== 'inactive' && Boolean(c.email && c.email.includes('@')),
  ).length;

  return {
    totalSent: outbox.length,
    smtpSent,
    localStored,
    failed,
    activeTemplates,
    totalTemplates: templates.length,
    reachableClients,
    totalClients: clients.length,
  };
}

export interface OutboxFilterOptions {
  status?: 'ALL' | 'smtp_sent' | 'outbox_stored' | 'failed';
  category?: 'ALL' | EmailTemplateCategory;
  clientId?: string;
  search?: string;
}

export function filterOutboxEmails(
  outbox: OutboxEmail[],
  filters: OutboxFilterOptions,
): OutboxEmail[] {
  const statusFilter = filters.status || 'ALL';
  const catFilter = filters.category || 'ALL';
  const clientFilter = filters.clientId || 'ALL';
  const q = (filters.search || '').trim().toLowerCase();

  return outbox
    .filter((item) => {
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      const itemCat = (item.category || 'GERAL') as EmailTemplateCategory;
      if (catFilter !== 'ALL' && itemCat !== catFilter) return false;
      if (clientFilter !== 'ALL' && item.client_id !== clientFilter) return false;
      if (q) {
        const hay = [
          item.to_email,
          item.client_name || '',
          item.subject,
          item.body,
          item.sent_by,
          item.template_name || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => new Date(b.sent_at).getTime() - new Date(a.sent_at).getTime());
}

export function filterBulkTargetClients(
  clients: Client[],
  options: { taxRegime?: string; search?: string },
): Client[] {
  const regime = (options.taxRegime || 'ALL').trim();
  const q = (options.search || '').trim().toLowerCase();
  return clients.filter((c) => {
    if (c.status === 'inactive') return false;
    if (regime !== 'ALL' && (c.tax_regime || '').toLowerCase() !== regime.toLowerCase()) {
      return false;
    }
    if (q) {
      const hay = [c.trade_name, c.legal_name, c.email, c.document, c.tax_regime]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function validateTemplatePayload(
  payload: Partial<EmailTemplatePayload>,
): { valid: boolean; error?: string } {
  const name = String(payload.name || '').trim();
  const subject = sanitizeEmailSubject(String(payload.subject || ''));
  const body = String(payload.body || '').trim();
  const category = String(payload.category || 'GERAL').toUpperCase() as EmailTemplateCategory;

  if (name.length < 3 || name.length > 100) {
    return { valid: false, error: 'O nome do modelo deve ter entre 3 e 100 caracteres.' };
  }
  if (!EMAIL_TEMPLATE_CATEGORIES.includes(category)) {
    return { valid: false, error: 'Selecione uma categoria válida para o modelo.' };
  }
  if (subject.length < 3 || subject.length > 200) {
    return { valid: false, error: 'O assunto deve ter entre 3 e 200 caracteres.' };
  }
  if (body.length < 10 || body.length > 6000) {
    return { valid: false, error: 'A mensagem deve ter entre 10 e 6000 caracteres.' };
  }
  return { valid: true };
}

export function validateBulkSendPayload(payload: {
  clientIds: string[];
  subject: string;
  body: string;
}): { valid: boolean; error?: string } {
  if (!payload.clientIds || payload.clientIds.length === 0) {
    return { valid: false, error: 'Selecione ao menos um cliente para o disparo em lote.' };
  }
  if (payload.clientIds.length > 100) {
    return { valid: false, error: 'Selecione no máximo 100 clientes por disparo em lote.' };
  }
  const subject = sanitizeEmailSubject(payload.subject);
  if (subject.length < 3) {
    return { valid: false, error: 'Informe um assunto válido (mínimo 3 caracteres).' };
  }
  if (String(payload.body || '').trim().length < 10) {
    return { valid: false, error: 'Informe a mensagem do comunicado (mínimo 10 caracteres).' };
  }
  return { valid: true };
}

export function toggleSelectionId(current: Set<string>, id: string): Set<string> {
  const next = new Set(current);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function toggleAllSelectionIds(current: Set<string>, visibleIds: string[]): Set<string> {
  if (visibleIds.length === 0) return new Set(current);
  const allSelected = visibleIds.every((id) => current.has(id));
  const next = new Set(current);
  if (allSelected) {
    for (const id of visibleIds) next.delete(id);
  } else {
    for (const id of visibleIds) next.add(id);
  }
  return next;
}

export function pruneSelectionIds(current: Set<string>, validIds: Iterable<string>): Set<string> {
  const valid = new Set(validIds);
  const next = new Set<string>();
  for (const id of current) {
    if (valid.has(id)) next.add(id);
  }
  return next;
}

export function formatBulkSendResultMessage(result: BulkEmailSendResult): string {
  if (result.sent_count === 0) {
    return `Nenhum comunicado enviado (${result.skipped_count} ignorado(s)).`;
  }
  if (result.skipped_count === 0) {
    return `${result.sent_count} comunicado(s) disparado(s) com sucesso!`;
  }
  return `${result.sent_count} comunicado(s) disparado(s) e ${result.skipped_count} ignorado(s).`;
}

export function formatBulkResendResultMessage(result: BulkEmailResendResult): string {
  if (result.resent_count === 0) {
    return `Nenhum e-mail reprocessado (${result.skipped_count} ignorado(s)).`;
  }
  if (result.skipped_count === 0) {
    return `${result.resent_count} e-mail(s) reenviado(s) com sucesso!`;
  }
  return `${result.resent_count} e-mail(s) reenviado(s) (${result.skipped_count} ignorado(s)).`;
}
