import type {
  FieldType,
  RequestCatalogSummary,
  RequestPriority,
  RequestType,
  RequestTypeField,
  SlaHealthLevel,
} from '../types/crm';

export const FIELD_TYPES: FieldType[] = [
  'text',
  'textarea',
  'number',
  'date',
  'select',
  'checkbox',
  'file',
];

export const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  text: 'Texto curto',
  textarea: 'Texto longo',
  number: 'Número / Valor',
  date: 'Data',
  select: 'Lista de opções',
  checkbox: 'Caixa de seleção',
  file: 'Upload de arquivo',
};

export const SLA_HEALTH_LABELS: Record<SlaHealthLevel, string> = {
  healthy: 'SLA saudável',
  attention: 'Atenção de SLA',
  critical: 'SLA crítico',
  no_data: 'Sem histórico',
};

export type CatalogStatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE' | 'INTERNAL';
export type CatalogSlaFilter = 'ALL' | 'ALERT' | 'CRITICAL' | 'ATTENTION' | 'HEALTHY' | 'NO_DATA';
export type CatalogFormFilter = 'ALL' | 'WITH_FORM' | 'WITHOUT_FORM' | 'NO_FIELDS';
export type CatalogSortKey = 'priority' | 'volume' | 'sla_compliance' | 'sla_days' | 'name';

export function slugifyFieldKey(label: string, existingKeys: string[] = []): string {
  const base =
    String(label || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || 'campo';

  const normalizedExisting = new Set(existingKeys.map((k) => k.trim().toLowerCase()));
  if (!normalizedExisting.has(base)) return base;

  let suffix = 2;
  while (normalizedExisting.has(`${base}_${suffix}`)) {
    suffix += 1;
  }
  return `${base}_${suffix}`;
}

export function normalizeServiceCode(rawCode?: string | null, fallbackName?: string): string {
  const cleaned = String(rawCode || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20);

  if (cleaned) return cleaned;
  if (!fallbackName) return '';

  const letters = fallbackName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (letters.length === 0) return 'SRV-01';
  const prefix = letters[0].slice(0, 3).padEnd(3, 'X');
  return `${prefix}-01`;
}

export function generateUniqueDuplicateCode(baseCode: string, existingCodes: string[]): string {
  const existing = new Set(existingCodes.map((c) => c.trim().toUpperCase()).filter(Boolean));
  const root = normalizeServiceCode(baseCode || 'SRV').replace(/-C\d+$/i, '').slice(0, 16);
  let i = 2;
  while (existing.has(`${root}-C${i}`)) {
    i += 1;
  }
  return `${root}-C${i}`;
}

export function reorderFields(
  fields: RequestTypeField[],
  fromIndex: number,
  toIndex: number,
): RequestTypeField[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= fields.length ||
    toIndex >= fields.length ||
    fromIndex === toIndex
  ) {
    return fields;
  }
  const next = [...fields];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next.map((f, idx) => ({ ...f, position: idx + 1 }));
}

export interface RequestTypeValidationInput {
  code?: string;
  name: string;
  description?: string;
  instructions?: string;
  department_id: string;
  sla_days: number;
  default_priority?: RequestPriority;
  client_visible?: boolean;
  fields?: Partial<RequestTypeField>[];
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
  normalizedCode: string;
  normalizedFields: RequestTypeField[];
}

export function validateRequestTypeInput(input: RequestTypeValidationInput): ValidationResult {
  const name = String(input.name || '').trim();
  if (name.length < 2) {
    return {
      valid: false,
      error: 'Informe um nome válido para o serviço (mínimo 2 caracteres).',
      normalizedCode: '',
      normalizedFields: [],
    };
  }
  if (!String(input.department_id || '').trim()) {
    return {
      valid: false,
      error: 'Selecione o departamento responsável.',
      normalizedCode: '',
      normalizedFields: [],
    };
  }
  const slaDays = Number(input.sla_days);
  if (!Number.isFinite(slaDays) || !Number.isInteger(slaDays) || slaDays < 1 || slaDays > 90) {
    return {
      valid: false,
      error: 'O prazo de SLA deve ser um número inteiro entre 1 e 90 dias úteis.',
      normalizedCode: '',
      normalizedFields: [],
    };
  }
  if (input.default_priority && !['LOW', 'NORMAL', 'HIGH'].includes(input.default_priority)) {
    return {
      valid: false,
      error: 'Prioridade padrão inválida.',
      normalizedCode: '',
      normalizedFields: [],
    };
  }

  const normalizedCode = input.code ? normalizeServiceCode(input.code) : '';
  if (input.code && input.code.trim().length > 0 && normalizedCode.length < 2) {
    return {
      valid: false,
      error: 'Código de serviço inválido. Use letras, números ou hífen (ex.: FIS-01).',
      normalizedCode: '',
      normalizedFields: [],
    };
  }

  const rawFields = Array.isArray(input.fields) ? input.fields : [];
  if (rawFields.length > 30) {
    return {
      valid: false,
      error: 'Limite máximo de 30 campos dinâmicos por tipo de serviço.',
      normalizedCode,
      normalizedFields: [],
    };
  }

  const seenKeys = new Set<string>();
  const normalizedFields: RequestTypeField[] = [];

  for (let i = 0; i < rawFields.length; i += 1) {
    const f = rawFields[i];
    const label = String(f.label || '').trim();
    if (!label) {
      return {
        valid: false,
        error: `O campo #${i + 1} precisa ter um rótulo preenchido.`,
        normalizedCode,
        normalizedFields: [],
      };
    }

    const fieldType = (f.field_type || 'text') as FieldType;
    if (!FIELD_TYPES.includes(fieldType)) {
      return {
        valid: false,
        error: `Tipo inválido no campo "${label}".`,
        normalizedCode,
        normalizedFields: [],
      };
    }

    const rawKey = String(f.key || '').trim();
    const key = rawKey ? slugifyFieldKey(rawKey) : slugifyFieldKey(label);
    if (seenKeys.has(key)) {
      return {
        valid: false,
        error: `A chave técnica "${key}" está duplicada. Ajuste os identificadores dos campos.`,
        normalizedCode,
        normalizedFields: [],
      };
    }
    seenKeys.add(key);

    const options =
      fieldType === 'select'
        ? Array.from(
            new Set(
              (Array.isArray(f.options) ? f.options : [])
                .map((opt) => String(opt || '').trim())
                .filter(Boolean),
            ),
          )
        : [];

    if (fieldType === 'select' && options.length === 0) {
      return {
        valid: false,
        error: `Adicione pelo menos uma opção para o campo de seleção "${label}".`,
        normalizedCode,
        normalizedFields: [],
      };
    }

    const validationObj =
      f.validation && typeof f.validation === 'object' ? { ...f.validation } : {};
    if (typeof validationObj.placeholder === 'string') {
      validationObj.placeholder = validationObj.placeholder.trim().slice(0, 120);
      if (!validationObj.placeholder) delete validationObj.placeholder;
    }

    normalizedFields.push({
      id: f.id,
      key,
      label: label.slice(0, 120),
      field_type: fieldType,
      options,
      required: Boolean(f.required),
      position: i + 1,
      validation: validationObj,
    });
  }

  return {
    valid: true,
    normalizedCode,
    normalizedFields,
  };
}

export function computeSlaHealth(rt: RequestType): SlaHealthLevel {
  const late = Number(rt.late_requests || 0);
  const atRisk = Number(rt.at_risk_requests || 0);
  const compliance =
    rt.sla_compliance_pct !== null && rt.sla_compliance_pct !== undefined
      ? Number(rt.sla_compliance_pct)
      : null;
  const total = Number(rt.total_requests || 0);

  if (late > 0 || (compliance !== null && compliance < 70)) return 'critical';
  if (atRisk > 0 || (compliance !== null && compliance < 90)) return 'attention';
  if (total > 0 || compliance !== null) return 'healthy';
  return 'no_data';
}

export function formatAvgResolutionHours(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return '—';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}min`;
  if (hours < 24) return `${hours.toFixed(hours < 10 ? 1 : 0).replace('.', ',')}h`;
  const days = hours / 24;
  return `${days.toFixed(1).replace('.', ',')}d`;
}

export function summarizeRequestCatalog(types: RequestType[]): RequestCatalogSummary {
  let activeCount = 0;
  let inactiveCount = 0;
  let internalOnlyCount = 0;
  let withFormCount = 0;
  let withFieldsCount = 0;
  let slaAlertCount = 0;
  let totalOpen = 0;
  let totalLate = 0;
  let slaDaysSum = 0;
  const complianceValues: number[] = [];

  for (const rt of types) {
    if (rt.active) {
      activeCount += 1;
      slaDaysSum += Number(rt.sla_days || 0);
    } else {
      inactiveCount += 1;
    }
    if (rt.client_visible === false) internalOnlyCount += 1;
    if (rt.native_form_id) withFormCount += 1;
    if ((rt.fields || []).length > 0) withFieldsCount += 1;
    const health = computeSlaHealth(rt);
    if (health === 'critical' || health === 'attention') slaAlertCount += 1;
    totalOpen += Number(rt.open_requests || 0);
    totalLate += Number(rt.late_requests || 0);
    if (rt.sla_compliance_pct !== null && rt.sla_compliance_pct !== undefined) {
      complianceValues.push(Number(rt.sla_compliance_pct));
    }
  }

  return {
    total_types: types.length,
    active_count: activeCount,
    inactive_count: inactiveCount,
    internal_only_count: internalOnlyCount,
    with_form_count: withFormCount,
    with_fields_count: withFieldsCount,
    sla_alert_count: slaAlertCount,
    total_open_requests: totalOpen,
    total_late_requests: totalLate,
    avg_sla_days: activeCount > 0 ? Math.round((slaDaysSum / activeCount) * 10) / 10 : 0,
    avg_sla_compliance_pct:
      complianceValues.length > 0
        ? Math.round(
            complianceValues.reduce((acc, v) => acc + v, 0) / complianceValues.length,
          )
        : null,
  };
}

export interface CatalogFilters {
  search?: string;
  departmentId?: string;
  statusFilter?: CatalogStatusFilter;
  slaFilter?: CatalogSlaFilter;
  formFilter?: CatalogFormFilter;
  sortKey?: CatalogSortKey;
}

const SLA_HEALTH_RANK: Record<SlaHealthLevel, number> = {
  critical: 0,
  attention: 1,
  healthy: 2,
  no_data: 3,
};

export function filterRequestTypes(
  types: RequestType[],
  filters: CatalogFilters,
): RequestType[] {
  const q = String(filters.search || '').trim().toLowerCase();
  const dept = filters.departmentId && filters.departmentId !== 'ALL' ? filters.departmentId : null;
  const status = filters.statusFilter || 'ALL';
  const sla = filters.slaFilter || 'ALL';
  const form = filters.formFilter || 'ALL';
  const sortKey = filters.sortKey || 'priority';

  const filtered = types.filter((rt) => {
    if (dept && rt.department_id !== dept) return false;
    if (status === 'ACTIVE' && !rt.active) return false;
    if (status === 'INACTIVE' && rt.active) return false;
    if (status === 'INTERNAL' && rt.client_visible !== false) return false;

    const health = computeSlaHealth(rt);
    if (sla === 'ALERT' && health !== 'critical' && health !== 'attention') return false;
    if (sla === 'CRITICAL' && health !== 'critical') return false;
    if (sla === 'ATTENTION' && health !== 'attention') return false;
    if (sla === 'HEALTHY' && health !== 'healthy') return false;
    if (sla === 'NO_DATA' && health !== 'no_data') return false;

    if (form === 'WITH_FORM' && !rt.native_form_id) return false;
    if (form === 'WITHOUT_FORM' && rt.native_form_id) return false;
    if (form === 'NO_FIELDS' && (rt.fields || []).length > 0) return false;

    if (q) {
      const hay = [
        rt.code || '',
        rt.name,
        rt.description || '',
        rt.department_name || '',
        rt.native_form?.title || '',
        ...(rt.fields || []).map((f) => `${f.label} ${f.key}`),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (sortKey === 'name') {
      return a.name.localeCompare(b.name, 'pt-BR');
    }
    if (sortKey === 'sla_days') {
      return a.sla_days - b.sla_days || a.name.localeCompare(b.name, 'pt-BR');
    }
    if (sortKey === 'volume') {
      const volDiff = Number(b.total_requests || 0) - Number(a.total_requests || 0);
      return volDiff !== 0 ? volDiff : a.name.localeCompare(b.name, 'pt-BR');
    }
    if (sortKey === 'sla_compliance') {
      const aComp = a.sla_compliance_pct ?? 101;
      const bComp = b.sla_compliance_pct ?? 101;
      return aComp - bComp || a.name.localeCompare(b.name, 'pt-BR');
    }
    // Default: priority (active first, critical SLA first, then late count, open count, name)
    if (a.active !== b.active) return a.active ? -1 : 1;
    const hDiff = SLA_HEALTH_RANK[computeSlaHealth(a)] - SLA_HEALTH_RANK[computeSlaHealth(b)];
    if (hDiff !== 0) return hDiff;
    const lateDiff = Number(b.late_requests || 0) - Number(a.late_requests || 0);
    if (lateDiff !== 0) return lateDiff;
    const openDiff = Number(b.open_requests || 0) - Number(a.open_requests || 0);
    if (openDiff !== 0) return openDiff;
    return a.name.localeCompare(b.name, 'pt-BR');
  });
}
