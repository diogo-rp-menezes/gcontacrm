import type {
  BulkFormSubmissionsTriageResult,
  FormSubmission,
  FormSubmissionTriageStatus,
  NativeFormItem,
  NativeFormQuestion,
} from '../types/crm';

export const FORM_SUBMISSION_STATUS_LABELS: Record<FormSubmissionTriageStatus, string> = {
  NEW: 'Nova',
  IN_REVIEW: 'Em análise',
  CONVERTED: 'Convertida',
  ARCHIVED: 'Arquivada',
};

export interface FormTriageSummary {
  total_submissions: number;
  new_count: number;
  in_review_count: number;
  pending_triage: number;
  converted_count: number;
  archived_count: number;
  conversion_rate_pct: number;
  active_forms: number;
  total_forms: number;
}

export interface FormTriageFilters {
  status: 'ALL' | FormSubmissionTriageStatus;
  formId: string;
  clientId: string;
  search: string;
}

export interface FormQuickTemplate {
  id: string;
  label: string;
  title: string;
  description: string;
  questions: NativeFormQuestion[];
}

export const FORM_QUICK_TEMPLATES: FormQuickTemplate[] = [
  {
    id: 'tpl-fechamento',
    label: 'Fechamento Mensal',
    title: 'Checklist de Fechamento Mensal',
    description: 'Coleta mensal de movimentação financeira, notas fiscais e observações para apuração.',
    questions: [
      {
        id: 'q-comp',
        title: 'Competência de referência (MM/AAAA)',
        type: 'SHORT_TEXT',
        required: true,
        options: [],
      },
      {
        id: 'q-mov',
        title: 'Houve movimentação fiscal no período?',
        type: 'MULTIPLE_CHOICE',
        required: true,
        options: ['Sim, com envio de documentos', 'Sem movimento no período'],
      },
      {
        id: 'q-obs',
        title: 'Observações ou pendências relevantes',
        type: 'PARAGRAPH',
        required: false,
        options: [],
      },
    ],
  },
  {
    id: 'tpl-rescisao',
    label: 'Rescisão / Férias DP',
    title: 'Solicitação de Férias ou Rescisão (DP)',
    description: 'Dados obrigatórios para cálculo trabalhista e envio de eventos ao eSocial.',
    questions: [
      {
        id: 'q-colab',
        title: 'Nome completo do colaborador',
        type: 'SHORT_TEXT',
        required: true,
        options: [],
      },
      {
        id: 'q-tipo',
        title: 'Tipo de movimentação',
        type: 'DROPDOWN',
        required: true,
        options: ['Programação de férias', 'Pedido de demissão', 'Dispensa sem justa causa', 'Término de experiência'],
      },
      {
        id: 'q-data',
        title: 'Data prevista de início ou desligamento',
        type: 'DATE',
        required: true,
        options: [],
      },
      {
        id: 'q-obs',
        title: 'Informações adicionais para cálculo',
        type: 'PARAGRAPH',
        required: false,
        options: [],
      },
    ],
  },
  {
    id: 'tpl-societario',
    label: 'Alteração Contratual',
    title: 'Levantamento de Alteração Contratual',
    description: 'Coleta dos dados societários necessários para minuta e protocolo na Junta Comercial.',
    questions: [
      {
        id: 'q-alteracoes',
        title: 'Itens que serão alterados no contrato',
        type: 'CHECKBOX',
        required: true,
        options: ['Endereço da sede', 'Quadro societário', 'Atividades (CNAE)', 'Capital social', 'Razão social'],
      },
      {
        id: 'q-detalhes',
        title: 'Descreva exatamente as alterações desejadas',
        type: 'PARAGRAPH',
        required: true,
        options: [],
      },
    ],
  },
];

const STATUS_SORT_ORDER: Record<FormSubmissionTriageStatus, number> = {
  NEW: 0,
  IN_REVIEW: 1,
  CONVERTED: 2,
  ARCHIVED: 3,
};

export function normalizeSubmissionStatus(
  status?: string | null,
  requestId?: string | null,
): FormSubmissionTriageStatus {
  if (requestId) return 'CONVERTED';
  const upper = String(status || '').toUpperCase();
  if (upper === 'IN_REVIEW' || upper === 'CONVERTED' || upper === 'ARCHIVED') {
    return upper;
  }
  return 'NEW';
}

export function summarizeFormTriage(
  forms: NativeFormItem[],
  submissions: FormSubmission[],
): FormTriageSummary {
  let newCount = 0;
  let inReviewCount = 0;
  let convertedCount = 0;
  let archivedCount = 0;

  for (const sub of submissions) {
    const status = normalizeSubmissionStatus(sub.triage_status, sub.request_id);
    if (status === 'NEW') newCount++;
    else if (status === 'IN_REVIEW') inReviewCount++;
    else if (status === 'CONVERTED') convertedCount++;
    else archivedCount++;
  }

  const total = submissions.length;
  const activeForms = forms.filter((f) => f.active).length;

  return {
    total_submissions: total,
    new_count: newCount,
    in_review_count: inReviewCount,
    pending_triage: newCount + inReviewCount,
    converted_count: convertedCount,
    archived_count: archivedCount,
    conversion_rate_pct: total > 0 ? Math.round((convertedCount / total) * 100) : 0,
    active_forms: activeForms,
    total_forms: forms.length,
  };
}

export function filterFormSubmissions(
  submissions: FormSubmission[],
  filters: FormTriageFilters,
): FormSubmission[] {
  const query = filters.search.trim().toLowerCase();

  return submissions
    .filter((sub) => {
      const status = normalizeSubmissionStatus(sub.triage_status, sub.request_id);
      if (filters.status !== 'ALL' && status !== filters.status) return false;
      if (filters.formId !== 'ALL' && sub.form_id !== filters.formId) return false;
      if (filters.clientId === 'UNLINKED') {
        if (sub.client_id) return false;
      } else if (filters.clientId !== 'ALL' && sub.client_id !== filters.clientId) {
        return false;
      }
      if (query) {
        const answersText = (sub.answers || [])
          .map((a) => `${a.question_title} ${a.answer}`)
          .join(' ');
        const haystack = [
          sub.respondent_name,
          sub.respondent_email || '',
          sub.client_name || '',
          sub.form_title || '',
          sub.request_protocol || '',
          sub.triage_note || '',
          answersText,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const sa = STATUS_SORT_ORDER[normalizeSubmissionStatus(a.triage_status, a.request_id)];
      const sb = STATUS_SORT_ORDER[normalizeSubmissionStatus(b.triage_status, b.request_id)];
      if (sa !== sb) return sa - sb;
      return String(b.submitted_at || '').localeCompare(String(a.submitted_at || ''));
    });
}

export function buildSubmissionAnswerPreview(sub: FormSubmission, maxLength = 110): string {
  const parts = (sub.answers || [])
    .map((a) => String(a.answer || '').trim())
    .filter(Boolean);
  if (parts.length === 0) return 'Sem respostas preenchidas';
  const joined = parts.join(' · ');
  return joined.length > maxLength ? `${joined.slice(0, maxLength - 1)}…` : joined;
}

export function validateConversionPayload(payload: {
  clientId: string;
  requestTypeId: string;
  alreadyConverted?: boolean;
}): { valid: boolean; error?: string } {
  if (payload.alreadyConverted) {
    return { valid: false, error: 'Esta resposta já foi convertida em solicitação.' };
  }
  if (!payload.clientId.trim()) {
    return { valid: false, error: 'Selecione o cliente antes de gerar a solicitação.' };
  }
  if (!payload.requestTypeId.trim()) {
    return { valid: false, error: 'Selecione o tipo de serviço para abrir a solicitação.' };
  }
  return { valid: true };
}

export function toggleSubmissionSelection(selected: Set<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function toggleAllSubmissionsSelection(
  selected: Set<string>,
  visibleIds: string[],
): Set<string> {
  if (visibleIds.length === 0) return new Set();
  const allSelected = visibleIds.every((id) => selected.has(id));
  if (allSelected) return new Set();
  return new Set(visibleIds);
}

export function pruneSubmissionSelection(
  selected: Set<string>,
  validIds: string[],
): Set<string> {
  const validSet = new Set(validIds);
  const next = new Set<string>();
  for (const id of selected) {
    if (validSet.has(id)) next.add(id);
  }
  return next;
}

export function formatBulkSubmissionResult(res: BulkFormSubmissionsTriageResult): string {
  const label = FORM_SUBMISSION_STATUS_LABELS[res.triage_status].toLowerCase();
  if (res.updated_count === 0) {
    return `Nenhuma resposta atualizada (${res.skipped_count} ignorada(s)).`;
  }
  if (res.skipped_count > 0) {
    return `${res.updated_count} resposta(s) marcada(s) como ${label} (${res.skipped_count} ignorada(s)).`;
  }
  return `${res.updated_count} resposta(s) marcada(s) como ${label}.`;
}
