import type {
  CrcAlertLevel,
  CrcStatus,
  Employee,
  TeamHubSummary,
  WorkloadLevel,
} from '../types/crm';

export const CRC_STATUS_LABELS: Record<CrcStatus, string> = {
  ACTIVE: 'Ativo',
  PENDING: 'Em regularização',
  EXPIRED: 'Vencido',
  NOT_REQUIRED: 'Não exigido',
};

export const CRC_ALERT_LABELS: Record<CrcAlertLevel, string> = {
  ok: 'Regular',
  expiring_soon: 'A vencer (30d)',
  expired: 'Vencido',
  pending: 'Em regularização',
  not_required: 'Não exigido',
};

export const WORKLOAD_LEVEL_LABELS: Record<WorkloadLevel, string> = {
  available: 'Disponível',
  balanced: 'Equilibrado',
  high: 'Atenção',
  overloaded: 'Sobrecarga',
};

export const BRAZILIAN_UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA',
  'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN',
  'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
] as const;

export const CRC_EXPIRING_SOON_DAYS = 30;

export type TeamScopeFilter = 'ALL' | 'unrestricted' | 'explicit_wide' | 'scoped';
export type TeamAvailabilityFilter = 'ALL' | 'active' | 'absent' | 'inactive';
export type TeamCrcFilter = 'ALL' | 'alerts' | CrcAlertLevel;
export type TeamWorkloadFilter = 'ALL' | WorkloadLevel;
export type TeamSortKey = 'priority' | 'workload_desc' | 'crc_expiry' | 'name_asc';

export interface TeamHubFilters {
  search?: string;
  department_id?: string;
  workload_level?: TeamWorkloadFilter;
  crc_filter?: TeamCrcFilter;
  scope?: TeamScopeFilter;
  availability?: TeamAvailabilityFilter;
  sort?: TeamSortKey;
}

export interface EmployeeWorkloadMetrics {
  open_requests: number;
  open_fiscal_tasks: number;
  total_load: number;
  capacity: number | null;
  utilization_pct: number;
  level: WorkloadLevel;
}

export interface EmployeeCrcAlert {
  level: CrcAlertLevel;
  days_until_expiry: number | null;
  label: string;
}

function parseIsoDayUtc(isoDate: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return dt.getTime();
}

export function isValidIsoDate(value: string): boolean {
  return parseIsoDayUtc(value) !== null;
}

export function daysBetweenIsoDates(fromIso: string, toIso: string): number | null {
  const a = parseIsoDayUtc(fromIso);
  const b = parseIsoDayUtc(toIso);
  if (a === null || b === null) return null;
  return Math.round((b - a) / 86_400_000);
}

export function isUnrestrictedByRole(emp: Pick<Employee, 'system_role' | 'role' | 'is_manager'>): boolean {
  return emp.system_role === 'admin' || emp.role === 'admin' || Boolean(emp.is_manager);
}

export function getScopeCategory(
  emp: Pick<Employee, 'system_role' | 'role' | 'is_manager' | 'view_all_scope'>,
): Exclude<TeamScopeFilter, 'ALL'> {
  if (isUnrestrictedByRole(emp)) return 'unrestricted';
  if (emp.view_all_scope) return 'explicit_wide';
  return 'scoped';
}

export function computeWorkloadMetrics(
  emp: Pick<Employee, 'open_requests' | 'open_fiscal_tasks' | 'max_concurrent'>,
): EmployeeWorkloadMetrics {
  const openRequests = Math.max(0, Number(emp.open_requests || 0));
  const openTasks = Math.max(0, Number(emp.open_fiscal_tasks || 0));
  const totalLoad = openRequests + openTasks;
  const capacity =
    emp.max_concurrent !== null && emp.max_concurrent !== undefined && emp.max_concurrent > 0
      ? Number(emp.max_concurrent)
      : null;

  if (capacity !== null) {
    const pct = Math.round((totalLoad / capacity) * 100);
    let level: WorkloadLevel = 'available';
    if (pct >= 100) {
      level = 'overloaded';
    } else if (pct >= 75) {
      level = 'high';
    } else if (pct >= 40) {
      level = 'balanced';
    }
    return {
      open_requests: openRequests,
      open_fiscal_tasks: openTasks,
      total_load: totalLoad,
      capacity,
      utilization_pct: Math.min(200, pct),
      level,
    };
  }

  // No explicit cap configured: derive sensible relative load signal
  let level: WorkloadLevel = 'available';
  if (totalLoad >= 10) {
    level = 'overloaded';
  } else if (totalLoad >= 7) {
    level = 'high';
  } else if (totalLoad >= 3) {
    level = 'balanced';
  }
  return {
    open_requests: openRequests,
    open_fiscal_tasks: openTasks,
    total_load: totalLoad,
    capacity: null,
    utilization_pct: Math.min(100, Math.round((totalLoad / 10) * 100)),
    level,
  };
}

export function computeCrcAlert(
  emp: Pick<Employee, 'crc_number' | 'crc_status' | 'crc_expires_at'>,
  todayIso: string,
): EmployeeCrcAlert {
  const status: CrcStatus = emp.crc_status || (emp.crc_number ? 'ACTIVE' : 'NOT_REQUIRED');
  const daysLeft = emp.crc_expires_at ? daysBetweenIsoDates(todayIso, emp.crc_expires_at) : null;

  if (status === 'NOT_REQUIRED' && !emp.crc_number?.trim()) {
    return { level: 'not_required', days_until_expiry: null, label: CRC_ALERT_LABELS.not_required };
  }

  if (status === 'EXPIRED' || (daysLeft !== null && daysLeft < 0)) {
    const overdueDays = daysLeft !== null ? Math.abs(daysLeft) : null;
    return {
      level: 'expired',
      days_until_expiry: daysLeft,
      label: overdueDays !== null ? `Vencido há ${overdueDays}d` : CRC_ALERT_LABELS.expired,
    };
  }

  if (status === 'PENDING') {
    return {
      level: 'pending',
      days_until_expiry: daysLeft,
      label: CRC_ALERT_LABELS.pending,
    };
  }

  if (daysLeft !== null && daysLeft <= CRC_EXPIRING_SOON_DAYS) {
    return {
      level: 'expiring_soon',
      days_until_expiry: daysLeft,
      label: daysLeft === 0 ? 'Vence hoje' : `Vence em ${daysLeft}d`,
    };
  }

  return {
    level: 'ok',
    days_until_expiry: daysLeft,
    label: daysLeft !== null ? `Regular (${daysLeft}d)` : CRC_ALERT_LABELS.ok,
  };
}

export function formatCrcDisplay(
  emp: Pick<Employee, 'crc_number' | 'crc_uf' | 'crc_status'>,
): string {
  const num = (emp.crc_number || '').trim();
  if (!num) {
    return emp.crc_status === 'NOT_REQUIRED' ? 'Não exigido' : 'Sem registro';
  }
  const uf = (emp.crc_uf || '').trim().toUpperCase();
  if (uf && !num.toUpperCase().includes(`-${uf}`) && !num.toUpperCase().includes(`/${uf}`)) {
    return `CRC-${uf} ${num}`;
  }
  return num;
}

export function summarizeTeamHub(employees: Employee[], todayIso: string): TeamHubSummary {
  let totalActive = 0;
  let totalInactive = 0;
  let overloadedCount = 0;
  let highLoadCount = 0;
  let crcExpiredCount = 0;
  let crcExpiringSoonCount = 0;
  let crcPendingCount = 0;
  let absentCount = 0;
  let unrestrictedCount = 0;
  let totalOpenWorkload = 0;
  let utilizationSum = 0;
  let utilizationCount = 0;

  for (const emp of employees) {
    if (!emp.active) {
      totalInactive += 1;
      continue;
    }
    totalActive += 1;
    if (emp.absent) absentCount += 1;
    if (isUnrestrictedByRole(emp) || emp.view_all_scope) unrestrictedCount += 1;

    const wl = computeWorkloadMetrics(emp);
    totalOpenWorkload += wl.total_load;
    if (wl.level === 'overloaded') overloadedCount += 1;
    if (wl.level === 'high') highLoadCount += 1;
    if (wl.capacity !== null) {
      utilizationSum += Math.min(100, wl.utilization_pct);
      utilizationCount += 1;
    }

    const crc = computeCrcAlert(emp, todayIso);
    if (crc.level === 'expired') crcExpiredCount += 1;
    else if (crc.level === 'expiring_soon') crcExpiringSoonCount += 1;
    else if (crc.level === 'pending') crcPendingCount += 1;
  }

  return {
    total_active: totalActive,
    total_inactive: totalInactive,
    overloaded_count: overloadedCount,
    high_load_count: highLoadCount,
    crc_alert_count: crcExpiredCount + crcExpiringSoonCount + crcPendingCount,
    crc_expired_count: crcExpiredCount,
    crc_expiring_soon_count: crcExpiringSoonCount,
    crc_pending_count: crcPendingCount,
    absent_count: absentCount,
    unrestricted_count: unrestrictedCount,
    total_open_workload: totalOpenWorkload,
    avg_utilization_pct:
      utilizationCount > 0 ? Math.round(utilizationSum / utilizationCount) : 0,
  };
}

function getMemberPriorityScore(emp: Employee, todayIso: string): number {
  if (!emp.active) return -100;
  let score = 0;
  const crc = computeCrcAlert(emp, todayIso);
  if (crc.level === 'expired') score += 50;
  else if (crc.level === 'expiring_soon') score += 30;
  else if (crc.level === 'pending') score += 20;

  const wl = computeWorkloadMetrics(emp);
  if (wl.level === 'overloaded') score += 40;
  else if (wl.level === 'high') score += 25;

  if (emp.absent && wl.total_load > 0) score += 35;
  return score;
}

export function filterTeamMembers(
  employees: Employee[],
  filters: TeamHubFilters,
  todayIso: string,
): Employee[] {
  const search = (filters.search || '').trim().toLowerCase();
  const dept = filters.department_id || 'ALL';
  const workloadFilter = filters.workload_level || 'ALL';
  const crcFilter = filters.crc_filter || 'ALL';
  const scopeFilter = filters.scope || 'ALL';
  const availFilter = filters.availability || 'ALL';
  const sort = filters.sort || 'priority';

  const filtered = employees.filter((emp) => {
    if (dept !== 'ALL' && emp.department_id !== dept) return false;

    if (availFilter === 'active' && (!emp.active || emp.absent)) return false;
    if (availFilter === 'absent' && (!emp.active || !emp.absent)) return false;
    if (availFilter === 'inactive' && emp.active) return false;

    if (scopeFilter !== 'ALL' && getScopeCategory(emp) !== scopeFilter) return false;

    if (workloadFilter !== 'ALL' && computeWorkloadMetrics(emp).level !== workloadFilter) {
      return false;
    }

    if (crcFilter !== 'ALL') {
      const alert = computeCrcAlert(emp, todayIso);
      if (crcFilter === 'alerts') {
        if (alert.level !== 'expired' && alert.level !== 'expiring_soon' && alert.level !== 'pending') {
          return false;
        }
      } else if (alert.level !== crcFilter) {
        return false;
      }
    }

    if (search) {
      const hay = [
        emp.name,
        emp.email,
        emp.role_title || '',
        emp.position || '',
        emp.department_name || '',
        emp.crc_number || '',
        emp.crc_uf || '',
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(search)) return false;
    }

    return true;
  });

  return [...filtered].sort((a, b) => {
    if (sort === 'workload_desc') {
      const wa = computeWorkloadMetrics(a);
      const wb = computeWorkloadMetrics(b);
      if (wb.utilization_pct !== wa.utilization_pct) return wb.utilization_pct - wa.utilization_pct;
      if (wb.total_load !== wa.total_load) return wb.total_load - wa.total_load;
      return a.name.localeCompare(b.name, 'pt-BR');
    }

    if (sort === 'crc_expiry') {
      const da = computeCrcAlert(a, todayIso).days_until_expiry;
      const db = computeCrcAlert(b, todayIso).days_until_expiry;
      if (da !== null && db !== null && da !== db) return da - db;
      if (da !== null && db === null) return -1;
      if (da === null && db !== null) return 1;
      return a.name.localeCompare(b.name, 'pt-BR');
    }

    if (sort === 'name_asc') {
      return a.name.localeCompare(b.name, 'pt-BR');
    }

    // Default: priority (risk/alerts first, then workload, then name)
    const pa = getMemberPriorityScore(a, todayIso);
    const pb = getMemberPriorityScore(b, todayIso);
    if (pb !== pa) return pb - pa;
    return a.name.localeCompare(b.name, 'pt-BR');
  });
}

export function findReassignmentCandidates(
  sourceEmployeeId: string,
  sourceDepartmentId: string,
  allEmployees: Employee[],
): Employee[] {
  return allEmployees
    .filter((emp) => emp.id !== sourceEmployeeId && emp.active && !emp.absent)
    .sort((a, b) => {
      const aSameDept = a.department_id === sourceDepartmentId ? 0 : 1;
      const bSameDept = b.department_id === sourceDepartmentId ? 0 : 1;
      if (aSameDept !== bSameDept) return aSameDept - bSameDept;
      const wa = computeWorkloadMetrics(a);
      const wb = computeWorkloadMetrics(b);
      if (wa.utilization_pct !== wb.utilization_pct) return wa.utilization_pct - wb.utilization_pct;
      return wa.total_load - wb.total_load;
    });
}

export function validateEmployeeInput(input: {
  isEdit: boolean;
  name: string;
  email?: string;
  department_id: string;
  max_concurrent?: number | string | null;
  crc_status?: string;
  crc_uf?: string | null;
  crc_expires_at?: string | null;
  absence_until?: string | null;
}): string | null {
  if (!input.name.trim()) return 'Informe o nome completo do colaborador.';
  if (!input.isEdit) {
    const email = (input.email || '').trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return 'Informe um e-mail corporativo válido.';
    }
  }
  if (!input.department_id.trim()) return 'Selecione um departamento.';

  if (
    input.max_concurrent !== undefined &&
    input.max_concurrent !== null &&
    input.max_concurrent !== ''
  ) {
    const n = Number(input.max_concurrent);
    if (!Number.isFinite(n) || n < 1 || n > 100) {
      return 'O limite simultâneo deve ser um número entre 1 e 100.';
    }
  }

  if (input.crc_status && !['ACTIVE', 'PENDING', 'EXPIRED', 'NOT_REQUIRED'].includes(input.crc_status)) {
    return 'Status do CRC inválido.';
  }

  if (input.crc_uf && input.crc_uf.trim()) {
    const uf = input.crc_uf.trim().toUpperCase();
    if (!BRAZILIAN_UFS.includes(uf as (typeof BRAZILIAN_UFS)[number])) {
      return 'UF do CRC inválida.';
    }
  }

  if (input.crc_expires_at && input.crc_expires_at.trim() && !isValidIsoDate(input.crc_expires_at)) {
    return 'Data de validade do CRC inválida (use AAAA-MM-DD).';
  }

  if (input.absence_until && input.absence_until.trim() && !isValidIsoDate(input.absence_until)) {
    return 'Data de retorno da ausência inválida (use AAAA-MM-DD).';
  }

  return null;
}

export function formatIsoDateShortBr(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!m) return isoDate;
  return `${m[3]}/${m[2]}/${m[1]}`;
}
