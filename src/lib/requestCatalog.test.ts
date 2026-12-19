import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeSlaHealth,
  filterRequestTypes,
  formatAvgResolutionHours,
  generateUniqueDuplicateCode,
  normalizeServiceCode,
  reorderFields,
  slugifyFieldKey,
  summarizeRequestCatalog,
  validateRequestTypeInput,
} from './requestCatalog';
import type { RequestType, RequestTypeField } from '../types/crm';

function makeType(overrides: Partial<RequestType> = {}): RequestType {
  return {
    id: overrides.id || 't-1',
    code: overrides.code ?? 'FIS-01',
    name: overrides.name || 'Emissão de certidão negativa',
    description: overrides.description || 'CND Federal, Estadual e Municipal.',
    department_id: overrides.department_id || 'd-1',
    department_name: overrides.department_name || 'Fiscal',
    sla_days: overrides.sla_days ?? 2,
    default_priority: overrides.default_priority || 'NORMAL',
    client_visible: overrides.client_visible ?? true,
    active: overrides.active ?? true,
    native_form_id: overrides.native_form_id ?? null,
    fields: overrides.fields || [],
    total_requests: overrides.total_requests ?? 0,
    open_requests: overrides.open_requests ?? 0,
    completed_requests: overrides.completed_requests ?? 0,
    late_requests: overrides.late_requests ?? 0,
    at_risk_requests: overrides.at_risk_requests ?? 0,
    sla_compliance_pct: overrides.sla_compliance_pct ?? null,
    avg_resolution_hours: overrides.avg_resolution_hours ?? null,
  };
}

test('slugifyFieldKey, normalizeServiceCode, and generateUniqueDuplicateCode handle accents and collisions', () => {
  assert.equal(slugifyFieldKey('Razão Social Pretendida'), 'razao_social_pretendida');
  assert.equal(
    slugifyFieldKey('Competência', ['competencia', 'competencia_2']),
    'competencia_3',
  );
  assert.equal(normalizeServiceCode('fisc 02 / alt'), 'FISC-02-ALT');
  assert.equal(normalizeServiceCode('', 'Admissão'), 'ADM-01');
  assert.equal(
    generateUniqueDuplicateCode('FIS-01', ['FIS-01', 'FIS-01-C2']),
    'FIS-01-C3',
  );
});

test('validateRequestTypeInput validates SLA bounds, duplicate keys, and select options', () => {
  assert.equal(
    validateRequestTypeInput({
      name: 'Certidão',
      department_id: 'd1',
      sla_days: 0,
    }).valid,
    false,
  );

  assert.equal(
    validateRequestTypeInput({
      name: 'Certidão',
      department_id: 'd1',
      sla_days: 2,
      fields: [
        { key: 'esfera', label: 'Esfera', field_type: 'select', options: [] },
      ],
    }).valid,
    false,
  );

  assert.equal(
    validateRequestTypeInput({
      name: 'Certidão',
      department_id: 'd1',
      sla_days: 2,
      fields: [
        { key: 'comp', label: 'Competência', field_type: 'text' },
        { key: 'comp', label: 'Outra', field_type: 'text' },
      ],
    }).valid,
    false,
  );

  const ok = validateRequestTypeInput({
    code: 'fis-02',
    name: 'Revisão Fiscal',
    department_id: 'd1',
    sla_days: 3,
    default_priority: 'HIGH',
    fields: [
      { label: 'Esfera', field_type: 'select', required: true, options: ['Federal', 'Federal', 'Estadual'] },
      { label: 'Finalidade', field_type: 'textarea', validation: { placeholder: 'Descreva o uso' } },
    ],
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.normalizedCode, 'FIS-02');
  assert.equal(ok.normalizedFields.length, 2);
  assert.deepEqual(ok.normalizedFields[0].options, ['Federal', 'Estadual']);
  assert.equal(ok.normalizedFields[0].position, 1);
  assert.equal(ok.normalizedFields[1].position, 2);
});

test('reorderFields reindexes positions cleanly', () => {
  const fields: RequestTypeField[] = [
    { key: 'a', label: 'A', field_type: 'text', required: true, position: 1 },
    { key: 'b', label: 'B', field_type: 'number', required: false, position: 2 },
    { key: 'c', label: 'C', field_type: 'date', required: false, position: 3 },
  ];
  const reordered = reorderFields(fields, 2, 0);
  assert.deepEqual(
    reordered.map((f) => `${f.key}:${f.position}`),
    ['c:1', 'a:2', 'b:3'],
  );
});

test('computeSlaHealth, summarizeRequestCatalog, filterRequestTypes, and formatAvgResolutionHours work accurately', () => {
  const t1 = makeType({
    id: '1',
    code: 'FIS-01',
    name: 'CND',
    late_requests: 1,
    open_requests: 2,
    total_requests: 4,
    sla_compliance_pct: 60,
    avg_resolution_hours: 18.4,
    native_form_id: 'nf-1',
    fields: [{ key: 'k', label: 'K', field_type: 'text', required: true, position: 1 }],
  });
  const t2 = makeType({
    id: '2',
    code: 'SOC-01',
    name: 'Abertura',
    department_id: 'd-2',
    department_name: 'Contábil',
    at_risk_requests: 1,
    open_requests: 1,
    total_requests: 2,
    sla_compliance_pct: 100,
    avg_resolution_hours: 36,
    client_visible: false,
  });
  const t3 = makeType({
    id: '3',
    code: 'DP-01',
    name: 'Admissão',
    active: false,
    total_requests: 0,
    sla_days: 5,
  });

  assert.equal(computeSlaHealth(t1), 'critical');
  assert.equal(computeSlaHealth(t2), 'attention');
  assert.equal(computeSlaHealth(t3), 'no_data');

  const summary = summarizeRequestCatalog([t1, t2, t3]);
  assert.equal(summary.total_types, 3);
  assert.equal(summary.active_count, 2);
  assert.equal(summary.inactive_count, 1);
  assert.equal(summary.internal_only_count, 1);
  assert.equal(summary.with_form_count, 1);
  assert.equal(summary.with_fields_count, 1);
  assert.equal(summary.sla_alert_count, 2);
  assert.equal(summary.total_open_requests, 3);
  assert.equal(summary.total_late_requests, 1);
  assert.equal(summary.avg_sla_compliance_pct, 80);

  assert.deepEqual(
    filterRequestTypes([t3, t2, t1], { sortKey: 'priority' }).map((t) => t.id),
    ['1', '2', '3'],
  );
  assert.deepEqual(
    filterRequestTypes([t1, t2, t3], { statusFilter: 'INTERNAL' }).map((t) => t.id),
    ['2'],
  );
  assert.deepEqual(
    filterRequestTypes([t1, t2, t3], { slaFilter: 'CRITICAL' }).map((t) => t.id),
    ['1'],
  );
  assert.deepEqual(
    filterRequestTypes([t1, t2, t3], { search: 'SOC-01' }).map((t) => t.id),
    ['2'],
  );

  assert.equal(formatAvgResolutionHours(null), '—');
  assert.equal(formatAvgResolutionHours(0.5), '30min');
  assert.equal(formatAvgResolutionHours(6.25), '6,3h');
  assert.equal(formatAvgResolutionHours(36), '1,5d');
});
