import crypto from 'node:crypto';
import { Router } from 'express';
import {
  extractRequestMeta,
  issueSessionTokens,
  hashRefreshToken,
  requireAuth,
  rotateSessionTokens,
  sendProblem,
  signJwt,
  verifyJwt,
  type AuthedRequest,
} from '../auth';
import { decryptSecret, encryptSecret } from '../crypto';
import { db, getAuthContextByUserId, newId, newSecureToken, writeAuditLog } from '../db';
import {
  buildOtpAuthUri,
  generateTotpQrDataUrl,
  hashPassword,
  verifyPassword,
} from '../nativeServices';
import { DEMO_DEFAULT_PASSWORD } from '../seed';
import { disconnectUserSessions } from '../realtime';
import { initialSetupSchema, loginSchema, validateBody, verify2faSchema } from '../validation';
import { generateTotpSecret, verifyDemoTotpCode, verifyTotpCode } from '../totp';
import {
  classifySecurityAction,
  getSecurityEventLabel,
  maskIpAddress,
  parseUserAgent,
  summarizeSecuritySessions,
} from '../../src/lib/securitySessions';
import type {
  DemoAccount,
  SecurityEvent,
  SecurityProfile,
  SecuritySessionsResponse,
  UserRole,
  UserSession,
} from '../../src/types/crm';

export const authRouter = Router();

interface OfficeAuthSettings {
  office_name: string;
  demo_mode: boolean;
  demo_totp_code: string | null;
}

function getOfficeAuthSettings(): OfficeAuthSettings {
  const isProd = process.env.NODE_ENV === 'production';
  const allowDemo = !isProd || process.env.DEMO_AUTO_SEED === 'true';
  const row = db
    .prepare(`SELECT office_name, demo_mode, demo_totp_code FROM office_config WHERE id = 'default'`)
    .get() as
    | { office_name: string; demo_mode: number; demo_totp_code: string | null }
    | undefined;

  if (!row) {
    return {
      office_name: 'ContaCRM Escritório Contábil',
      demo_mode: false,
      demo_totp_code: null,
    };
  }
  return {
    office_name: row.office_name || 'ContaCRM Escritório Contábil',
    demo_mode: allowDemo ? Boolean(row.demo_mode) : false,
    demo_totp_code: allowDemo ? row.demo_totp_code?.trim() || null : null,
  };
}

authRouter.get('/auth/setup-status', (_req, res) => {
  const countRow = db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number };
  const settings = getOfficeAuthSettings();
  res.json({
    needs_setup: countRow.c === 0,
    office_name: settings.office_name,
    demo_mode: settings.demo_mode,
  });
});

authRouter.post('/auth/setup', validateBody(initialSetupSchema), (req, res) => {
  const { office_name, office_email, admin_name, admin_email, password } = req.body as {
    office_name: string;
    office_email?: string;
    admin_name: string;
    admin_email: string;
    password: string;
  };
  const normalizedEmail = admin_email.trim().toLowerCase();
  const effectiveOfficeEmail = (office_email || '').trim().toLowerCase() || normalizedEmail;
  const nowIso = new Date().toISOString();

  let createdUserId = '';
  let alreadyInitialized = false;

  const setupTx = db.transaction(() => {
    const existing = db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number };
    if (existing.c > 0) {
      alreadyInitialized = true;
      return;
    }

    const userId = newId();
    const employeeId = newId();
    const deptContabilId = newId();
    const deptFiscalId = newId();
    const deptDpId = newId();
    const passwordHash = hashPassword(password);
    const encryptedTotp = encryptSecret(generateTotpSecret());

    db.prepare(
      `UPDATE tenants SET name = ?, updated_at = ? WHERE id = 'default'`,
    ).run(office_name, nowIso);

    db.prepare(
      `UPDATE office_config
       SET office_name = ?, office_email = ?, demo_mode = 0, demo_totp_code = NULL, updated_at = ?, updated_by = ?
       WHERE id = 'default'`,
    ).run(office_name, effectiveOfficeEmail, nowIso, userId);

    db.prepare(
      `INSERT INTO users (
         id, office_id, email, name, role, status, password_hash, totp_secret, totp_enabled, ical_token, created_at, updated_at
       ) VALUES (?, 'default', ?, ?, 'admin', 'active', ?, ?, 0, ?, ?, ?)`,
    ).run(userId, normalizedEmail, admin_name, passwordHash, encryptedTotp, newSecureToken(18), nowIso, nowIso);

    db.prepare(
      `INSERT INTO departments (id, office_id, code, name, description, color, active, created_at, updated_at)
       VALUES (?, 'default', 'CONTABIL', 'Contábil', 'Contabilidade geral e demonstrações', 'amber', 1, ?, ?)`,
    ).run(deptContabilId, nowIso, nowIso);
    db.prepare(
      `INSERT INTO departments (id, office_id, code, name, description, color, active, created_at, updated_at)
       VALUES (?, 'default', 'FISCAL', 'Fiscal', 'Apuração tributária e obrigações acessórias', 'sky', 1, ?, ?)`,
    ).run(deptFiscalId, nowIso, nowIso);
    db.prepare(
      `INSERT INTO departments (id, office_id, code, name, description, color, active, created_at, updated_at)
       VALUES (?, 'default', 'DP', 'Departamento Pessoal', 'Folha de pagamento e rotinas trabalhistas', 'emerald', 1, ?, ?)`,
    ).run(deptDpId, nowIso, nowIso);

    db.prepare(
      `INSERT INTO employees (id, user_id, name, email, department_id, role_title, active, view_all_scope, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'Administrador', 1, 1, ?, ?)`,
    ).run(employeeId, userId, admin_name, normalizedEmail, deptContabilId, nowIso, nowIso);

    db.prepare(`UPDATE departments SET manager_id = ? WHERE id = ?`).run(employeeId, deptContabilId);

    writeAuditLog({
      actorUserId: userId,
      actorName: admin_name,
      officeId: 'default',
      action: 'system.initial_setup',
      entityType: 'office',
      entityId: 'default',
      after: { office_name, admin_email: normalizedEmail, demo_mode: false },
      ip: req.ip,
      userAgent: String(req.headers['user-agent'] || 'ContaCRM-Web'),
    });

    createdUserId = userId;
  });

  setupTx.immediate();

  if (alreadyInitialized || !createdUserId) {
    sendProblem(
      res,
      409,
      'Sistema já inicializado',
      'Já existe ao menos um usuário cadastrado. Faça login normalmente.',
    );
    return;
  }

  const tokens = issueSessionTokens(createdUserId, extractRequestMeta(req));
  const me = getAuthContextByUserId(createdUserId);
  res.status(201).json({
    ...tokens,
    user: me,
  });
});

authRouter.get('/auth/demo-accounts', (_req, res) => {
  const settings = getOfficeAuthSettings();
  if (!settings.demo_mode) {
    res.json({
      demo_mode: false,
      demo_password: null,
      demo_totp_code: null,
      accounts: [],
    });
    return;
  }

  const rows = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role,
              e.id as employee_id, e.view_all_scope as view_all_scope, d.name as department_name,
              EXISTS(SELECT 1 FROM departments dm WHERE dm.manager_id = e.id AND dm.active = 1) as is_manager,
              c.status as client_status, c.trade_name as client_trade_name, c.legal_name as client_legal_name
       FROM users u
       LEFT JOIN employees e ON e.user_id = u.id AND e.active = 1
       LEFT JOIN departments d ON d.id = e.department_id
       LEFT JOIN client_users cu ON cu.user_id = u.id
       LEFT JOIN clients c ON c.id = cu.client_id
       WHERE u.status = 'active'
       ORDER BY CASE u.role WHEN 'admin' THEN 0 WHEN 'employee' THEN 1 ELSE 2 END, u.name ASC`,
    )
    .all() as Record<string, unknown>[];

  const accounts: DemoAccount[] = rows
    .filter((r) => {
      if (r.role === 'client_user' && r.client_status && r.client_status !== 'active') {
        return false;
      }
      return true;
    })
    .map((r) => {
      const role = r.role as UserRole;
      const isManager = Boolean(r.is_manager);
      const viewAllScope = Boolean(r.view_all_scope);
      const dept = r.department_name ? String(r.department_name) : undefined;
      let label = 'Cliente (Portal)';
      if (role === 'admin') {
        label = isManager && dept ? `Admin / Gerente ${dept}` : 'Admin do Escritório';
      } else if (role === 'employee') {
        label = isManager ? `Gerente ${dept || ''}`.trim() : `Analista ${dept || ''}`.trim();
      } else if (r.client_trade_name || r.client_legal_name) {
        label = `Cliente · ${String(r.client_trade_name || r.client_legal_name)}`;
      }
      return {
        email: String(r.email),
        name: String(r.name),
        role,
        is_manager: isManager,
        view_all_scope: viewAllScope,
        label,
        department: dept,
      };
    });

  res.json({
    demo_mode: true,
    demo_password: DEMO_DEFAULT_PASSWORD,
    demo_totp_code: settings.demo_totp_code,
    accounts,
  });
});

function buildUserProfileResponse(userId: string) {
  const ctx = getAuthContextByUserId(userId);
  if (!ctx) return null;
  const userRow = db
    .prepare(`SELECT totp_enabled, ical_token FROM users WHERE id = ?`)
    .get(ctx.user_id) as { totp_enabled: number; ical_token: string | null } | undefined;

  let clientName: string | null = null;
  if (ctx.client_id) {
    const cli = db
      .prepare(`SELECT legal_name, trade_name FROM clients WHERE id = ?`)
      .get(ctx.client_id) as { legal_name: string; trade_name: string } | undefined;
    clientName = cli?.trade_name || cli?.legal_name || null;
  }

  let departmentName: string | undefined;
  if (ctx.department_id) {
    const dep = db
      .prepare(`SELECT name FROM departments WHERE id = ?`)
      .get(ctx.department_id) as { name: string } | undefined;
    departmentName = dep?.name;
  }

  return {
    ...ctx,
    id: ctx.user_id,
    client_name: clientName,
    department_name: departmentName,
    totp_enabled: Boolean(userRow?.totp_enabled ?? 1),
    ical_token: userRow?.ical_token ?? ctx.ical_token,
  };
}

function handleNativeLogin(req: AuthedRequest, res: any) {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = req.body?.password !== undefined ? String(req.body.password) : '';
  const skip2fa = Boolean(req.body?.skip_2fa);

  if (!email) {
    sendProblem(res, 422, 'Dados inválidos', 'O campo e-mail é obrigatório.', [
      { field: 'email', message: 'Informe um e-mail válido.' },
    ]);
    return;
  }

  const user = db
    .prepare(
      `SELECT id, email, name, password_hash, role, totp_enabled, status
       FROM users WHERE lower(email) = ? LIMIT 1`,
    )
    .get(email) as
    | {
        id: string;
        email: string;
        name: string;
        password_hash: string | null;
        role: UserRole;
        totp_enabled: number;
        status: string;
      }
    | undefined;

  if (!user || user.status !== 'active') {
    sendProblem(
      res,
      401,
      'Conta não autorizada',
      'Credenciais inválidas ou conta inativa no escritório.',
    );
    return;
  }

  const settings = getOfficeAuthSettings();

  // If password is provided, always verify it with scrypt; if omitted, only allow in demo_mode
  if (password) {
    if (!verifyPassword(password, user.password_hash)) {
      sendProblem(res, 401, 'Credenciais inválidas', 'E-mail ou senha incorretos.');
      return;
    }
  } else if (!settings.demo_mode) {
    sendProblem(res, 401, 'Senha obrigatória', 'Informe sua senha para entrar.');
    return;
  }

  if (user.role === 'client_user') {
    const clientRow = db
      .prepare(
        `SELECT c.status FROM client_users cu
         JOIN clients c ON c.id = cu.client_id
         WHERE cu.user_id = ? LIMIT 1`,
      )
      .get(user.id) as { status: string } | undefined;

    if (clientRow && clientRow.status !== 'active') {
      sendProblem(
        res,
        401,
        'Acesso do cliente inativo',
        'O cadastro desta empresa está inativo no escritório contábil.',
      );
      return;
    }
  }

  const allowSkip2fa = skip2fa && settings.demo_mode;
  if (!user.totp_enabled || allowSkip2fa) {
    const meta = extractRequestMeta(req);
    const tokens = issueSessionTokens(user.id, meta);
    db.prepare(`UPDATE users SET last_login_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      user.id,
    );
    writeAuditLog({
      actorUserId: user.id,
      actorName: user.name,
      action: 'auth.login',
      entityType: 'user',
      entityId: user.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
      after: { method: allowSkip2fa ? 'demo_quick_switch' : 'native_password' },
    });
    res.json({
      requires_2fa: false,
      ...tokens,
      user: buildUserProfileResponse(user.id),
    });
    return;
  }

  const preSessionToken = signJwt(user.id, 'pre_2fa', 300);
  res.json({
    requires_2fa: true,
    pre_session_token: preSessionToken,
    pre_auth_token: preSessionToken,
    challenge_token: preSessionToken,
  });
}

authRouter.post('/auth/login', validateBody(loginSchema), handleNativeLogin);
authRouter.post('/auth/google', validateBody(loginSchema), handleNativeLogin);

authRouter.post('/auth/2fa/verify', validateBody(verify2faSchema), (req, res) => {
  const preToken = String(
    req.body?.pre_session_token || req.body?.pre_auth_token || req.body?.challenge_token || '',
  );
  const code = String(req.body?.code || req.body?.totp_code || '').trim();

  const payload = verifyJwt(preToken, 'pre_2fa');
  if (!payload) {
    sendProblem(res, 401, 'Token expirado', 'Sessão de pré-autenticação inválida ou expirada.');
    return;
  }

  if (!/^\d{6}$/.test(code)) {
    sendProblem(res, 422, 'Código inválido', 'O código de verificação deve conter 6 dígitos numéricos.');
    return;
  }

  const user = db
    .prepare(`SELECT id, name, totp_secret, status FROM users WHERE id = ?`)
    .get(payload.sub) as
    | { id: string; name: string; totp_secret: string | null; status: string }
    | undefined;

  if (!user || user.status !== 'active') {
    sendProblem(res, 401, 'Usuário inválido', 'Conta inativa ou inexistente.');
    return;
  }

  const settings = getOfficeAuthSettings();
  const isRealTotpValid = verifyTotpCode(user.totp_secret, code);
  const isDemoPinValid =
    settings.demo_mode && verifyDemoTotpCode(settings.demo_totp_code, code);

  if (!isRealTotpValid && !isDemoPinValid) {
    sendProblem(
      res,
      401,
      'Código 2FA inválido',
      settings.demo_mode && settings.demo_totp_code
        ? `Código incorreto. Use seu aplicativo autenticador ou o código de demonstração (${settings.demo_totp_code}).`
        : 'Código incorreto ou expirado. Verifique seu aplicativo autenticador.',
    );
    return;
  }

  const meta = extractRequestMeta(req);
  const tokens = issueSessionTokens(user.id, meta);
  db.prepare(`UPDATE users SET last_login_at = ? WHERE id = ?`).run(
    new Date().toISOString(),
    user.id,
  );
  writeAuditLog({
    actorUserId: user.id,
    actorName: user.name,
    action: 'auth.login_2fa',
    entityType: 'user',
    entityId: user.id,
    ip: meta.ip,
    userAgent: meta.userAgent,
    after: {
      totp_verified: true,
      mode: isRealTotpValid ? 'rfc6238_totp' : 'demo_pin',
    },
  });

  res.json({
    ...tokens,
    user: buildUserProfileResponse(user.id),
  });
});

authRouter.post('/auth/refresh', (req, res) => {
  const refreshToken = String(req.body?.refresh_token || '');
  if (!refreshToken) {
    sendProblem(res, 401, 'Token ausente', 'Informe o refresh_token.');
    return;
  }

  const hash = hashRefreshToken(refreshToken);
  const row = db
    .prepare(
      `SELECT user_id, session_id, expires_at, revoked
       FROM refresh_tokens
       WHERE token_hash = ?`,
    )
    .get(hash) as
    | { user_id: string; session_id: string | null; expires_at: string; revoked: number }
    | undefined;

  if (!row || row.revoked || new Date(row.expires_at).getTime() < Date.now()) {
    sendProblem(res, 401, 'Refresh token inválido', 'Sessão expirada ou revogada.');
    return;
  }

  const meta = extractRequestMeta(req);
  const tokens = rotateSessionTokens(hash, row.session_id, row.user_id, meta);
  res.json({
    ...tokens,
    user: buildUserProfileResponse(row.user_id),
  });
});

authRouter.post('/auth/logout', (req, res) => {
  const refreshToken = String(req.body?.refresh_token || '');
  const meta = extractRequestMeta(req);
  const nowIso = new Date().toISOString();
  let revokedRow: { user_id: string; session_id: string | null; device_label: string | null } | undefined;

  if (refreshToken) {
    const hash = hashRefreshToken(refreshToken);
    revokedRow = db
      .prepare(
        `SELECT user_id, session_id, device_label FROM refresh_tokens WHERE token_hash = ? AND revoked = 0`,
      )
      .get(hash) as { user_id: string; session_id: string | null; device_label: string | null } | undefined;
    db.prepare(
      `UPDATE refresh_tokens
       SET revoked = 1, revoked_at = ?, revoked_reason = 'logout'
       WHERE token_hash = ? AND revoked = 0`,
    ).run(nowIso, hash);
  } else {
    const header = req.headers.authorization || '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    const payload = match?.[1] ? verifyJwt(match[1].trim(), 'access') : null;
    if (payload?.sid) {
      revokedRow = db
        .prepare(
          `SELECT user_id, session_id, device_label
           FROM refresh_tokens
           WHERE session_id = ? AND user_id = ? AND revoked = 0`,
        )
        .get(payload.sid, payload.sub) as
        | { user_id: string; session_id: string | null; device_label: string | null }
        | undefined;
      db.prepare(
        `UPDATE refresh_tokens
         SET revoked = 1, revoked_at = ?, revoked_reason = 'logout'
         WHERE session_id = ? AND user_id = ? AND revoked = 0`,
      ).run(nowIso, payload.sid, payload.sub);
    }
  }

  if (revokedRow) {
    if (revokedRow.session_id) {
      disconnectUserSessions(revokedRow.user_id, { sessionId: revokedRow.session_id });
    }
    const userRow = db
      .prepare(`SELECT name FROM users WHERE id = ?`)
      .get(revokedRow.user_id) as { name: string } | undefined;
    writeAuditLog({
      actorUserId: revokedRow.user_id,
      actorName: userRow?.name || 'Usuário',
      action: 'auth.logout',
      entityType: 'user',
      entityId: revokedRow.user_id,
      ip: meta.ip,
      userAgent: meta.userAgent,
      after: { device_label: revokedRow.device_label || parseUserAgent(meta.userAgent).device_label },
    });
  }

  res.status(204).end();
});

authRouter.get('/me', requireAuth, (req: AuthedRequest, res) => {
  const profile = buildUserProfileResponse(req.auth!.user_id);
  if (!profile) {
    sendProblem(res, 401, 'Usuário inativo', 'Conta não encontrada.');
    return;
  }
  res.json(profile);
});

// ─── Native Security Profile: Password + RFC 6238 TOTP QR + iCal Token ─────
authRouter.get('/me/security', requireAuth, async (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const user = db
    .prepare(
      `SELECT id, email, name, totp_enabled, totp_secret, pending_totp_secret, ical_token, last_login_at
       FROM users WHERE id = ?`,
    )
    .get(auth.user_id) as
    | {
        id: string;
        email: string;
        name: string;
        totp_enabled: number;
        totp_secret: string | null;
        pending_totp_secret: string | null;
        ical_token: string | null;
        last_login_at: string | null;
      }
    | undefined;

  if (!user) {
    sendProblem(res, 404, 'Não encontrado', 'Usuário não encontrado.');
    return;
  }

  let activeSecret = decryptSecret(user.totp_secret);
  if (!activeSecret) {
    activeSecret = generateTotpSecret();
    db.prepare(`UPDATE users SET totp_secret = ? WHERE id = ?`).run(
      encryptSecret(activeSecret),
      user.id,
    );
  }

  let icalToken = user.ical_token;
  if (!icalToken) {
    icalToken = newSecureToken(18);
    db.prepare(`UPDATE users SET ical_token = ? WHERE id = ?`).run(icalToken, user.id);
  }

  const displaySecret = decryptSecret(user.pending_totp_secret) || activeSecret;
  const settings = getOfficeAuthSettings();
  const otpauthUri = buildOtpAuthUri(user.email, displaySecret, settings.office_name);
  const qrDataUrl = await generateTotpQrDataUrl(otpauthUri);
  const masked =
    displaySecret.length > 8
      ? `${displaySecret.slice(0, 4)}••••${displaySecret.slice(-4)}`
      : displaySecret;

  const profile: SecurityProfile = {
    totp_enabled: Boolean(user.totp_enabled),
    totp_secret_masked: masked,
    manual_secret: displaySecret,
    otpauth_uri: otpauthUri,
    qr_data_url: qrDataUrl,
    ical_token: icalToken,
    ical_feed_path: `/api/v1/public/calendar/${icalToken}.ics`,
    last_login_at: user.last_login_at,
  };

  res.json(profile);
});

authRouter.post('/me/security/password', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const currentPassword = String(req.body?.current_password || '');
  const newPassword = String(req.body?.new_password || '');

  if (newPassword.length < 8) {
    sendProblem(res, 422, 'Senha fraca', 'A nova senha deve possuir no mínimo 8 caracteres.');
    return;
  }

  const user = db
    .prepare(`SELECT id, password_hash FROM users WHERE id = ?`)
    .get(auth.user_id) as { id: string; password_hash: string | null } | undefined;

  if (!user) {
    sendProblem(res, 404, 'Não encontrado', 'Usuário não encontrado.');
    return;
  }

  if (user.password_hash && !verifyPassword(currentPassword, user.password_hash)) {
    sendProblem(res, 401, 'Senha atual incorreta', 'A senha atual informada não confere.');
    return;
  }

  const nextHash = hashPassword(newPassword);
  const nowIso = new Date().toISOString();
  const meta = extractRequestMeta(req);
  db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(
    nextHash,
    nowIso,
    auth.user_id,
  );

  // Revoke all other active sessions on password change while preserving current session
  let revokedOtherCount = 0;
  if (req.sessionId) {
    const revokeRes = db
      .prepare(
        `UPDATE refresh_tokens
         SET revoked = 1, revoked_at = ?, revoked_reason = 'password_changed'
         WHERE user_id = ? AND revoked = 0 AND session_id <> ?`,
      )
      .run(nowIso, auth.user_id, req.sessionId);
    revokedOtherCount = Number(revokeRes.changes || 0);
    disconnectUserSessions(auth.user_id, { exceptSessionId: req.sessionId });
  } else {
    const revokeRes = db
      .prepare(
        `UPDATE refresh_tokens
         SET revoked = 1, revoked_at = ?, revoked_reason = 'password_changed'
         WHERE user_id = ? AND revoked = 0`,
      )
      .run(nowIso, auth.user_id);
    revokedOtherCount = Number(revokeRes.changes || 0);
    disconnectUserSessions(auth.user_id);
  }

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'user.password_changed',
    entityType: 'user',
    entityId: auth.user_id,
    ip: meta.ip,
    userAgent: meta.userAgent,
    after: { updated: true, revoked_other_sessions: revokedOtherCount },
  });

  res.json({ ok: true, revoked_other_sessions: revokedOtherCount });
});

// ─── Active Sessions, Remote Revocation & Access History ──────────────────
interface RefreshSessionRow {
  token_hash: string;
  session_id: string | null;
  ip: string | null;
  user_agent: string | null;
  device_label: string | null;
  last_active_at: string | null;
  created_at: string;
  expires_at: string;
  revoked: number;
  revoked_at: string | null;
  revoked_reason: string | null;
}

function mapSessionRow(row: RefreshSessionRow, currentSessionId?: string): UserSession {
  let sid = row.session_id;
  if (!sid) {
    sid = crypto.randomUUID();
    db.prepare(`UPDATE refresh_tokens SET session_id = ? WHERE token_hash = ?`).run(
      sid,
      row.token_hash,
    );
  }
  const parsed = parseUserAgent(row.user_agent);
  return {
    id: sid,
    device_label: row.device_label || parsed.device_label,
    browser: parsed.browser,
    os: parsed.os,
    device_type: parsed.device_type,
    ip_masked: maskIpAddress(row.ip),
    created_at: row.created_at,
    last_active_at: row.last_active_at || row.created_at,
    expires_at: row.expires_at,
    is_current: Boolean(currentSessionId && sid === currentSessionId),
    revoked: Boolean(row.revoked),
    revoked_at: row.revoked_at || null,
    revoked_reason: row.revoked_reason || null,
  };
}

authRouter.get('/me/security/sessions', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const nowIso = new Date().toISOString();

  const userRow = db
    .prepare(`SELECT totp_enabled, last_login_at FROM users WHERE id = ?`)
    .get(auth.user_id) as { totp_enabled: number; last_login_at: string | null } | undefined;

  const activeRows = db
    .prepare(
      `SELECT token_hash, session_id, ip, user_agent, device_label, last_active_at,
              created_at, expires_at, revoked, revoked_at, revoked_reason
       FROM refresh_tokens
       WHERE user_id = ? AND revoked = 0 AND expires_at > ?
       ORDER BY COALESCE(last_active_at, created_at) DESC, created_at DESC`,
    )
    .all(auth.user_id, nowIso) as RefreshSessionRow[];

  const revokedRows = db
    .prepare(
      `SELECT token_hash, session_id, ip, user_agent, device_label, last_active_at,
              created_at, expires_at, revoked, revoked_at, revoked_reason
       FROM refresh_tokens
       WHERE user_id = ? AND revoked = 1
       ORDER BY COALESCE(revoked_at, last_active_at, created_at) DESC
       LIMIT 20`,
    )
    .all(auth.user_id) as RefreshSessionRow[];

  const auditRows = db
    .prepare(
      `SELECT id, action, ip, user_agent, created_at
       FROM audit_logs
       WHERE actor_user_id = ? AND (action LIKE 'auth.%' OR action LIKE 'user.%')
       ORDER BY created_at DESC
       LIMIT 60`,
    )
    .all(auth.user_id) as {
    id: string;
    action: string;
    ip: string | null;
    user_agent: string | null;
    created_at: string;
  }[];

  const sessions = activeRows
    .map((r) => mapSessionRow(r, req.sessionId))
    .sort((a, b) => Number(b.is_current) - Number(a.is_current));

  const revokedSessions = revokedRows.map((r) => mapSessionRow(r, req.sessionId));

  const history: SecurityEvent[] = auditRows.map((ev) => ({
    id: ev.id,
    action: ev.action,
    label: getSecurityEventLabel(ev.action),
    category: classifySecurityAction(ev.action),
    ip_masked: maskIpAddress(ev.ip),
    device_label: parseUserAgent(ev.user_agent).device_label,
    created_at: ev.created_at,
  }));

  const summary = summarizeSecuritySessions({
    sessions,
    revokedSessions,
    history,
    totpEnabled: Boolean(userRow?.totp_enabled ?? 1),
    lastLoginAt: userRow?.last_login_at || null,
  });

  const response: SecuritySessionsResponse = {
    summary,
    sessions,
    revoked_sessions: revokedSessions,
    history,
  };

  res.json(response);
});

authRouter.delete('/me/security/sessions/:sessionId', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const sessionId = String(req.params.sessionId || '').trim();
  if (!sessionId || sessionId.length > 120) {
    sendProblem(res, 400, 'Sessão inválida', 'Identificador de sessão inválido.');
    return;
  }

  const target = db
    .prepare(
      `SELECT session_id, device_label, user_agent
       FROM refresh_tokens
       WHERE session_id = ? AND user_id = ? AND revoked = 0
       LIMIT 1`,
    )
    .get(sessionId, auth.user_id) as
    | { session_id: string; device_label: string | null; user_agent: string | null }
    | undefined;

  if (!target) {
    sendProblem(res, 404, 'Sessão não encontrada', 'A sessão informada não existe ou já foi encerrada.');
    return;
  }

  const nowIso = new Date().toISOString();
  const meta = extractRequestMeta(req);
  const isCurrent = Boolean(req.sessionId && req.sessionId === sessionId);

  db.prepare(
    `UPDATE refresh_tokens
     SET revoked = 1, revoked_at = ?, revoked_reason = 'user_revoked'
     WHERE session_id = ? AND user_id = ? AND revoked = 0`,
  ).run(nowIso, sessionId, auth.user_id);

  disconnectUserSessions(auth.user_id, { sessionId });

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'auth.session_revoked',
    entityType: 'user',
    entityId: auth.user_id,
    ip: meta.ip,
    userAgent: meta.userAgent,
    after: {
      device_label: target.device_label || parseUserAgent(target.user_agent).device_label,
      is_current: isCurrent,
    },
  });

  res.json({
    ok: true,
    revoked_session_id: sessionId,
    is_current: isCurrent,
  });
});

authRouter.post('/me/security/sessions/revoke-others', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  if (!req.sessionId) {
    sendProblem(
      res,
      400,
      'Sessão atual não identificada',
      'Faça login novamente antes de encerrar outras sessões.',
    );
    return;
  }

  const nowIso = new Date().toISOString();
  const meta = extractRequestMeta(req);
  const result = db
    .prepare(
      `UPDATE refresh_tokens
       SET revoked = 1, revoked_at = ?, revoked_reason = 'revoked_others'
       WHERE user_id = ? AND revoked = 0 AND session_id <> ?`,
    )
    .run(nowIso, auth.user_id, req.sessionId);

  const revokedCount = Number(result.changes || 0);
  disconnectUserSessions(auth.user_id, { exceptSessionId: req.sessionId });

  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'auth.sessions_revoked_others',
    entityType: 'user',
    entityId: auth.user_id,
    ip: meta.ip,
    userAgent: meta.userAgent,
    after: { revoked_count: revokedCount },
  });

  res.json({
    ok: true,
    revoked_count: revokedCount,
  });
});

authRouter.post('/me/security/2fa/rotate', requireAuth, async (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const pendingSecret = generateTotpSecret();
  db.prepare(`UPDATE users SET pending_totp_secret = ?, updated_at = ? WHERE id = ?`).run(
    encryptSecret(pendingSecret),
    new Date().toISOString(),
    auth.user_id,
  );

  const settings = getOfficeAuthSettings();
  const otpauthUri = buildOtpAuthUri(auth.email, pendingSecret, settings.office_name);
  const qrDataUrl = await generateTotpQrDataUrl(otpauthUri);

  const meta = extractRequestMeta(req);
  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'user.totp_rotated_pending',
    entityType: 'user',
    entityId: auth.user_id,
    ip: meta.ip,
    userAgent: meta.userAgent,
    after: { pending_totp: true },
  });

  res.json({
    manual_secret: pendingSecret,
    otpauth_uri: otpauthUri,
    qr_data_url: qrDataUrl,
  });
});

authRouter.post('/me/security/2fa/confirm', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const code = String(req.body?.code || '').trim();
  if (!/^\d{6}$/.test(code)) {
    sendProblem(res, 422, 'Código inválido', 'Informe o código de 6 dígitos do autenticador.');
    return;
  }

  const user = db
    .prepare(`SELECT totp_secret, pending_totp_secret FROM users WHERE id = ?`)
    .get(auth.user_id) as { totp_secret: string | null; pending_totp_secret: string | null } | undefined;

  const targetSecret = user?.pending_totp_secret || user?.totp_secret;
  if (!targetSecret) {
    sendProblem(res, 400, 'Segredo ausente', 'Gere uma chave TOTP antes de confirmar.');
    return;
  }

  const settings = getOfficeAuthSettings();
  const valid =
    verifyTotpCode(targetSecret, code) ||
    (settings.demo_mode && verifyDemoTotpCode(settings.demo_totp_code, code));

  if (!valid) {
    sendProblem(
      res,
      400,
      'Código TOTP inválido',
      'O código informado não corresponde à chave TOTP atual. Verifique o horário do dispositivo.',
    );
    return;
  }

  db.prepare(
    `UPDATE users SET totp_secret = ?, pending_totp_secret = NULL, totp_enabled = 1, updated_at = ? WHERE id = ?`,
  ).run(encryptSecret(targetSecret), new Date().toISOString(), auth.user_id);

  const meta = extractRequestMeta(req);
  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'user.totp_confirmed',
    entityType: 'user',
    entityId: auth.user_id,
    ip: meta.ip,
    userAgent: meta.userAgent,
    after: { totp_enabled: true },
  });

  res.json({ ok: true, totp_enabled: true });
});

authRouter.post('/me/security/2fa/toggle', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const enabled = Boolean(req.body?.enabled);
  db.prepare(`UPDATE users SET totp_enabled = ?, updated_at = ? WHERE id = ?`).run(
    enabled ? 1 : 0,
    new Date().toISOString(),
    auth.user_id,
  );

  const meta = extractRequestMeta(req);
  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: enabled ? 'user.totp_enabled' : 'user.totp_disabled',
    entityType: 'user',
    entityId: auth.user_id,
    ip: meta.ip,
    userAgent: meta.userAgent,
    after: { totp_enabled: enabled },
  });

  res.json({ totp_enabled: enabled });
});

authRouter.post('/me/security/ical-token/rotate', requireAuth, (req: AuthedRequest, res) => {
  const auth = req.auth!;
  const nextToken = newSecureToken(18);
  db.prepare(`UPDATE users SET ical_token = ?, updated_at = ? WHERE id = ?`).run(
    nextToken,
    new Date().toISOString(),
    auth.user_id,
  );

  const meta = extractRequestMeta(req);
  writeAuditLog({
    actorUserId: auth.user_id,
    actorName: auth.name,
    action: 'user.ical_token_rotated',
    entityType: 'user',
    entityId: auth.user_id,
    ip: meta.ip,
    userAgent: meta.userAgent,
    after: { rotated: true },
  });

  res.json({
    ical_token: nextToken,
    ical_feed_path: `/api/v1/public/calendar/${nextToken}.ics`,
  });
});
