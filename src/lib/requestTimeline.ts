import {
  REQUEST_STATUS_LABELS,
  type Message,
  type RequestAttachment,
  type RequestEvent,
  type RequestStatus,
  type ServiceRequest,
  type UserRole,
} from '../types/crm';

export type TimelineCategory = 'all' | 'status' | 'interactions' | 'milestones';
export type TimelineSortOrder = 'asc' | 'desc';

export type TimelineItemKind =
  | 'created'
  | 'assigned'
  | 'reassigned'
  | 'status_changed'
  | 'message_client'
  | 'message_office'
  | 'note_internal'
  | 'attachment'
  | 'meeting_scheduled'
  | 'meeting_cancelled'
  | 'form_submitted';

export interface TicketTimelineItem {
  id: string;
  kind: TimelineItemKind;
  category: Exclude<TimelineCategory, 'all'>;
  timestamp: string;
  actor_name: string;
  title: string;
  description?: string;
  badge?: string;
  status_from?: RequestStatus;
  status_to?: RequestStatus;
  is_internal?: boolean;
  message_id?: string;
  attachment_name?: string;
  attachment_size?: number;
}

export interface StatusProgressionStep {
  status: RequestStatus;
  label: string;
  state: 'completed' | 'current' | 'upcoming' | 'cancelled';
  reached_at?: string;
  actor_name?: string;
}

export interface StatusProgressionSummary {
  steps: StatusProgressionStep[];
  current_status: RequestStatus;
  opened_at: string;
  closed_at: string | null;
  elapsed_ms: number;
  elapsed_label: string;
  status_changes_count: number;
  is_closed: boolean;
}

export interface RequestTimelineResult {
  items: TicketTimelineItem[];
  counts: Record<TimelineCategory, number>;
  progression: StatusProgressionSummary;
}

const VALID_STATUSES = new Set<string>([
  'OPEN',
  'IN_PROGRESS',
  'WAITING_CLIENT',
  'DONE',
  'CANCELLED',
]);

function asRequestStatus(value: unknown): RequestStatus | undefined {
  if (typeof value === 'string' && VALID_STATUSES.has(value)) {
    return value as RequestStatus;
  }
  return undefined;
}

function safeTimestampMs(iso: string | undefined | null): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function formatAttachmentBytes(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatTimelineTimestampBr(iso: string | undefined | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy}, ${hh}:${mi}`;
}

export function formatTimelineDuration(elapsedMs: number): string {
  const safe = Math.max(0, Math.floor(elapsedMs));
  const totalMinutes = Math.floor(safe / 60_000);
  if (totalMinutes < 1) return '< 1 min';
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    return remMinutes > 0 ? `${totalHours}h ${remMinutes}min` : `${totalHours}h`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

function isSystemEchoMessage(
  msg: Message,
  events: RequestEvent[],
): boolean {
  const body = (msg.body || '').trim();
  const msgMs = safeTimestampMs(msg.created_at);
  if (body.startsWith('📹 Sala de Vídeo WebRTC')) {
    return events.some(
      (ev) => ev.type === 'meeting' && Math.abs(safeTimestampMs(ev.created_at) - msgMs) <= 5000,
    );
  }
  if (body.startsWith('📋 Formulário Nativo')) {
    return events.some(
      (ev) =>
        ev.type === 'form_submitted' && Math.abs(safeTimestampMs(ev.created_at) - msgMs) <= 5000,
    );
  }
  return false;
}

export function buildStatusProgressionSteps(
  request: Pick<ServiceRequest, 'status' | 'created_at' | 'closed_at' | 'events'>,
  now: Date = new Date(),
): StatusProgressionSummary {
  const events = [...(request.events || [])].sort(
    (a, b) => safeTimestampMs(a.created_at) - safeTimestampMs(b.created_at),
  );

  const reachedMap = new Map<RequestStatus, { at: string; actor?: string }>();
  const createdEvent = events.find((e) => e.type === 'created');
  reachedMap.set('OPEN', {
    at: createdEvent?.created_at || request.created_at,
    actor: createdEvent?.actor_name,
  });

  let statusChangesCount = 0;
  for (const ev of events) {
    if (ev.type === 'status_changed') {
      statusChangesCount += 1;
      const toStatus = asRequestStatus(ev.payload?.to);
      if (toStatus) {
        reachedMap.set(toStatus, { at: ev.created_at, actor: ev.actor_name });
      }
    }
  }

  // Ensure current status has a reached timestamp fallback
  if (!reachedMap.has(request.status)) {
    reachedMap.set(request.status, {
      at: request.closed_at || request.created_at,
    });
  }

  const visitedWaiting = request.status === 'WAITING_CLIENT' || reachedMap.has('WAITING_CLIENT');
  const isCancelled = request.status === 'CANCELLED';

  const stageOrder: RequestStatus[] = isCancelled
    ? (() => {
        const list: RequestStatus[] = ['OPEN'];
        if (reachedMap.has('IN_PROGRESS')) list.push('IN_PROGRESS');
        if (reachedMap.has('WAITING_CLIENT')) list.push('WAITING_CLIENT');
        list.push('CANCELLED');
        return list;
      })()
    : visitedWaiting
      ? ['OPEN', 'IN_PROGRESS', 'WAITING_CLIENT', 'DONE']
      : ['OPEN', 'IN_PROGRESS', 'DONE'];

  const currentIdx = stageOrder.indexOf(request.status);

  const steps: StatusProgressionStep[] = stageOrder.map((st, idx) => {
    const reached = reachedMap.get(st);
    let state: StatusProgressionStep['state'];
    if (st === 'CANCELLED') {
      state = 'cancelled';
    } else if (request.status === 'DONE') {
      state = 'completed';
    } else if (idx < currentIdx) {
      state = 'completed';
    } else if (idx === currentIdx) {
      state = 'current';
    } else {
      state = 'upcoming';
    }

    return {
      status: st,
      label: REQUEST_STATUS_LABELS[st],
      state,
      reached_at: state === 'upcoming' ? undefined : reached?.at,
      actor_name: state === 'upcoming' ? undefined : reached?.actor,
    };
  });

  const openedAt = createdEvent?.created_at || request.created_at;
  const isClosed = request.status === 'DONE' || request.status === 'CANCELLED';
  const endMs =
    isClosed && request.closed_at
      ? safeTimestampMs(request.closed_at)
      : isClosed && reachedMap.get(request.status)?.at
        ? safeTimestampMs(reachedMap.get(request.status)?.at)
        : now.getTime();
  const elapsedMs = Math.max(0, endMs - safeTimestampMs(openedAt));

  return {
    steps,
    current_status: request.status,
    opened_at: openedAt,
    closed_at: request.closed_at || null,
    elapsed_ms: elapsedMs,
    elapsed_label: formatTimelineDuration(elapsedMs),
    status_changes_count: statusChangesCount,
    is_closed: isClosed,
  };
}

export function buildRequestTimeline(
  request: ServiceRequest,
  messages: Message[],
  options: {
    viewerRole?: UserRole;
    category?: TimelineCategory;
    sortOrder?: TimelineSortOrder;
    now?: Date;
  } = {},
): RequestTimelineResult {
  const { viewerRole = 'admin', category = 'all', sortOrder = 'asc', now = new Date() } = options;
  const isClientViewer = viewerRole === 'client_user';
  const rawEvents: RequestEvent[] = request.events || [];
  const rawAttachments: RequestAttachment[] = request.attachments || [];

  const allItems: TicketTimelineItem[] = [];
  const recordedAttachmentIds = new Set<string>();
  const recordedAttachmentNames = new Set<string>();

  const hasCreatedEvent = rawEvents.some((e) => e.type === 'created');
  if (!hasCreatedEvent) {
    allItems.push({
      id: `synthetic-created-${request.id}`,
      kind: 'created',
      category: 'status',
      timestamp: request.created_at,
      actor_name: request.client_name || 'Sistema',
      title: 'Solicitação aberta',
      description: `Protocolo #${request.protocol} registrado na fila de atendimento.`,
      badge: 'Abertura',
      status_to: 'OPEN',
    });
  }

  for (const ev of rawEvents) {
    const payload = ev.payload || {};
    switch (ev.type) {
      case 'created': {
        allItems.push({
          id: `ev-${ev.id}`,
          kind: 'created',
          category: 'status',
          timestamp: ev.created_at,
          actor_name: ev.actor_name || 'Sistema',
          title: 'Solicitação aberta',
          description: `Protocolo #${request.protocol} registrado na fila de atendimento.`,
          badge: 'Abertura',
          status_to: 'OPEN',
        });
        break;
      }
      case 'assigned': {
        const assignee = String(payload.assignee || request.assignee_name || 'Equipe');
        const reason = payload.reason ? String(payload.reason) : '';
        allItems.push({
          id: `ev-${ev.id}`,
          kind: 'assigned',
          category: 'status',
          timestamp: ev.created_at,
          actor_name: ev.actor_name || 'Sistema (Roteamento)',
          title: `Atribuída a ${assignee}`,
          description: reason ? `Roteamento automático: ${reason}.` : 'Encaminhada para atendimento.',
          badge: 'Roteamento',
        });
        break;
      }
      case 'reassigned': {
        const assignee = String(payload.assignee || 'Fila do departamento');
        allItems.push({
          id: `ev-${ev.id}`,
          kind: 'reassigned',
          category: 'status',
          timestamp: ev.created_at,
          actor_name: ev.actor_name || 'Escritório',
          title: `Responsável alterado para ${assignee}`,
          description: 'Reatribuição de atendimento registrada no histórico.',
          badge: 'Reatribuição',
        });
        break;
      }
      case 'status_changed': {
        const fromSt = asRequestStatus(payload.from);
        const toSt = asRequestStatus(payload.to);
        const autoReason = payload.reason ? String(payload.reason) : '';
        allItems.push({
          id: `ev-${ev.id}`,
          kind: 'status_changed',
          category: 'status',
          timestamp: ev.created_at,
          actor_name: ev.actor_name || 'Sistema',
          title: toSt ? `Status alterado para ${REQUEST_STATUS_LABELS[toSt]}` : 'Status atualizado',
          description:
            autoReason === 'client_reply'
              ? 'Retomada automaticamente após resposta do cliente.'
              : fromSt && toSt
                ? `Transição de "${REQUEST_STATUS_LABELS[fromSt]}" para "${REQUEST_STATUS_LABELS[toSt]}".`
                : undefined,
          badge: 'Mudança de Status',
          status_from: fromSt,
          status_to: toSt,
        });
        break;
      }
      case 'attachment': {
        const attId = payload.attachment_id ? String(payload.attachment_id) : '';
        const name = String(payload.name || 'Arquivo anexado');
        const size = typeof payload.size === 'number' ? payload.size : undefined;
        if (attId) recordedAttachmentIds.add(attId);
        recordedAttachmentNames.add(name);
        const sizeLabel = formatAttachmentBytes(size);
        allItems.push({
          id: `ev-${ev.id}`,
          kind: 'attachment',
          category: 'milestones',
          timestamp: ev.created_at,
          actor_name: ev.actor_name || 'Participante',
          title: `Anexo enviado: ${name}`,
          description: sizeLabel
            ? `Arquivo salvo no Cofre de Documentos (${sizeLabel}).`
            : 'Arquivo salvo no Cofre de Documentos da solicitação.',
          badge: 'Anexo',
          attachment_name: name,
          attachment_size: size,
        });
        break;
      }
      case 'meeting': {
        const startsAt = payload.starts_at ? formatTimelineTimestampBr(String(payload.starts_at)) : '';
        const duration = payload.duration_min ? `${payload.duration_min} min` : '';
        allItems.push({
          id: `ev-${ev.id}`,
          kind: 'meeting_scheduled',
          category: 'milestones',
          timestamp: ev.created_at,
          actor_name: ev.actor_name || 'Escritório',
          title: 'Reunião por vídeo agendada',
          description: startsAt
            ? `Horário marcado para ${startsAt}${duration ? ` (${duration})` : ''}.`
            : 'Sala de reunião por vídeo vinculada ao protocolo.',
          badge: 'Reunião',
        });
        break;
      }
      case 'meeting_cancelled': {
        allItems.push({
          id: `ev-${ev.id}`,
          kind: 'meeting_cancelled',
          category: 'milestones',
          timestamp: ev.created_at,
          actor_name: ev.actor_name || 'Escritório',
          title: 'Reunião por vídeo cancelada',
          description: 'O agendamento de vídeo deste protocolo foi removido.',
          badge: 'Reunião',
        });
        break;
      }
      case 'form_submitted': {
        const formTitle = String(payload.form_title || 'Formulário de coleta');
        allItems.push({
          id: `ev-${ev.id}`,
          kind: 'form_submitted',
          category: 'milestones',
          timestamp: ev.created_at,
          actor_name: ev.actor_name || 'Cliente',
          title: `Formulário respondido: ${formTitle}`,
          description: 'Respostas registradas no dossiê do atendimento.',
          badge: 'Formulário',
        });
        break;
      }
      default:
        break;
    }
  }

  // Merge attachments that pre-date explicit attachment events without duplicating
  for (const att of rawAttachments) {
    if (recordedAttachmentIds.has(att.id) || recordedAttachmentNames.has(att.name)) continue;
    const sizeLabel = formatAttachmentBytes(att.size);
    allItems.push({
      id: `att-${att.id}`,
      kind: 'attachment',
      category: 'milestones',
      timestamp: att.created_at,
      actor_name: att.uploaded_by_name || 'Participante',
      title: `Anexo enviado: ${att.name}`,
      description: sizeLabel
        ? `Arquivo salvo no Cofre de Documentos (${sizeLabel}).`
        : 'Arquivo salvo no Cofre de Documentos da solicitação.',
      badge: 'Anexo',
      attachment_name: att.name,
      attachment_size: att.size,
    });
  }

  // Merge chat messages (strictly hiding internal notes from client_user)
  for (const msg of messages) {
    if (msg.is_internal && isClientViewer) continue;
    if (isSystemEchoMessage(msg, rawEvents)) continue;

    if (msg.is_internal) {
      allItems.push({
        id: `msg-${msg.id}`,
        kind: 'note_internal',
        category: 'interactions',
        timestamp: msg.created_at,
        actor_name: msg.sender_name,
        title: 'Nota interna do escritório',
        description: msg.body,
        badge: 'Nota Interna',
        is_internal: true,
        message_id: msg.id,
      });
    } else if (msg.sender_role === 'client_user') {
      allItems.push({
        id: `msg-${msg.id}`,
        kind: 'message_client',
        category: 'interactions',
        timestamp: msg.created_at,
        actor_name: msg.sender_name,
        title: 'Mensagem do cliente',
        description: msg.body,
        badge: 'Cliente',
        message_id: msg.id,
      });
    } else {
      allItems.push({
        id: `msg-${msg.id}`,
        kind: 'message_office',
        category: 'interactions',
        timestamp: msg.created_at,
        actor_name: msg.sender_name,
        title: 'Resposta do escritório',
        description: msg.body,
        badge: 'Escritório',
        message_id: msg.id,
      });
    }
  }

  // Deterministic sort: timestamp, then lifecycle priority (created -> assigned -> status -> milestones -> interactions)
  const KIND_ORDER: Record<TimelineItemKind, number> = {
    created: 0,
    assigned: 1,
    reassigned: 2,
    status_changed: 3,
    attachment: 4,
    meeting_scheduled: 5,
    meeting_cancelled: 6,
    form_submitted: 7,
    message_client: 8,
    note_internal: 9,
    message_office: 10,
  };

  allItems.sort((a, b) => {
    const diff = safeTimestampMs(a.timestamp) - safeTimestampMs(b.timestamp);
    if (diff !== 0) return sortOrder === 'asc' ? diff : -diff;
    const orderDiff = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    return sortOrder === 'asc' ? orderDiff : -orderDiff;
  });

  const counts: Record<TimelineCategory, number> = {
    all: allItems.length,
    status: allItems.filter((i) => i.category === 'status').length,
    interactions: allItems.filter((i) => i.category === 'interactions').length,
    milestones: allItems.filter((i) => i.category === 'milestones').length,
  };

  const items = category === 'all' ? allItems : allItems.filter((i) => i.category === category);
  const progression = buildStatusProgressionSteps(request, now);

  return { items, counts, progression };
}
