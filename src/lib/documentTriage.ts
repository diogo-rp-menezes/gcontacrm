import type {
  BulkDocumentReviewResult,
  Client,
  DocumentCategory,
  DocumentItem,
  DocumentPendency,
  DocumentReviewStatus,
} from '../types/crm';

export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  FISCAL: 'Fiscal',
  CONTABIL: 'Contábil',
  DP: 'Dept. Pessoal',
  SOCIETARIO: 'Societário',
  FINANCEIRO: 'Financeiro',
  GERAL: 'Geral',
};

export const DOCUMENT_REVIEW_STATUS_LABELS: Record<DocumentReviewStatus, string> = {
  PENDING_REVIEW: 'Aguardando Triagem',
  APPROVED: 'Aprovado',
  REJECTED: 'Reenvio Solicitado',
};

export const QUICK_REJECTION_REASONS: readonly string[] = [
  'Arquivo ilegível ou com páginas cortadas; favor reenviar PDF nítido.',
  'Competência informada não corresponde ao documento enviado.',
  'Falta comprovante de pagamento ou autenticação bancária.',
  'Documento incompleto — faltam anexos obrigatórios.',
];

export interface DocumentTriageSummary {
  total_files: number;
  pending_review: number;
  approved: number;
  rejected: number;
  clients_pending: number;
  open_pendencies: number;
  overdue_pendencies: number;
  submitted_pendencies: number;
  approval_rate_pct: number;
}

export interface DocumentTriageFilterOptions {
  search?: string;
  clientId?: string | 'ALL';
  reviewStatus?: DocumentReviewStatus | 'ALL';
  category?: DocumentCategory | 'ALL';
}

export interface ClientDocumentReadiness {
  client_id: string;
  client_name: string;
  client_document: string;
  total_files: number;
  pending_review: number;
  rejected: number;
  approved: number;
  open_pendencies: number;
  overdue_pendencies: number;
  submitted_pendencies: number;
  urgency_score: number;
}

export function normalizeReviewStatus(status?: string | null): DocumentReviewStatus {
  if (status === 'PENDING_REVIEW' || status === 'REJECTED' || status === 'APPROVED') {
    return status;
  }
  return 'APPROVED';
}

export function isPendencyOverdue(pendency: DocumentPendency, todayIso: string): boolean {
  if (pendency.status === 'RESOLVED') return false;
  if (!pendency.due_date) return false;
  return pendency.due_date.slice(0, 10) < todayIso.slice(0, 10);
}

export function summarizeDocumentTriage(
  documents: DocumentItem[],
  pendencies: DocumentPendency[],
  todayIso: string,
): DocumentTriageSummary {
  const files = documents.filter((d) => !d.is_folder);
  let pendingReview = 0;
  let approved = 0;
  let rejected = 0;
  const pendingClients = new Set<string>();

  for (const doc of files) {
    const st = normalizeReviewStatus(doc.review_status);
    if (st === 'PENDING_REVIEW') {
      pendingReview += 1;
      pendingClients.add(doc.client_id);
    } else if (st === 'REJECTED') {
      rejected += 1;
      pendingClients.add(doc.client_id);
    } else {
      approved += 1;
    }
  }

  let openPendencies = 0;
  let overduePendencies = 0;
  let submittedPendencies = 0;

  for (const p of pendencies) {
    if (p.status === 'OPEN') {
      openPendencies += 1;
      if (isPendencyOverdue(p, todayIso)) {
        overduePendencies += 1;
      }
    } else if (p.status === 'SUBMITTED') {
      submittedPendencies += 1;
      if (isPendencyOverdue(p, todayIso)) {
        overduePendencies += 1;
      }
    }
  }

  const approvalRatePct =
    files.length === 0 ? 100 : Math.round((approved / files.length) * 100);

  return {
    total_files: files.length,
    pending_review: pendingReview,
    approved,
    rejected,
    clients_pending: pendingClients.size,
    open_pendencies: openPendencies + submittedPendencies,
    overdue_pendencies: overduePendencies,
    submitted_pendencies: submittedPendencies,
    approval_rate_pct: approvalRatePct,
  };
}

const REVIEW_PRIORITY_ORDER: Record<DocumentReviewStatus, number> = {
  PENDING_REVIEW: 0,
  REJECTED: 1,
  APPROVED: 2,
};

export function filterTriageDocuments(
  documents: DocumentItem[],
  filters: DocumentTriageFilterOptions,
): DocumentItem[] {
  const q = (filters.search || '').trim().toLowerCase();
  const clientId = filters.clientId || 'ALL';
  const reviewStatus = filters.reviewStatus || 'ALL';
  const category = filters.category || 'ALL';

  return documents
    .filter((doc) => {
      if (doc.is_folder) return false;
      if (clientId !== 'ALL' && doc.client_id !== clientId) return false;
      const st = normalizeReviewStatus(doc.review_status);
      if (reviewStatus !== 'ALL' && st !== reviewStatus) return false;
      const cat = doc.category || 'GERAL';
      if (category !== 'ALL' && cat !== category) return false;
      if (q) {
        const hay = `${doc.name} ${doc.client_name || ''} ${doc.uploaded_by_name || ''} ${doc.review_note || ''} ${doc.competence || ''} ${doc.folder_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const pa = REVIEW_PRIORITY_ORDER[normalizeReviewStatus(a.review_status)];
      const pb = REVIEW_PRIORITY_ORDER[normalizeReviewStatus(b.review_status)];
      if (pa !== pb) return pa - pb;
      return b.modified_at.localeCompare(a.modified_at);
    });
}

export function groupClientDocumentReadiness(
  clients: Client[],
  documents: DocumentItem[],
  pendencies: DocumentPendency[],
  todayIso: string,
): ClientDocumentReadiness[] {
  const files = documents.filter((d) => !d.is_folder);
  const byClient = new Map<string, ClientDocumentReadiness>();

  for (const c of clients) {
    byClient.set(c.id, {
      client_id: c.id,
      client_name: c.trade_name || c.legal_name,
      client_document: c.document,
      total_files: 0,
      pending_review: 0,
      rejected: 0,
      approved: 0,
      open_pendencies: 0,
      overdue_pendencies: 0,
      submitted_pendencies: 0,
      urgency_score: 0,
    });
  }

  for (const doc of files) {
    let entry = byClient.get(doc.client_id);
    if (!entry) {
      entry = {
        client_id: doc.client_id,
        client_name: doc.client_name || 'Cliente',
        client_document: doc.client_document || '',
        total_files: 0,
        pending_review: 0,
        rejected: 0,
        approved: 0,
        open_pendencies: 0,
        overdue_pendencies: 0,
        submitted_pendencies: 0,
        urgency_score: 0,
      };
      byClient.set(doc.client_id, entry);
    }
    entry.total_files += 1;
    const st = normalizeReviewStatus(doc.review_status);
    if (st === 'PENDING_REVIEW') entry.pending_review += 1;
    else if (st === 'REJECTED') entry.rejected += 1;
    else entry.approved += 1;
  }

  for (const p of pendencies) {
    if (p.status === 'RESOLVED') continue;
    let entry = byClient.get(p.client_id);
    if (!entry) {
      entry = {
        client_id: p.client_id,
        client_name: p.client_name || 'Cliente',
        client_document: '',
        total_files: 0,
        pending_review: 0,
        rejected: 0,
        approved: 0,
        open_pendencies: 0,
        overdue_pendencies: 0,
        submitted_pendencies: 0,
        urgency_score: 0,
      };
      byClient.set(p.client_id, entry);
    }
    entry.open_pendencies += 1;
    if (p.status === 'SUBMITTED') entry.submitted_pendencies += 1;
    if (isPendencyOverdue(p, todayIso)) entry.overdue_pendencies += 1;
  }

  const rows = Array.from(byClient.values()).map((row) => ({
    ...row,
    urgency_score:
      row.overdue_pendencies * 10 +
      row.pending_review * 5 +
      row.rejected * 4 +
      row.open_pendencies * 2,
  }));

  return rows.sort((a, b) => {
    if (b.urgency_score !== a.urgency_score) return b.urgency_score - a.urgency_score;
    return a.client_name.localeCompare(b.client_name, 'pt-BR');
  });
}

export function validateReviewSubmission(
  reviewStatus: DocumentReviewStatus,
  note: string,
): { valid: boolean; error?: string; normalizedNote: string | null } {
  const trimmed = note.trim();
  if (reviewStatus === 'REJECTED' && trimmed.length < 3) {
    return {
      valid: false,
      error: 'Informe o motivo do reenvio (mínimo de 3 caracteres) para orientar o cliente.',
      normalizedNote: null,
    };
  }
  if (trimmed.length > 500) {
    return {
      valid: false,
      error: 'A observação de revisão deve ter no máximo 500 caracteres.',
      normalizedNote: null,
    };
  }
  return {
    valid: true,
    normalizedNote: trimmed ? trimmed : null,
  };
}

export function toggleDocumentSelection(current: Set<string>, docId: string): Set<string> {
  const next = new Set(current);
  if (next.has(docId)) next.delete(docId);
  else next.add(docId);
  return next;
}

export function toggleAllDocumentsSelection(current: Set<string>, docIds: string[]): Set<string> {
  if (docIds.length === 0) return current;
  const allSelected = docIds.every((id) => current.has(id));
  const next = new Set(current);
  if (allSelected) {
    for (const id of docIds) next.delete(id);
  } else {
    for (const id of docIds) next.add(id);
  }
  return next;
}

export function pruneDocumentSelection(current: Set<string>, visibleIds: string[]): Set<string> {
  const allowed = new Set(visibleIds);
  const next = new Set<string>();
  for (const id of current) {
    if (allowed.has(id)) next.add(id);
  }
  return next;
}

export function formatBulkReviewResult(result: BulkDocumentReviewResult): string {
  const label =
    result.review_status === 'APPROVED'
      ? 'aprovado(s)'
      : result.review_status === 'REJECTED'
        ? 'marcado(s) para reenvio'
        : 'devolvido(s) para triagem';

  if (result.updated_count === 0) {
    return `Nenhum documento alterado (${result.skipped_count} ignorado(s)).`;
  }
  if (result.skipped_count > 0) {
    return `${result.updated_count} documento(s) ${label} · ${result.skipped_count} ignorado(s).`;
  }
  return `${result.updated_count} documento(s) ${label} com sucesso.`;
}
