import type {
  Department,
  DepartmentColorKey,
  DepartmentHealthLevel,
  DepartmentHubSummary,
} from '../types/crm';

export const DEPARTMENT_COLORS: DepartmentColorKey[] = [
  'amber',
  'sky',
  'emerald',
  'indigo',
  'rose',
  'slate',
];

export const DEPARTMENT_COLOR_LABELS: Record<DepartmentColorKey, string> = {
  amber: 'Âmbar',
  sky: 'Azul',
  emerald: 'Esmeralda',
  indigo: 'Índigo',
  rose: 'Rosa',
  slate: 'Grafite',
};

export const DEPARTMENT_HEALTH_LABELS: Record<DepartmentHealthLevel, string> = {
  healthy: 'SLA saudável',
  attention: 'SLA em atenção',
  critical: 'SLA crítico',
  no_data: 'Sem histórico',
};

export type DepartmentStatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE' | 'NO_MANAGER';
export type DepartmentHealthFilter = 'ALL' | 'ALERT' | DepartmentHealthLevel;
export type DepartmentSortOption = 'priority' | 'workload' | 'sla_asc' | 'team_desc' | 'name_asc';

export function normalizeDepartmentCode(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 12);
}

export function normalizeDepartmentColor(raw: unknown): DepartmentColorKey {
  const val = String(raw || '').toLowerCase();
  if ((DEPARTMENT_COLORS as string[]).includes(val)) {
    return val as DepartmentColorKey;
  }
  return 'amber';
}

export function validateDepartmentInput(input: {
  name: string;
  code?: string;
  description?: string;
  sla_target_pct?: number;
  color?: string;
}): string | null {
  const name = String(input.name || '').trim();
  if (name.length < 2) {
    return 'Informe o nome do departamento (mínimo 2 caracteres).';
  }
  if (name.length > 80) {
    return 'O nome do departamento deve ter no máximo 80 caracteres.';
  }
  if (input.code !== undefined && input.code.trim().length > 0) {
    const normalized = normalizeDepartmentCode(input.code);
    if (normalized.length < 2) {
      return 'A sigla do departamento deve ter ao menos 2 letras ou números.';
    }
  }
  if (input.description !== undefined && input.description.trim().length > 260) {
    return 'A descrição deve ter no máximo 260 caracteres.';
  }
  if (input.sla_target_pct !== undefined) {
    const target = Number(input.sla_target_pct);
    if (!Number.isFinite(target) || target < 50 || target > 100) {
      return 'A meta de SLA deve estar entre 50% e 100%.';
    }
  }
  if (input.color !== undefined && input.color.trim().length > 0) {
    if (!(DEPARTMENT_COLORS as string[]).includes(input.color.trim().toLowerCase())) {
      return 'Cor de identificação inválida.';
    }
  }
  return null;
}

export function computeDepartmentHealth(
  dept: Pick<
    Department,
    | 'late_requests'
    | 'at_risk_requests'
    | 'sla_compliance_pct'
    | 'sla_target_pct'
    | 'open_requests'
    | 'completed_requests'
  >,
): DepartmentHealthLevel {
  const late = Number(dept.late_requests || 0);
  const atRisk = Number(dept.at_risk_requests || 0);
  const open = Number(dept.open_requests || 0);
  const completed = Number(dept.completed_requests || 0);
  const target = Number(dept.sla_target_pct ?? 90);
  const compliance = dept.sla_compliance_pct;

  if (open === 0 && completed === 0 && compliance == null) {
    return 'no_data';
  }
  if (late > 0 || (compliance != null && compliance < Math.max(50, target - 15))) {
    return 'critical';
  }
  if (atRisk > 0 || (compliance != null && compliance < target)) {
    return 'attention';
  }
  return 'healthy';
}

export function formatAvgDepartmentResolution(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours) || hours <= 0) {
    return '—';
  }
  if (hours < 24) {
    return `${Math.round(hours)}h`;
  }
  return `${(hours / 24).toFixed(1).replace('.', ',')}d`;
}

export function summarizeDepartments(departments: Department[]): DepartmentHubSummary {
  const active = departments.filter((d) => d.active);
  const complianceValues = departments
    .map((d) => d.sla_compliance_pct)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  let slaAlertCount = 0;
  for (const d of active) {
    const health = computeDepartmentHealth(d);
    if (health === 'critical' || health === 'attention') {
      slaAlertCount += 1;
    }
  }

  return {
    total_departments: departments.length,
    active_count: active.length,
    inactive_count: departments.length - active.length,
    without_manager_count: active.filter((d) => !d.manager_id).length,
    total_employees: active.reduce((acc, d) => acc + Number(d.employee_count ?? d.employees_count ?? 0), 0),
    total_absent_employees: active.reduce((acc, d) => acc + Number(d.absent_employees_count ?? 0), 0),
    total_services: active.reduce((acc, d) => acc + Number(d.active_request_types_count ?? d.request_types_count ?? 0), 0),
    total_open_requests: active.reduce((acc, d) => acc + Number(d.open_requests ?? 0), 0),
    total_late_requests: active.reduce((acc, d) => acc + Number(d.late_requests ?? 0), 0),
    total_open_fiscal_tasks: active.reduce((acc, d) => acc + Number(d.open_fiscal_tasks ?? 0), 0),
    sla_alert_count: slaAlertCount,
    avg_sla_compliance_pct:
      complianceValues.length > 0
        ? Math.round(complianceValues.reduce((acc, v) => acc + v, 0) / complianceValues.length)
        : null,
  };
}

const HEALTH_PRIORITY_WEIGHT: Record<DepartmentHealthLevel, number> = {
  critical: 0,
  attention: 1,
  no_data: 2,
  healthy: 3,
};

export function filterDepartments(
  departments: Department[],
  filters: {
    status?: DepartmentStatusFilter;
    health?: DepartmentHealthFilter;
    search?: string;
    sort?: DepartmentSortOption;
  },
): Department[] {
  const status = filters.status || 'ALL';
  const healthFilter = filters.health || 'ALL';
  const search = String(filters.search || '').trim().toLowerCase();
  const sort = filters.sort || 'priority';

  const filtered = departments.filter((d) => {
    if (status === 'ACTIVE' && !d.active) return false;
    if (status === 'INACTIVE' && d.active) return false;
    if (status === 'NO_MANAGER' && (!d.active || Boolean(d.manager_id))) return false;

    const health = computeDepartmentHealth(d);
    if (healthFilter === 'ALERT' && health !== 'critical' && health !== 'attention') {
      return false;
    }
    if (
      healthFilter !== 'ALL' &&
      healthFilter !== 'ALERT' &&
      health !== healthFilter
    ) {
      return false;
    }

    if (search) {
      const hay = [d.code || '', d.name, d.description || '', d.manager_name || '']
        .join(' ')
        .toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (sort === 'name_asc') {
      return a.name.localeCompare(b.name, 'pt-BR');
    }
    if (sort === 'team_desc') {
      const diff = Number(b.employee_count ?? b.employees_count ?? 0) - Number(a.employee_count ?? a.employees_count ?? 0);
      return diff !== 0 ? diff : a.name.localeCompare(b.name, 'pt-BR');
    }
    if (sort === 'workload') {
      const wA = Number(a.open_requests || 0) + Number(a.open_fiscal_tasks || 0);
      const wB = Number(b.open_requests || 0) + Number(b.open_fiscal_tasks || 0);
      return wB !== wA ? wB - wA : a.name.localeCompare(b.name, 'pt-BR');
    }
    if (sort === 'sla_asc') {
      const sA = a.sla_compliance_pct ?? 999;
      const sB = b.sla_compliance_pct ?? 999;
      return sA !== sB ? sA - sB : a.name.localeCompare(b.name, 'pt-BR');
    }
    // priority: active first, critical/attention first, then open requests desc
    if (a.active !== b.active) return a.active ? -1 : 1;
    const hA = HEALTH_PRIORITY_WEIGHT[computeDepartmentHealth(a)];
    const hB = HEALTH_PRIORITY_WEIGHT[computeDepartmentHealth(b)];
    if (hA !== hB) return hA - hB;
    const lateDiff = Number(b.late_requests || 0) - Number(a.late_requests || 0);
    if (lateDiff !== 0) return lateDiff;
    const openDiff = Number(b.open_requests || 0) - Number(a.open_requests || 0);
    if (openDiff !== 0) return openDiff;
    return a.name.localeCompare(b.name, 'pt-BR');
  });
}
