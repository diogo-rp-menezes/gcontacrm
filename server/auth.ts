import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { parseUserAgent } from '../src/lib/securitySessions';
import { DATA_DIR, db, getAuthContextByUserId, type AuthContext } from './db';
import { consumeDownloadTicket, type DownloadResourceType } from './downloadTickets';
import type { UserRole } from '../src/types/crm';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

export function resolveJwtSecret(env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = String(env.JWT_SECRET || '').trim();
  const isProd = env.NODE_ENV === 'production';

  if (fromEnv) {
    if (isProd && fromEnv.length < 32) {
      throw new Error(
        'JWT_SECRET inválido em produção: defina uma chave aleatória com pelo menos 32 caracteres.',
      );
    }
    return fromEnv;
  }

  if (isProd) {
    throw new Error(
      'JWT_SECRET obrigatório em produção (NODE_ENV=production). Configure a variável de ambiente JWT_SECRET com pelo menos 32 caracteres.',
    );
  }

  // In development/test, load or persist a random secret in data/.jwt_secret
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const secretPath = path.join(DATA_DIR, '.jwt_secret');
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
  } catch {
    // regenerate below
  }

  const generated = crypto.randomBytes(48).toString('base64url');
  try {
    fs.writeFileSync(secretPath, generated, { encoding: 'utf8', mode: 0o600 });
  } catch {
    // fallback in-memory if filesystem is read-only
  }
  return generated;
}

const JWT_SECRET = resolveJwtSecret();

export function isSessionActive(
  sessionId: string,
  userId: string,
): { active: boolean; lastActiveAt: string | null } {
  const sessionRow = db
    .prepare(
      `SELECT session_id, last_active_at, expires_at, revoked
       FROM refresh_tokens
       WHERE session_id = ? AND user_id = ?
       LIMIT 1`,
    )
    .get(sessionId, userId) as
    | { session_id: string; last_active_at: string | null; expires_at: string; revoked: number }
    | undefined;

  if (!sessionRow || sessionRow.revoked || Date.parse(sessionRow.expires_at) < Date.now()) {
    return { active: false, lastActiveAt: null };
  }
  return { active: true, lastActiveAt: sessionRow.last_active_at };
}

interface JwtPayload {
  sub: string;
  typ: 'access' | 'pre_2fa';
  sid?: string;
  iat: number;
  exp: number;
}

export interface RequestSessionMeta {
  ip?: string;
  userAgent?: string;
}

export function extractRequestMeta(req: Request): RequestSessionMeta {
  const forwarded = req.headers['x-forwarded-for'];
  const rawForwarded = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const ip = String(rawForwarded || req.ip || req.socket?.remoteAddress || '127.0.0.1')
    .split(',')[0]
    .trim()
    .slice(0, 80);
  const userAgent = String(req.headers['user-agent'] || '').trim().slice(0, 300);
  return { ip, userAgent };
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
}

export function signJwt(
  userId: string,
  typ: 'access' | 'pre_2fa',
  ttlSeconds: number,
  sessionId?: string,
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payloadObj: JwtPayload = {
    sub: userId,
    typ,
    iat: now,
    exp: now + ttlSeconds,
    ...(sessionId ? { sid: sessionId } : {}),
  };
  const payload = base64UrlEncode(JSON.stringify(payloadObj));
  const signature = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest();
  return `${header}.${payload}.${base64UrlEncode(signature)}`;
}

export function verifyJwt(token: string, expectedType: 'access' | 'pre_2fa'): JwtPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    const expectedSig = base64UrlEncode(
      crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${payload}`).digest(),
    );
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    const decoded = JSON.parse(base64UrlDecode(payload)) as JwtPayload;
    if (decoded.typ !== expectedType) return null;
    if (decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function issueSessionTokens(
  userId: string,
  meta?: RequestSessionMeta,
): {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  session_id: string;
} {
  const sessionId = crypto.randomUUID();
  const accessToken = signJwt(userId, 'access', ACCESS_TOKEN_TTL_SECONDS, sessionId);
  const refreshToken = crypto.randomBytes(32).toString('base64url');
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString();
  const ip = (meta?.ip || '127.0.0.1').slice(0, 80);
  const userAgent = (meta?.userAgent || '').slice(0, 300);
  const parsedUa = parseUserAgent(userAgent);

  db.prepare(
    `INSERT INTO refresh_tokens (
       token_hash, user_id, session_id, ip, user_agent, device_label,
       last_active_at, expires_at, revoked, revoked_at, revoked_reason, created_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?)`,
  ).run(
    hashRefreshToken(refreshToken),
    userId,
    sessionId,
    ip,
    userAgent,
    parsedUa.device_label,
    nowIso,
    expiresAt,
    nowIso,
  );

  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    session_id: sessionId,
  };
}

export function rotateSessionTokens(
  currentTokenHash: string,
  existingSessionId: string | null | undefined,
  userId: string,
  meta?: RequestSessionMeta,
): {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  session_id: string;
} {
  const sessionId = existingSessionId || crypto.randomUUID();
  const accessToken = signJwt(userId, 'access', ACCESS_TOKEN_TTL_SECONDS, sessionId);
  const refreshToken = crypto.randomBytes(32).toString('base64url');
  const nextHash = hashRefreshToken(refreshToken);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString();
  const ip = (meta?.ip || '127.0.0.1').slice(0, 80);
  const userAgent = (meta?.userAgent || '').slice(0, 300);
  const parsedUa = parseUserAgent(userAgent);

  db.prepare(
    `UPDATE refresh_tokens
     SET token_hash = ?,
         session_id = ?,
         ip = CASE WHEN ? <> '' THEN ? ELSE ip END,
         user_agent = CASE WHEN ? <> '' THEN ? ELSE user_agent END,
         device_label = CASE WHEN ? <> '' THEN ? ELSE device_label END,
         last_active_at = ?,
         expires_at = ?
     WHERE token_hash = ? AND user_id = ? AND revoked = 0`,
  ).run(
    nextHash,
    sessionId,
    ip,
    ip,
    userAgent,
    userAgent,
    userAgent,
    parsedUa.device_label,
    nowIso,
    expiresAt,
    currentTokenHash,
    userId,
  );

  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    session_id: sessionId,
  };
}

export function sendProblem(
  res: Response,
  status: number,
  title: string,
  detail: string,
  errors?: { field: string; message: string }[],
): void {
  res.status(status).type('application/problem+json').json({
    type: `https://contacrm.local/problems/${status}`,
    title,
    status,
    detail,
    ...(errors ? { errors } : {}),
  });
}

export interface AuthedRequest extends Request {
  auth?: AuthContext;
  sessionId?: string;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const queryToken = typeof req.query?.token === 'string' ? req.query.token.trim() : '';
  const rawToken = match?.[1]?.trim() || queryToken;

  if (!rawToken) {
    sendProblem(res, 401, 'Não autenticado', 'Token Bearer ausente ou inválido.');
    return;
  }

  const payload = verifyJwt(rawToken, 'access');
  if (!payload) {
    sendProblem(res, 401, 'Sessão expirada', 'Faça login novamente ou renove seu token.');
    return;
  }

  if (payload.sid) {
    const sessionCheck = isSessionActive(payload.sid, payload.sub);

    if (!sessionCheck.active) {
      sendProblem(
        res,
        401,
        'Sessão revogada',
        'Esta sessão foi encerrada. Faça login novamente para continuar.',
      );
      return;
    }

    req.sessionId = payload.sid;
    const lastMs = sessionCheck.lastActiveAt ? Date.parse(sessionCheck.lastActiveAt) : 0;
    if (Number.isNaN(lastMs) || Date.now() - lastMs > 60_000) {
      db.prepare(`UPDATE refresh_tokens SET last_active_at = ? WHERE session_id = ?`).run(
        new Date().toISOString(),
        payload.sid,
      );
    }
  }

  const ctx = getAuthContextByUserId(payload.sub);
  if (!ctx) {
    sendProblem(res, 401, 'Usuário inativo', 'Conta não encontrada ou desativada.');
    return;
  }

  req.auth = ctx;
  next();
}

export function requireRoles(...allowed: (UserRole | 'manager')[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const auth = req.auth;
    if (!auth) {
      sendProblem(res, 401, 'Não autenticado', 'Autenticação obrigatória.');
      return;
    }

    const ok =
      allowed.includes(auth.role) || (auth.is_manager && allowed.includes('manager'));

    if (!ok) {
      sendProblem(
        res,
        403,
        'Acesso negado',
        'Seu perfil não possui permissão para executar esta operação.',
      );
      return;
    }

    next();
  };
}

export function requireAuthOrDownloadTicket(
  resourceType: DownloadResourceType,
  getResourceId: (req: Request) => string,
) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const rawTicket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
    if (rawTicket) {
      const consumed = consumeDownloadTicket(rawTicket, resourceType, getResourceId(req));
      if (!consumed) {
        sendProblem(
          res,
          401,
          'Ticket de download inválido',
          'O link temporário de download expirou, já foi utilizado ou não corresponde ao recurso.',
        );
        return;
      }
      const ctx = getAuthContextByUserId(consumed.userId);
      if (!ctx) {
        sendProblem(res, 401, 'Usuário inativo', 'Conta não encontrada ou desativada.');
        return;
      }
      req.auth = ctx;
      next();
      return;
    }

    requireAuth(req, res, next);
  };
}
