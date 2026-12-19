import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRequestTimeline,
  buildStatusProgressionSteps,
  formatTimelineDuration,
} from './requestTimeline';
import type { Message, ServiceRequest } from '../types/crm';

function makeBaseRequest(overrides: Partial<ServiceRequest> = {}): ServiceRequest {
  return {
    id: 'req-1',
    protocol: '2026-000001',
    client_id: 'client-1',
    client_name: 'Padaria Pão Quente',
    request_type_id: 'rt-1',
    request_type_name: 'Emissão de certidão negativa',
    department_id: 'dept-1',
    department_name: 'Fiscal',
    assignee_id: 'emp-1',
    assignee_name: 'Marina Souza',
    status: 'IN_PROGRESS',
    priority: 'HIGH',
    due_at: '2026-12-08T12:00:00.000Z',
    sla_status: 'on_time',
    data: {},
    type_snapshot: { name: 'Emissão de certidão negativa', sla_days: 3, fields: [] },
    created_by: 'user-client',
    created_at: '2026-12-05T08:00:00.000Z',
    closed_at: null,
    events: [
      {
        id: 'e1',
        request_id: 'req-1',
        type: 'created',
        actor_user_id: 'user-client',
        actor_name: 'Padaria Pão Quente',
        payload: { protocol: '2026-000001' },
        created_at: '2026-12-05T08:00:00.000Z',
      },
      {
        id: 'e2',
        request_id: 'req-1',
        type: 'assigned',
        actor_user_id: 'system',
        actor_name: 'Sistema (Roteamento)',
        payload: { assignee: 'Marina Souza', reason: 'Carteira titular do cliente' },
        created_at: '2026-12-05T08:00:01.000Z',
      },
      {
        id: 'e3',
        request_id: 'req-1',
        type: 'status_changed',
        actor_user_id: 'user-marina',
        actor_name: 'Marina Souza',
        payload: { from: 'OPEN', to: 'IN_PROGRESS' },
        created_at: '2026-12-05T09:30:00.000Z',
      },
      {
        id: 'e4',
        request_id: 'req-1',
        type: 'meeting',
        actor_user_id: 'user-marina',
        actor_name: 'Marina Souza',
        payload: { starts_at: '2026-12-05T15:00:00.000Z', duration_min: 30 },
        created_at: '2026-12-05T10:00:00.000Z',
      },
    ],
    attachments: [
      {
        id: 'att-1',
        request_id: 'req-1',
        document_id: 'doc-1',
        name: 'cnd-rascunho.pdf',
        mime: 'application/pdf',
        size: 14200,
        uploaded_by: 'user-marina',
        uploaded_by_name: 'Marina Souza',
        created_at: '2026-12-05T10:15:00.000Z',
      },
    ],
    ...overrides,
  };
}

const sampleMessages: Message[] = [
  {
    id: 'm1',
    request_id: 'req-1',
    sender_user_id: 'user-client',
    sender_name: 'Padaria Pão Quente',
    sender_role: 'client_user',
    body: 'Preciso da CND atualizada para licitação.',
    is_internal: false,
    created_at: '2026-12-05T08:45:00.000Z',
    read_at: null,
  },
  {
    id: 'm2',
    request_id: 'req-1',
    sender_user_id: 'user-marina',
    sender_name: 'Marina Souza',
    sender_role: 'admin',
    body: 'Nota confidencial: checar parcelamento PERT antes.',
    is_internal: true,
    created_at: '2026-12-05T09:15:00.000Z',
    read_at: null,
  },
  {
    id: 'm3',
    request_id: 'req-1',
    sender_user_id: 'user-marina',
    sender_name: 'Marina Souza',
    sender_role: 'admin',
    body: '📹 Sala de Vídeo WebRTC agendada para 05/12 às 15:00.',
    is_internal: false,
    created_at: '2026-12-05T10:00:01.000Z',
    read_at: null,
  },
  {
    id: 'm4',
    request_id: 'req-1',
    sender_user_id: 'user-marina',
    sender_name: 'Marina Souza',
    sender_role: 'admin',
    body: 'Já iniciei a conferência e aviso em breve.',
    is_internal: false,
    created_at: '2026-12-05T10:20:00.000Z',
    read_at: null,
  },
];

test('buildRequestTimeline merges events, messages, and attachments in chronological order and hides internal notes from clients', () => {
  const req = makeBaseRequest();
  const officeTimeline = buildRequestTimeline(req, sampleMessages, {
    viewerRole: 'admin',
    sortOrder: 'asc',
    now: new Date('2026-12-05T12:00:00.000Z'),
  });

  // Deduplicates the WebRTC system echo message m3 against event e4
  assert.equal(officeTimeline.items.length, 8);
  assert.equal(officeTimeline.counts.status, 3);
  assert.equal(officeTimeline.counts.interactions, 3);
  assert.equal(officeTimeline.counts.milestones, 2);
  assert.equal(officeTimeline.items[0].kind, 'created');
  assert.equal(officeTimeline.items[officeTimeline.items.length - 1].kind, 'message_office');
  assert.ok(officeTimeline.items.some((i) => i.kind === 'note_internal'));
  assert.ok(officeTimeline.items.some((i) => i.kind === 'attachment'));

  // Client view must strictly hide internal notes
  const clientTimeline = buildRequestTimeline(req, sampleMessages, {
    viewerRole: 'client_user',
    sortOrder: 'desc',
    now: new Date('2026-12-05T12:00:00.000Z'),
  });
  assert.equal(clientTimeline.items.length, 7);
  assert.equal(
    clientTimeline.items.some((i) => i.kind === 'note_internal' || i.is_internal),
    false,
  );
  // Descending order places newest item first
  assert.equal(clientTimeline.items[0].kind, 'message_office');
  assert.equal(clientTimeline.items[clientTimeline.items.length - 1].kind, 'created');

  // Category filter returns only status & assignment events
  const statusOnly = buildRequestTimeline(req, sampleMessages, {
    viewerRole: 'admin',
    category: 'status',
  });
  assert.equal(statusOnly.items.length, 3);
  assert.ok(statusOnly.items.every((i) => i.category === 'status'));
});

test('buildStatusProgressionSteps maps lifecycle stages, visited WAITING_CLIENT, DONE, and CANCELLED accurately', () => {
  const inProgress = buildStatusProgressionSteps(
    makeBaseRequest(),
    new Date('2026-12-05T12:00:00.000Z'),
  );
  assert.deepEqual(
    inProgress.steps.map((s) => `${s.status}:${s.state}`),
    ['OPEN:completed', 'IN_PROGRESS:current', 'DONE:upcoming'],
  );
  assert.equal(inProgress.status_changes_count, 1);
  assert.equal(inProgress.elapsed_label, '4h');

  const waiting = buildStatusProgressionSteps(
    makeBaseRequest({
      status: 'WAITING_CLIENT',
      events: [
        ...(makeBaseRequest().events || []),
        {
          id: 'e5',
          request_id: 'req-1',
          type: 'status_changed',
          actor_user_id: 'user-marina',
          actor_name: 'Marina Souza',
          payload: { from: 'IN_PROGRESS', to: 'WAITING_CLIENT' },
          created_at: '2026-12-05T11:00:00.000Z',
        },
      ],
    }),
    new Date('2026-12-05T12:00:00.000Z'),
  );
  assert.deepEqual(
    waiting.steps.map((s) => `${s.status}:${s.state}`),
    ['OPEN:completed', 'IN_PROGRESS:completed', 'WAITING_CLIENT:current', 'DONE:upcoming'],
  );

  const cancelled = buildStatusProgressionSteps(
    makeBaseRequest({
      status: 'CANCELLED',
      closed_at: '2026-12-05T10:30:00.000Z',
      events: [
        ...(makeBaseRequest().events || []),
        {
          id: 'e6',
          request_id: 'req-1',
          type: 'status_changed',
          actor_user_id: 'user-client',
          actor_name: 'Padaria Pão Quente',
          payload: { from: 'IN_PROGRESS', to: 'CANCELLED' },
          created_at: '2026-12-05T10:30:00.000Z',
        },
      ],
    }),
  );
  assert.deepEqual(
    cancelled.steps.map((s) => `${s.status}:${s.state}`),
    ['OPEN:completed', 'IN_PROGRESS:completed', 'CANCELLED:cancelled'],
  );
  assert.equal(cancelled.is_closed, true);
  assert.equal(cancelled.elapsed_label, '2h 30min');
});

test('formatTimelineDuration handles minutes, hours, and days cleanly', () => {
  assert.equal(formatTimelineDuration(20_000), '< 1 min');
  assert.equal(formatTimelineDuration(15 * 60_000), '15 min');
  assert.equal(formatTimelineDuration(3 * 3600_000 + 25 * 60_000), '3h 25min');
  assert.equal(formatTimelineDuration(26 * 3600_000), '1d 2h');
});
