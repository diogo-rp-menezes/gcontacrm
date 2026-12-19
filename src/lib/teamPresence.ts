import type { Employee } from '../types/crm';

export type TeamPresenceFilter = 'all' | 'online' | 'offline';
export type MemberAvailabilityState = 'available' | 'busy' | 'absent' | 'offline';

export interface TeamPresenceMember {
  employee_id: string;
  user_id: string;
  name: string;
  email: string;
  department_id: string;
  department_name: string;
  is_manager: boolean;
  absent: boolean;
  open_requests: number;
  max_concurrent: number | null;
  workload_pct: number | null;
  is_online: boolean;
  last_seen_at: string | null;
  availability: MemberAvailabilityState;
  status_label: 'Online' | 'Offline';
  availability_label: string;
}

export interface TeamPresenceSnapshot {
  members: TeamPresenceMember[];
  total: number;
  online_count: number;
  offline_count: number;
  available_now_count: number;
}

export interface TeamPresenceWsPayload {
  type?: string;
  online_user_ids?: unknown;
  last_seen?: Record<string, string>;
}

const AVAILABILITY_RANK: Record<MemberAvailabilityState, number> = {
  available: 0,
  busy: 1,
  absent: 2,
  offline: 3,
};

export function resolveTeamMemberPresence(
  employee: Employee,
  onlineUserIds: ReadonlySet<string>,
  lastSeenByUserId: Readonly<Record<string, string>> = {},
): TeamPresenceMember {
  const isOnline = onlineUserIds.has(employee.user_id);
  const openRequests = Math.max(0, Number(employee.open_requests || 0));
  const maxConcurrent =
    employee.max_concurrent !== null && employee.max_concurrent !== undefined && employee.max_concurrent > 0
      ? Number(employee.max_concurrent)
      : null;
  const workloadPct = maxConcurrent
    ? Math.min(100, Math.round((openRequests / maxConcurrent) * 100))
    : null;

  let availability: MemberAvailabilityState;
  let availabilityLabel: string;

  if (!isOnline) {
    availability = 'offline';
    availabilityLabel = employee.absent ? 'Ausente' : 'Indisponível';
  } else if (employee.absent) {
    availability = 'absent';
    availabilityLabel = 'Ausente no cadastro';
  } else if (maxConcurrent !== null && openRequests >= maxConcurrent) {
    availability = 'busy';
    availabilityLabel = 'Carga máxima';
  } else {
    availability = 'available';
    availabilityLabel = 'Disponível agora';
  }

  return {
    employee_id: employee.id,
    user_id: employee.user_id,
    name: employee.name,
    email: employee.email,
    department_id: employee.department_id,
    department_name: employee.department_name || 'Sem departamento',
    is_manager: Boolean(employee.is_manager),
    absent: Boolean(employee.absent),
    open_requests: openRequests,
    max_concurrent: maxConcurrent,
    workload_pct: workloadPct,
    is_online: isOnline,
    last_seen_at: isOnline ? null : (lastSeenByUserId[employee.user_id] ?? employee.last_seen_at ?? null),
    availability,
    status_label: isOnline ? 'Online' : 'Offline',
    availability_label: availabilityLabel,
  };
}

export function buildTeamPresenceSnapshot(
  employees: Employee[],
  onlineUserIds: Iterable<string>,
  options: {
    departmentId?: string;
    statusFilter?: TeamPresenceFilter;
    lastSeenByUserId?: Record<string, string>;
  } = {},
): TeamPresenceSnapshot {
  const onlineSet = new Set(onlineUserIds);
  const deptFilter = options.departmentId || 'ALL';
  const statusFilter = options.statusFilter || 'all';
  const lastSeenMap = options.lastSeenByUserId || {};

  const activeEmployees = employees.filter((emp) => {
    if (!emp.active) return false;
    if (deptFilter !== 'ALL' && emp.department_id !== deptFilter) return false;
    return true;
  });

  const resolvedAll = activeEmployees
    .map((emp) => resolveTeamMemberPresence(emp, onlineSet, lastSeenMap))
    .sort((a, b) => {
      const rankDiff = AVAILABILITY_RANK[a.availability] - AVAILABILITY_RANK[b.availability];
      if (rankDiff !== 0) return rankDiff;
      if (a.open_requests !== b.open_requests) return a.open_requests - b.open_requests;
      return a.name.localeCompare(b.name, 'pt-BR');
    });

  const onlineCount = resolvedAll.filter((m) => m.is_online).length;
  const offlineCount = resolvedAll.length - onlineCount;
  const availableNowCount = resolvedAll.filter((m) => m.availability === 'available').length;

  const filteredMembers = resolvedAll.filter((m) => {
    if (statusFilter === 'online') return m.is_online;
    if (statusFilter === 'offline') return !m.is_online;
    return true;
  });

  return {
    members: filteredMembers,
    total: resolvedAll.length,
    online_count: onlineCount,
    offline_count: offlineCount,
    available_now_count: availableNowCount,
  };
}

export function extractPresenceStateFromEvent(
  event: TeamPresenceWsPayload | null | undefined,
): { onlineUserIds: string[]; lastSeen: Record<string, string> } | null {
  if (!event || event.type !== 'team:presence') return null;
  if (!Array.isArray(event.online_user_ids)) return null;

  const uniqueIds = Array.from(
    new Set(
      event.online_user_ids
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0),
    ),
  );

  const lastSeen: Record<string, string> = {};
  if (event.last_seen && typeof event.last_seen === 'object') {
    for (const [k, v] of Object.entries(event.last_seen)) {
      if (typeof k === 'string' && typeof v === 'string' && v.trim()) {
        lastSeen[k] = v;
      }
    }
  }

  return {
    onlineUserIds: uniqueIds,
    lastSeen,
  };
}

export function getMemberInitials(name: string): string {
  const cleaned = String(name || '').trim();
  if (!cleaned) return 'EQ';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
