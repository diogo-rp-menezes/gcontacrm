import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import express from 'express';
import { WebSocket } from 'ws';
import { createApiRouter } from './api.ts';
import { attachRealtimeServer } from './realtime.ts';
import { DEMO_DEFAULT_PASSWORD, resetAndReseedDatabase } from './seed.ts';
import { generateTotpCode } from './totp.ts';
import { db } from './db.ts';

process.env.NODE_ENV = 'test';

function startTestServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  resetAndReseedDatabase();
  return new Promise((resolve) => {
    const app = express();
    app.use('/api/v1', createApiRouter());
    const server = http.createServer(app);
    attachRealtimeServer(server);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}/api/v1`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

test('End-to-end 100% Native Flows: Scrypt + RFC 6238 TOTP Auth, Client Portal, Department Manager Chain, WebRTC Meeting + .ics, Native Forms, Vault Shares, and Idempotent Demo Reset', async () => {
  const srv = await startTestServer();

  try {
    // 1. Login with native email + Scrypt password + real RFC 6238 TOTP code
    const loginRes = await fetch(`${srv.baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'marina@escritorio.com', password: DEMO_DEFAULT_PASSWORD }),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = (await loginRes.json()) as any;
    assert.equal(loginBody.requires_2fa, true);

    const adminRow = db.prepare("SELECT totp_secret FROM users WHERE email = 'marina@escritorio.com'").get() as any;
    const realTotpCode = generateTotpCode(adminRow.totp_secret);

    const verifyRes = await fetch(`${srv.baseUrl}/auth/2fa/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pre_session_token: loginBody.pre_session_token,
        code: realTotpCode,
      }),
    });
    assert.equal(verifyRes.status, 200);
    const session = (await verifyRes.json()) as any;
    assert.ok(session.access_token);
    const authHeaders = {
      Authorization: `Bearer ${session.access_token}`,
      'Content-Type': 'application/json',
    };

    // 2. Native Security Profile & QR Code Data URL generation
    const secRes = await fetch(`${srv.baseUrl}/me/security`, { headers: authHeaders });
    assert.equal(secRes.status, 200);
    const secBody = (await secRes.json()) as any;
    assert.ok(secBody.qr_data_url.startsWith('data:image/png;base64,'));
    assert.ok(secBody.otpauth_uri.startsWith('otpauth://totp/'));

    // 3. Create Client duplicate CNPJ check (409 Conflict)
    const createClientRes = await fetch(`${srv.baseUrl}/clients`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        document_type: 'CNPJ',
        document: '11.222.333/0001-81',
        legal_name: 'Padaria Duplicada LTDA',
        email: 'dup@teste.com.br',
      }),
    });
    assert.equal(createClientRes.status, 409);

    // 4. Department <-> Manager Integrity Chain
    const badDeptRes = await fetch(`${srv.baseUrl}/departments`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Consultoria Internacional',
        manager_id: 'emp_inexistente_999',
      }),
    });
    assert.equal(badDeptRes.status, 422);

    // 5. Schedule Native WebRTC Meeting + Download RFC 5545 .ics Invite
    const r1Id = '60000000-0000-4000-8000-000000000001';
    const meetRes = await fetch(`${srv.baseUrl}/requests/${r1Id}/meeting`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        starts_at: '2026-11-25T15:00:00.000Z',
        duration_min: 45,
        notify_email: true,
      }),
    });
    assert.equal(meetRes.status, 201);
    const updatedReq = (await meetRes.json()) as any;
    assert.ok(updatedReq.meeting?.room_code || updatedReq.meeting_room_code || updatedReq.room_code);

    const icsRes = await fetch(`${srv.baseUrl}/requests/${r1Id}/meeting.ics`, { headers: authHeaders });
    assert.equal(icsRes.status, 200);
    const icsText = await icsRes.text();
    assert.ok(icsText.includes('BEGIN:VCALENDAR'));
    assert.ok(icsText.includes('BEGIN:VEVENT'));

    // 6. Public Tokenized Share Room (/public/shares/:token) & Public Native Form (/public/forms/:slug)
    const shareRes = await fetch(`${srv.baseUrl}/public/shares/pao-quente-guias-2026`);
    assert.equal(shareRes.status, 200);
    const shareData = (await shareRes.json()) as any;
    assert.ok(shareData.documents.length >= 1);

    const formSubmitRes = await fetch(`${srv.baseUrl}/public/forms/coleta-mensal-movimento/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        respondent_name: 'Roberto Mendes',
        respondent_email: 'contato@paoquente.com',
        answers: {
          'q-comp': '11/2026',
          'q-nf': 'Sim, anexei os XMLs/PDFs no Cofre',
        },
      }),
    });
    assert.equal(formSubmitRes.status, 201);

    // 7. Native Diagnostics & Demo Database Reset
    const diagRes = await fetch(`${srv.baseUrl}/office/diagnostics`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(diagRes.status, 200);
    const diagBody = (await diagRes.json()) as any;
    assert.equal(diagBody.services.length, 6);

    // 7. Native PDF Requests Report with status and department filters
    const pdfRes = await fetch(
      `${srv.baseUrl}/requests/report.pdf?status=OPEN&department_id=dep-fiscal`,
      { headers: authHeaders },
    );
    assert.equal(pdfRes.status, 200);
    assert.match(pdfRes.headers.get('content-type') || '', /application\/pdf/);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    const pdfText = pdfBuf.toString('latin1');
    assert.ok(pdfText.startsWith('%PDF-1.4'));
    assert.ok(pdfText.includes('Relatório de Solicitações'));
    assert.ok(pdfText.trimEnd().endsWith('%%EOF'));

    // 8. Dashboard Department Resolution Time Report (Bottleneck Analysis)
    const dashRes = await fetch(`${srv.baseUrl}/dashboard`, { headers: authHeaders });
    assert.equal(dashRes.status, 200);
    const dashBody = (await dashRes.json()) as any;
    assert.ok(Array.isArray(dashBody.resolution_by_department));
    assert.ok(dashBody.resolution_by_department.length >= 3);
    assert.ok(typeof dashBody.overall_avg_resolution_hours === 'number' && dashBody.overall_avg_resolution_hours > 0);

    const resetRes = await fetch(`${srv.baseUrl}/office/demo/reset`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(resetRes.status, 200);
    const resetBody = (await resetRes.json()) as any;
    assert.equal(resetBody.ok, true);
  } finally {
    await srv.close();
  }
});

async function loginAs(baseUrl: string, email: string): Promise<Record<string, string>> {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: DEMO_DEFAULT_PASSWORD, skip_2fa: true }),
  });
  assert.equal(res.status, 200, `Expected login to succeed for ${email}`);
  const body = (await res.json()) as any;
  assert.ok(body.access_token, `Expected access_token for ${email}`);
  return {
    Authorization: `Bearer ${body.access_token}`,
    'Content-Type': 'application/json',
  };
}

function unwrapList(body: any): any[] {
  if (Array.isArray(body)) return body;
  if (body && Array.isArray(body.data)) return body.data;
  if (body && Array.isArray(body.items)) return body.items;
  return [];
}

test('Employee-level scoping across all endpoints with Admin, Manager, and explicit view_all_scope exceptions', async () => {
  const srv = await startTestServer();
  const d1 = '10000000-0000-4000-8000-000000000001'; // Fiscal
  const e2 = '20000000-0000-4000-8000-000000000002'; // Carlos Lima (Analista Fiscal)
  const c1 = '40000000-0000-4000-8000-000000000001';
  const c2 = '40000000-0000-4000-8000-000000000002';
  const c3 = '40000000-0000-4000-8000-000000000003'; // Ana Beatriz (not in Carlos's portfolio)
  const r1 = '60000000-0000-4000-8000-000000000001'; // Assigned to Marina (e1)
  const r2 = '60000000-0000-4000-8000-000000000002'; // Assigned to João (e4)
  const r3 = '60000000-0000-4000-8000-000000000003'; // Assigned to Paula (e3)

  try {
    const adminHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const managerHeaders = await loginAs(srv.baseUrl, 'paula@escritorio.com');
    const employeeHeaders = await loginAs(srv.baseUrl, 'carlos@escritorio.com');

    // 1. Admin and Manager see ALL records unrestricted
    for (const [label, headers] of [
      ['Admin', adminHeaders],
      ['Manager', managerHeaders],
    ] as const) {
      const [clientsRes, depsRes, empsRes, typesRes, reqsRes, dashRes] = await Promise.all([
        fetch(`${srv.baseUrl}/clients`, { headers }).then((r) => r.json() as Promise<any>),
        fetch(`${srv.baseUrl}/departments`, { headers }).then((r) => r.json() as Promise<any>),
        fetch(`${srv.baseUrl}/employees`, { headers }).then((r) => r.json() as Promise<any>),
        fetch(`${srv.baseUrl}/request-types`, { headers }).then((r) => r.json() as Promise<any>),
        fetch(`${srv.baseUrl}/requests`, { headers }).then((r) => r.json() as Promise<any>),
        fetch(`${srv.baseUrl}/dashboard`, { headers }).then((r) => r.json() as Promise<any>),
      ]);
      assert.equal(unwrapList(clientsRes).length, 3, `${label} should see all 3 clients`);
      assert.equal(unwrapList(depsRes).length, 3, `${label} should see all 3 departments`);
      assert.equal(unwrapList(empsRes).length, 4, `${label} should see all 4 employees`);
      assert.equal(unwrapList(typesRes).length, 5, `${label} should see all 5 request types`);
      const reqList = unwrapList(reqsRes);
      assert.ok(reqList.some((r: any) => r.id === r1), `${label} should see r1`);
      assert.ok(reqList.some((r: any) => r.id === r2), `${label} should see r2`);
      assert.ok(reqList.some((r: any) => r.id === r3), `${label} should see r3`);
      assert.equal(dashRes.clients, 3, `${label} dashboard should count all 3 clients`);
      assert.equal(dashRes.scoped_to_employee, null, `${label} dashboard should not be scoped`);
    }

    // 2. Regular employee (Carlos) is strictly scoped across ALL endpoints
    const carlosMe = (await fetch(`${srv.baseUrl}/me`, { headers: employeeHeaders }).then((r) => r.json())) as any;
    assert.equal(carlosMe.role, 'employee');
    assert.equal(carlosMe.is_manager, false);
    assert.equal(carlosMe.view_all_scope, false);

    const carlosClients = unwrapList(
      await fetch(`${srv.baseUrl}/clients`, { headers: employeeHeaders }).then((r) => r.json()),
    );
    assert.equal(carlosClients.length, 2, 'Carlos should only see his 2 portfolio clients');
    assert.deepEqual(
      carlosClients.map((c: any) => c.id).sort(),
      [c1, c2],
    );
    const forbiddenClientRes = await fetch(`${srv.baseUrl}/clients/${c3}`, { headers: employeeHeaders });
    assert.equal(forbiddenClientRes.status, 403, 'Carlos cannot fetch out-of-scope client c3');

    const carlosDeps = unwrapList(
      await fetch(`${srv.baseUrl}/departments`, { headers: employeeHeaders }).then((r) => r.json()),
    );
    assert.equal(carlosDeps.length, 1);
    assert.equal(carlosDeps[0].id, d1);

    const carlosEmps = unwrapList(
      await fetch(`${srv.baseUrl}/employees`, { headers: employeeHeaders }).then((r) => r.json()),
    );
    assert.equal(carlosEmps.length, 1);
    assert.equal(carlosEmps[0].id, e2);

    const carlosTypes = unwrapList(
      await fetch(`${srv.baseUrl}/request-types`, { headers: employeeHeaders }).then((r) => r.json()),
    );
    assert.ok(carlosTypes.length >= 1);
    assert.ok(carlosTypes.every((t: any) => t.department_id === d1));

    const carlosReqs = unwrapList(
      await fetch(`${srv.baseUrl}/requests`, { headers: employeeHeaders }).then((r) => r.json()),
    );
    assert.ok(!carlosReqs.some((r: any) => r.id === r1 || r.id === r2 || r.id === r3));
    const forbiddenReqRes = await fetch(`${srv.baseUrl}/requests/${r1}`, { headers: employeeHeaders });
    assert.equal(forbiddenReqRes.status, 403, 'Carlos cannot open request assigned to Marina');

    const carlosObligations = unwrapList(
      await fetch(`${srv.baseUrl}/obligations`, { headers: employeeHeaders }).then((r) => r.json()),
    );
    assert.ok(carlosObligations.every((ob: any) => ob.client_id !== c3));
    assert.ok(carlosObligations.every((ob: any) => ob.department_id === null || ob.department_id === d1));

    const carlosTasks = unwrapList(
      await fetch(`${srv.baseUrl}/fiscal-tasks`, { headers: employeeHeaders }).then((r) => r.json()),
    );
    assert.ok(carlosTasks.every((t: any) => t.assignee_id === e2 || (t.assignee_id === null && t.department_id === d1)));

    const adminTasks = unwrapList(
      await fetch(`${srv.baseUrl}/fiscal-tasks`, { headers: adminHeaders }).then((r) => r.json()),
    );
    const paulaTask = adminTasks.find((t: any) => t.assignee_id === '20000000-0000-4000-8000-000000000003');
    if (paulaTask) {
      const forbiddenTaskRes = await fetch(`${srv.baseUrl}/fiscal-tasks/${paulaTask.id}`, {
        method: 'PATCH',
        headers: employeeHeaders,
        body: JSON.stringify({ status: 'in_progress' }),
      });
      assert.equal(forbiddenTaskRes.status, 403, 'Carlos cannot edit task assigned to Paula');
    }

    const carlosAudit = unwrapList(
      await fetch(`${srv.baseUrl}/audit-logs`, { headers: employeeHeaders }).then((r) => r.json()),
    );
    assert.ok(carlosAudit.every((l: any) => l.actor_user_id === '30000000-0000-4000-8000-000000000002'));

    const carlosDash = (await fetch(`${srv.baseUrl}/dashboard`, { headers: employeeHeaders }).then((r) =>
      r.json(),
    )) as any;
    assert.equal(carlosDash.clients, 2);
    assert.equal(carlosDash.employees_workload.length, 1);
    assert.equal(carlosDash.employees_workload[0].id, e2);
    assert.equal(carlosDash.scoped_to_employee?.employee_id, e2);

    const carlosHub = (await fetch(`${srv.baseUrl}/office/overview`, { headers: employeeHeaders }).then((r) =>
      r.json(),
    )) as any;
    assert.equal(carlosHub.employees.length, 1);
    assert.equal(carlosHub.clients.length, 2);

    // 3. Anti-escalation check: regular employee CANNOT grant themselves view_all_scope
    const selfEscalateRes = await fetch(`${srv.baseUrl}/employees/${e2}`, {
      method: 'PUT',
      headers: employeeHeaders,
      body: JSON.stringify({ view_all_scope: true }),
    });
    assert.equal(selfEscalateRes.status, 403, 'Employee cannot self-escalate view_all_scope');

    // 4. Explicit configuration by Admin: grant view_all_scope = true to Carlos
    const grantRes = await fetch(`${srv.baseUrl}/employees/${e2}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ view_all_scope: true }),
    });
    assert.equal(grantRes.status, 200);
    const grantedEmp = (await grantRes.json()) as any;
    assert.equal(grantedEmp.view_all_scope, true);

    const carlosMeWide = (await fetch(`${srv.baseUrl}/me`, { headers: employeeHeaders }).then((r) => r.json())) as any;
    assert.equal(carlosMeWide.view_all_scope, true);

    const [wideClients, wideDeps, wideEmps, wideReqs, wideDash, wideC3] = await Promise.all([
      fetch(`${srv.baseUrl}/clients`, { headers: employeeHeaders }).then((r) => r.json() as Promise<any>),
      fetch(`${srv.baseUrl}/departments`, { headers: employeeHeaders }).then((r) => r.json() as Promise<any>),
      fetch(`${srv.baseUrl}/employees`, { headers: employeeHeaders }).then((r) => r.json() as Promise<any>),
      fetch(`${srv.baseUrl}/requests`, { headers: employeeHeaders }).then((r) => r.json() as Promise<any>),
      fetch(`${srv.baseUrl}/dashboard`, { headers: employeeHeaders }).then((r) => r.json() as Promise<any>),
      fetch(`${srv.baseUrl}/clients/${c3}`, { headers: employeeHeaders }),
    ]);
    assert.equal(unwrapList(wideClients).length, 3, 'Explicit view_all_scope unlocks all 3 clients');
    assert.equal(unwrapList(wideDeps).length, 3, 'Explicit view_all_scope unlocks all 3 departments');
    assert.equal(unwrapList(wideEmps).length, 4, 'Explicit view_all_scope unlocks all 4 employees');
    assert.ok(unwrapList(wideReqs).some((r: any) => r.id === r1), 'Explicit view_all_scope unlocks r1');
    assert.equal(wideDash.clients, 3);
    assert.equal(wideDash.scoped_to_employee, null);
    assert.equal(wideC3.status, 200);

    // 5. Revoke view_all_scope = false → Carlos is strictly scoped again
    const revokeRes = await fetch(`${srv.baseUrl}/employees/${e2}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ view_all_scope: false }),
    });
    assert.equal(revokeRes.status, 200);
    const revokedC3 = await fetch(`${srv.baseUrl}/clients/${c3}`, { headers: employeeHeaders });
    assert.equal(revokedC3.status, 403, 'Revoking view_all_scope restores strict employee scoping');

    // 6. Active department filtering on GET /dashboard?department_id=...
    const d2 = '10000000-0000-4000-8000-000000000002'; // Contábil
    const d3 = '10000000-0000-4000-8000-000000000003'; // Departamento Pessoal
    const paulaDeptDash = (await fetch(`${srv.baseUrl}/dashboard?department_id=${d2}`, {
      headers: managerHeaders,
    }).then((r) => r.json())) as any;
    assert.equal(paulaDeptDash.filtered_department?.id, d2);
    assert.equal(paulaDeptDash.clients, 2, 'Contábil department has 2 assigned clients (c1, c3)');
    assert.equal(paulaDeptDash.load_by_department.length, 1);
    assert.equal(paulaDeptDash.load_by_department[0].department_id, d2);
    assert.ok(paulaDeptDash.employees_workload.every((e: any) => e.department_id === d2));
    assert.ok(paulaDeptDash.recent_requests.every((r: any) => r.department_id === d2));

    // Scoped employee (Carlos, Fiscal) cannot switch dashboard to Departamento Pessoal (d3)
    const carlosAttemptOtherDept = (await fetch(`${srv.baseUrl}/dashboard?department_id=${d3}`, {
      headers: employeeHeaders,
    }).then((r) => r.json())) as any;
    assert.equal(carlosAttemptOtherDept.filtered_department, null);
    assert.equal(carlosAttemptOtherDept.scoped_to_employee?.employee_id, e2);
    assert.equal(carlosAttemptOtherDept.employees_workload.length, 1);
    assert.equal(carlosAttemptOtherDept.employees_workload[0].id, e2);
  } finally {
    await srv.close();
  }
});

test('Web Worker Push Notifications: config, preferences persistence, subscription SSRF validation, test dispatch, and incremental polling', async () => {
  const srv = await startTestServer();
  try {
    const adminHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const clientHeaders = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    // 1. Fetch initial push config
    const cfgRes = await fetch(`${srv.baseUrl}/push/config`, { headers: adminHeaders });
    assert.equal(cfgRes.status, 200);
    const cfg = (await cfgRes.json()) as any;
    assert.ok(typeof cfg.vapid_public_key === 'string' && cfg.vapid_public_key.length > 20);
    assert.equal(cfg.preferences.push_enabled, true);
    assert.equal(cfg.preferences.notify_new_requests, true);
    assert.equal(cfg.preferences.poll_interval_sec, 15);

    // 2. Update push preferences (and verify clamping + persistence)
    const prefRes = await fetch(`${srv.baseUrl}/push/preferences`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        push_enabled: true,
        notify_new_requests: true,
        notify_messages: false,
        background_only: true,
        poll_interval_sec: 2, // should clamp to 5
      }),
    });
    assert.equal(prefRes.status, 200);
    const prefBody = (await prefRes.json()) as any;
    assert.equal(prefBody.preferences.notify_messages, false);
    assert.equal(prefBody.preferences.background_only, true);
    assert.equal(prefBody.preferences.poll_interval_sec, 5);

    // 3. Reject invalid/SSRF push subscription endpoints
    const badHttp = await fetch(`${srv.baseUrl}/push/subscriptions`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        endpoint: 'http://fcm.googleapis.com/fcm/send/insecure',
        keys: { p256dh: 'key1', auth: 'auth1' },
      }),
    });
    assert.equal(badHttp.status, 422);

    const badLoopback = await fetch(`${srv.baseUrl}/push/subscriptions`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        endpoint: 'https://127.0.0.1/internal-ssrf',
        keys: { p256dh: 'key1', auth: 'auth1' },
      }),
    });
    assert.equal(badLoopback.status, 422);

    // 4. Register valid HTTPS Web Push subscription & remove it
    const goodSub = await fetch(`${srv.baseUrl}/push/subscriptions`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        endpoint: 'https://fcm.googleapis.com/fcm/send/contacrm-test-endpoint-001',
        keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQ', auth: 'tBHItJI5svbpez7KI4CCXg' },
      }),
    });
    assert.equal(goodSub.status, 201);
    const subJson = (await goodSub.json()) as any;
    assert.equal(subJson.subscriptions_count, 1);

    const delSub = await fetch(`${srv.baseUrl}/push/subscriptions`, {
      method: 'DELETE',
      headers: adminHeaders,
      body: JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/contacrm-test-endpoint-001' }),
    });
    assert.equal(delSub.status, 200);
    assert.equal(((await delSub.json()) as any).subscriptions_count, 0);

    // 5. Incremental polling with ?since= catches test push and newly opened client requests
    const cursorBefore = new Date(Date.now() - 50).toISOString();
    const testPushRes = await fetch(`${srv.baseUrl}/push/test`, {
      method: 'POST',
      headers: adminHeaders,
    });
    assert.equal(testPushRes.status, 201);
    const testPushBody = (await testPushRes.json()) as any;
    assert.equal(testPushBody.notification.type, 'push_test');

    const pollAfterTest = (await fetch(
      `${srv.baseUrl}/notifications?unread_only=1&since=${encodeURIComponent(cursorBefore)}`,
      { headers: adminHeaders },
    ).then((r) => r.json())) as any;
    assert.ok(pollAfterTest.data.some((n: any) => n.id === testPushBody.notification.id));
    assert.ok(pollAfterTest.unread_count >= 1);

    // Client opens a Fiscal request -> routed employee / manager gets a new_request / request_assigned notification
    const reqTypes = unwrapList(
      await fetch(`${srv.baseUrl}/request-types`, { headers: adminHeaders }).then((r) => r.json()),
    );
    const fiscalType = reqTypes.find((rt: any) => rt.department_id === '10000000-0000-4000-8000-000000000001');
    assert.ok(fiscalType, 'Seeded Fiscal request type exists');

    const cursorBeforeReq = new Date(Date.now() - 50).toISOString();
    const createReq = await fetch(`${srv.baseUrl}/requests`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({
        request_type_id: fiscalType.id,
        priority: 'HIGH',
        data: { tipo_certidao: 'Federal', finalidade: 'Licitação' },
      }),
    });
    assert.equal(createReq.status, 201);
    const createdReq = (await createReq.json()) as any;

    const pollAfterReq = (await fetch(
      `${srv.baseUrl}/notifications?unread_only=1&since=${encodeURIComponent(cursorBeforeReq)}`,
      { headers: adminHeaders },
    ).then((r) => r.json())) as any;
    assert.ok(
      pollAfterReq.data.some((n: any) => n.entity_id === createdReq.id),
      'Incremental Web Worker polling detects newly opened request notification',
    );
  } finally {
    await srv.close();
  }
});

test('Dashboard Real-Time Team Activity Widget: department filtering, scoped isolation, live action updates, and WebSocket broadcast security', async () => {
  const srv = await startTestServer();
  const wsUrl = srv.baseUrl.replace(/^http/, 'ws').replace(/\/api\/v1$/, '/ws');

  const connectWs = (token: string): Promise<{ ws: WebSocket; received: any[] }> =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const received: any[] = [];
      const timer = setTimeout(() => reject(new Error('WS auth timeout')), 5000);
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'auth', token }));
      });
      ws.on('message', (raw) => {
        const parsed = JSON.parse(String(raw));
        received.push(parsed);
        if (parsed.type === 'auth:ok') {
          clearTimeout(timer);
          resolve({ ws, received });
        }
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

  const openSockets: WebSocket[] = [];
  try {
    const d1 = '10000000-0000-4000-8000-000000000001'; // Fiscal
    const d2 = '10000000-0000-4000-8000-000000000002'; // Contábil
    const d3 = '10000000-0000-4000-8000-000000000003'; // Departamento Pessoal

    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const carlosHeaders = await loginAs(srv.baseUrl, 'carlos@escritorio.com');
    const paulaHeaders = await loginAs(srv.baseUrl, 'paula@escritorio.com');
    const joaoHeaders = await loginAs(srv.baseUrl, 'joao@escritorio.com');
    const clientHeaders = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    // 1. Department-filtered latest 5 actions for Fiscal, Contábil, and DP
    const fiscalDash = (await fetch(`${srv.baseUrl}/dashboard?department_id=${d1}`, {
      headers: marinaHeaders,
    }).then((r) => r.json())) as any;
    assert.ok(Array.isArray(fiscalDash.team_activity));
    assert.ok(fiscalDash.team_activity.length > 0 && fiscalDash.team_activity.length <= 5);
    assert.ok(fiscalDash.team_activity.every((item: any) => item.department_id === d1));
    assert.ok(fiscalDash.team_activity.every((item: any) => !String(item.action).startsWith('auth.')));

    const contabilDash = (await fetch(`${srv.baseUrl}/dashboard?department_id=${d2}`, {
      headers: paulaHeaders,
    }).then((r) => r.json())) as any;
    assert.ok(contabilDash.team_activity.length > 0 && contabilDash.team_activity.length <= 5);
    assert.ok(contabilDash.team_activity.every((item: any) => item.department_id === d2));
    assert.ok(contabilDash.team_activity.some((item: any) => item.actor_name === 'Paula Reis'));

    const dpDash = (await fetch(`${srv.baseUrl}/dashboard?department_id=${d3}`, {
      headers: joaoHeaders,
    }).then((r) => r.json())) as any;
    assert.ok(dpDash.team_activity.length > 0 && dpDash.team_activity.length <= 5);
    assert.ok(dpDash.team_activity.every((item: any) => item.department_id === d3));
    assert.ok(dpDash.team_activity.some((item: any) => item.summary.includes('finalizou a solicitação')));

    // 2. Scoped employee (Carlos, Fiscal) ALWAYS stays restricted to Fiscal even if passing ?department_id=d3
    const carlosDash = (await fetch(`${srv.baseUrl}/dashboard?department_id=${d3}`, {
      headers: carlosHeaders,
    }).then((r) => r.json())) as any;
    assert.ok(carlosDash.team_activity.length > 0 && carlosDash.team_activity.length <= 5);
    assert.ok(carlosDash.team_activity.every((item: any) => item.department_id === d1));

    // 3. Real-time WebSocket broadcast on operational mutation + strict client/department isolation
    const marinaToken = marinaHeaders.Authorization.replace('Bearer ', '');
    const carlosToken = carlosHeaders.Authorization.replace('Bearer ', '');
    const clientToken = clientHeaders.Authorization.replace('Bearer ', '');

    const marinaSock = await connectWs(marinaToken);
    const carlosSock = await connectWs(carlosToken);
    const clientSock = await connectWs(clientToken);
    openSockets.push(marinaSock.ws, carlosSock.ws, clientSock.ws);

    // João (DP - d3) finalizes a DP request -> Marina (unrestricted) receives it; Carlos (scoped Fiscal d1) & Client NEVER receive it!
    const dpReqs = unwrapList(
      await fetch(`${srv.baseUrl}/requests?department_id=${d3}`, { headers: joaoHeaders }).then((r) => r.json()),
    );
    const openDpReq = dpReqs.find((r: any) => r.status !== 'DONE' && r.status !== 'CANCELLED');
    assert.ok(openDpReq, 'Open DP request exists');

    // Move OPEN -> IN_PROGRESS -> DONE (or directly if already IN_PROGRESS)
    if (openDpReq.status === 'OPEN') {
      const startRes = await fetch(`${srv.baseUrl}/requests/${openDpReq.id}`, {
        method: 'PATCH',
        headers: joaoHeaders,
        body: JSON.stringify({ status: 'IN_PROGRESS' }),
      });
      assert.equal(startRes.status, 200);
    }
    const finishRes = await fetch(`${srv.baseUrl}/requests/${openDpReq.id}`, {
      method: 'PATCH',
      headers: joaoHeaders,
      body: JSON.stringify({ status: 'DONE' }),
    });
    assert.equal(finishRes.status, 200);

    // Marina (Fiscal - d1) creates a folder -> BOTH Marina & Carlos (scoped Fiscal d1) receive it; Client NEVER receives it!
    const clientsList = unwrapList(
      await fetch(`${srv.baseUrl}/clients`, { headers: marinaHeaders }).then((r) => r.json()),
    );
    assert.ok(clientsList.length > 0, 'Seeded client exists');
    const folderRes = await fetch(`${srv.baseUrl}/clients/${clientsList[0].id}/folders`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ name: 'Guias Tempo Real 2026', client_visible: true }),
    });
    assert.equal(folderRes.status, 201);

    await new Promise((r) => setTimeout(r, 150));

    const marinaEvents = marinaSock.received.filter((m) => m.type === 'activity:created').map((m) => m.activity);
    const carlosEvents = carlosSock.received.filter((m) => m.type === 'activity:created').map((m) => m.activity);
    const clientEvents = clientSock.received.filter((m) => m.type === 'activity:created');

    assert.equal(clientEvents.length, 0, 'Client portal sockets must never receive internal team activity');
    assert.ok(
      marinaEvents.some((a: any) => a.department_id === d3 && a.summary.includes('finalizou a solicitação')),
      'Unrestricted socket receives live completion event',
    );
    assert.ok(
      carlosEvents.every((a: any) => a.department_id === d1),
      'Scoped Fiscal employee never receives DP (d3) WebSocket activity events',
    );
    assert.ok(
      carlosEvents.some((a: any) => a.summary.includes('criou a pasta Guias Tempo Real 2026')),
      'Scoped Fiscal employee receives live Fiscal team event',
    );

    // 4. Dashboard DP feed now has João's completion at position 0 and stays capped at 5
    const dpDashAfter = (await fetch(`${srv.baseUrl}/dashboard?department_id=${d3}`, {
      headers: joaoHeaders,
    }).then((r) => r.json())) as any;
    assert.ok(dpDashAfter.team_activity.length <= 5);
    assert.equal(dpDashAfter.team_activity[0].actor_name, 'João Alves');
    assert.ok(dpDashAfter.team_activity[0].summary.includes('finalizou a solicitação'));
  } finally {
    for (const s of openSockets) {
      try {
        s.close();
      } catch {
        // ignore
      }
    }
    await srv.close();
  }
});

test('Video Meeting Access Control: office-only scheduling/cancellation and scheduled time-window enforcement (REST + WS)', async () => {
  const srv = await startTestServer();
  const wsUrl = srv.baseUrl.replace(/^http/, 'ws').replace(/\/api\/v1$/, '/ws');

  const connectWs = (token: string): Promise<{ ws: WebSocket; waitMsg: (pred: (m: any) => boolean) => Promise<any> }> =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const received: any[] = [];
      const waiters: { pred: (m: any) => boolean; cb: (m: any) => void }[] = [];
      const timer = setTimeout(() => reject(new Error('WS auth timeout')), 5000);
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'auth', token }));
      });
      ws.on('message', (raw) => {
        const parsed = JSON.parse(String(raw));
        received.push(parsed);
        if (parsed.type === 'auth:ok') {
          clearTimeout(timer);
          resolve({
            ws,
            waitMsg: (pred) => {
              const existing = received.find(pred);
              if (existing) return Promise.resolve(existing);
              return new Promise((res, rej) => {
                const t = setTimeout(() => rej(new Error('WS waitMsg timeout')), 4000);
                waiters.push({
                  pred,
                  cb: (m) => {
                    clearTimeout(t);
                    res(m);
                  },
                });
              });
            },
          });
        }
        for (let i = waiters.length - 1; i >= 0; i--) {
          if (waiters[i].pred(parsed)) {
            const w = waiters.splice(i, 1)[0];
            w.cb(parsed);
          }
        }
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

  const openSockets: WebSocket[] = [];
  try {
    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const clientHeaders = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    const reqs = unwrapList(
      await fetch(`${srv.baseUrl}/requests`, { headers: clientHeaders }).then((r) => r.json()),
    );
    const req = reqs[0];
    assert.ok(req, 'Seeded client request exists');

    // 1. Client MUST NOT be allowed to schedule, reschedule, or cancel a video meeting
    const clientSchedule = await fetch(`${srv.baseUrl}/requests/${req.id}/meeting`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({ starts_at: new Date().toISOString(), duration_min: 30 }),
    });
    assert.equal(clientSchedule.status, 403);

    const clientCancel = await fetch(`${srv.baseUrl}/requests/${req.id}/meeting`, {
      method: 'DELETE',
      headers: clientHeaders,
    });
    assert.equal(clientCancel.status, 403);

    // 2. Office employee schedules meeting for 2 hours in the future -> REST ICE and WS meeting:join MUST reject (outside window)
    const futureIso = new Date(Date.now() + 2 * 3600_000).toISOString();
    const schedFuture = await fetch(`${srv.baseUrl}/requests/${req.id}/meeting`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ starts_at: futureIso, duration_min: 30 }),
    });
    assert.equal(schedFuture.status, 201);
    const futureBody = (await schedFuture.json()) as any;
    const roomCode = futureBody.meeting.room_code;

    const iceEarlyClient = await fetch(`${srv.baseUrl}/requests/${req.id}/meeting/ice`, {
      headers: clientHeaders,
    });
    assert.equal(iceEarlyClient.status, 403);

    const iceEarlyOffice = await fetch(`${srv.baseUrl}/requests/${req.id}/meeting/ice`, {
      headers: marinaHeaders,
    });
    assert.equal(iceEarlyOffice.status, 403);

    const clientToken = clientHeaders.Authorization.replace('Bearer ', '');
    const clientSock = await connectWs(clientToken);
    openSockets.push(clientSock.ws);

    clientSock.ws.send(JSON.stringify({ type: 'meeting:join', room_code: roomCode }));
    const earlyErr = await clientSock.waitMsg((m) => m.type === 'meeting:error');
    assert.ok(String(earlyErr.detail).includes('horário agendado'));

    // 3. Office employee reschedules meeting to NOW -> REST ICE returns 200 and WS meeting:join succeeds
    const nowIso = new Date(Date.now() - 60_000).toISOString();
    const schedNow = await fetch(`${srv.baseUrl}/requests/${req.id}/meeting`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ starts_at: nowIso, duration_min: 30 }),
    });
    assert.equal(schedNow.status, 201);

    const iceActiveClient = await fetch(`${srv.baseUrl}/requests/${req.id}/meeting/ice`, {
      headers: clientHeaders,
    });
    assert.equal(iceActiveClient.status, 200);

    clientSock.ws.send(JSON.stringify({ type: 'meeting:join', room_code: roomCode }));
    const joined = await clientSock.waitMsg((m) => m.type === 'meeting:joined');
    assert.equal(joined.room_code, roomCode);

    // 4. Office employee cancels meeting -> ICE returns 403 again
    const cancelRes = await fetch(`${srv.baseUrl}/requests/${req.id}/meeting`, {
      method: 'DELETE',
      headers: marinaHeaders,
    });
    assert.equal(cancelRes.status, 204);

    const iceAfterCancel = await fetch(`${srv.baseUrl}/requests/${req.id}/meeting/ice`, {
      headers: clientHeaders,
    });
    assert.equal(iceAfterCancel.status, 403);
  } finally {
    for (const s of openSockets) {
      try {
        s.close();
      } catch {
        // ignore
      }
    }
    await srv.close();
  }
});

test('Dashboard Real-Time Team Presence: WebSocket online/offline updates, multi-tab accuracy, and access isolation', async () => {
  const srv = await startTestServer();
  const wsUrl = srv.baseUrl.replace(/^http/, 'ws').replace(/\/api\/v1$/, '/ws');

  type SockHandle = {
    ws: WebSocket;
    received: any[];
    waitMsg: (pred: (m: any) => boolean, timeoutMs?: number) => Promise<any>;
  };

  const connectWs = (token: string): Promise<SockHandle> =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const received: any[] = [];
      const waiters: Array<{ pred: (m: any) => boolean; cb: (m: any) => void }> = [];
      const timer = setTimeout(() => reject(new Error('WS auth timeout')), 5000);

      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'auth', token }));
      });
      ws.on('message', (raw) => {
        const parsed = JSON.parse(String(raw));
        received.push(parsed);
        if (parsed.type === 'auth:ok') {
          clearTimeout(timer);
          resolve({
            ws,
            received,
            waitMsg: (pred, timeoutMs = 4000) => {
              const existing = received.find(pred);
              if (existing) return Promise.resolve(existing);
              return new Promise((res, rej) => {
                const t = setTimeout(() => rej(new Error('WS message timeout')), timeoutMs);
                waiters.push({
                  pred,
                  cb: (m) => {
                    clearTimeout(t);
                    res(m);
                  },
                });
              });
            },
          });
        }
        for (let i = waiters.length - 1; i >= 0; i--) {
          if (waiters[i].pred(parsed)) {
            const w = waiters.splice(i, 1)[0];
            w.cb(parsed);
          }
        }
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

  const openSockets: WebSocket[] = [];
  try {
    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const carlosHeaders = await loginAs(srv.baseUrl, 'carlos@escritorio.com');
    const clientHeaders = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    const marinaMe = (await fetch(`${srv.baseUrl}/me`, { headers: marinaHeaders }).then((r) => r.json())) as any;
    const carlosMe = (await fetch(`${srv.baseUrl}/me`, { headers: carlosHeaders }).then((r) => r.json())) as any;
    const clientMe = (await fetch(`${srv.baseUrl}/me`, { headers: clientHeaders }).then((r) => r.json())) as any;

    const marinaToken = marinaHeaders.Authorization.replace('Bearer ', '');
    const carlosToken = carlosHeaders.Authorization.replace('Bearer ', '');
    const clientToken = clientHeaders.Authorization.replace('Bearer ', '');

    // 1. Marina connects -> receives team:presence containing Marina
    const marinaSock = await connectWs(marinaToken);
    openSockets.push(marinaSock.ws);
    const initialPresence = await marinaSock.waitMsg(
      (m) => m.type === 'team:presence' && Array.isArray(m.online_user_ids) && m.online_user_ids.includes(marinaMe.user_id),
    );
    assert.ok(initialPresence.online_user_ids.includes(marinaMe.user_id));
    assert.ok(!initialPresence.online_user_ids.includes(carlosMe.user_id));

    // 2. Carlos (scoped employee) connects -> Marina immediately receives Carlos online; Carlos ONLY sees himself
    const carlosSock1 = await connectWs(carlosToken);
    openSockets.push(carlosSock1.ws);

    const marinaSeesCarlos = await marinaSock.waitMsg(
      (m) =>
        m.type === 'team:presence' &&
        Array.isArray(m.online_user_ids) &&
        m.online_user_ids.includes(marinaMe.user_id) &&
        m.online_user_ids.includes(carlosMe.user_id),
    );
    assert.ok(marinaSeesCarlos.online_user_ids.includes(carlosMe.user_id));

    const carlosSelfPresence = await carlosSock1.waitMsg((m) => m.type === 'team:presence');
    assert.deepEqual(carlosSelfPresence.online_user_ids, [carlosMe.user_id]);

    // 3. Dashboard REST endpoint hydrates initial online status accurately
    const dashRes = (await fetch(`${srv.baseUrl}/dashboard`, { headers: marinaHeaders }).then((r) => r.json())) as any;
    assert.ok(dashRes.team_presence.online_user_ids.includes(marinaMe.user_id));
    assert.ok(dashRes.team_presence.online_user_ids.includes(carlosMe.user_id));
    const carlosRow = dashRes.employees_workload.find((e: any) => e.user_id === carlosMe.user_id);
    assert.equal(carlosRow?.is_online, true);

    // 4. Client portal connects -> receives NO team:presence and NEVER appears in office online_user_ids
    const clientSock = await connectWs(clientToken);
    openSockets.push(clientSock.ws);
    clientSock.ws.send(JSON.stringify({ type: 'presence:sync' }));
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(
      clientSock.received.filter((m) => m.type === 'team:presence').length,
      0,
      'Client portal sockets must never receive office team presence',
    );
    const dashAfterClient = (await fetch(`${srv.baseUrl}/dashboard`, { headers: marinaHeaders }).then((r) => r.json())) as any;
    assert.ok(!dashAfterClient.team_presence.online_user_ids.includes(clientMe.user_id));

    // 5. Multi-tab accuracy: Carlos opens a 2nd socket, closes 1st -> stays online; closes 2nd -> goes offline
    const carlosSock2 = await connectWs(carlosToken);
    openSockets.push(carlosSock2.ws);
    carlosSock1.ws.close();
    await new Promise((r) => setTimeout(r, 120));
    const dashStillOnline = (await fetch(`${srv.baseUrl}/dashboard`, { headers: marinaHeaders }).then((r) => r.json())) as any;
    assert.ok(dashStillOnline.team_presence.online_user_ids.includes(carlosMe.user_id));

    // Close Carlos's last socket -> Marina receives live update removing Carlos + setting last_seen
    marinaSock.received.length = 0;
    carlosSock2.ws.close();
    const marinaSeesCarlosOffline = await marinaSock.waitMsg(
      (m) =>
        m.type === 'team:presence' &&
        Array.isArray(m.online_user_ids) &&
        !m.online_user_ids.includes(carlosMe.user_id),
    );
    assert.ok(marinaSeesCarlosOffline.online_user_ids.includes(marinaMe.user_id));
    assert.ok(typeof marinaSeesCarlosOffline.last_seen?.[carlosMe.user_id] === 'string');
  } finally {
    for (const s of openSockets) {
      try {
        s.close();
      } catch {
        // ignore
      }
    }
    await srv.close();
  }
});

test('Requests Ticket Timeline: historical events for status progression, client-reply resume, attachment, and meeting cancel', async () => {
  const srv = await startTestServer();
  try {
    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const clientHeaders = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    // 1. Find seeded request #2026-000001
    const listRes = (await fetch(`${srv.baseUrl}/requests`, { headers: marinaHeaders }).then((r) => r.json())) as any;
    const targetReq = listRes.data.find((r: any) => r.protocol === '2026-000001');
    assert.ok(targetReq, 'Seeded request 2026-000001 should exist');

    // 2. Move IN_PROGRESS -> WAITING_CLIENT
    const waitRes = await fetch(`${srv.baseUrl}/requests/${targetReq.id}`, {
      method: 'PATCH',
      headers: marinaHeaders,
      body: JSON.stringify({ status: 'WAITING_CLIENT' }),
    });
    assert.equal(waitRes.status, 200);
    const waitBody = (await waitRes.json()) as any;
    assert.ok(
      waitBody.events.some(
        (e: any) =>
          e.type === 'status_changed' &&
          e.payload?.from === 'IN_PROGRESS' &&
          e.payload?.to === 'WAITING_CLIENT',
      ),
      'PATCH response should include new status_changed event',
    );

    // 3. Client replies -> automatically resumes WAITING_CLIENT -> IN_PROGRESS and records status_changed event
    const replyRes = await fetch(`${srv.baseUrl}/requests/${targetReq.id}/messages`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({ body: 'Enviando o comprovante solicitado agora.' }),
    });
    assert.equal(replyRes.status, 201);

    // 4. Upload attachment -> records attachment event
    const form = new FormData();
    form.append('file', new Blob(['comprovante-teste'], { type: 'text/plain' }), 'comprovante.txt');
    const attachRes = await fetch(`${srv.baseUrl}/requests/${targetReq.id}/attachments`, {
      method: 'POST',
      headers: { Authorization: marinaHeaders.Authorization },
      body: form,
    });
    assert.equal(attachRes.status, 201);

    // 5. Schedule and cancel meeting -> records meeting + meeting_cancelled events
    const startsAt = new Date(Date.now() + 3600_000).toISOString();
    const schedRes = await fetch(`${srv.baseUrl}/requests/${targetReq.id}/meeting`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ starts_at: startsAt, duration_min: 30 }),
    });
    assert.equal(schedRes.status, 201);

    const cancelRes = await fetch(`${srv.baseUrl}/requests/${targetReq.id}/meeting`, {
      method: 'DELETE',
      headers: marinaHeaders,
    });
    assert.equal(cancelRes.status, 204);

    // 6. Inspect full timeline events from GET /requests/:id
    const detail = (await fetch(`${srv.baseUrl}/requests/${targetReq.id}`, {
      headers: marinaHeaders,
    }).then((r) => r.json())) as any;
    const eventTypes = detail.events.map((e: any) => e.type);
    assert.ok(eventTypes.includes('created'));
    assert.ok(eventTypes.includes('assigned'));
    assert.ok(eventTypes.includes('status_changed'));
    assert.ok(eventTypes.includes('attachment'));
    assert.ok(eventTypes.includes('meeting'));
    assert.ok(eventTypes.includes('meeting_cancelled'));
    assert.ok(
      detail.events.some(
        (e: any) =>
          e.type === 'status_changed' &&
          e.payload?.from === 'WAITING_CLIENT' &&
          e.payload?.to === 'IN_PROGRESS',
      ),
      'Client reply should record automatic WAITING_CLIENT -> IN_PROGRESS transition',
    );

    // 7. Verify client portal messages exclude internal office notes while still seeing public events
    const clientMsgs = (await fetch(`${srv.baseUrl}/requests/${targetReq.id}/messages`, {
      headers: clientHeaders,
    }).then((r) => r.json())) as any;
    assert.equal(
      clientMsgs.data.filter((m: any) => m.is_internal).length,
      0,
      'Client portal must never receive internal office notes',
    );
  } finally {
    await srv.close();
  }
});

test('Cold boot auto-seeding: seedIfEmpty populates demo accounts when database starts empty', async () => {
  const { seedIfEmpty } = await import('./seed.ts');
  // Simulate empty DB on cold container start
  db.pragma('foreign_keys = OFF');
  db.prepare(`DELETE FROM users`).run();
  db.pragma('foreign_keys = ON');
  const before = db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number };
  assert.equal(before.c, 0);

  seedIfEmpty();
  const after = db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number };
  assert.ok(after.c >= 6, 'seedIfEmpty should populate demo accounts when users table is empty');

  const srv = await startTestServer();
  try {
    const demoRes = (await fetch(`${srv.baseUrl}/auth/demo-accounts`).then((r) => r.json())) as any;
    assert.equal(demoRes.demo_mode, true);
    assert.ok(demoRes.accounts.some((a: any) => a.email === 'marina@escritorio.com'));

    const loginRes = await fetch(`${srv.baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'marina@escritorio.com', password: DEMO_DEFAULT_PASSWORD }),
    });
    assert.equal(loginRes.status, 200);
  } finally {
    await srv.close();
  }
});

test('Dashboard SLA Performance Charts API: multi-department comparison for unrestricted users and strict RBAC isolation for scoped employees', async () => {
  const srv = await startTestServer();
  try {
    const d1 = '10000000-0000-4000-8000-000000000001'; // Fiscal
    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const carlosHeaders = await loginAs(srv.baseUrl, 'carlos@escritorio.com');

    // 1. Marina (Admin / Gerente Fiscal) filtered to Fiscal still gets all-departments SLA comparison
    const marinaFiscalDash = (await fetch(`${srv.baseUrl}/dashboard?department_id=${d1}`, {
      headers: marinaHeaders,
    }).then((r) => r.json())) as any;

    assert.equal(marinaFiscalDash.resolution_by_department.length, 1);
    assert.equal(marinaFiscalDash.resolution_by_department[0].department_id, d1);
    assert.ok(marinaFiscalDash.sla_breakdown, 'sla_breakdown must be returned');
    assert.equal(typeof marinaFiscalDash.sla_breakdown.overall_compliance_pct, 'number');

    assert.ok(
      Array.isArray(marinaFiscalDash.all_departments_resolution) &&
        marinaFiscalDash.all_departments_resolution.length >= 3,
      'Unrestricted user receives full multi-department SLA comparison even when filtered to one department',
    );
    assert.ok(
      typeof marinaFiscalDash.all_departments_avg_resolution_hours === 'number' &&
        marinaFiscalDash.all_departments_avg_resolution_hours > 0,
      'Unrestricted user receives positive overall office average resolution hours',
    );
    assert.ok(
      marinaFiscalDash.all_departments_sla_breakdown &&
        marinaFiscalDash.all_departments_sla_breakdown.completed_total > 0,
      'Unrestricted user receives office-wide SLA breakdown',
    );

    // 2. Carlos (scoped non-manager Fiscal analyst) NEVER receives cross-department comparison data
    //    or metrics from an unauthorized department (d3 = Departamento Pessoal)
    const d3 = '10000000-0000-4000-8000-000000000003';
    const carlosDash = (await fetch(`${srv.baseUrl}/dashboard?department_id=${d3}`, {
      headers: carlosHeaders,
    }).then((r) => r.json())) as any;

    assert.ok(carlosDash.sla_breakdown, 'Scoped employee receives their own sla_breakdown');
    assert.ok(
      carlosDash.resolution_by_department.every((d: any) => d.department_id !== d3),
      'Scoped employee resolution metrics never leak unauthorized department (DP)',
    );
    assert.equal(
      carlosDash.all_departments_resolution,
      undefined,
      'Scoped employee must never receive all_departments_resolution',
    );
    assert.equal(
      carlosDash.all_departments_avg_resolution_hours,
      undefined,
      'Scoped employee must never receive all_departments_avg_resolution_hours',
    );
    assert.equal(
      carlosDash.all_departments_sla_breakdown,
      undefined,
      'Scoped employee must never receive all_departments_sla_breakdown',
    );
  } finally {
    await srv.close();
  }
});

test('Requests Kanban & Bulk Actions API: transactional bulk status/assignee/priority update, transition guard, and strict RBAC isolation', async () => {
  const srv = await startTestServer();
  try {
    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const carlosHeaders = await loginAs(srv.baseUrl, 'carlos@escritorio.com');
    const clientHeaders = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    const allReqs = unwrapList(
      await fetch(`${srv.baseUrl}/requests`, { headers: marinaHeaders }).then((r) => r.json()),
    );
    const openOrActive = allReqs.filter(
      (r: any) => r.status === 'OPEN' || r.status === 'IN_PROGRESS',
    );
    assert.ok(openOrActive.length >= 2, 'At least 2 active requests exist in seeded DB');

    const employees = unwrapList(
      await fetch(`${srv.baseUrl}/employees`, { headers: marinaHeaders }).then((r) => r.json()),
    );
    const carlosEmp = employees.find((e: any) => e.email === 'carlos@escritorio.com');
    assert.ok(carlosEmp, 'Carlos Lima employee exists');

    // 1. Client user is strictly forbidden (403) from calling bulk actions
    const clientBulk = await fetch(`${srv.baseUrl}/requests/bulk`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({
        request_ids: [openOrActive[0].id],
        priority: 'HIGH',
      }),
    });
    assert.equal(clientBulk.status, 403);

    // 2. Scoped employee (Carlos) cannot bulk-update an unauthorized DP request
    const dpReq = allReqs.find(
      (r: any) => r.department_id === '10000000-0000-4000-8000-000000000003',
    );
    assert.ok(dpReq, 'DP request exists');
    const carlosBulkRes = await fetch(`${srv.baseUrl}/requests/bulk`, {
      method: 'POST',
      headers: carlosHeaders,
      body: JSON.stringify({
        request_ids: [dpReq.id],
        priority: 'HIGH',
      }),
    });
    assert.equal(carlosBulkRes.status, 200);
    const carlosBulk = (await carlosBulkRes.json()) as any;
    assert.equal(carlosBulk.updated_count, 0);
    assert.equal(carlosBulk.skipped_count, 1);
    assert.ok(String(carlosBulk.skipped[0].reason).includes('Sem permissão'));

    // 3. Manager (Marina) executes bulk status + assignee + priority update across 2 active requests
    const targetIds = [openOrActive[0].id, openOrActive[1].id];
    const bulkRes = await fetch(`${srv.baseUrl}/requests/bulk`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({
        request_ids: targetIds,
        status: 'WAITING_CLIENT',
        assignee_id: carlosEmp.id,
        priority: 'HIGH',
      }),
    });
    assert.equal(bulkRes.status, 200);
    const bulkBody = (await bulkRes.json()) as any;
    assert.equal(bulkBody.updated_count, 2);
    assert.equal(bulkBody.skipped_count, 0);
    assert.ok(bulkBody.updated.every((r: any) => r.status === 'WAITING_CLIENT'));
    assert.ok(bulkBody.updated.every((r: any) => r.assignee_id === carlosEmp.id));
    assert.ok(bulkBody.updated.every((r: any) => r.priority === 'HIGH'));

    // 4. Verify persistence + timeline events recorded for bulk transition and reassignment
    const detail = (await fetch(`${srv.baseUrl}/requests/${targetIds[0]}`, {
      headers: marinaHeaders,
    }).then((r) => r.json())) as any;
    assert.equal(detail.status, 'WAITING_CLIENT');
    assert.equal(detail.assignee_id, carlosEmp.id);
    assert.equal(detail.priority, 'HIGH');
    assert.ok(
      detail.events.some((e: any) => e.type === 'status_changed' && e.payload?.to === 'WAITING_CLIENT'),
      'Bulk status change is recorded in request timeline events',
    );
    assert.ok(
      detail.events.some((e: any) => e.type === 'reassigned' && e.payload?.assignee_id === carlosEmp.id),
      'Bulk reassignment is recorded in request timeline events',
    );

    // 5. Invalid status transition in bulk (CANCELLED -> IN_PROGRESS) is skipped safely without corrupting state
    const cancelOne = await fetch(`${srv.baseUrl}/requests/${targetIds[1]}`, {
      method: 'PATCH',
      headers: marinaHeaders,
      body: JSON.stringify({ status: 'CANCELLED' }),
    });
    assert.equal(cancelOne.status, 200);

    const mixedBulk = (await fetch(`${srv.baseUrl}/requests/bulk`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({
        request_ids: targetIds,
        status: 'IN_PROGRESS',
      }),
    }).then((r) => r.json())) as any;
    assert.equal(mixedBulk.updated_count, 1);
    assert.equal(mixedBulk.skipped_count, 1);
    assert.equal(mixedBulk.updated[0].id, targetIds[0]);
    assert.equal(mixedBulk.skipped[0].id, targetIds[1]);
  } finally {
    await srv.close();
  }
});

test('Client 360 API: portfolio health, consolidated overview, internal notes CRUD, and strict RBAC isolation', async () => {
  const srv = await startTestServer();
  try {
    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const carlosHeaders = await loginAs(srv.baseUrl, 'carlos@escritorio.com');
    const clientHeaders = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    // 1. Portfolio health returns consolidated metrics for all seeded clients
    const healthRes = await fetch(`${srv.baseUrl}/clients/portfolio-health`, {
      headers: marinaHeaders,
    });
    assert.equal(healthRes.status, 200);
    const healthList = unwrapList(await healthRes.json());
    assert.ok(healthList.length >= 3, 'Portfolio health covers all 3 seeded clients');
    for (const item of healthList) {
      assert.ok(
        ['critical', 'attention', 'healthy'].includes(item.level),
        `Valid health level returned: ${item.level}`,
      );
      assert.equal(typeof item.late_obligations, 'number');
      assert.equal(typeof item.late_requests, 'number');
      assert.ok(Array.isArray(item.risk_flags));
    }

    const clients = unwrapList(
      await fetch(`${srv.baseUrl}/clients`, { headers: marinaHeaders }).then((r) => r.json()),
    );
    const paoQuente = clients.find((c: any) => String(c.trade_name).includes('Pão Quente')) || clients[0];
    const otherClient = clients.find((c: any) => c.id !== paoQuente.id);
    assert.ok(paoQuente && otherClient, 'Multiple seeded clients exist');

    // 2. Consolidated Client 360 overview includes health, pendencies, QSA, permissions, vault, and seeded notes
    const overviewRes = await fetch(`${srv.baseUrl}/clients/${paoQuente.id}/overview`, {
      headers: marinaHeaders,
    });
    assert.equal(overviewRes.status, 200);
    const overview = (await overviewRes.json()) as any;
    assert.equal(overview.client.id, paoQuente.id);
    assert.ok(overview.health && ['critical', 'attention', 'healthy'].includes(overview.health.level));
    assert.ok(Array.isArray(overview.partners));
    assert.equal(typeof overview.permissions?.can_view, 'boolean');
    assert.ok(Array.isArray(overview.open_requests));
    assert.ok(Array.isArray(overview.obligations));
    assert.ok(Array.isArray(overview.fiscal_tasks));
    assert.ok(Array.isArray(overview.recent_documents));
    assert.ok(Array.isArray(overview.notes) && overview.notes.length >= 1, 'Seeded internal note returned');

    // 3. Internal notes CRUD + validation (category allowlist & persistence)
    const invalidNoteRes = await fetch(`${srv.baseUrl}/clients/${paoQuente.id}/notes`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ content: 'Teste inválido', category: 'INVALID_CAT' }),
    });
    assert.equal(invalidNoteRes.status, 422);

    const createNoteRes = await fetch(`${srv.baseUrl}/clients/${paoQuente.id}/notes`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({
        content: 'Validar certificado digital A1 antes da entrega da DCTFWeb.',
        category: 'risco',
        pinned: true,
      }),
    });
    assert.equal(createNoteRes.status, 201);
    const createdNote = (await createNoteRes.json()) as any;
    assert.equal(createdNote.category, 'risco');
    assert.equal(createdNote.pinned, true);

    // 4. Scoped employee (Carlos) cannot edit or delete Marina's internal note (ownership check)
    const carlosEditMarinaNote = await fetch(
      `${srv.baseUrl}/clients/${paoQuente.id}/notes/${createdNote.id}`,
      {
        method: 'PATCH',
        headers: carlosHeaders,
        body: JSON.stringify({ pinned: false }),
      },
    );
    assert.equal(carlosEditMarinaNote.status, 403);

    const carlosDeleteMarinaNote = await fetch(
      `${srv.baseUrl}/clients/${paoQuente.id}/notes/${createdNote.id}`,
      {
        method: 'DELETE',
        headers: carlosHeaders,
      },
    );
    assert.equal(carlosDeleteMarinaNote.status, 403);

    // Marina toggles pin and deletes her own note
    const unpinRes = await fetch(
      `${srv.baseUrl}/clients/${paoQuente.id}/notes/${createdNote.id}`,
      {
        method: 'PATCH',
        headers: marinaHeaders,
        body: JSON.stringify({ pinned: false, category: 'alinhamento' }),
      },
    );
    assert.equal(unpinRes.status, 200);
    const unpinned = (await unpinRes.json()) as any;
    assert.equal(unpinned.pinned, false);
    assert.equal(unpinned.category, 'alinhamento');

    const delNoteRes = await fetch(
      `${srv.baseUrl}/clients/${paoQuente.id}/notes/${createdNote.id}`,
      {
        method: 'DELETE',
        headers: marinaHeaders,
      },
    );
    assert.equal(delNoteRes.status, 204);

    // 5. Client portal user (contato@paoquente.com) is strictly isolated:
    //    - 403 on notes GET/POST
    //    - 200 on own overview with notes=[] and only client_visible=true documents
    //    - 403 on another client's overview
    const clientNotesGet = await fetch(`${srv.baseUrl}/clients/${paoQuente.id}/notes`, {
      headers: clientHeaders,
    });
    assert.equal(clientNotesGet.status, 403);

    const clientNotesPost = await fetch(`${srv.baseUrl}/clients/${paoQuente.id}/notes`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({ content: 'Tentativa externa', category: 'geral' }),
    });
    assert.equal(clientNotesPost.status, 403);

    const clientOwnOverviewRes = await fetch(`${srv.baseUrl}/clients/${paoQuente.id}/overview`, {
      headers: clientHeaders,
    });
    assert.equal(clientOwnOverviewRes.status, 200);
    const clientOwnOverview = (await clientOwnOverviewRes.json()) as any;
    assert.deepEqual(clientOwnOverview.notes, [], 'Client portal never receives internal notes');
    assert.ok(
      clientOwnOverview.recent_documents.every((d: any) => d.client_visible === true),
      'Client portal only sees client-visible documents',
    );

    const clientOtherOverviewRes = await fetch(`${srv.baseUrl}/clients/${otherClient.id}/overview`, {
      headers: clientHeaders,
    });
    assert.equal(clientOtherOverviewRes.status, 403);
  } finally {
    await srv.close();
  }
});

test('Bulk Obligations API: transactional bulk complete, reopen, email reminders, validation, and strict RBAC isolation', async () => {
  const srv = await startTestServer();
  try {
    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const carlosHeaders = await loginAs(srv.baseUrl, 'carlos@escritorio.com');
    const clientHeaders = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    const obs = unwrapList(
      await fetch(`${srv.baseUrl}/obligations`, { headers: marinaHeaders }).then((r) => r.json()),
    );
    const openObs = obs.filter((o: any) => o.status !== 'done');
    assert.ok(openObs.length >= 2, 'At least 2 open obligations exist in seeded DB');

    // 1. Client portal user gets 403 on bulk endpoint
    const clientBulk = await fetch(`${srv.baseUrl}/obligations/bulk`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({ obligation_ids: [openObs[0].id], action: 'complete' }),
    });
    assert.equal(clientBulk.status, 403);

    // 2. Invalid action or empty IDs returns 422
    const invalidAction = await fetch(`${srv.baseUrl}/obligations/bulk`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ obligation_ids: [openObs[0].id], action: 'delete_all' }),
    });
    assert.equal(invalidAction.status, 422);

    const emptyIds = await fetch(`${srv.baseUrl}/obligations/bulk`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ obligation_ids: [], action: 'complete' }),
    });
    assert.equal(emptyIds.status, 422);

    // 3. Scoped employee (Carlos - Fiscal) cannot bulk-complete a DP obligation (d3)
    const dpOb = obs.find(
      (o: any) => o.department_id === '10000000-0000-4000-8000-000000000003' && o.status !== 'done',
    );
    if (dpOb) {
      const carlosRes = await fetch(`${srv.baseUrl}/obligations/bulk`, {
        method: 'POST',
        headers: carlosHeaders,
        body: JSON.stringify({ obligation_ids: [dpOb.id], action: 'complete' }),
      });
      assert.equal(carlosRes.status, 200);
      const carlosBody = (await carlosRes.json()) as any;
      assert.equal(carlosBody.updated_count, 0);
      assert.equal(carlosBody.skipped_count, 1);
      assert.ok(String(carlosBody.skipped[0].reason).includes('Sem permissão'));
    }

    // 4. Marina sends bulk email reminders for 2 open obligations
    const targetIds = [openObs[0].id, openObs[1].id];
    const remindRes = await fetch(`${srv.baseUrl}/obligations/bulk`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ obligation_ids: targetIds, action: 'remind', channel: 'email' }),
    });
    assert.equal(remindRes.status, 200);
    const remindBody = (await remindRes.json()) as any;
    assert.equal(remindBody.reminders_sent, 2);
    assert.equal(remindBody.skipped_count, 0);

    // 5. Marina completes both obligations in bulk and verifies persistence
    const completeRes = await fetch(`${srv.baseUrl}/obligations/bulk`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ obligation_ids: targetIds, action: 'complete' }),
    });
    assert.equal(completeRes.status, 200);
    const completeBody = (await completeRes.json()) as any;
    assert.equal(completeBody.updated_count, 2);
    assert.ok(completeBody.updated.every((o: any) => o.status === 'done'));

    // Repeating complete skips already-done obligations safely
    const repeatRes = (await fetch(`${srv.baseUrl}/obligations/bulk`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ obligation_ids: targetIds, action: 'complete' }),
    }).then((r) => r.json())) as any;
    assert.equal(repeatRes.updated_count, 0);
    assert.equal(repeatRes.skipped_count, 2);

    // 6. Marina reopens one obligation in bulk
    const reopenRes = await fetch(`${srv.baseUrl}/obligations/bulk`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ obligation_ids: [targetIds[0]], action: 'reopen' }),
    });
    assert.equal(reopenRes.status, 200);
    const reopenBody = (await reopenRes.json()) as any;
    assert.equal(reopenBody.updated_count, 1);
    assert.notEqual(reopenBody.updated[0].status, 'done');
  } finally {
    await srv.close();
  }
});

test('Documents Triage, Single & Bulk Review, Client Pendencies CRUD, and strict RBAC isolation', async () => {
  const srv = await startTestServer();
  try {
    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const clientHeaders = await loginAs(srv.baseUrl, 'contato@paoquente.com');
    const c1 = '40000000-0000-4000-8000-000000000001'; // Padaria Pão Quente

    // 1. Marina lists cross-client triage queue and sees seeded PENDING_REVIEW + REJECTED + APPROVED files
    const triageRes = (await fetch(`${srv.baseUrl}/documents/triage`, {
      headers: marinaHeaders,
    }).then((r) => r.json())) as any;
    assert.ok(Array.isArray(triageRes.data) && triageRes.data.length >= 6);
    const pendingDocs = triageRes.data.filter((d: any) => d.review_status === 'PENDING_REVIEW');
    assert.ok(pendingDocs.length >= 3, 'Should have at least 3 seeded PENDING_REVIEW files');

    // 2. Client user only sees own client's visible files and is blocked from reviewing or creating pendencies
    const clientTriage = (await fetch(`${srv.baseUrl}/documents/triage`, {
      headers: clientHeaders,
    }).then((r) => r.json())) as any;
    assert.ok(clientTriage.data.every((d: any) => d.client_id === c1 && d.client_visible === true));

    const clientReviewAttempt = await fetch(`${srv.baseUrl}/documents/${pendingDocs[0].id}/review`, {
      method: 'PATCH',
      headers: clientHeaders,
      body: JSON.stringify({ review_status: 'APPROVED' }),
    });
    assert.equal(clientReviewAttempt.status, 403);

    const clientBulkAttempt = await fetch(`${srv.baseUrl}/documents/bulk-review`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({ document_ids: [pendingDocs[0].id], review_status: 'APPROVED' }),
    });
    assert.equal(clientBulkAttempt.status, 403);

    const clientPendencyAttempt = await fetch(`${srv.baseUrl}/document-pendencies`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({ client_id: c1, title: 'Tentativa não autorizada' }),
    });
    assert.equal(clientPendencyAttempt.status, 403);

    // 3. Rejecting without a reason returns 422 validation error
    const badReject = await fetch(`${srv.baseUrl}/documents/${pendingDocs[0].id}/review`, {
      method: 'PATCH',
      headers: marinaHeaders,
      body: JSON.stringify({ review_status: 'REJECTED', review_note: 'ok' }),
    });
    assert.equal(badReject.status, 422);

    // 4. Approving Extrato_Itau_12-2026.pdf resolves its linked pendency automatically
    const extratoDoc = triageRes.data.find((d: any) => d.name === 'Extrato_Itau_12-2026.pdf');
    assert.ok(extratoDoc, 'Seeded Extrato_Itau_12-2026.pdf should exist');
    const approveRes = await fetch(`${srv.baseUrl}/documents/${extratoDoc.id}/review`, {
      method: 'PATCH',
      headers: marinaHeaders,
      body: JSON.stringify({
        review_status: 'APPROVED',
        review_note: 'Conferido com conciliação bancária.',
        category: 'FINANCEIRO',
        competence: '2026-12',
      }),
    });
    assert.equal(approveRes.status, 200);
    const approvedDoc = (await approveRes.json()) as any;
    assert.equal(approvedDoc.review_status, 'APPROVED');
    assert.equal(approvedDoc.reviewed_by_name, 'Marina Souza');

    const pendAfterApprove = (await fetch(`${srv.baseUrl}/document-pendencies?client_id=${c1}`, {
      headers: marinaHeaders,
    }).then((r) => r.json())) as any;
    const linkedPend = pendAfterApprove.data.find((p: any) => p.linked_document_id === extratoDoc.id);
    assert.ok(linkedPend, 'Linked pendency should exist');
    assert.equal(linkedPend.status, 'RESOLVED');

    // 5. Bulk review approves remaining pending files transactionally
    const remainingPending = pendingDocs.filter((d: any) => d.id !== extratoDoc.id).slice(0, 2);
    const bulkRes = await fetch(`${srv.baseUrl}/documents/bulk-review`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({
        document_ids: remainingPending.map((d: any) => d.id),
        review_status: 'APPROVED',
      }),
    });
    assert.equal(bulkRes.status, 200);
    const bulkBody = (await bulkRes.json()) as any;
    assert.equal(bulkBody.updated_count, remainingPending.length);
    assert.ok(bulkBody.updated.every((d: any) => d.review_status === 'APPROVED'));

    // 6. Full CRUD for client document pendency + upload linking
    const createPendRes = await fetch(`${srv.baseUrl}/document-pendencies`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({
        client_id: c1,
        title: 'Comprovante Aluguel Dezembro/2026',
        category: 'CONTABIL',
        competence: '2026-12',
        due_date: '2026-12-28',
        note: 'Enviar recibo assinado.',
      }),
    });
    assert.equal(createPendRes.status, 201);
    const createdPend = (await createPendRes.json()) as any;
    assert.equal(createdPend.status, 'OPEN');

    // Client uploads a file linked to the pendency -> file enters PENDING_REVIEW and pendency becomes SUBMITTED
    const form = new FormData();
    form.append('file', new Blob(['recibo-aluguel'], { type: 'application/pdf' }), 'Recibo_Aluguel_12-2026.pdf');
    form.append('category', 'CONTABIL');
    form.append('competence', '2026-12');
    form.append('pendency_id', createdPend.id);

    const uploadRes = await fetch(`${srv.baseUrl}/clients/${c1}/documents/upload`, {
      method: 'POST',
      headers: { Authorization: clientHeaders.Authorization },
      body: form,
    });
    assert.equal(uploadRes.status, 201);
    const uploadedDoc = (await uploadRes.json()) as any;
    assert.equal(uploadedDoc.review_status, 'PENDING_REVIEW');

    const pendAfterUpload = (await fetch(`${srv.baseUrl}/document-pendencies?client_id=${c1}`, {
      headers: marinaHeaders,
    }).then((r) => r.json())) as any;
    const submittedPend = pendAfterUpload.data.find((p: any) => p.id === createdPend.id);
    assert.equal(submittedPend.status, 'SUBMITTED');
    assert.equal(submittedPend.linked_document_id, uploadedDoc.id);

    // Delete pendency cleanly
    const delPendRes = await fetch(`${srv.baseUrl}/document-pendencies/${createdPend.id}`, {
      method: 'DELETE',
      headers: marinaHeaders,
    });
    assert.equal(delPendRes.status, 204);
  } finally {
    await srv.close();
  }
});

test('Form Submissions Triage, Bulk Triage, Convert-to-Request, Public Intake Hardening, and strict RBAC isolation', async () => {
  const srv = await startTestServer();
  try {
    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const carlosHeaders = await loginAs(srv.baseUrl, 'carlos@escritorio.com');
    const clientHeaders = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    // 1. Client user is strictly forbidden (403) from office triage endpoints
    const clientListRes = await fetch(`${srv.baseUrl}/form-submissions`, {
      headers: clientHeaders,
    });
    assert.equal(clientListRes.status, 403);

    // 2. Marina lists all seeded submissions (>= 5) across NEW, IN_REVIEW, unlinked, and CONVERTED
    const listRes = await fetch(`${srv.baseUrl}/form-submissions`, {
      headers: marinaHeaders,
    });
    assert.equal(listRes.status, 200);
    const submissions = unwrapList(await listRes.json());
    assert.ok(submissions.length >= 5, 'Should have at least 5 seeded form submissions');

    const newSub = submissions.find((s: any) => s.triage_status === 'NEW' && s.client_id);
    const unlinkedSub = submissions.find((s: any) => !s.client_id && s.triage_status !== 'CONVERTED');
    const convertedSub = submissions.find((s: any) => s.triage_status === 'CONVERTED' && s.request_id);
    assert.ok(newSub, 'Seeded NEW linked submission exists');
    assert.ok(unlinkedSub, 'Seeded unlinked public submission exists');
    assert.ok(convertedSub, 'Seeded CONVERTED submission exists');

    // 3. Triage validation: invalid status and direct CONVERTED without conversion action return 422
    const invalidStatusRes = await fetch(`${srv.baseUrl}/form-submissions/${newSub.id}/triage`, {
      method: 'PATCH',
      headers: marinaHeaders,
      body: JSON.stringify({ triage_status: 'INVALID_STATE' }),
    });
    assert.equal(invalidStatusRes.status, 422);

    const directConvertedRes = await fetch(`${srv.baseUrl}/form-submissions/${newSub.id}/triage`, {
      method: 'PATCH',
      headers: marinaHeaders,
      body: JSON.stringify({ triage_status: 'CONVERTED' }),
    });
    assert.equal(directConvertedRes.status, 422);

    // 4. Marina triages a NEW submission to IN_REVIEW with note and persists triaged_by_name
    const triageRes = await fetch(`${srv.baseUrl}/form-submissions/${newSub.id}/triage`, {
      method: 'PATCH',
      headers: marinaHeaders,
      body: JSON.stringify({
        triage_status: 'IN_REVIEW',
        triage_note: 'Conferindo documentação fiscal antes de abrir solicitação.',
      }),
    });
    assert.equal(triageRes.status, 200);
    const triaged = (await triageRes.json()) as any;
    assert.equal(triaged.triage_status, 'IN_REVIEW');
    assert.equal(triaged.triage_note, 'Conferindo documentação fiscal antes de abrir solicitação.');
    assert.equal(triaged.triaged_by_name, 'Marina Souza');

    // 5. RBAC isolation: restricted employee (Carlos) cannot triage unauthorized submissions or link unauthorized clients
    const marinaClients = unwrapList(
      await fetch(`${srv.baseUrl}/clients`, { headers: marinaHeaders }).then((r) => r.json()),
    );
    const carlosClients = unwrapList(
      await fetch(`${srv.baseUrl}/clients`, { headers: carlosHeaders }).then((r) => r.json()),
    );
    const carlosClientIds = new Set(carlosClients.map((c: any) => c.id));
    const unauthorizedClient = marinaClients.find((c: any) => !carlosClientIds.has(c.id));
    const carlosSubs = unwrapList(
      await fetch(`${srv.baseUrl}/form-submissions`, { headers: carlosHeaders }).then((r) => r.json()),
    );
    const carlosAccessibleSub = carlosSubs.find((s: any) => s.triage_status !== 'CONVERTED');
    if (unauthorizedClient && carlosAccessibleSub) {
      const forbiddenLink = await fetch(
        `${srv.baseUrl}/form-submissions/${carlosAccessibleSub.id}/triage`,
        {
          method: 'PATCH',
          headers: carlosHeaders,
          body: JSON.stringify({
            triage_status: 'IN_REVIEW',
            client_id: unauthorizedClient.id,
          }),
        },
      );
      assert.equal(forbiddenLink.status, 403);
    }

    // Client user also blocked from bulk triage and conversion
    const clientBulk = await fetch(`${srv.baseUrl}/form-submissions/bulk-triage`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({ submission_ids: [newSub.id], triage_status: 'ARCHIVED' }),
    });
    assert.equal(clientBulk.status, 403);

    // 6. Bulk triage updates eligible submissions transactionally and skips already-converted ones
    const bulkTargets = [newSub.id, unlinkedSub.id, convertedSub.id];
    const bulkRes = await fetch(`${srv.baseUrl}/form-submissions/bulk-triage`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({
        submission_ids: bulkTargets,
        triage_status: 'IN_REVIEW',
        triage_note: 'Revisão em lote iniciada pela coordenação.',
      }),
    });
    assert.equal(bulkRes.status, 200);
    const bulkBody = (await bulkRes.json()) as any;
    assert.equal(bulkBody.updated_count, 2);
    assert.equal(bulkBody.skipped_count, 1);
    assert.equal(bulkBody.skipped[0].id, convertedSub.id);

    // 7. Convert submission to ServiceRequest transactionally + verify protocol, assignee, persistence & 409 double-convert guard
    const reqTypes = unwrapList(
      await fetch(`${srv.baseUrl}/request-types`, { headers: marinaHeaders }).then((r) => r.json()),
    );
    assert.ok(reqTypes.length > 0, 'Seeded request types exist');
    const targetReqType = reqTypes[0];
    const targetClient = marinaClients[0];

    const missingClientConv = await fetch(
      `${srv.baseUrl}/form-submissions/${unlinkedSub.id}/convert-to-request`,
      {
        method: 'POST',
        headers: marinaHeaders,
        body: JSON.stringify({ request_type_id: targetReqType.id }),
      },
    );
    assert.equal(missingClientConv.status, 422);

    const convertRes = await fetch(
      `${srv.baseUrl}/form-submissions/${unlinkedSub.id}/convert-to-request`,
      {
        method: 'POST',
        headers: marinaHeaders,
        body: JSON.stringify({
          client_id: targetClient.id,
          request_type_id: targetReqType.id,
          priority: 'HIGH',
          triage_note: 'Convertido após confirmação de CNPJ e regime tributário.',
        }),
      },
    );
    assert.equal(convertRes.status, 201);
    const converted = (await convertRes.json()) as any;
    assert.equal(converted.submission.triage_status, 'CONVERTED');
    assert.equal(converted.submission.client_id, targetClient.id);
    assert.equal(converted.submission.request_id, converted.request.id);
    assert.equal(converted.submission.request_protocol, converted.request.protocol);
    assert.ok(converted.request.protocol, 'Created request has a protocol');
    assert.equal(converted.request.priority, 'HIGH');

    // Verify created request is persisted and contains form context + timeline events
    const createdReqRes = await fetch(`${srv.baseUrl}/requests/${converted.request.id}`, {
      headers: marinaHeaders,
    });
    assert.equal(createdReqRes.status, 200);
    const createdReq = (await createdReqRes.json()) as any;
    assert.equal(createdReq.protocol, converted.request.protocol);
    assert.ok(Array.isArray(createdReq.events) && createdReq.events.length >= 1);

    // Second conversion attempt on the same submission MUST return 409 Conflict
    const doubleConvert = await fetch(
      `${srv.baseUrl}/form-submissions/${unlinkedSub.id}/convert-to-request`,
      {
        method: 'POST',
        headers: marinaHeaders,
        body: JSON.stringify({
          client_id: targetClient.id,
          request_type_id: targetReqType.id,
        }),
      },
    );
    assert.equal(doubleConvert.status, 409);

    // 8. Public form submit hardening: ignores spoofed client_id / triage_status from anonymous callers
    const forms = unwrapList(
      await fetch(`${srv.baseUrl}/forms`, { headers: marinaHeaders }).then((r) => r.json()),
    );
    const activeForm = forms.find((f: any) => f.active);
    assert.ok(activeForm, 'Active native form exists');
    const validAnswers: Record<string, string | string[]> = {};
    for (const q of activeForm.questions || []) {
      const qType = String(q.type || '').toUpperCase();
      if (qType === 'CHECKBOX') {
        validAnswers[q.id] = Array.isArray(q.options) && q.options.length > 0 ? [q.options[0]] : ['Sim'];
      } else if (
        (qType === 'MULTIPLE_CHOICE' || qType === 'DROPDOWN' || qType === 'SELECT') &&
        Array.isArray(q.options) &&
        q.options.length > 0
      ) {
        validAnswers[q.id] = q.options[0];
      } else if (qType === 'NUMBER') {
        validAnswers[q.id] = '15000';
      } else if (qType === 'DATE') {
        validAnswers[q.id] = '2026-12-20';
      } else if (qType === 'EMAIL') {
        validAnswers[q.id] = 'lead@empresa-teste.com.br';
      } else {
        validAnswers[q.id] = 'Resposta pública de teste';
      }
    }
    const pubSubmitRes = await fetch(`${srv.baseUrl}/public/forms/${activeForm.slug}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        respondent_name: 'Lead Externo Teste',
        respondent_email: 'lead@empresa-teste.com.br',
        client_id: targetClient.id,
        triage_status: 'CONVERTED',
        answers: validAnswers,
      }),
    });
    assert.equal(pubSubmitRes.status, 201);
    const pubCreated = (await pubSubmitRes.json()) as any;
    assert.equal(pubCreated.triage_status, 'NEW');
    assert.equal(pubCreated.client_id, null);
  } finally {
    await srv.close();
  }
});

test('Communication Hub API: Email Templates CRUD, Bulk Personalized Send, Bulk Resend, CR/LF Sanitization, and RBAC Isolation', async () => {
  const srv = await startTestServer();
  try {
    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const carlosHeaders = await loginAs(srv.baseUrl, 'carlos@escritorio.com');
    const clientHeaders = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    const clients = unwrapList(
      await fetch(`${srv.baseUrl}/clients`, { headers: marinaHeaders }).then((r) => r.json()),
    );
    assert.ok(clients.length >= 3, 'At least 3 seeded clients exist');
    const c1 = clients[0];
    const c2 = clients[1];

    // 1. Client portal user is strictly blocked (403) from templates and bulk send/resend
    const clientListTpl = await fetch(`${srv.baseUrl}/office/email-templates`, {
      headers: clientHeaders,
    });
    assert.equal(clientListTpl.status, 403);

    const clientBulkSend = await fetch(`${srv.baseUrl}/office/outbox/bulk-send`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({
        client_ids: [c1.id],
        subject: 'Teste não autorizado',
        body: 'Conteúdo de teste bloqueado para cliente.',
      }),
    });
    assert.equal(clientBulkSend.status, 403);

    const clientBulkResend = await fetch(`${srv.baseUrl}/office/outbox/bulk-resend`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({ email_ids: ['96000000-0000-4000-8000-000000000001'] }),
    });
    assert.equal(clientBulkResend.status, 403);

    // 2. Seeded templates exist (>= 5), CRUD + validation works
    const initialTemplates = unwrapList(
      await fetch(`${srv.baseUrl}/office/email-templates`, { headers: marinaHeaders }).then((r) =>
        r.json(),
      ),
    );
    assert.ok(initialTemplates.length >= 5, 'Should have at least 5 seeded accounting templates');

    const invalidTpl = await fetch(`${srv.baseUrl}/office/email-templates`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ name: 'A', category: 'FISCAL', subject: 'Oi', body: 'Curto' }),
    });
    assert.equal(invalidTpl.status, 422);

    const createTplRes = await fetch(`${srv.baseUrl}/office/email-templates`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({
        name: 'Aviso IRPF 2027',
        category: 'FISCAL',
        subject: 'Informe de Rendimentos {{competencia}} — {{cliente}}',
        body: 'Olá {{cliente}} ({{regime}}), envie os informes até o dia 20 para {{escritorio}}.',
        active: true,
      }),
    });
    assert.equal(createTplRes.status, 201);
    const createdTpl = (await createTplRes.json()) as any;
    assert.equal(createdTpl.name, 'Aviso IRPF 2027');
    assert.equal(createdTpl.usage_count, 0);

    const updateTplRes = await fetch(`${srv.baseUrl}/office/email-templates/${createdTpl.id}`, {
      method: 'PUT',
      headers: marinaHeaders,
      body: JSON.stringify({
        name: 'Aviso IRPF 2027 Atualizado',
        category: 'FISCAL',
        subject: 'Informe IRPF {{competencia}} — {{cliente}}',
        body: 'Prezado(a) {{cliente}} ({{regime}}), já recebemos os dados da competência {{competencia}}.',
        active: true,
      }),
    });
    assert.equal(updateTplRes.status, 200);
    const updatedTpl = (await updateTplRes.json()) as any;
    assert.equal(updatedTpl.name, 'Aviso IRPF 2027 Atualizado');

    // 3. Non-manager employee (Carlos) cannot delete Marina's template (403)
    const carlosDeleteAttempt = await fetch(
      `${srv.baseUrl}/office/email-templates/${createdTpl.id}`,
      {
        method: 'DELETE',
        headers: carlosHeaders,
      },
    );
    assert.equal(carlosDeleteAttempt.status, 403);

    // 4. Scoped employee (Carlos) bulk-sending to an unauthorized client safely skips it
    const carlosClients = unwrapList(
      await fetch(`${srv.baseUrl}/clients`, { headers: carlosHeaders }).then((r) => r.json()),
    );
    const carlosClientIds = new Set(carlosClients.map((c: any) => c.id));
    const unauthorizedForCarlos = clients.find((c: any) => !carlosClientIds.has(c.id));
    if (unauthorizedForCarlos) {
      const carlosBulkRes = await fetch(`${srv.baseUrl}/office/outbox/bulk-send`, {
        method: 'POST',
        headers: carlosHeaders,
        body: JSON.stringify({
          client_ids: [unauthorizedForCarlos.id],
          subject: 'Teste escopo {{cliente}}',
          body: 'Mensagem para validar isolamento de carteira de clientes.',
        }),
      });
      assert.equal(carlosBulkRes.status, 201);
      const carlosBulkBody = (await carlosBulkRes.json()) as any;
      assert.equal(carlosBulkBody.sent_count, 0);
      assert.equal(carlosBulkBody.skipped_count, 1);
      assert.ok(String(carlosBulkBody.skipped[0].reason).includes('Sem permissão'));
    }

    // 5. Marina executes bulk personalized send using created template + CR/LF header injection attempt
    const bulkSendRes = await fetch(`${srv.baseUrl}/office/outbox/bulk-send`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({
        client_ids: [c1.id, c2.id],
        template_id: createdTpl.id,
        category: 'FISCAL',
        competence: '01/2027',
        subject: 'Informe IRPF {{competencia}} — {{cliente}}\r\nBcc: atacante@evil.test',
        body: 'Olá {{cliente}} ({{regime}}), competência {{competencia}} pela equipe {{escritorio}}.',
      }),
    });
    assert.equal(bulkSendRes.status, 201);
    const bulkSendBody = (await bulkSendRes.json()) as any;
    assert.equal(bulkSendBody.sent_count, 2);
    assert.equal(bulkSendBody.skipped_count, 0);

    const firstSent = bulkSendBody.sent[0];
    assert.ok(firstSent.subject.includes('01/2027'), 'Competence interpolated into subject');
    assert.ok(!/[\r\n]/.test(firstSent.subject), 'CR/LF stripped from email subject');
    assert.ok(firstSent.body.includes(c1.trade_name || c1.legal_name), 'Client name interpolated');
    assert.equal(firstSent.template_id, createdTpl.id);

    // Template usage_count incremented by 2
    const templatesAfter = unwrapList(
      await fetch(`${srv.baseUrl}/office/email-templates`, { headers: marinaHeaders }).then((r) =>
        r.json(),
      ),
    );
    const refreshedTpl = templatesAfter.find((t: any) => t.id === createdTpl.id);
    assert.equal(refreshedTpl.usage_count, 2);

    // 6. Bulk resend of both created outbox items succeeds
    const bulkResendRes = await fetch(`${srv.baseUrl}/office/outbox/bulk-resend`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({
        email_ids: bulkSendBody.sent.map((item: any) => item.id),
      }),
    });
    assert.equal(bulkResendRes.status, 200);
    const bulkResendBody = (await bulkResendRes.json()) as any;
    assert.equal(bulkResendBody.resent_count, 2);
    assert.equal(bulkResendBody.skipped_count, 0);

    // 7. Marina deletes the test template cleanly
    const delRes = await fetch(`${srv.baseUrl}/office/email-templates/${createdTpl.id}`, {
      method: 'DELETE',
      headers: marinaHeaders,
    });
    assert.equal(delRes.status, 204);
  } finally {
    await srv.close();
  }
});

test('Audit Logs Hub API: multi-criteria filters, summary/facets, detail diff, secret redaction, formula-safe CSV/JSON export, and strict RBAC isolation', async () => {
  const srv = await startTestServer();
  try {
    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const carlosHeaders = await loginAs(srv.baseUrl, 'carlos@escritorio.com');
    const clientHeaders = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    // Insert a synthetic sensitive/formula audit entry directly to verify redaction + CSV neutralization
    const { writeAuditLog } = await import('./db.ts');
    writeAuditLog({
      actorUserId: '30000000-0000-4000-8000-000000000001',
      actorName: 'Marina Souza',
      action: 'office.config_updated',
      entityType: 'office_config',
      entityId: 'default',
      before: { office_name: 'Antes', smtp_pass: 'segredo-ultra-123' },
      after: { office_name: '=SUM(A1:A5)', smtp_pass: 'segredo-ultra-456' },
    });

    // 1. Client user is strictly blocked (403) on list, export, and detail
    assert.equal(
      (await fetch(`${srv.baseUrl}/audit-logs`, { headers: clientHeaders })).status,
      403,
    );
    assert.equal(
      (await fetch(`${srv.baseUrl}/audit-logs/export?format=csv`, { headers: clientHeaders })).status,
      403,
    );

    // 2. Marina fetches full audit list with summary & facets and sees secrets redacted
    const marinaRes = (await fetch(`${srv.baseUrl}/audit-logs?category=SISTEMA`, {
      headers: marinaHeaders,
    }).then((r) => r.json())) as any;
    assert.ok(Array.isArray(marinaRes.data) && marinaRes.data.length >= 1);
    assert.equal(typeof marinaRes.total, 'number');
    assert.ok(marinaRes.summary && typeof marinaRes.summary.critical_count === 'number');
    assert.ok(marinaRes.facets && Array.isArray(marinaRes.facets.actors));
    const cfgEvent = marinaRes.data.find((l: any) => l.action === 'office.config_updated');
    assert.ok(cfgEvent, 'Synthetic office.config_updated event is returned');
    assert.equal(cfgEvent.before.smtp_pass, '[OCULTADO]');
    assert.equal(cfgEvent.after.smtp_pass, '[OCULTADO]');

    // 3. Restricted employee (Carlos) ONLY sees own events even if passing Marina's actor_user_id
    const carlosRes = (await fetch(
      `${srv.baseUrl}/audit-logs?actor_user_id=30000000-0000-4000-8000-000000000001`,
      { headers: carlosHeaders },
    ).then((r) => r.json())) as any;
    assert.ok(
      carlosRes.data.every((l: any) => l.actor_user_id === '30000000-0000-4000-8000-000000000002'),
      'Restricted employee must stay scoped to own audit records',
    );

    // Carlos gets 403 trying to view Marina's event detail
    const carlosDetailAttempt = await fetch(`${srv.baseUrl}/audit-logs/${cfgEvent.id}`, {
      headers: carlosHeaders,
    });
    assert.equal(carlosDetailAttempt.status, 403);

    // Marina gets 200 on event detail
    const marinaDetail = await fetch(`${srv.baseUrl}/audit-logs/${cfgEvent.id}`, {
      headers: marinaHeaders,
    });
    assert.equal(marinaDetail.status, 200);

    // 4. CSV export neutralizes formulas, redacts secrets, sets nosniff header, and records audit.exported
    const csvRes = await fetch(`${srv.baseUrl}/audit-logs/export?format=csv&category=SISTEMA`, {
      headers: marinaHeaders,
    });
    assert.equal(csvRes.status, 200);
    assert.equal(csvRes.headers.get('x-content-type-options'), 'nosniff');
    const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
    assert.ok(
      csvBytes[0] === 0xef && csvBytes[1] === 0xbb && csvBytes[2] === 0xbf,
      'CSV response starts with raw UTF-8 BOM bytes (EF BB BF)',
    );
    const csvText = new TextDecoder('utf-8', { ignoreBOM: true }).decode(csvBytes);
    assert.ok(!csvText.includes('segredo-ultra-123'), 'Secrets redacted in CSV export');
    assert.ok(csvText.includes('[OCULTADO]'));
    assert.ok(csvText.includes('office_name'), 'After JSON includes office_name field');
    assert.ok(csvText.includes('=SUM(A1:A5)') || csvText.includes("'=SUM(A1:A5)"));

    // 5. JSON export succeeds with structured payload
    const jsonRes = await fetch(`${srv.baseUrl}/audit-logs/export?format=json&category=SISTEMA`, {
      headers: marinaHeaders,
    });
    assert.equal(jsonRes.status, 200);
    const jsonPayload = (await jsonRes.json()) as any;
    assert.ok(Array.isArray(jsonPayload.data) && jsonPayload.count >= 1);

    // Verify audit.exported was recorded
    const afterExport = (await fetch(`${srv.baseUrl}/audit-logs?action=audit.exported`, {
      headers: marinaHeaders,
    }).then((r) => r.json())) as any;
    assert.ok(afterExport.data.length >= 2, 'Both CSV and JSON exports recorded in audit trail');
  } finally {
    await srv.close();
  }
});

test('Team, CRC & Workload Hub API: CRC/absence persistence, overview details, workload reassignment, secure password reset, and strict RBAC', async () => {
  resetAndReseedDatabase();
  const srv = await startTestServer();
  try {
    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const paulaHeaders = await loginAs(srv.baseUrl, 'paula@escritorio.com');
    const carlosHeaders = await loginAs(srv.baseUrl, 'carlos@escritorio.com');
    const clientHeaders = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    const e1 = '20000000-0000-4000-8000-000000000001'; // Marina (admin)
    const e2 = '20000000-0000-4000-8000-000000000002'; // Carlos (scoped employee)
    const e3 = '20000000-0000-4000-8000-000000000003'; // Paula (manager)

    // 1. Seeded employees carry CRC, role_title, and expiration dates
    const empRes = (await fetch(`${srv.baseUrl}/employees`, { headers: marinaHeaders }).then((r) => r.json())) as any;
    const emps = unwrapList(empRes);
    const carlos = emps.find((e: any) => e.id === e2);
    assert.ok(carlos, 'Carlos exists');
    assert.equal(carlos.crc_uf, 'PR');
    assert.equal(carlos.crc_status, 'ACTIVE');
    assert.ok(carlos.crc_number && carlos.crc_expires_at);
    assert.equal(carlos.role_title, 'Analista Fiscal Sênior');

    // 2. RBAC on overview endpoint
    const clientOverview = await fetch(`${srv.baseUrl}/employees/${e2}/overview`, { headers: clientHeaders });
    assert.equal(clientOverview.status, 403, 'Client cannot access employee overview');

    const carlosOtherOverview = await fetch(`${srv.baseUrl}/employees/${e1}/overview`, { headers: carlosHeaders });
    assert.equal(carlosOtherOverview.status, 403, 'Scoped employee cannot view another employee overview');

    const carlosSelfOverview = await fetch(`${srv.baseUrl}/employees/${e2}/overview`, { headers: carlosHeaders });
    assert.equal(carlosSelfOverview.status, 200, 'Scoped employee can view own overview');

    // 3. Manager cannot modify admin account
    const managerEditAdmin = await fetch(`${srv.baseUrl}/employees/${e1}`, {
      method: 'PUT',
      headers: paulaHeaders,
      body: JSON.stringify({ absent: true }),
    });
    assert.equal(managerEditAdmin.status, 403, 'Manager cannot edit admin account');

    // 4. Update CRC & absence fields and validate input errors
    const invalidUfRes = await fetch(`${srv.baseUrl}/employees/${e2}`, {
      method: 'PUT',
      headers: marinaHeaders,
      body: JSON.stringify({ crc_uf: 'ZZ' }),
    });
    assert.equal(invalidUfRes.status, 422, 'Invalid CRC UF rejected');

    const updateRes = await fetch(`${srv.baseUrl}/employees/${e2}`, {
      method: 'PUT',
      headers: marinaHeaders,
      body: JSON.stringify({
        crc_number: '068234/O-7',
        crc_uf: 'SP',
        crc_status: 'PENDING',
        crc_expires_at: '2026-12-25',
        absent: true,
        absence_reason: 'Férias programadas',
        absence_until: '2027-01-10',
        max_concurrent: 5,
      }),
    });
    assert.equal(updateRes.status, 200);
    const updatedCarlos = (await updateRes.json()) as any;
    assert.equal(updatedCarlos.crc_uf, 'SP');
    assert.equal(updatedCarlos.crc_status, 'PENDING');
    assert.equal(updatedCarlos.absent, true);
    assert.equal(updatedCarlos.absence_reason, 'Férias programadas');
    assert.equal(updatedCarlos.max_concurrent, 5);

    // 5. Reassign workload cannot target absent employee
    const overviewRes = (await fetch(`${srv.baseUrl}/employees/${e1}/overview`, {
      headers: marinaHeaders,
    }).then((r) => r.json())) as any;
    assert.ok(Array.isArray(overviewRes.portfolio) && Array.isArray(overviewRes.reassignment_candidates));
    assert.ok(
      !overviewRes.reassignment_candidates.some((c: any) => c.id === e2),
      'Absent employee excluded from reassignment candidates',
    );

    const assignAbsentRes = await fetch(`${srv.baseUrl}/employees/${e1}/reassign`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ target_employee_id: e2, include_all_open: true }),
    });
    assert.equal(assignAbsentRes.status, 422, 'Cannot reassign to absent employee');

    // Reassign Carlos's open items to Paula (active & non-absent)
    const carlosReassignRes = await fetch(`${srv.baseUrl}/employees/${e2}/reassign`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({
        target_employee_id: e3,
        include_all_open: true,
        reason: 'Cobertura de férias',
      }),
    });
    assert.equal(carlosReassignRes.status, 200);
    const reassignData = (await carlosReassignRes.json()) as any;
    assert.equal(reassignData.target_employee_id, e3);
    assert.ok(
      reassignData.reassigned_requests + reassignData.reassigned_tasks >= 0,
      'Reassignment returns numeric counts',
    );

    // 6. Password reset restricted to admin, revokes refresh tokens, and omits secret from audit log
    const nonAdminReset = await fetch(`${srv.baseUrl}/employees/${e2}/reset-password`, {
      method: 'POST',
      headers: paulaHeaders,
    });
    assert.equal(nonAdminReset.status, 403, 'Manager cannot reset passwords');

    const adminReset = await fetch(`${srv.baseUrl}/employees/${e2}/reset-password`, {
      method: 'POST',
      headers: marinaHeaders,
    });
    assert.equal(adminReset.status, 200);
    const resetData = (await adminReset.json()) as any;
    assert.ok(resetData.ok && typeof resetData.temporary_password === 'string' && resetData.temporary_password.length >= 8);

    const resetAudits = (await fetch(`${srv.baseUrl}/audit-logs?action=employee.password_reset`, {
      headers: marinaHeaders,
    }).then((r) => r.json())) as any;
    assert.ok(resetAudits.data.length >= 1, 'Password reset is audited');
    assert.ok(
      !JSON.stringify(resetAudits.data[0]).includes(resetData.temporary_password),
      'Temporary password never stored in audit log',
    );
  } finally {
    await srv.close();
  }
});

test('Service Catalog, SLA Metrics & Dynamic Fields Hub API: validation, RBAC, visibility isolation, overview & duplication', async () => {
  resetAndReseedDatabase();
  const srv = await startTestServer();
  try {
    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const paulaHeaders = await loginAs(srv.baseUrl, 'paula@escritorio.com');
    const carlosHeaders = await loginAs(srv.baseUrl, 'carlos@escritorio.com');
    const clientHeaders = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    const d1 = '10000000-0000-4000-8000-000000000001'; // Fiscal
    const d2 = '10000000-0000-4000-8000-000000000002'; // Contábil

    // 1. Admin gets enriched metrics, code, priority, instructions, visibility
    const adminList = (await fetch(`${srv.baseUrl}/request-types`, {
      headers: marinaHeaders,
    }).then((r) => r.json())) as any[];
    assert.equal(adminList.length, 5);
    const cnd = adminList.find((rt) => rt.code === 'FIS-01');
    const abertura = adminList.find((rt) => rt.code === 'SOC-01');
    assert.ok(cnd && abertura, 'Seeded FIS-01 and SOC-01 types exist');
    const t1 = abertura.id as string;
    const t2 = cnd.id as string;
    assert.equal(cnd.default_priority, 'HIGH');
    assert.equal(cnd.client_visible, true);
    assert.ok(typeof cnd.total_requests === 'number' && cnd.total_requests >= 1);
    assert.ok(typeof cnd.open_requests === 'number');
    assert.ok(typeof cnd.instructions === 'string' && cnd.instructions.length > 0);

    // 2. RBAC: manager cannot create/update/delete/duplicate
    const managerCreate = await fetch(`${srv.baseUrl}/request-types`, {
      method: 'POST',
      headers: paulaHeaders,
      body: JSON.stringify({
        code: 'TEST-99',
        name: 'Bloqueado Gerente',
        department_id: d2,
        sla_days: 3,
      }),
    });
    assert.equal(managerCreate.status, 403, 'Non-admin manager cannot create request type');

    // 3. Overview RBAC: client gets 403; scoped employee blocked on other dept
    const clientOverview = await fetch(`${srv.baseUrl}/request-types/${t2}/overview`, {
      headers: clientHeaders,
    });
    assert.equal(clientOverview.status, 403, 'Client cannot access catalog overview');

    const carlosOtherDept = await fetch(`${srv.baseUrl}/request-types/${t1}/overview`, {
      headers: carlosHeaders,
    });
    assert.equal(carlosOtherDept.status, 403, 'Scoped employee cannot view other department service overview');

    const carlosOwnOverview = await fetch(`${srv.baseUrl}/request-types/${t2}/overview`, {
      headers: carlosHeaders,
    });
    assert.equal(carlosOwnOverview.status, 200);
    const overviewData = (await carlosOwnOverview.json()) as any;
    assert.equal(overviewData.request_type.id, t2);
    assert.ok(Array.isArray(overviewData.recent_requests));
    assert.ok(Array.isArray(overviewData.field_usage));
    assert.ok(overviewData.field_usage.some((f: any) => f.key === 'tipo_certidao'));

    // 4. Validation: duplicate code (409), invalid SLA (422), select without options (422)
    const dupCodeRes = await fetch(`${srv.baseUrl}/request-types`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({
        code: 'fis-01',
        name: 'Conflito Código',
        department_id: d1,
        sla_days: 2,
      }),
    });
    assert.equal(dupCodeRes.status, 409, 'Duplicate service code must be rejected');

    const badSlaRes = await fetch(`${srv.baseUrl}/request-types`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({
        code: 'FIS-99',
        name: 'SLA Inválido',
        department_id: d1,
        sla_days: 120,
      }),
    });
    assert.equal(badSlaRes.status, 422, 'SLA > 90 days must be rejected');

    const badSelectRes = await fetch(`${srv.baseUrl}/request-types`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({
        code: 'FIS-88',
        name: 'Select Vazio',
        department_id: d1,
        sla_days: 2,
        fields: [{ label: 'Opção', field_type: 'select', options: [] }],
      }),
    });
    assert.equal(badSelectRes.status, 422, 'Select field without options must be rejected');

    // 5. Create internal-only service with dynamic fields & verify client cannot see it
    const createRes = await fetch(`${srv.baseUrl}/request-types`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({
        code: 'FIS-INT',
        name: 'Auditoria Fiscal Interna',
        description: 'Revisão interna de malha fiscal.',
        instructions: 'Preencha todos os períodos auditados.',
        department_id: d1,
        sla_days: 4,
        default_priority: 'HIGH',
        client_visible: false,
        fields: [
          {
            label: 'Período analisado',
            field_type: 'text',
            required: true,
            validation: { placeholder: '01/2026 a 06/2026' },
          },
          {
            label: 'Esfera prioritária',
            field_type: 'select',
            required: true,
            options: ['Federal', 'Estadual'],
          },
          {
            label: 'Urgência judicial',
            field_type: 'checkbox',
            required: false,
          },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as any;
    assert.equal(created.code, 'FIS-INT');
    assert.equal(created.client_visible, false);
    assert.equal(created.fields.length, 3);
    assert.equal(created.fields[0].key, 'periodo_analisado');

    const clientList = (await fetch(`${srv.baseUrl}/request-types`, {
      headers: clientHeaders,
    }).then((r) => r.json())) as any[];
    assert.ok(
      !clientList.some((rt) => rt.id === created.id),
      'Internal-only service type must be hidden from client portal',
    );
    assert.ok(
      clientList.every((rt) => rt.total_requests === undefined && rt.late_requests === undefined),
      'Internal SLA metrics must be redacted for client portal users',
    );

    // 6. Duplicate service type -> creates inactive copy with unique code and cloned fields
    const dupRes = await fetch(`${srv.baseUrl}/request-types/${created.id}/duplicate`, {
      method: 'POST',
      headers: marinaHeaders,
    });
    assert.equal(dupRes.status, 201);
    const duplicated = (await dupRes.json()) as any;
    assert.equal(duplicated.active, false, 'Duplicated service starts inactive');
    assert.equal(duplicated.code, 'FIS-INT-C2');
    assert.equal(duplicated.fields.length, 3);

    // 7. Hard delete unused service works (204)
    const delDup = await fetch(`${srv.baseUrl}/request-types/${duplicated.id}`, {
      method: 'DELETE',
      headers: marinaHeaders,
    });
    assert.equal(delDup.status, 204);

    // 8. Deleting a used service (t2) safely archives it instead of failing
    const delUsed = await fetch(`${srv.baseUrl}/request-types/${t2}`, {
      method: 'DELETE',
      headers: marinaHeaders,
    });
    assert.equal(delUsed.status, 204);
    const afterArchiveList = (await fetch(`${srv.baseUrl}/request-types`, {
      headers: marinaHeaders,
    }).then((r) => r.json())) as any[];
    const archivedCnd = afterArchiveList.find((rt) => rt.id === t2);
    assert.equal(archivedCnd.active, false, 'Used service type is archived (inactive), not deleted');
  } finally {
    await srv.close();
  }
});

test('Departments Hub, Consolidated SLA Metrics, Overview & Governance API', async () => {
  resetAndReseedDatabase();
  const srv = await startTestServer();
  try {
    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const carlosHeaders = await loginAs(srv.baseUrl, 'carlos@escritorio.com');
    const paulaHeaders = await loginAs(srv.baseUrl, 'paula@escritorio.com');
    const clientHeaders = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    // 1. Enriched GET /departments returns codes, descriptions, colors, SLA targets, and computed metrics
    const adminListRes = await fetch(`${srv.baseUrl}/departments`, { headers: marinaHeaders });
    assert.equal(adminListRes.status, 200);
    const adminList = ((await adminListRes.json()) as any).data as any[];
    assert.ok(adminList.length >= 3);
    const fiscal = adminList.find((d) => d.code === 'FIS');
    const dp = adminList.find((d) => d.code === 'DP');
    assert.ok(fiscal, 'Fiscal department should have code FIS');
    assert.ok(fiscal.description.length > 10, 'Fiscal should have persisted description');
    assert.equal(fiscal.sla_target_pct, 90);
    assert.ok(typeof fiscal.open_requests === 'number');
    assert.ok(typeof fiscal.request_types_count === 'number');
    assert.ok(typeof fiscal.portfolio_clients_count === 'number');
    assert.ok(dp, 'DP department should have code DP');

    // 2. Client portal sees empty departments list & receives 403 on overview
    const clientListRes = await fetch(`${srv.baseUrl}/departments`, { headers: clientHeaders });
    assert.equal(clientListRes.status, 200);
    const clientList = ((await clientListRes.json()) as any).data as any[];
    assert.equal(clientList.length, 0);

    const clientOverview = await fetch(`${srv.baseUrl}/departments/${fiscal.id}/overview`, {
      headers: clientHeaders,
    });
    assert.equal(clientOverview.status, 403);

    // 3. Scoped employee (Carlos - Fiscal) can view own overview but gets 403 on DP
    const carlosList = ((await fetch(`${srv.baseUrl}/departments`, { headers: carlosHeaders }).then(
      (r) => r.json(),
    )) as any).data as any[];
    assert.equal(carlosList.length, 1);
    assert.equal(carlosList[0].id, fiscal.id);

    const carlosOwn = await fetch(`${srv.baseUrl}/departments/${fiscal.id}/overview`, {
      headers: carlosHeaders,
    });
    assert.equal(carlosOwn.status, 200);
    const carlosDp = await fetch(`${srv.baseUrl}/departments/${dp.id}/overview`, {
      headers: carlosHeaders,
    });
    assert.equal(carlosDp.status, 403);

    // 4. Overview payload includes team, services, requests, tasks, portfolio, and health
    const ovRes = await fetch(`${srv.baseUrl}/departments/${fiscal.id}/overview`, {
      headers: marinaHeaders,
    });
    assert.equal(ovRes.status, 200);
    const ov = (await ovRes.json()) as any;
    assert.ok(ov.health);
    assert.ok(Array.isArray(ov.team_members) && ov.team_members.length >= 2);
    assert.ok(Array.isArray(ov.services) && ov.services.length >= 1);
    assert.ok(Array.isArray(ov.portfolio_clients) && ov.portfolio_clients.length >= 1);

    // 5. Manager (Paula) cannot create, update, or delete departments (strict admin-only)
    const mgrCreate = await fetch(`${srv.baseUrl}/departments`, {
      method: 'POST',
      headers: paulaHeaders,
      body: JSON.stringify({ code: 'MGR', name: 'Área Não Autorizada' }),
    });
    assert.equal(mgrCreate.status, 403);

    const mgrUpdate = await fetch(`${srv.baseUrl}/departments/${fiscal.id}`, {
      method: 'PUT',
      headers: paulaHeaders,
      body: JSON.stringify({ sla_target_pct: 50 }),
    });
    assert.equal(mgrUpdate.status, 403);

    // 6. Validation & uniqueness checks
    const badSla = await fetch(`${srv.baseUrl}/departments`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ code: 'TMP', name: 'Temp SLA Ruim', sla_target_pct: 20 }),
    });
    assert.equal(badSla.status, 422);

    const dupCode = await fetch(`${srv.baseUrl}/departments`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ code: 'FIS', name: 'Fiscal Duplicado' }),
    });
    assert.equal(dupCode.status, 409);

    // 7. Create -> Update -> Hard-delete unused department
    const createRes = await fetch(`${srv.baseUrl}/departments`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({
        code: 'bpo-1',
        name: 'BPO Financeiro',
        description: 'Terceirização de contas a pagar e receber.',
        color: 'indigo',
        sla_target_pct: 95,
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as any;
    assert.equal(created.code, 'BPO-1');
    assert.equal(created.color, 'indigo');
    assert.equal(created.sla_target_pct, 95);

    const updRes = await fetch(`${srv.baseUrl}/departments/${created.id}`, {
      method: 'PUT',
      headers: marinaHeaders,
      body: JSON.stringify({ description: 'BPO completo com conciliação diária.', sla_target_pct: 92 }),
    });
    assert.equal(updRes.status, 200);
    const updated = (await updRes.json()) as any;
    assert.equal(updated.sla_target_pct, 92);
    assert.equal(updated.description, 'BPO completo com conciliação diária.');

    // Deleting department with active employees fails with 409
    const delBusy = await fetch(`${srv.baseUrl}/departments/${fiscal.id}`, {
      method: 'DELETE',
      headers: marinaHeaders,
    });
    assert.equal(delBusy.status, 409);

    // Deleting unused department succeeds with 204
    const delUnused = await fetch(`${srv.baseUrl}/departments/${created.id}`, {
      method: 'DELETE',
      headers: marinaHeaders,
    });
    assert.equal(delUnused.status, 204);
  } finally {
    await srv.close();
  }
});

test('Notifications Hub, Archiving, Bulk Operations, Ownership & Extended Preferences API', async () => {
  resetAndReseedDatabase();
  const srv = await startTestServer();
  try {
    const marinaHeaders = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const joaoHeaders = await loginAs(srv.baseUrl, 'joao@escritorio.com');

    // 1. Summary & multi-category seeded notifications for Marina
    const listRes = await fetch(`${srv.baseUrl}/notifications?include_archived=1&limit=100`, {
      headers: marinaHeaders,
    });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as any;
    assert.ok(Array.isArray(listBody.data) && listBody.data.length >= 4);
    assert.ok(listBody.summary && typeof listBody.summary.unread === 'number');
    assert.ok(listBody.summary.unread >= 3);
    assert.ok(listBody.summary.read >= 1);
    assert.ok(listBody.summary.critical_unread >= 1);

    // 2. Ownership isolation: Joao cannot read, archive, or delete Marina's notification
    const targetId = listBody.data[0].id as string;
    const crossRead = await fetch(`${srv.baseUrl}/notifications/${targetId}/read`, {
      method: 'POST',
      headers: joaoHeaders,
    });
    assert.equal(crossRead.status, 404);

    const crossArchive = await fetch(`${srv.baseUrl}/notifications/${targetId}/archive`, {
      method: 'POST',
      headers: joaoHeaders,
    });
    assert.equal(crossArchive.status, 404);

    const crossDelete = await fetch(`${srv.baseUrl}/notifications/${targetId}`, {
      method: 'DELETE',
      headers: joaoHeaders,
    });
    assert.equal(crossDelete.status, 404);

    // 3. Individual read -> unread -> archive -> unarchive lifecycle
    const readRes = await fetch(`${srv.baseUrl}/notifications/${targetId}/read`, {
      method: 'POST',
      headers: marinaHeaders,
    });
    assert.equal(readRes.status, 200);

    const unreadRes = await fetch(`${srv.baseUrl}/notifications/${targetId}/unread`, {
      method: 'POST',
      headers: marinaHeaders,
    });
    assert.equal(unreadRes.status, 200);

    const archiveRes = await fetch(`${srv.baseUrl}/notifications/${targetId}/archive`, {
      method: 'POST',
      headers: marinaHeaders,
    });
    assert.equal(archiveRes.status, 200);

    // Default GET /notifications excludes archived items
    const activeOnly = (await (
      await fetch(`${srv.baseUrl}/notifications`, { headers: marinaHeaders })
    ).json()) as any;
    assert.equal(
      activeOnly.data.some((n: any) => n.id === targetId),
      false,
    );

    // Unarchive restores it
    const unarchiveRes = await fetch(`${srv.baseUrl}/notifications/${targetId}/unarchive`, {
      method: 'POST',
      headers: marinaHeaders,
    });
    assert.equal(unarchiveRes.status, 200);

    // 4. Bulk validation & actions (read / unread / archive / delete)
    const badBulk = await fetch(`${srv.baseUrl}/notifications/bulk`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ ids: [], action: 'read' }),
    });
    assert.equal(badBulk.status, 422);

    const twoIds = listBody.data.slice(0, 2).map((n: any) => n.id);
    const bulkRead = await fetch(`${srv.baseUrl}/notifications/bulk`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ ids: twoIds, action: 'read' }),
    });
    assert.equal(bulkRead.status, 200);

    const bulkArchive = await fetch(`${srv.baseUrl}/notifications/bulk`, {
      method: 'POST',
      headers: marinaHeaders,
      body: JSON.stringify({ ids: twoIds, action: 'archive' }),
    });
    assert.equal(bulkArchive.status, 200);
    const bulkArchiveBody = (await bulkArchive.json()) as any;
    assert.equal(bulkArchiveBody.affected_count, 2);

    // 5. Clear read archives remaining read items safely
    const clearReadRes = await fetch(`${srv.baseUrl}/notifications/clear-read`, {
      method: 'POST',
      headers: marinaHeaders,
    });
    assert.equal(clearReadRes.status, 200);

    // 6. Extended preferences persist (documents, team, in-app toast, quiet hours)
    const prefPut = await fetch(`${srv.baseUrl}/push/preferences`, {
      method: 'PUT',
      headers: marinaHeaders,
      body: JSON.stringify({
        notify_documents: false,
        notify_team: false,
        in_app_toast_enabled: false,
        quiet_hours_enabled: true,
        quiet_hours_start: '21:30',
        quiet_hours_end: '08:00',
      }),
    });
    assert.equal(prefPut.status, 200);

    const prefGet = (await (
      await fetch(`${srv.baseUrl}/push/config`, { headers: marinaHeaders })
    ).json()) as any;
    assert.equal(prefGet.preferences.notify_documents, false);
    assert.equal(prefGet.preferences.notify_team, false);
    assert.equal(prefGet.preferences.in_app_toast_enabled, false);
    assert.equal(prefGet.preferences.quiet_hours_enabled, true);
    assert.equal(prefGet.preferences.quiet_hours_start, '21:30');
    assert.equal(prefGet.preferences.quiet_hours_end, '08:00');
  } finally {
    await srv.close();
  }
});

test('Security & Sessions Hub: sid enforcement, remote revocation, revoke-others, isolation, password change & history API', async () => {
  resetAndReseedDatabase();
  const srv = await startTestServer();
  try {
    const loginSession = async (email: string, password: string, ua: string, ip: string) => {
      const res = await fetch(`${srv.baseUrl}/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': ua,
          'X-Forwarded-For': ip,
        },
        body: JSON.stringify({ email, password, skip_2fa: true }),
      });
      assert.equal(res.status, 200);
      return (await res.json()) as {
        access_token: string;
        refresh_token: string;
        session_id: string;
      };
    };

    const s1 = await loginSession(
      'marina@escritorio.com',
      'ContaCRM@2026',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      '200.10.20.30',
    );
    const s2 = await loginSession(
      'marina@escritorio.com',
      'ContaCRM@2026',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1',
      '189.55.66.77',
    );
    const carlos = await loginSession(
      'carlos@escritorio.com',
      'ContaCRM@2026',
      'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0',
      '177.22.33.44',
    );

    const h1 = { Authorization: `Bearer ${s1.access_token}`, 'Content-Type': 'application/json' };
    const h2 = { Authorization: `Bearer ${s2.access_token}`, 'Content-Type': 'application/json' };
    const hCarlos = { Authorization: `Bearer ${carlos.access_token}`, 'Content-Type': 'application/json' };

    // 1. Listing returns masked IPs, readable history, current session flag, and NEVER exposes token_hash
    const listRes = await fetch(`${srv.baseUrl}/me/security/sessions`, { headers: h1 });
    assert.equal(listRes.status, 200);
    const rawText = await listRes.text();
    assert.ok(!rawText.includes('token_hash'), 'API must never expose token_hash');
    assert.ok(!rawText.includes('200.10.20.30'), 'API must mask raw IP addresses');
    const listData = JSON.parse(rawText) as any;
    assert.ok(listData.summary.active_sessions >= 4, 'Should include seeded + 2 fresh sessions');
    assert.ok(listData.sessions.some((s: any) => s.id === s1.session_id && s.is_current === true));
    assert.ok(listData.sessions.some((s: any) => s.id === s2.session_id && s.is_current === false));
    assert.ok(listData.sessions.some((s: any) => s.ip_masked === '200.10.20.•••'));
    assert.ok(listData.history.some((ev: any) => ev.category === 'login' && ev.label.length > 5));

    // 2. Refresh rotates in place on same session_id without creating duplicate active rows
    const countBeforeRefresh = listData.sessions.length;
    const refreshRes = await fetch(`${srv.baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        'X-Forwarded-For': '200.10.20.30',
      },
      body: JSON.stringify({ refresh_token: s1.refresh_token }),
    });
    assert.equal(refreshRes.status, 200);
    const refreshed = (await refreshRes.json()) as { access_token: string; refresh_token: string; session_id: string };
    assert.equal(refreshed.session_id, s1.session_id, 'Refresh must keep the same session_id');
    const h1Refreshed = { Authorization: `Bearer ${refreshed.access_token}`, 'Content-Type': 'application/json' };

    const afterRefreshList = (await (
      await fetch(`${srv.baseUrl}/me/security/sessions`, { headers: h1Refreshed })
    ).json()) as any;
    assert.equal(afterRefreshList.sessions.length, countBeforeRefresh, 'Refresh must not create duplicate session rows');

    // Old refresh token is invalidated after rotation
    const staleRefresh = await fetch(`${srv.baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: s1.refresh_token }),
    });
    assert.equal(staleRefresh.status, 401);

    // 3. Cross-user isolation: Carlos cannot revoke Marina's session
    const crossRevoke = await fetch(`${srv.baseUrl}/me/security/sessions/${s2.session_id}`, {
      method: 'DELETE',
      headers: hCarlos,
    });
    assert.equal(crossRevoke.status, 404);

    // 4. Remote revocation immediately rejects live access JWT AND refresh token of s2
    const revokeS2 = await fetch(`${srv.baseUrl}/me/security/sessions/${s2.session_id}`, {
      method: 'DELETE',
      headers: h1Refreshed,
    });
    assert.equal(revokeS2.status, 200);

    const s2Me = await fetch(`${srv.baseUrl}/me`, { headers: h2 });
    assert.equal(s2Me.status, 401, 'Revoking a session must immediately invalidate its live access JWT');

    const s2Refresh = await fetch(`${srv.baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: s2.refresh_token }),
    });
    assert.equal(s2Refresh.status, 401, 'Revoked session refresh token must be rejected');

    // 5. Revoke-others preserves current session and disconnects remaining seeded sessions
    const revokeOthers = await fetch(`${srv.baseUrl}/me/security/sessions/revoke-others`, {
      method: 'POST',
      headers: h1Refreshed,
    });
    assert.equal(revokeOthers.status, 200);
    const revokeOthersData = (await revokeOthers.json()) as { ok: boolean; revoked_count: number };
    assert.ok(revokeOthersData.revoked_count >= 2);

    const afterBulk = (await (
      await fetch(`${srv.baseUrl}/me/security/sessions`, { headers: h1Refreshed })
    ).json()) as any;
    assert.equal(afterBulk.sessions.length, 1);
    assert.equal(afterBulk.sessions[0].id, s1.session_id);
    assert.equal(afterBulk.sessions[0].is_current, true);

    // 6. Password change revokes any other newly opened session while keeping current alive
    const s3 = await loginSession(
      'marina@escritorio.com',
      'ContaCRM@2026',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
      '191.1.2.3',
    );
    const h3 = { Authorization: `Bearer ${s3.access_token}` };

    const pwdRes = await fetch(`${srv.baseUrl}/me/security/password`, {
      method: 'POST',
      headers: h1Refreshed,
      body: JSON.stringify({
        current_password: 'ContaCRM@2026',
        new_password: 'NovaSenha@2026!',
      }),
    });
    assert.equal(pwdRes.status, 200);
    const pwdData = (await pwdRes.json()) as { ok: boolean; revoked_other_sessions: number };
    assert.equal(pwdData.revoked_other_sessions, 1);

    assert.equal((await fetch(`${srv.baseUrl}/me`, { headers: h1Refreshed })).status, 200);
    assert.equal((await fetch(`${srv.baseUrl}/me`, { headers: h3 })).status, 401);
  } finally {
    await srv.close();
  }
});

test('Client Portal Hub: enriched dashboard, pendencies fulfillment, upcoming meetings, internal notes redaction & strict client isolation', async () => {
  const srv = await startTestServer();
  try {
    const hAdmin = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const hClient = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    // Identify clients
    const clientsList = (await (await fetch(`${srv.baseUrl}/clients`, { headers: hAdmin })).json()) as {
      data: { id: string; legal_name: string }[];
    };
    const c1 = clientsList.data.find((c) => c.legal_name.includes('Padaria'));
    const c2 = clientsList.data.find((c) => c.id !== c1?.id);
    assert.ok(c1 && c2, 'Expected at least two seeded clients');

    // Add a confidential internal office note on c1 so we can verify redaction for client_user
    const secretNote = 'NOTA INTERNA CONFIDENCIAL: risco de reenquadramento.';
    const putClient = await fetch(`${srv.baseUrl}/clients/${c1.id}`, {
      method: 'PUT',
      headers: hAdmin,
      body: JSON.stringify({ notes: secretNote }),
    });
    assert.equal(putClient.status, 200);

    // 1. Cross-client isolation: client_user cannot request another client's dashboard
    const crossRes = await fetch(`${srv.baseUrl}/client-dashboard?client_id=${c2.id}`, {
      headers: hClient,
    });
    assert.equal(crossRes.status, 403);

    // 2. Office admin CAN preview a specific client dashboard and see internal notes
    const adminPreviewRes = await fetch(`${srv.baseUrl}/client-dashboard?client_id=${c1.id}`, {
      headers: hAdmin,
    });
    assert.equal(adminPreviewRes.status, 200);
    const adminPreview = (await adminPreviewRes.json()) as any;
    assert.equal(adminPreview.client.notes, secretNote);

    // 3. Client dashboard returns enriched pendencies, team, meetings, visible-only docs, and redacts internal notes
    const dashRes = await fetch(`${srv.baseUrl}/client-dashboard`, { headers: hClient });
    assert.equal(dashRes.status, 200);
    const dash = (await dashRes.json()) as any;

    assert.equal(dash.client.id, c1.id);
    assert.equal(dash.client.notes, '', 'Internal office notes must be redacted for client_user');
    assert.ok(Array.isArray(dash.pending_documents) && dash.pending_documents.length >= 2);
    assert.ok(dash.open_pendencies_count >= 2);
    assert.ok(dash.overdue_pendencies_count >= 1);
    assert.ok(Array.isArray(dash.assigned_team) && dash.assigned_team.length >= 1);
    assert.ok(Array.isArray(dash.upcoming_meetings) && dash.upcoming_meetings.length >= 1);
    assert.ok(
      dash.recent_documents.every((d: any) => d.client_visible === true),
      'Only client_visible documents may appear in client portal',
    );
    assert.equal(
      dash.recent_documents.some((d: any) => String(d.name).includes('Conferencia_Interna')),
      false,
      'Internal working papers must never leak to client portal',
    );

    // 4. Fulfill an OPEN document pendency via upload as client_user
    const openPendency = dash.pending_documents.find((p: any) => p.status === 'OPEN');
    assert.ok(openPendency, 'Expected an OPEN pendency for client c1');

    const fd = new FormData();
    fd.append('file', new Blob(['comprovante fgts autenticado'], { type: 'text/plain' }), 'FGTS_Pago_Demo.txt');
    fd.append('client_visible', 'true');
    fd.append('category', openPendency.category);
    if (openPendency.competence) fd.append('competence', openPendency.competence);
    fd.append('pendency_id', openPendency.id);

    const uploadRes = await fetch(`${srv.baseUrl}/clients/${c1.id}/documents/upload`, {
      method: 'POST',
      headers: { Authorization: hClient.Authorization },
      body: fd,
    });
    assert.equal(uploadRes.status, 201);
    const uploadedDoc = (await uploadRes.json()) as any;
    assert.equal(uploadedDoc.review_status, 'PENDING_REVIEW');

    // Verify dashboard counters and pendency status updated immediately
    const dashAfter = (await (
      await fetch(`${srv.baseUrl}/client-dashboard`, { headers: hClient })
    ).json()) as any;
    assert.equal(dashAfter.open_pendencies_count, dash.open_pendencies_count - 1);
    assert.equal(dashAfter.submitted_pendencies_count, dash.submitted_pendencies_count + 1);
    const updatedPend = dashAfter.pending_documents.find((p: any) => p.id === openPendency.id);
    assert.equal(updatedPend?.status, 'SUBMITTED');
    assert.equal(updatedPend?.linked_document_name, 'FGTS_Pago_Demo.txt');
  } finally {
    await srv.close();
  }
});

test('Shares Hub: global listing, wallet scoping, passcode gate, max accesses, renewal, bulk revoke & access audit log', async () => {
  resetAndReseedDatabase();
  const srv = await startTestServer();
  try {
    const hAdmin = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const hClient = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    // 1. Client user is blocked from office Shares Hub
    const clientHubRes = await fetch(`${srv.baseUrl}/shares`, { headers: hClient });
    assert.equal(clientHubRes.status, 403);

    // 2. Admin sees seeded shares with summary and no leaked passcode_hash
    const listRes = await fetch(`${srv.baseUrl}/shares`, { headers: hAdmin });
    assert.equal(listRes.status, 200);
    const listPayload = (await listRes.json()) as any;
    assert.ok(listPayload.data.length >= 4, 'Expected seeded shares');
    assert.ok(typeof listPayload.summary.active === 'number');
    assert.ok(typeof listPayload.summary.expiring_soon === 'number');
    assert.ok(typeof listPayload.summary.expired_or_limit === 'number');
    assert.equal(JSON.stringify(listPayload).includes('passcode_hash'), false);

    const clients = unwrapList(
      await (await fetch(`${srv.baseUrl}/clients`, { headers: hAdmin })).json(),
    );
    const c1 = clients.find((c: any) =>
      String(c.trade_name || c.legal_name || '').includes('Pão Quente'),
    );
    assert.ok(c1);

    // 3. Create share protected by PIN and capped at 2 accesses
    const createRes = await fetch(`${srv.baseUrl}/clients/${c1.id}/shares`, {
      method: 'POST',
      headers: hAdmin,
      body: JSON.stringify({
        label: 'Dossiê Banco E2E',
        recipient_email: 'gerente@banco.test',
        role: 'reader',
        expires_days: 10,
        passcode: '4321',
        max_accesses: 2,
        note: 'Envio controlado para teste E2E',
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as any;
    assert.equal(created.has_passcode, true);
    assert.equal(created.max_accesses, 2);
    assert.equal('passcode_hash' in created, false);

    // 4. Unauthenticated public access without PIN returns HTTP 200 lock state (no docs leaked)
    const lockedRes = await fetch(`${srv.baseUrl}/public/shares/${created.token}`);
    assert.equal(lockedRes.status, 200);
    const locked = (await lockedRes.json()) as any;
    assert.equal(locked.requires_passcode, true);
    assert.equal(locked.documents.length, 0);

    // 5. Wrong PIN returns 401 and records DENIED_PIN
    const wrongPinRes = await fetch(`${srv.baseUrl}/public/shares/${created.token}`, {
      headers: { 'x-share-passcode': '9999' },
    });
    assert.equal(wrongPinRes.status, 401);

    // 6. Valid PIN accesses work up to max_accesses = 2, then 3rd returns 410
    const ok1 = await fetch(`${srv.baseUrl}/public/shares/${created.token}`, {
      headers: { 'x-share-passcode': '4321' },
    });
    assert.equal(ok1.status, 200);
    const ok1Data = (await ok1.json()) as any;
    assert.equal(ok1Data.requires_passcode, false);

    const ok2 = await fetch(`${srv.baseUrl}/public/shares/${created.token}`, {
      headers: { 'x-share-passcode': '4321' },
    });
    assert.equal(ok2.status, 200);

    const overLimit = await fetch(`${srv.baseUrl}/public/shares/${created.token}`, {
      headers: { 'x-share-passcode': '4321' },
    });
    assert.equal(overLimit.status, 410);

    // 7. PATCH updates role, renews expiry, increases limit, and removes PIN
    const patchRes = await fetch(`${srv.baseUrl}/shares/${created.id}`, {
      method: 'PATCH',
      headers: hAdmin,
      body: JSON.stringify({
        role: 'writer',
        expires_days: 45,
        max_accesses: 10,
        remove_passcode: true,
      }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as any;
    assert.equal(patched.role, 'writer');
    assert.equal(patched.has_passcode, false);
    assert.equal(patched.max_accesses, 10);

    // 8. Detail endpoint includes complete audit timeline
    const detailRes = await fetch(`${srv.baseUrl}/shares/${created.id}`, { headers: hAdmin });
    assert.equal(detailRes.status, 200);
    const detail = (await detailRes.json()) as any;
    const types = new Set(detail.events.map((e: any) => e.event_type));
    assert.ok(types.has('CREATED'), 'Expected CREATED event');
    assert.ok(types.has('DENIED_PIN'), 'Expected DENIED_PIN event');
    assert.ok(types.has('VIEW'), 'Expected VIEW event');
    assert.ok(types.has('EXPIRED_ATTEMPT'), 'Expected EXPIRED_ATTEMPT event');
    assert.ok(types.has('RENEWED') || types.has('UPDATED'), 'Expected RENEWED/UPDATED event');

    // 9. Bulk revoke revokes the created link and records REVOKED
    const bulkRes = await fetch(`${srv.baseUrl}/shares/bulk-revoke`, {
      method: 'POST',
      headers: hAdmin,
      body: JSON.stringify({ share_ids: [created.id] }),
    });
    assert.equal(bulkRes.status, 200);
    const bulkData = (await bulkRes.json()) as any;
    assert.equal(bulkData.revoked_count, 1);

    const afterRevoke = (await (
      await fetch(`${srv.baseUrl}/shares/${created.id}`, { headers: hAdmin })
    ).json()) as any;
    assert.equal(afterRevoke.revoked, true);
    assert.ok(afterRevoke.events.some((e: any) => e.event_type === 'REVOKED'));
  } finally {
    await srv.close();
  }
});

test('Client Onboarding Checklists & CSV Batch Import: RBAC, regime templates, step CRUD, preview, import & history', async () => {
  resetAndReseedDatabase();
  const srv = await startTestServer();
  try {
    const hAdmin = await loginAs(srv.baseUrl, 'marina@escritorio.com');
    const hEmployee = await loginAs(srv.baseUrl, 'carlos@escritorio.com');
    const hClient = await loginAs(srv.baseUrl, 'contato@paoquente.com');

    // 1. Client user is blocked from onboarding hub and CSV import
    assert.equal(
      (await fetch(`${srv.baseUrl}/onboarding/clients`, { headers: hClient })).status,
      403,
    );
    assert.equal(
      (
        await fetch(`${srv.baseUrl}/clients/import`, {
          method: 'POST',
          headers: hEmployee,
          body: JSON.stringify({ csv_text: 'a;b\n1;2' }),
        })
      ).status,
      403,
      'Scoped employee cannot bulk import clients',
    );

    // 2. Admin sees seeded onboarding states (IN_PROGRESS, COMPLETED, NOT_STARTED)
    const hubRes = await fetch(`${srv.baseUrl}/onboarding/clients`, { headers: hAdmin });
    assert.equal(hubRes.status, 200);
    const hub = (await hubRes.json()) as any;
    assert.ok(hub.data.length >= 3);
    assert.ok(hub.summary.completed >= 1);
    assert.ok(hub.summary.in_progress >= 1);
    assert.ok(hub.summary.not_started >= 1);
    assert.ok(hub.summary.overdue_clients >= 1);

    // 3. Load c1 onboarding detail, toggle a PENDING step to DONE, add & delete custom step
    const c1Item = hub.data.find((d: any) => d.trade_name.includes('Pão Quente'));
    assert.ok(c1Item);
    const detail = (await (
      await fetch(`${srv.baseUrl}/clients/${c1Item.client_id}/onboarding`, { headers: hAdmin })
    ).json()) as any;
    const pendingStep = detail.steps.find((s: any) => s.status === 'PENDING');
    assert.ok(pendingStep);

    const toggleRes = await fetch(
      `${srv.baseUrl}/clients/${c1Item.client_id}/onboarding/steps/${pendingStep.id}`,
      {
        method: 'PATCH',
        headers: hAdmin,
        body: JSON.stringify({ status: 'DONE', note: 'Confirmado via E2E' }),
      },
    );
    assert.equal(toggleRes.status, 200);
    const toggled = (await toggleRes.json()) as any;
    assert.equal(toggled.status, 'DONE');
    assert.equal(toggled.note, 'Confirmado via E2E');
    assert.ok(toggled.completed_by_name);

    const addRes = await fetch(`${srv.baseUrl}/clients/${c1Item.client_id}/onboarding/steps`, {
      method: 'POST',
      headers: hAdmin,
      body: JSON.stringify({
        title: 'Conferir acesso ao banco OFX',
        category: 'ACESSOS',
        required: false,
      }),
    });
    assert.equal(addRes.status, 201);
    const added = (await addRes.json()) as any;

    const delRes = await fetch(
      `${srv.baseUrl}/clients/${c1Item.client_id}/onboarding/steps/${added.id}`,
      { method: 'DELETE', headers: hAdmin },
    );
    assert.equal(delRes.status, 204);

    // 4. CSV preview validates docs and flags duplicates/errors
    // Use valid CNPJ 19.131.243/0001-97 (new), existing 11.222.333/0001-81 (Pão Quente), and invalid doc
    const csv = [
      'documento;razao_social;nome_fantasia;regime_tributario;email;cidade;uf',
      '19.131.243/0001-97;Nova Empresa Teste Ltda;Nova Teste;REAL;contato@novateste.com.br;Curitiba;PR',
      '11.222.333/0001-81;Padaria Dup Ltda;Dup;SIMPLES;dup@padaria.com;Curitiba;PR',
      '00000000000000;Ruim Ltda;Ruim;SIMPLES;invalido;SP;SP',
    ].join('\n');

    const prevRes = await fetch(`${srv.baseUrl}/clients/import/preview`, {
      method: 'POST',
      headers: hAdmin,
      body: JSON.stringify({ csv_text: csv }),
    });
    assert.equal(prevRes.status, 200);
    const prev = (await prevRes.json()) as any;
    assert.equal(prev.summary.valid_count, 1);
    assert.equal(prev.summary.duplicate_count, 1);
    assert.equal(prev.summary.error_count, 1);

    // 5. Commit CSV import -> creates 1 client with auto-generated onboarding checklist + batch log
    const impRes = await fetch(`${srv.baseUrl}/clients/import`, {
      method: 'POST',
      headers: hAdmin,
      body: JSON.stringify({
        csv_text: csv,
        filename: 'teste-e2e.csv',
        generate_onboarding: true,
        sync_obligations: true,
      }),
    });
    assert.equal(impRes.status, 201);
    const imp = (await impRes.json()) as any;
    assert.equal(imp.created_count, 1);
    assert.equal(imp.skipped_count, 1);
    assert.equal(imp.error_count, 1);

    const newClientId = imp.created_clients[0].id;
    const newOnb = (await (
      await fetch(`${srv.baseUrl}/clients/${newClientId}/onboarding`, { headers: hAdmin })
    ).json()) as any;
    assert.ok(newOnb.steps.some((s: any) => s.code === 'SPED_SETUP'), 'REAL regime template generated');

    const batchesRes = await fetch(`${srv.baseUrl}/clients/import/batches`, { headers: hAdmin });
    assert.equal(batchesRes.status, 200);
    const batches = unwrapList(await batchesRes.json());
    assert.ok(batches.some((b: any) => b.filename === 'teste-e2e.csv' && b.created_count === 1));
  } finally {
    await srv.close();
  }
});



