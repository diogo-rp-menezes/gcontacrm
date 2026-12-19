import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { WebSocket } from 'ws';
import { createApiRouter } from './api.ts';
import { ACCESS_TOKEN_TTL_SECONDS, resolveJwtSecret, verifyJwt } from './auth.ts';
import { db, getClientPermissions, nextProtocol, UPLOADS_DIR } from './db.ts';
import { attachRealtimeServer } from './realtime.ts';
import { DEMO_DEFAULT_PASSWORD, resetAndReseedDatabase } from './seed.ts';
import { generateTotpCode } from './totp.ts';
import { validateUploadFile } from './upload.ts';

process.env.NODE_ENV = 'test';

function startTestServer(): Promise<{ baseUrl: string; wsUrl: string; close: () => Promise<void> }> {
  resetAndReseedDatabase();
  return new Promise((resolve) => {
    const app = express();
    app.disable('x-powered-by');
    app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
    app.use('/api/v1', createApiRouter());
    const server = http.createServer(app);
    attachRealtimeServer(server);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}/api/v1`,
        wsUrl: `ws://127.0.0.1:${addr.port}/ws`,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

async function loginUser(baseUrl: string, email: string) {
  const loginRes = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: DEMO_DEFAULT_PASSWORD }),
  });
  assert.equal(loginRes.status, 200);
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
  assert.equal(verifyRes.status, 200);
  return (await verifyRes.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
    session_id: string;
  };
}

function waitForWsMessage(
  ws: WebSocket,
  predicate: (msg: Record<string, any>) => boolean,
  timeoutMs = 3000,
): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for WebSocket message'));
    }, timeoutMs);
    const onMsg = (raw: WebSocket.RawData) => {
      try {
        const parsed = JSON.parse(String(raw));
        if (predicate(parsed)) {
          clearTimeout(timer);
          ws.off('message', onMsg);
          resolve(parsed);
        }
      } catch {
        // ignore
      }
    };
    ws.on('message', onMsg);
  });
}

test('P0-1: JWT_SECRET fail-fast in production, 15-minute access token TTL, and WebSocket session revocation enforcement', async () => {
  assert.throws(
    () => resolveJwtSecret({ NODE_ENV: 'production' } as NodeJS.ProcessEnv),
    /JWT_SECRET obrigatório em produção/,
  );
  assert.throws(
    () => resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'short' } as NodeJS.ProcessEnv),
    /pelo menos 32 caracteres/,
  );
  const validProdSecret = 'a'.repeat(40);
  assert.equal(
    resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: validProdSecret } as NodeJS.ProcessEnv),
    validProdSecret,
  );

  const srv = await startTestServer();
  try {
    const session = await loginUser(srv.baseUrl, 'marina@escritorio.com');
    assert.equal(session.expires_in, ACCESS_TOKEN_TTL_SECONDS);
    assert.equal(session.expires_in, 900);

    const decoded = verifyJwt(session.access_token, 'access');
    assert.ok(decoded);
    assert.equal(decoded.exp - decoded.iat, 900);

    // Connect WebSocket with active session
    const ws1 = new WebSocket(srv.wsUrl);
    await new Promise<void>((resolve) => ws1.once('open', () => resolve()));
    const authOkPromise = waitForWsMessage(ws1, (m) => m.type === 'auth:ok');
    ws1.send(JSON.stringify({ type: 'auth', token: session.access_token }));
    const authOk = await authOkPromise;
    assert.equal(authOk.type, 'auth:ok');

    // Revoke session via logout -> active WS must be closed with 4003
    const closePromise = new Promise<number>((resolve) => {
      ws1.once('close', (code) => resolve(code));
    });
    const logoutRes = await fetch(`${srv.baseUrl}/auth/logout`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ refresh_token: session.refresh_token }),
    });
    assert.equal(logoutRes.status, 204);
    const closeCode = await closePromise;
    assert.equal(closeCode, 4003);

    // Reconnecting with the revoked JWT must fail on WS handshake
    const ws2 = new WebSocket(srv.wsUrl);
    await new Promise<void>((resolve) => ws2.once('open', () => resolve()));
    const errPromise = waitForWsMessage(ws2, (m) => m.type === 'auth:error');
    ws2.send(JSON.stringify({ type: 'auth', token: session.access_token }));
    const errMsg = await errPromise;
    assert.equal(errMsg.type, 'auth:error');
    ws2.close();
  } finally {
    await srv.close();
  }
});

test('P0-2: WebRTC signaling contract uses room_code, peers, meeting:peer_joined, meeting:signal and meeting:chat', async () => {
  const srv = await startTestServer();
  try {
    const marina = await loginUser(srv.baseUrl, 'marina@escritorio.com');
    const client = await loginUser(srv.baseUrl, 'contato@paoquente.com');

    // Schedule an active meeting (starts now) on r1
    const r1Id = '60000000-0000-4000-8000-000000000001';
    const meetRes = await fetch(`${srv.baseUrl}/requests/${r1Id}/meeting`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${marina.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        starts_at: new Date().toISOString(),
        duration_min: 45,
      }),
    });
    assert.equal(meetRes.status, 201);
    const meetBody = (await meetRes.json()) as any;
    const roomCode = meetBody.meeting.room_code;
    assert.ok(roomCode);

    // Verify GET /requests/:id exposes meeting_room_code and meeting.room_code
    const reqDetail = (await fetch(`${srv.baseUrl}/requests/${r1Id}`, {
      headers: { Authorization: `Bearer ${marina.access_token}` },
    }).then((r) => r.json())) as any;
    assert.equal(reqDetail.meeting.room_code, roomCode);
    assert.equal(reqDetail.meeting_room_code, roomCode);

    // Connect two peers (office + client)
    const wsA = new WebSocket(srv.wsUrl);
    const wsB = new WebSocket(srv.wsUrl);
    await Promise.all([
      new Promise<void>((r) => wsA.once('open', () => r())),
      new Promise<void>((r) => wsB.once('open', () => r())),
    ]);

    const authA = waitForWsMessage(wsA, (m) => m.type === 'auth:ok');
    const authB = waitForWsMessage(wsB, (m) => m.type === 'auth:ok');
    wsA.send(JSON.stringify({ type: 'auth', token: marina.access_token }));
    wsB.send(JSON.stringify({ type: 'auth', token: client.access_token }));
    await Promise.all([authA, authB]);

    const joinedA = waitForWsMessage(wsA, (m) => m.type === 'meeting:joined');
    wsA.send(JSON.stringify({ type: 'meeting:join', room_code: roomCode }));
    const msgJoinedA = await joinedA;
    assert.equal(msgJoinedA.room_code, roomCode);
    assert.ok(msgJoinedA.self_peer_id);

    const peerJoinedOnA = waitForWsMessage(wsA, (m) => m.type === 'meeting:peer_joined');
    const joinedB = waitForWsMessage(wsB, (m) => m.type === 'meeting:joined');
    wsB.send(JSON.stringify({ type: 'meeting:join', room_code: roomCode }));
    const [msgPeerJoinedA, msgJoinedB] = await Promise.all([peerJoinedOnA, joinedB]);

    assert.equal(msgPeerJoinedA.room_code, roomCode);
    assert.equal(msgPeerJoinedA.peer.peer_id, msgJoinedB.self_peer_id);
    assert.equal(msgJoinedB.peers.length, 2);

    // Relay signal from B to A
    const signalOnA = waitForWsMessage(wsA, (m) => m.type === 'meeting:signal');
    wsB.send(
      JSON.stringify({
        type: 'meeting:signal',
        room_code: roomCode,
        target_peer_id: msgJoinedA.self_peer_id,
        signal: { candidate: { candidate: 'candidate:test' } },
      }),
    );
    const receivedSignal = await signalOnA;
    assert.equal(receivedSignal.room_code, roomCode);
    assert.equal(receivedSignal.from_peer_id, msgJoinedB.self_peer_id);
    assert.ok(receivedSignal.from_name);

    // In-call chat message
    const chatOnA = waitForWsMessage(wsA, (m) => m.type === 'meeting:chat');
    wsB.send(JSON.stringify({ type: 'meeting:chat', room_code: roomCode, text: 'Olá da sala!' }));
    const receivedChat = await chatOnA;
    assert.equal(receivedChat.room_code, roomCode);
    assert.equal(receivedChat.text, 'Olá da sala!');
    assert.ok(receivedChat.from_name);

    wsA.close();
    wsB.close();
  } finally {
    await srv.close();
  }
});

test('P0-3: Recursive folder deletion unlinks nested disk files and recursive visibility updates deep subfolders', async () => {
  const srv = await startTestServer();
  try {
    const marina = await loginUser(srv.baseUrl, 'marina@escritorio.com');
    const authHeaders = {
      Authorization: `Bearer ${marina.access_token}`,
      'Content-Type': 'application/json',
    };
    const c1 = '40000000-0000-4000-8000-000000000001';

    // Create parent folder -> nested subfolder -> uploaded file inside subfolder
    const parentFolder = (await fetch(`${srv.baseUrl}/clients/${c1}/folders`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Pasta Raiz Recursiva', client_visible: true }),
    }).then((r) => r.json())) as any;

    const childFolder = (await fetch(`${srv.baseUrl}/clients/${c1}/folders`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Subpasta Nivel 2',
        parent_folder_id: parentFolder.id,
        client_visible: true,
      }),
    }).then((r) => r.json())) as any;

    const fd = new FormData();
    fd.append('file', new Blob(['conteudo fiscal teste'], { type: 'text/plain' }), 'guia-teste.txt');
    fd.append('parent_folder_id', childFolder.id);
    fd.append('client_visible', 'true');
    const uploadRes = await fetch(`${srv.baseUrl}/clients/${c1}/documents/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${marina.access_token}` },
      body: fd,
    });
    assert.equal(uploadRes.status, 201);
    const uploadedDoc = (await uploadRes.json()) as any;

    const docRow = db
      .prepare(`SELECT storage_name, client_visible FROM documents WHERE id = ?`)
      .get(uploadedDoc.id) as { storage_name: string; client_visible: number };
    assert.ok(docRow.storage_name);
    const diskPath = path.resolve(UPLOADS_DIR, docRow.storage_name);
    assert.equal(fs.existsSync(diskPath), true);

    // Toggle visibility on root folder -> must propagate to level-2 subfolder AND its file
    const visRes = await fetch(`${srv.baseUrl}/documents/${parentFolder.id}/visibility`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ client_visible: false }),
    });
    assert.equal(visRes.status, 200);
    const afterVis = db
      .prepare(`SELECT id, client_visible FROM documents WHERE id IN (?, ?, ?)`)
      .all(parentFolder.id, childFolder.id, uploadedDoc.id) as {
      id: string;
      client_visible: number;
    }[];
    assert.equal(afterVis.length, 3);
    assert.ok(afterVis.every((r) => r.client_visible === 0));

    // Delete root folder -> must remove DB rows AND unlink nested binary from disk
    const delRes = await fetch(`${srv.baseUrl}/documents/${parentFolder.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${marina.access_token}` },
    });
    assert.equal(delRes.status, 204);
    assert.equal(fs.existsSync(diskPath), false, 'Nested file binary must be unlinked from disk');
  } finally {
    await srv.close();
  }
});

test('P0-4: Multer security filter blocks dangerous extensions, Helmet headers present, unified getClientPermissions & atomic nextProtocol', async () => {
  assert.equal(validateUploadFile('malware.exe', 'application/octet-stream').valid, false);
  assert.equal(validateUploadFile('xss.html', 'text/html').valid, false);
  assert.equal(validateUploadFile('vector.svg', 'image/svg+xml').valid, false);
  assert.equal(validateUploadFile('guia-das.pdf', 'application/pdf').valid, true);
  assert.equal(validateUploadFile('nfe.xml', 'application/xml').valid, true);

  const srv = await startTestServer();
  try {
    const marina = await loginUser(srv.baseUrl, 'marina@escritorio.com');
    const c1 = '40000000-0000-4000-8000-000000000001';

    // Helmet security header check
    const meRes = await fetch(`${srv.baseUrl}/me`, {
      headers: { Authorization: `Bearer ${marina.access_token}` },
    });
    assert.equal(meRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(meRes.headers.get('x-powered-by'), null);

    // Multer rejects .html upload with 422 RFC 7807
    const badFd = new FormData();
    badFd.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'evil.html');
    const badUpload = await fetch(`${srv.baseUrl}/clients/${c1}/documents/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${marina.access_token}` },
      body: badFd,
    });
    assert.equal(badUpload.status, 422);
    const badBody = (await badUpload.json()) as any;
    assert.equal(badBody.status, 422);

    // Unified getClientPermissions returns secure default can_upload: false when no row exists
    const defaultPerms = getClientPermissions('non-existent-client-id');
    assert.deepEqual(defaultPerms, {
      can_view: true,
      can_upload: false,
      can_create_folder: false,
      can_delete: false,
    });

    // Atomic nextProtocol produces strictly monotonic unique protocols
    const protocols = new Set<string>();
    for (let i = 0; i < 15; i++) {
      protocols.add(nextProtocol());
    }
    assert.equal(protocols.size, 15);
  } finally {
    await srv.close();
  }
});
