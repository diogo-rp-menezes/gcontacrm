import type {
  NotificationBulkAction,
  NotificationHubCategory,
  NotificationHubSummary,
  NotificationItem,
  NotificationStatusFilter,
} from '../types/crm';
import { classifyNotificationCategory } from './pushLogic';

export const NOTIFICATION_CATEGORIES: NotificationHubCategory[] = [
  'deadline',
  'request',
  'message',
  'document',
  'team',
  'system',
];

export const NOTIFICATION_CATEGORY_LABELS: Record<NotificationHubCategory, string> = {
  deadline: 'Prazos & SLA',
  request: 'Solicitações',
  message: 'Mensagens',
  document: 'Documentos',
  team: 'Equipe',
  system: 'Sistema',
};

export const NOTIFICATION_BULK_ACTIONS: NotificationBulkAction[] = [
  'read',
  'unread',
  'archive',
  'unarchive',
  'delete',
];

export const MAX_NOTIFICATION_BULK_IDS = 100;

const NOTIFICATION_EVENT_LABELS: Record<string, string> = {
  fiscal_task_assigned: 'Tarefa fiscal automática',
  fiscal_reminder: 'Lembrete fiscal',
  'obligation.reminder': 'Vencimento de obrigação',
  request_sla: 'Alerta de SLA',
  request_assigned: 'Demanda atribuída',
  request_created: 'Nova solicitação',
  request_status: 'Status atualizado',
  form_submitted: 'Formulário preenchido',
  meeting_scheduled: 'Reunião agendada',
  new_message: 'Nova mensagem',
  request_message: 'Mensagem no atendimento',
  document_uploaded: 'Documento enviado',
  document_approved: 'Documento aprovado',
  document_rejected: 'Documento rejeitado',
  push_test: 'Teste de notificação',
};

const NOTIFICATION_ENTITY_LABELS: Record<string, string> = {
  request: 'Solicitação',
  obligation: 'Obrigação fiscal',
  fiscal_task: 'Tarefa fiscal',
  document: 'Cofre de documentos',
  employee: 'Equipe',
  client: 'Cliente',
  department: 'Departamento',
  form: 'Formulário',
  notification: 'Sistema',
};

export function getNotificationEventLabel(type: string): string {
  const key = String(type || '').toLowerCase();
  return NOTIFICATION_EVENT_LABELS[key] || type || 'Aviso geral';
}

export function getNotificationEntityLabel(entityType: string): string {
  const key = String(entityType || '').toLowerCase();
  return NOTIFICATION_ENTITY_LABELS[key] || 'Geral';
}

export function getNotificationCategory(
  notification: Pick<NotificationItem, 'type' | 'entity_type'>,
): NotificationHubCategory {
  const entity = String(notification.entity_type || '').toLowerCase();
  if (entity === 'employee' || entity === 'department') return 'team';
  if (entity === 'document') return 'document';
  if (entity === 'obligation' || entity === 'fiscal_task') return 'deadline';

  const classified = classifyNotificationCategory(notification.type);
  if (
    classified === 'deadline' ||
    classified === 'request' ||
    classified === 'message' ||
    classified === 'document' ||
    classified === 'team'
  ) {
    return classified;
  }

  if (entity === 'request') return 'request';
  return 'system';
}

export function isNotificationCritical(
  notification: Pick<NotificationItem, 'type' | 'title' | 'body'>,
): boolean {
  const hay = `${notification.type} ${notification.title} ${notification.body}`.toLowerCase();
  return (
    hay.includes('sla') ||
    hay.includes('venc') ||
    hay.includes('atras') ||
    hay.includes('rejeit') ||
    hay.includes('urgente') ||
    hay.includes('crc') ||
    hay.includes('fiscal_reminder') ||
    hay.includes('obligation.reminder')
  );
}

export function summarizeNotifications(items: NotificationItem[]): NotificationHubSummary {
  const byCategory: Record<NotificationHubCategory, number> = {
    deadline: 0,
    request: 0,
    message: 0,
    document: 0,
    team: 0,
    system: 0,
  };

  let unread = 0;
  let read = 0;
  let archived = 0;
  let criticalUnread = 0;

  for (const item of items) {
    if (item.archived_at) {
      archived += 1;
      continue;
    }
    const category = getNotificationCategory(item);
    byCategory[category] += 1;
    if (item.read_at) {
      read += 1;
    } else {
      unread += 1;
      if (isNotificationCritical(item) || category === 'deadline') {
        criticalUnread += 1;
      }
    }
  }

  return {
    total: unread + read,
    unread,
    read,
    archived,
    critical_unread: criticalUnread,
    by_category: byCategory,
  };
}

export function filterNotifications(
  items: NotificationItem[],
  filters: {
    status?: NotificationStatusFilter;
    category?: 'ALL' | NotificationHubCategory;
    search?: string;
    onlyCritical?: boolean;
  },
): NotificationItem[] {
  const status = filters.status || 'ALL';
  const category = filters.category || 'ALL';
  const search = String(filters.search || '').trim().toLowerCase();
  const onlyCritical = Boolean(filters.onlyCritical);

  return items
    .filter((item) => {
      const isArchived = Boolean(item.archived_at);
      if (status === 'ARCHIVED') {
        if (!isArchived) return false;
      } else {
        if (isArchived) return false;
        if (status === 'UNREAD' && item.read_at) return false;
        if (status === 'READ' && !item.read_at) return false;
      }

      const itemCat = getNotificationCategory(item);
      if (category !== 'ALL' && itemCat !== category) return false;

      if (onlyCritical && !isNotificationCritical(item) && itemCat !== 'deadline') {
        return false;
      }

      if (search) {
        const hay = [
          item.title,
          item.body,
          item.type,
          item.entity_type,
          NOTIFICATION_CATEGORY_LABELS[itemCat],
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(search)) return false;
      }

      return true;
    })
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

export interface NotificationTarget {
  view: 'reqs' | 'cal' | 'docs' | 'emps' | 'clients' | 'deps' | 'forms';
  entityId?: string;
  label: string;
}

export function resolveNotificationTarget(
  notification: Pick<NotificationItem, 'entity_type' | 'entity_id'>,
  options?: { isClientUser?: boolean },
): NotificationTarget | null {
  const entityType = String(notification.entity_type || '').toLowerCase();
  const entityId = String(notification.entity_id || '').trim() || undefined;
  const isClient = Boolean(options?.isClientUser);

  if (entityType === 'request' && entityId) {
    return { view: 'reqs', entityId, label: 'Abrir Solicitação' };
  }
  if (entityType === 'obligation' || entityType === 'fiscal_task') {
    return { view: 'cal', label: 'Abrir Agenda Fiscal' };
  }
  if (entityType === 'document') {
    return { view: 'docs', entityId, label: 'Abrir Cofre de Documentos' };
  }
  if (entityType === 'client' && !isClient) {
    return { view: 'clients', entityId, label: 'Ver Cliente' };
  }
  if (entityType === 'employee' && !isClient) {
    return { view: 'emps', label: 'Abrir Equipe e CRC' };
  }
  if (entityType === 'department' && !isClient) {
    return { view: 'deps', label: 'Abrir Departamentos' };
  }
  if (entityType === 'form' && !isClient) {
    return { view: 'forms', label: 'Abrir Formulários' };
  }
  return null;
}

export function formatRelativeNotificationTime(
  iso: string,
  now: Date = new Date(),
): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.round((now.getTime() - ts) / 1000);
  if (diffSec < 60) return 'Agora mesmo';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `há ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `há ${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Ontem';
  if (diffDays < 7) return `há ${diffDays}d`;
  return new Date(ts).toLocaleDateString('pt-BR');
}

export function validateBulkNotificationRequest(
  ids: unknown,
  action: unknown,
): { ok: true; ids: string[]; action: NotificationBulkAction } | { ok: false; error: string } {
  if (typeof action !== 'string' || !(NOTIFICATION_BULK_ACTIONS as string[]).includes(action)) {
    return { ok: false, error: 'Ação em lote inválida.' };
  }
  if (!Array.isArray(ids)) {
    return { ok: false, error: 'Informe uma lista válida de notificações.' };
  }
  const cleanIds = Array.from(
    new Set(
      ids
        .map((id) => String(id || '').trim())
        .filter((id) => id.length > 0 && id.length <= 128),
    ),
  );
  if (cleanIds.length === 0) {
    return { ok: false, error: 'Selecione ao menos uma notificação.' };
  }
  if (cleanIds.length > MAX_NOTIFICATION_BULK_IDS) {
    return {
      ok: false,
      error: `Limite máximo de ${MAX_NOTIFICATION_BULK_IDS} notificações por ação em lote.`,
    };
  }
  return { ok: true, ids: cleanIds, action: action as NotificationBulkAction };
}

export function formatBulkNotificationResult(
  action: NotificationBulkAction,
  affectedCount: number,
): string {
  if (affectedCount === 0) return 'Nenhuma notificação foi alterada.';
  const noun = affectedCount === 1 ? 'notificação' : 'notificações';
  switch (action) {
    case 'read':
      return `${affectedCount} ${noun} marcada(s) como lida(s).`;
    case 'unread':
      return `${affectedCount} ${noun} marcada(s) como não lida(s).`;
    case 'archive':
      return `${affectedCount} ${noun} arquivada(s).`;
    case 'unarchive':
      return `${affectedCount} ${noun} restaurada(s) para a caixa.`;
    case 'delete':
      return `${affectedCount} ${noun} excluída(s) permanentemente.`;
  }
}
