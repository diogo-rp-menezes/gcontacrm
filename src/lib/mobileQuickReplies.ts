import { isSlaExpiringWithinHours } from './domain';
import type {
  RequestPriority,
  RequestStatus,
  ServiceRequest,
  UserRole,
} from '../types/crm';

export type MobileInboxChip = 'ALL' | 'ACTION' | 'SLA' | 'WAITING' | 'ACTIVE' | 'DONE';

export interface MobileChipOption {
  id: MobileInboxChip;
  label: string;
  count: number;
}

const PRIORITY_WEIGHT: Record<RequestPriority, number> = {
  HIGH: 0,
  NORMAL: 1,
  LOW: 2,
};

/**
 * Determines whether a request requires urgent attention in mobile triage.
 */
export function isRequestUrgentForMobile(
  req: ServiceRequest,
  now: Date = new Date(),
): boolean {
  if (req.status === 'DONE' || req.status === 'CANCELLED') {
    return false;
  }
  return (
    req.sla_status === 'late' ||
    req.sla_status === 'at_risk' ||
    isSlaExpiringWithinHours(req.status, req.due_at, 4, now) ||
    req.priority === 'HIGH'
  );
}

/**
 * Matches a request against a free-text mobile search query.
 */
export function matchesMobileSearch(req: ServiceRequest, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;

  const haystack = [
    req.protocol,
    req.request_type_name,
    req.type_snapshot?.name,
    req.subject,
    req.client_name,
    req.client_legal_name,
    req.department_name,
    req.assignee_name,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  return haystack.includes(normalized);
}

/**
 * Filters requests by 1-tap mobile chip and optional search query.
 */
export function filterRequestsByMobileChip(
  requests: ServiceRequest[],
  chip: MobileInboxChip | 'URGENT_TAB',
  role: UserRole,
  searchQuery = '',
  now: Date = new Date(),
): ServiceRequest[] {
  const searched = requests.filter((req) => matchesMobileSearch(req, searchQuery));

  if (chip === 'URGENT_TAB') {
    return searched.filter(
      (req) =>
        req.status !== 'DONE' &&
        req.status !== 'CANCELLED' &&
        (isRequestUrgentForMobile(req, now) || req.status === 'OPEN'),
    );
  }

  if (chip === 'ALL') {
    return searched;
  }

  if (chip === 'ACTION') {
    if (role === 'client_user') {
      return searched.filter((req) => req.status === 'WAITING_CLIENT');
    }
    return searched.filter((req) => req.status === 'OPEN' || req.status === 'IN_PROGRESS');
  }

  if (chip === 'SLA') {
    return searched.filter(
      (req) =>
        req.status !== 'DONE' &&
        req.status !== 'CANCELLED' &&
        (req.sla_status === 'late' ||
          req.sla_status === 'at_risk' ||
          isSlaExpiringWithinHours(req.status, req.due_at, 4, now)),
    );
  }

  if (chip === 'WAITING') {
    return searched.filter((req) => req.status === 'WAITING_CLIENT');
  }

  if (chip === 'ACTIVE') {
    return searched.filter((req) => req.status === 'OPEN' || req.status === 'IN_PROGRESS');
  }

  if (chip === 'DONE') {
    return searched.filter((req) => req.status === 'DONE');
  }

  return searched;
}

/**
 * Returns the 1-tap filter chip definitions and live counts for the active role.
 */
export function getMobileInboxChips(
  requests: ServiceRequest[],
  role: UserRole,
  now: Date = new Date(),
): MobileChipOption[] {
  const defs: { id: MobileInboxChip; label: string }[] =
    role === 'client_user'
      ? [
          { id: 'ALL', label: 'Todas' },
          { id: 'ACTION', label: 'Sua Ação' },
          { id: 'ACTIVE', label: 'Em Atendimento' },
          { id: 'DONE', label: 'Concluídas' },
        ]
      : [
          { id: 'ALL', label: 'Todas' },
          { id: 'ACTION', label: 'Aguardando Nós' },
          { id: 'SLA', label: 'SLA Crítico' },
          { id: 'WAITING', label: 'Aguard. Cliente' },
          { id: 'DONE', label: 'Concluídas' },
        ];

  return defs.map((def) => ({
    id: def.id,
    label: def.label,
    count: filterRequestsByMobileChip(requests, def.id, role, '', now).length,
  }));
}

function computeUrgencyRank(
  req: ServiceRequest,
  role: UserRole,
  now: Date,
): number {
  if (req.status === 'DONE' || req.status === 'CANCELLED') {
    return 100;
  }

  if (role === 'client_user') {
    if (req.status === 'WAITING_CLIENT') return 0;
    if (isRequestUrgentForMobile(req, now)) return 1;
    if (req.status === 'IN_PROGRESS' || req.status === 'OPEN') return 2;
    return 3;
  }

  if (req.sla_status === 'late') return 0;
  if (isSlaExpiringWithinHours(req.status, req.due_at, 4, now) || req.sla_status === 'at_risk') {
    return 1;
  }
  if (req.status === 'OPEN') return 2;
  if (req.status === 'IN_PROGRESS') return 3;
  if (req.status === 'WAITING_CLIENT') return 4;
  return 5;
}

/**
 * Sorts requests for mobile inbox so the most urgent / actionable items appear first.
 */
export function sortRequestsForMobileInbox(
  requests: ServiceRequest[],
  role: UserRole,
  now: Date = new Date(),
): ServiceRequest[] {
  return [...requests].sort((a, b) => {
    const rankDiff = computeUrgencyRank(a, role, now) - computeUrgencyRank(b, role, now);
    if (rankDiff !== 0) return rankDiff;

    const aClosed = a.status === 'DONE' || a.status === 'CANCELLED';
    const bClosed = b.status === 'DONE' || b.status === 'CANCELLED';
    if (!aClosed && !bClosed) {
      const prioDiff =
        (PRIORITY_WEIGHT[a.priority] ?? 1) - (PRIORITY_WEIGHT[b.priority] ?? 1);
      if (prioDiff !== 0) return prioDiff;

      const aDue = new Date(a.due_at).getTime();
      const bDue = new Date(b.due_at).getTime();
      if (!Number.isNaN(aDue) && !Number.isNaN(bDue) && aDue !== bDue) {
        return aDue - bDue;
      }
    }

    const aCreated = new Date(a.created_at).getTime();
    const bCreated = new Date(b.created_at).getTime();
    if (!Number.isNaN(aCreated) && !Number.isNaN(bCreated)) {
      return bCreated - aCreated;
    }
    return 0;
  });
}

/**
 * Contextual 1-tap quick replies tailored to the active user role and ticket status.
 */
export function getQuickRepliesForContext(
  role: UserRole,
  status: RequestStatus,
): string[] {
  if (role === 'client_user') {
    if (status === 'WAITING_CLIENT') {
      return [
        'Segue documento solicitado em anexo 📎',
        'Acabei de enviar, pode dar andamento!',
        'Preciso de mais prazo para enviar',
        'Ficou alguma pendência?',
      ];
    }
    if (status === 'DONE') {
      return [
        'Recebido, muito obrigado! 🙌',
        'Tenho uma dúvida sobre a entrega',
      ];
    }
    return [
      'Segue documento em anexo 📎',
      'Combinado, pode prosseguir!',
      'Qual a previsão de conclusão?',
      'Obrigado pelo retorno!',
    ];
  }

  if (status === 'OPEN') {
    return [
      'Recebido! Já estou analisando sua solicitação.',
      'Pode enviar o documento referente por aqui?',
      'Vamos priorizar seu atendimento hoje.',
    ];
  }

  if (status === 'WAITING_CLIENT') {
    return [
      'Olá! Conseguiram separar o documento pendente?',
      'Assim que anexar por aqui já retomamos o prazo.',
      'Qualquer dúvida no envio estou à disposição.',
    ];
  }

  if (status === 'DONE') {
    return [
      'Atendimento concluído! Qualquer dúvida conte conosco.',
      'Documento salvo também no seu Cofre.',
    ];
  }

  return [
    'Documento/guia disponibilizado no anexo e no Cofre ✅',
    'Pode anexar o comprovante/documento por aqui?',
    'Já estamos finalizando e te retorno em instantes.',
    'Concluído! Qualquer dúvida estou à disposição.',
  ];
}
