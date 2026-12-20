import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { createApiRouter } from './api.ts';
import { decryptSecret, encryptSecret, isEncryptedSecret } from './crypto.ts';
import { db } from './db.ts';
import { resolveSmtpConfig } from './nativeServices.ts';
import { attachRealtimeServer } from './realtime.ts';
import { runScheduledMaintenanceTick } from './scheduler.ts';
import { DEMO_DEFAULT_PASSWORD, resetAndReseedDatabase } from './seed.ts';
import { generateTotpCode } from './totp.ts';
import { dispatchWebPushNotification, getVapidKeys } from './webPush.ts';
import {
  addBusinessDays,
  computeObligationDueDate,
  computeSlaTransition,
  generateObligationsForClient,
  getBrazilianNationalHolidays,
} from '../src/lib/domain.ts';

process.env.NODE_ENV = 'test';

process.env.NODE_ENV = 'test';

function startTestServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  resetAndReseedDatabase();
  return new Promise((resolve) => {
    const app = express();
    app.use('/api/v1', createApiRouter());
    const server = http.createServer(app);
    attachRealtimeServer(server);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}/api/v1`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

async function loginHeaders(baseUrl: string, email: string) {
  const loginRes = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: DEMO_DEFAULT_PASSWORD }),
  });
  const loginBody = (await loginRes.json()) as any;
  const row = db.prepare(`SELECT totp_secret FROM users WHERE email = ?`).get(email) as {
    totp_secret: string;
  };
  const code = generateTotpCode(row.totp_secret);
  const verifyRes = await fetch(`${baseUrl}/auth/2fa/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pre_session_token: loginBody.pre_session_token, code }),
  });
  const session = (await verifyRes.json()) as any;
  return {
    Authorization: `Bearer ${session.access_token}`,
    'Content-Type': 'application/json',
  };
}

test('P1-1: Real SLA pause extends due_at when leaving WAITING_CLIENT (both PATCH and client message auto-resume)', async () => {
  const start = new Date('2026-12-01T10:00:00.000Z');
  const due0 = '2026-12-04T10:00:00.000Z';

  // Enter WAITING_CLIENT
  const paused = computeSlaTransition({
    currentStatus: 'IN_PROGRESS',
    nextStatus: 'WAITING_CLIENT',
    currentDueAt: due0,
    currentPausedAt: null,
    currentPausedTotalMs: 0,
    now: start,
  });
  assert.equal(paused.sla_paused_at, start.toISOString());
  assert.equal(paused.due_at, due0);

  // Resume 36 hours later -> due_at shifts +36h
  const resumed = computeSlaTransition({
    currentStatus: 'WAITING_CLIENT',
    nextStatus: 'IN_PROGRESS',
    currentDueAt: paused.due_at,
    currentPausedAt: paused.sla_paused_at,
    currentPausedTotalMs: paused.sla_paused_total_ms,
    now: new Date(start.getTime() + 36 * 3600_000),
  });
  assert.equal(resumed.sla_paused_at, null);
  assert.equal(resumed.sla_paused_total_ms, 36 * 3600_000);
  assert.equal(resumed.due_at, new Date(Date.parse(due0) + 36 * 3600_000).toISOString());

  // Integration check via PATCH /requests/:id + client reply resume
  const srv = await startTestServer();
  try {
    const marina = await loginHeaders(srv.baseUrl, 'marina@escritorio.com');
    const client = await loginHeaders(srv.baseUrl, 'contato@paoquente.com');
    const r1Id = '60000000-0000-4000-8000-000000000001';

    // Set r1 to WAITING_CLIENT and backdate sla_paused_at by 2 hours
    const patchRes = await fetch(`${srv.baseUrl}/requests/${r1Id}`, {
      method: 'PATCH',
      headers: marina,
      body: JSON.stringify({ status: 'WAITING_CLIENT' }),
    });
    assert.equal(patchRes.status, 200);
    const beforeRow = db
      .prepare(`SELECT due_at, sla_paused_at FROM requests WHERE id = ?`)
      .get(r1Id) as { due_at: string; sla_paused_at: string | null };
    assert.ok(beforeRow.sla_paused_at);

    const twoHoursAgo = new Date(Date.now() - 2 * 3600_000).toISOString();
    db.prepare(`UPDATE requests SET sla_paused_at = ? WHERE id = ?`).run(twoHoursAgo, r1Id);

    // Client replies -> auto-resumes IN_PROGRESS and extends due_at by ~2h
    const msgRes = await fetch(`${srv.baseUrl}/requests/${r1Id}/messages`, {
      method: 'POST',
      headers: client,
      body: JSON.stringify({ body: 'Segue comprovante solicitado!' }),
    });
    assert.equal(msgRes.status, 201);

    const afterRow = db
      .prepare(`SELECT status, due_at, sla_paused_at, sla_paused_total_ms FROM requests WHERE id = ?`)
      .get(r1Id) as {
      status: string;
      due_at: string;
      sla_paused_at: string | null;
      sla_paused_total_ms: number;
    };
    assert.equal(afterRow.status, 'IN_PROGRESS');
    assert.equal(afterRow.sla_paused_at, null);
    assert.ok(afterRow.sla_paused_total_ms >= 7_000_000, 'Expected ~2h accumulated pause ms');
    assert.ok(Date.parse(afterRow.due_at) > Date.parse(beforeRow.due_at) + 7_000_000);
  } finally {
    await srv.close();
  }
});

test('P1-2: Brazilian national holidays and quarterly/yearly obligation frequency filtering', () => {
  const holidays2026 = getBrazilianNationalHolidays(2026);
  assert.ok(holidays2026.has('2026-04-21'), 'Tiradentes');
  assert.ok(holidays2026.has('2026-11-20'), 'Consciência Negra');
  assert.ok(holidays2026.has('2026-04-03'), 'Sexta-Feira Santa 2026');
  assert.ok(holidays2026.has('2026-06-04'), 'Corpus Christi 2026');

  // 2026-11-20 is Friday (holiday) -> previous business day is 2026-11-19; next is 2026-11-23 (Monday)
  assert.equal(computeObligationDueDate(2026, 11, 20, 'previous'), '2026-11-19');
  assert.equal(computeObligationDueDate(2026, 11, 20, 'next'), '2026-11-23');

  // addBusinessDays skips 2026-04-21 (Tuesday holiday)
  const monApr20 = new Date('2026-04-20T12:00:00.000Z');
  assert.equal(addBusinessDays(monApr20, 1).toISOString().slice(0, 10), '2026-04-22');

  const templates = [
    {
      id: 'm1',
      code: 'DAS',
      name: 'DAS Mensal',
      day: 20,
      frequency: 'monthly' as const,
      business_day_adjust: 'previous' as const,
      regimes: ['SIMPLES' as const],
      active: true,
    },
    {
      id: 'q1',
      code: 'IRPJ-T',
      name: 'IRPJ Trimestral',
      day: 30,
      frequency: 'quarterly' as const,
      business_day_adjust: 'previous' as const,
      regimes: ['SIMPLES' as const],
      active: true,
    },
    {
      id: 'y1',
      code: 'DEFIS',
      name: 'Declaração Anual',
      day: 31,
      frequency: 'yearly' as const,
      business_day_adjust: 'previous' as const,
      regimes: ['SIMPLES' as const],
      active: true,
    },
  ];

  // February -> only monthly
  const feb = generateObligationsForClient({
    clientId: 'c1',
    taxRegime: 'SIMPLES',
    templates,
    year: 2026,
    month1Based: 2,
  });
  assert.deepEqual(
    feb.map((i) => i.code),
    ['DAS'],
  );

  // April -> monthly + quarterly
  const apr = generateObligationsForClient({
    clientId: 'c1',
    taxRegime: 'SIMPLES',
    templates,
    year: 2026,
    month1Based: 4,
  });
  assert.deepEqual(
    apr.map((i) => i.code),
    ['DAS', 'IRPJ-T'],
  );

  // May -> monthly + yearly
  const may = generateObligationsForClient({
    clientId: 'c1',
    taxRegime: 'SIMPLES',
    templates,
    year: 2026,
    month1Based: 5,
  });
  assert.deepEqual(
    may.map((i) => i.code),
    ['DAS', 'DEFIS'],
  );
});

test('P1-3 & P1-4: Composite SQLite indexes, pagination meta, AES-256-GCM encryption at rest, and immutable audit_logs triggers', async () => {
  const srv = await startTestServer();
  try {
    // 1. Verify composite indexes exist in sqlite_master
    const indexes = (
      db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'`)
        .all() as { name: string }[]
    ).map((r) => r.name);
    assert.ok(indexes.includes('idx_requests_client_status'));
    assert.ok(indexes.includes('idx_notifications_user_read_created'));
    assert.ok(indexes.includes('idx_audit_logs_created_actor'));

    // 2. Verify encryption at rest for users.totp_secret & office_config.smtp_pass
    const roundTrip = encryptSecret('MY_SUPER_SECRET_KEY');
    assert.equal(isEncryptedSecret(roundTrip), true);
    assert.equal(decryptSecret(roundTrip), 'MY_SUPER_SECRET_KEY');

    const marinaRow = db
      .prepare(`SELECT totp_secret FROM users WHERE email = 'marina@escritorio.com'`)
      .get() as { totp_secret: string };
    assert.equal(isEncryptedSecret(marinaRow.totp_secret), true);

    const marina = await loginHeaders(srv.baseUrl, 'marina@escritorio.com');

    // Update SMTP password via API -> persisted encrypted in DB, decrypted by resolveSmtpConfig
    const cfgRes = await fetch(`${srv.baseUrl}/office/config`, {
      method: 'PUT',
      headers: marina,
      body: JSON.stringify({
        smtp_host: 'smtp.contacrm.test',
        smtp_port: 587,
        smtp_user: 'mailer@contacrm.test',
        smtp_pass: 'SmtpPass!2026',
      }),
    });
    assert.equal(cfgRes.status, 200);
    const rawCfg = db
      .prepare(`SELECT smtp_pass FROM office_config WHERE id = 'default'`)
      .get() as { smtp_pass: string };
    assert.equal(isEncryptedSecret(rawCfg.smtp_pass), true);
    assert.notEqual(rawCfg.smtp_pass, 'SmtpPass!2026');
    assert.equal(resolveSmtpConfig().pass, 'SmtpPass!2026');

    // 3. Verify pagination on GET /clients and GET /requests
    const pagedClients = (await fetch(`${srv.baseUrl}/clients?page=1&per_page=1`, {
      headers: marina,
    }).then((r) => r.json())) as any;
    assert.equal(pagedClients.data.length, 1);
    assert.ok(pagedClients.meta.total >= 3);
    assert.equal(pagedClients.meta.per_page, 1);
    assert.ok(pagedClients.meta.total_pages >= 3);

    const pagedReqs = (await fetch(`${srv.baseUrl}/requests?page=1&per_page=2`, {
      headers: marina,
    }).then((r) => r.json())) as any;
    assert.equal(pagedReqs.data.length, 2);
    assert.equal(pagedReqs.meta.per_page, 2);

    // 4. Verify audit_logs append-only immutability triggers block UPDATE and DELETE
    const anyAudit = db.prepare(`SELECT id FROM audit_logs LIMIT 1`).get() as { id: string };
    assert.ok(anyAudit);
    assert.throws(
      () => db.prepare(`UPDATE audit_logs SET action = 'tampered' WHERE id = ?`).run(anyAudit.id),
      /imutável/,
    );
    assert.throws(
      () => db.prepare(`DELETE FROM audit_logs WHERE id = ?`).run(anyAudit.id),
      /imutável/,
    );
  } finally {
    await srv.close();
  }
});

test('P3: Background scheduler maintenance tick and RFC 8030 Web Push dispatch with 410 pruning', async () => {
  resetAndReseedDatabase();

  // Insert an expired refresh token (>30d) and stale idempotency key (>7d)
  const oldDate = new Date(Date.now() - 45 * 24 * 3600_000).toISOString();
  db.prepare(
    `INSERT INTO refresh_tokens (token_hash, session_id, user_id, ip, user_agent, device_label, expires_at, revoked, revoked_at, created_at)
     VALUES ('stale-hash-1', 'stale-sid-1', '30000000-0000-4000-8000-000000000001', '127.0.0.1', 'test', 'Test', ?, 1, ?, ?)`,
  ).run(oldDate, oldDate, oldDate);
  db.prepare(
    `INSERT INTO idempotency_keys (key, response_status, response_body, created_at)
     VALUES ('stale-idem-1', 201, '{}', ?)`,
  ).run(oldDate);

  const tick1 = runScheduledMaintenanceTick();
  assert.ok(tick1.expired_sessions_purged >= 1);
  assert.ok(tick1.idempotency_keys_purged >= 1);

  // Second immediate tick must be idempotent for SLA alerts (no duplicates)
  const tick2 = runScheduledMaintenanceTick();
  assert.equal(tick2.sla_alerts_sent, 0);

  // VAPID keys persist and are valid base64url strings
  const vapid1 = getVapidKeys();
  const vapid2 = getVapidKeys();
  assert.equal(vapid1.publicKey, vapid2.publicKey);
  assert.ok(vapid1.publicKey.length > 40);
  assert.ok(vapid1.privateKey.length > 20);

  // Web Push dispatch sends to valid subscription and prunes 410 Gone subscription
  const marinaId = '30000000-0000-4000-8000-000000000001';
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT OR REPLACE INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, created_at, updated_at)
     VALUES ('sub-ok', ?, 'https://push.example.com/ok', 'p256-ok', 'auth-ok', 'Test', ?, ?),
            ('sub-gone', ?, 'https://push.example.com/gone', 'p256-gone', 'auth-gone', 'Test', ?, ?)`,
  ).run(marinaId, nowIso, nowIso, marinaId, nowIso, nowIso);

  const delivered: string[] = [];
  const fakeSender = (async (sub: { endpoint: string }) => {
    if (sub.endpoint.endsWith('/gone')) {
      const err: any = new Error('Gone');
      err.statusCode = 410;
      throw err;
    }
    delivered.push(sub.endpoint);
    return { statusCode: 201, body: '', headers: {} } as any;
  }) as any;

  const pushRes = await dispatchWebPushNotification(
    marinaId,
    {
      id: 'notif-test-1',
      user_id: marinaId,
      type: 'request_assigned',
      title: 'Nova solicitação',
      body: 'Teste Web Push',
      entity_type: 'request',
      entity_id: 'req-1',
      read_at: null,
      created_at: nowIso,
    },
    fakeSender,
  );

  assert.equal(pushRes.attempted, 2);
  assert.equal(pushRes.sent, 1);
  assert.equal(pushRes.pruned, 1);
  assert.deepEqual(delivered, ['https://push.example.com/ok']);

  const remainingSubs = db
    .prepare(`SELECT id FROM push_subscriptions WHERE user_id = ?`)
    .all(marinaId) as { id: string }[];
  assert.deepEqual(
    remainingSubs.map((s) => s.id),
    ['sub-ok'],
  );
});

test('P2/P3 Architecture: Zod validation on /tenants, Multi-Tenant foundation, and StorageProvider abstraction', async () => {
  const { storageProvider } = await import('./storage.ts');
  assert.equal(storageProvider.driver, 'local');
  await storageProvider.putBuffer('storage-provider-test.txt', Buffer.from('hello storage', 'utf8'));
  assert.equal(await storageProvider.exists('storage-provider-test.txt'), true);
  assert.equal(await storageProvider.deleteObject('storage-provider-test.txt'), true);
  assert.equal(await storageProvider.exists('storage-provider-test.txt'), false);

  const srv = await startTestServer();
  try {
    const marina = await loginHeaders(srv.baseUrl, 'marina@escritorio.com');
    const carlos = await loginHeaders(srv.baseUrl, 'carlos@escritorio.com');

    // /me includes office_id defaulting to 'default'
    const me = (await fetch(`${srv.baseUrl}/me`, { headers: marina }).then((r) => r.json())) as any;
    assert.equal(me.office_id, 'default');

    // Non-admin cannot access /tenants
    const forbidden = await fetch(`${srv.baseUrl}/tenants`, { headers: carlos });
    assert.equal(forbidden.status, 403);

    // Zod validation rejects invalid slug with RFC 7807 422
    const badTenant = await fetch(`${srv.baseUrl}/tenants`, {
      method: 'POST',
      headers: marina,
      body: JSON.stringify({ slug: 'INVALID SLUG!', name: 'X' }),
    });
    assert.equal(badTenant.status, 422);
    const badBody = (await badTenant.json()) as any;
    assert.ok(Array.isArray(badBody.errors) && badBody.errors.length >= 1);

    // Valid tenant creation succeeds and appears in listing
    const created = await fetch(`${srv.baseUrl}/tenants`, {
      method: 'POST',
      headers: marina,
      body: JSON.stringify({ slug: 'filial-sp', name: 'ContaCRM Filial SP', plan: 'enterprise' }),
    });
    assert.equal(created.status, 201);

    const list = (await fetch(`${srv.baseUrl}/tenants`, { headers: marina }).then((r) =>
      r.json(),
    )) as any;
    assert.ok(list.data.some((t: any) => t.slug === 'matriz'));
    assert.ok(list.data.some((t: any) => t.slug === 'filial-sp'));
  } finally {
    await srv.close();
  }
});

test('P3 Deepening: End-to-end StorageProvider upload/download/delete, strict office_id tenant isolation, and Zod route validation', async () => {
  const { storageProvider } = await import('./storage.ts');
  const srv = await startTestServer();
  try {
    const marina = await loginHeaders(srv.baseUrl, 'marina@escritorio.com');

    // 1. Zod validation on /auth/login and /requests/bulk
    const badLogin = await fetch(`${srv.baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email' }),
    });
    assert.equal(badLogin.status, 422);
    const badLoginBody = (await badLogin.json()) as any;
    assert.ok(Array.isArray(badLoginBody.errors) && badLoginBody.errors.length >= 1);

    const badBulk = await fetch(`${srv.baseUrl}/requests/bulk`, {
      method: 'POST',
      headers: marina,
      body: JSON.stringify({ request_ids: [], status: 'INVALID_STATUS' }),
    });
    assert.equal(badBulk.status, 422);

    // 2. End-to-end upload -> stream download -> delete through StorageProvider
    const clientsList = (await fetch(`${srv.baseUrl}/clients`, { headers: marina }).then((r) =>
      r.json(),
    )) as any;
    const firstClientId = clientsList.data[0].id;

    const form = new FormData();
    form.append('file', new Blob(['conteudo-binario-storage-e2e'], { type: 'text/plain' }), 'comprovante.txt');
    form.append('client_visible', 'true');

    const authOnlyHeaders = { Authorization: marina.Authorization };
    const uploadRes = await fetch(`${srv.baseUrl}/clients/${firstClientId}/documents/upload`, {
      method: 'POST',
      headers: authOnlyHeaders,
      body: form,
    });
    assert.equal(uploadRes.status, 201);
    const uploadedDoc = (await uploadRes.json()) as any;
    const docRow = db
      .prepare(`SELECT storage_name FROM documents WHERE id = ?`)
      .get(uploadedDoc.id) as { storage_name: string };
    assert.ok(docRow.storage_name);
    assert.equal(await storageProvider.exists(docRow.storage_name), true);

    const dlRes = await fetch(`${srv.baseUrl}/documents/${uploadedDoc.id}/download`, {
      headers: authOnlyHeaders,
    });
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(await dlRes.text(), 'conteudo-binario-storage-e2e');

    const delRes = await fetch(`${srv.baseUrl}/documents/${uploadedDoc.id}`, {
      method: 'DELETE',
      headers: authOnlyHeaders,
    });
    assert.equal(delRes.status, 204);
    assert.equal(await storageProvider.exists(docRow.storage_name), false);

    // 3. Strict Multi-Tenant isolation by office_id
    const tenantCreate = await fetch(`${srv.baseUrl}/tenants`, {
      method: 'POST',
      headers: marina,
      body: JSON.stringify({ slug: 'escritorio-beta', name: 'Escritório Beta Ltda', plan: 'standard' }),
    });
    assert.equal(tenantCreate.status, 201);
    const tenantB = (await tenantCreate.json()) as { id: string };

    const betaClientId = '99999999-0000-4000-8000-000000000099';
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO clients (
        id, office_id, document_type, document, legal_name, trade_name, tax_regime, company_size,
        legal_nature, main_cnae, secondary_cnaes, state_registration, municipal_registration,
        opened_at, email, phone, address_json, notes, status, created_at, updated_at
      ) VALUES (?, ?, 'CNPJ', '98765432000199', 'Beta Isolated Corp', 'Beta Corp', 'SIMPLES', 'ME',
        '', '', '[]', '', '', '', 'beta@corp.com', '', '{}', '', 'active', ?, ?)`,
    ).run(betaClientId, tenantB.id, nowIso, nowIso);

    // Default tenant admin cannot list or access Tenant B's client
    const defaultClients = (await fetch(`${srv.baseUrl}/clients`, { headers: marina }).then((r) =>
      r.json(),
    )) as any;
    assert.equal(
      defaultClients.data.some((c: any) => c.id === betaClientId),
      false,
      'Tenant B client must not leak into default tenant listing',
    );

    const crossTenantGet = await fetch(`${srv.baseUrl}/clients/${betaClientId}`, {
      headers: marina,
    });
    assert.equal(crossTenantGet.status, 403);
  } finally {
    await srv.close();
  }
});

test('Horizon Phase: CNPJ/CNAE connector (BrasilAPI + ReceitaWS fallback + cache) and PostgreSQL DDL adapter', async () => {
  const { lookupCnpj, clearCnpjLookupCache } = await import('./connectors/cnpj.ts');
  const { dbAdapter, generatePostgresDdl } = await import('./dbAdapter.ts');

  clearCnpjLookupCache();

  // 1. Invalid CNPJ rejected locally without network call
  const invalid = await lookupCnpj('11.111.111/1111-11');
  assert.equal(invalid.ok, false);
  if (!invalid.ok) assert.equal(invalid.status, 422);

  // 2. BrasilAPI primary success + cache hit on second call
  let calls = 0;
  const mockBrasilApi = async (url: string) => {
    calls += 1;
    assert.ok(url.includes('brasilapi.com.br/api/cnpj/v1/11222333000181'));
    return new Response(
      JSON.stringify({
        razao_social: 'ALPHA CONTABILIDADE LTDA',
        nome_fantasia: 'ALPHA CONTABIL',
        natureza_juridica: '206-2 - Sociedade Empresária Limitada',
        cnae_fiscal: 6920601,
        cnae_fiscal_descricao: 'Atividades de contabilidade',
        cnaes_secundarios: [{ codigo: 6920602, descricao: 'Consultoria contábil' }],
        data_inicio_atividade: '2020-01-15',
        email: 'CONTATO@ALPHA.COM.BR',
        ddd_telefone_1: '1133334444',
        porte: 'MICRO EMPRESA',
        opcao_pelo_simples: true,
        opcao_pelo_mei: false,
        descricao_situacao_cadastral: 'ATIVA',
        descricao_tipo_de_logradouro: 'AVENIDA',
        logradouro: 'PAULISTA',
        numero: '1000',
        bairro: 'BELA VISTA',
        municipio: 'SAO PAULO',
        uf: 'SP',
        cep: '01310100',
        qsa: [{ nome_socio: 'MARIA SILVA', qualificacao_socio: 'Sócia-Administradora', data_entrada_sociedade: '2020-01-15' }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const first = await lookupCnpj('11.222.333/0001-81', mockBrasilApi);
  assert.equal(first.ok, true);
  if (first.ok) {
    assert.equal(first.data.source, 'brasilapi');
    assert.equal(first.data.cached, false);
    assert.equal(first.data.legal_name, 'ALPHA CONTABILIDADE LTDA');
    assert.equal(first.data.suggested_tax_regime, 'SIMPLES');
    assert.equal(first.data.partners.length, 1);
  }
  const second = await lookupCnpj('11222333000181', mockBrasilApi);
  assert.equal(second.ok, true);
  if (second.ok) assert.equal(second.data.cached, true);
  assert.equal(calls, 1);

  // 3. Fallback to ReceitaWS when BrasilAPI fails
  clearCnpjLookupCache();
  const mockFallback = async (url: string) => {
    if (url.includes('brasilapi.com.br')) {
      return new Response('unavailable', { status: 503 });
    }
    return new Response(
      JSON.stringify({
        status: 'OK',
        nome: 'BETA SERVICOS SA',
        fantasia: 'BETA',
        natureza_juridica: '205-4 - Sociedade Anônima Fechada',
        atividade_principal: [{ code: '62.01-5-01', text: 'Desenvolvimento de software' }],
        atividades_secundarias: [],
        abertura: '10/05/2018',
        email: 'fin@beta.com',
        telefone: '(11) 4000-1000',
        porte: 'DEMAIS',
        situacao: 'ATIVA',
        logradouro: 'RUA AUGUSTA',
        numero: '500',
        municipio: 'SAO PAULO',
        uf: 'SP',
        cep: '01304-000',
        qsa: [{ nome: 'JOAO SOUZA', qual: 'Diretor' }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };
  const fb = await lookupCnpj('11.222.333/0001-81', mockFallback);
  assert.equal(fb.ok, true);
  if (fb.ok) {
    assert.equal(fb.data.source, 'receitaws');
    assert.equal(fb.data.legal_name, 'BETA SERVICOS SA');
    assert.equal(fb.data.suggested_tax_regime, 'PRESUMIDO');
  }

  // 4. DatabaseAdapter & PostgreSQL DDL exporter
  assert.equal(dbAdapter.dialect, 'sqlite');
  assert.equal(await dbAdapter.ping(), true);
  const tables = await dbAdapter.listTables();
  assert.ok(tables.includes('tenants'));
  assert.ok(tables.includes('clients'));
  assert.ok(tables.includes('audit_logs'));

  const pgDdl = generatePostgresDdl();
  assert.ok(pgDdl.includes('CREATE TABLE IF NOT EXISTS'));
  assert.ok(pgDdl.includes('CREATE INDEX IF NOT EXISTS'));
  assert.ok(pgDdl.includes('trg_audit_logs_no_update'));
  assert.ok(pgDdl.includes('trg_audit_logs_no_delete'));
  assert.ok(pgDdl.includes('LANGUAGE plpgsql'));
});

test('Security Hardening: Single-use 30s download tickets and CNPJ lookup RBAC/validation', async () => {
  const srv = await startTestServer();
  try {
    const marina = await loginHeaders(srv.baseUrl, 'marina@escritorio.com');
    const clientUserRow = db
      .prepare(`SELECT email FROM users WHERE role = 'client_user' LIMIT 1`)
      .get() as { email: string };
    const cliente = await loginHeaders(srv.baseUrl, clientUserRow.email);

    // 1. CNPJ lookup RBAC & validation
    const clientForbidden = await fetch(`${srv.baseUrl}/clients/lookup-cnpj/11222333000181`, {
      headers: cliente,
    });
    assert.equal(clientForbidden.status, 403);

    const invalidCnpj = await fetch(`${srv.baseUrl}/clients/lookup-cnpj/11111111111111`, {
      headers: marina,
    });
    assert.equal(invalidCnpj.status, 422);

    // 2. Single-use download ticket for vault document
    const anyDoc = db
      .prepare(`SELECT id FROM documents WHERE is_folder = 0 LIMIT 2`)
      .all() as { id: string }[];
    assert.ok(anyDoc.length >= 1);
    const docId = anyDoc[0].id;

    const ticketRes = await fetch(`${srv.baseUrl}/downloads/ticket`, {
      method: 'POST',
      headers: marina,
      body: JSON.stringify({ resource_type: 'document', resource_id: docId }),
    });
    assert.equal(ticketRes.status, 201);
    const { ticket, expires_in_seconds } = (await ticketRes.json()) as {
      ticket: string;
      expires_in_seconds: number;
    };
    assert.ok(ticket.length >= 20);
    assert.equal(expires_in_seconds, 30);

    // First download with ?ticket= succeeds WITHOUT Authorization header
    const dl1 = await fetch(`${srv.baseUrl}/documents/${docId}/download?ticket=${encodeURIComponent(ticket)}`);
    assert.equal(dl1.status, 200);
    assert.equal(dl1.headers.get('x-content-type-options'), 'nosniff');

    // Reusing the same ticket is rejected with 401
    const dl2 = await fetch(`${srv.baseUrl}/documents/${docId}/download?ticket=${encodeURIComponent(ticket)}`);
    assert.equal(dl2.status, 401);

    // Resource mismatch is rejected with 401
    if (anyDoc.length >= 2) {
      const ticketRes2 = await fetch(`${srv.baseUrl}/downloads/ticket`, {
        method: 'POST',
        headers: marina,
        body: JSON.stringify({ resource_type: 'document', resource_id: docId }),
      });
      const t2 = ((await ticketRes2.json()) as { ticket: string }).ticket;
      const wrongDoc = await fetch(
        `${srv.baseUrl}/documents/${anyDoc[1].id}/download?ticket=${encodeURIComponent(t2)}`,
      );
      assert.equal(wrongDoc.status, 401);
    }
  } finally {
    await srv.close();
  }
});

test('Clean Production Boot & First-Run Setup: clearDatabaseForProduction yields empty DB, /auth/setup creates initial admin and locks afterwards', async () => {
  const { clearDatabaseForProduction } = await import('./seed.ts');
  const srv = await startTestServer();
  try {
    clearDatabaseForProduction();

    // 1. Database is truly clean: 0 users, 0 clients, demo_mode = false
    const setupStatus = (await fetch(`${srv.baseUrl}/auth/setup-status`).then((r) =>
      r.json(),
    )) as any;
    assert.equal(setupStatus.needs_setup, true);
    assert.equal(setupStatus.demo_mode, false);

    const demoAccs = (await fetch(`${srv.baseUrl}/auth/demo-accounts`).then((r) =>
      r.json(),
    )) as any;
    assert.equal(demoAccs.demo_mode, false);
    assert.deepEqual(demoAccs.accounts, []);

    // 2. Weak password rejected with RFC 7807 422
    const weakSetup = await fetch(`${srv.baseUrl}/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        office_name: 'Escritório Real Ltda',
        admin_name: 'Diogo Admin',
        admin_email: 'diogo@escritorioreal.com.br',
        password: '123',
      }),
    });
    assert.equal(weakSetup.status, 422);

    // 3. Valid initial setup creates first admin, sets office_name, keeps demo_mode=0
    const setupRes = await fetch(`${srv.baseUrl}/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        office_name: 'Escritório Real Ltda',
        admin_name: 'Diogo Admin',
        admin_email: 'diogo@escritorioreal.com.br',
        password: 'ProdPassword!2026',
      }),
    });
    assert.equal(setupRes.status, 201);
    const setupBody = (await setupRes.json()) as any;
    assert.ok(setupBody.access_token);
    assert.equal(setupBody.user.email, 'diogo@escritorioreal.com.br');
    assert.equal(setupBody.user.role, 'admin');

    // Verify authenticated /me works and /clients is empty (no demo data)
    const meRes = (await fetch(`${srv.baseUrl}/me`, {
      headers: { Authorization: `Bearer ${setupBody.access_token}` },
    }).then((r) => r.json())) as any;
    assert.equal(meRes.email, 'diogo@escritorioreal.com.br');

    const clientsRes = (await fetch(`${srv.baseUrl}/clients`, {
      headers: { Authorization: `Bearer ${setupBody.access_token}` },
    }).then((r) => r.json())) as any;
    assert.equal(clientsRes.total, 0);

    // 4. Subsequent /auth/setup is permanently locked (409 Conflict)
    const afterStatus = (await fetch(`${srv.baseUrl}/auth/setup-status`).then((r) =>
      r.json(),
    )) as any;
    assert.equal(afterStatus.needs_setup, false);

    const secondSetup = await fetch(`${srv.baseUrl}/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        office_name: 'Invasor',
        admin_name: 'Invasor',
        admin_email: 'invasor@evil.com',
        password: 'EvilPassword!2026',
      }),
    });
    assert.equal(secondSetup.status, 409);
  } finally {
    await srv.close();
  }
});
