import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { db, setNotificationListener, setTeamActivityListener } from './db';
import { storageProvider } from './storage';
import { broadcastNotification, broadcastTeamActivity } from './realtime';
import { dispatchWebPushNotification } from './webPush';
import type { NotificationItem } from '../src/types/crm';
import { authRouter } from './routes/auth';
import { clientsRouter } from './routes/clients';
import { requestsRouter } from './routes/requests';
import { officeRouter } from './routes/office';
import { nativeHubRouter } from './routes/nativeHub';
import { tenantsRouter } from './routes/tenants';

function isRateLimitDisabled(): boolean {
  return process.env.NODE_ENV === 'test' || process.env.DISABLE_RATE_LIMIT === '1';
}

function buildProblemRateLimitHandler(title: string, detail: string) {
  return (_req: express.Request, res: express.Response) => {
    res.status(429).type('application/problem+json').json({
      type: 'https://contacrm.local/problems/429',
      title,
      status: 429,
      detail,
    });
  };
}

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: isRateLimitDisabled,
  handler: buildProblemRateLimitHandler(
    'Muitas tentativas de autenticação',
    'Aguarde alguns minutos antes de tentar fazer login ou verificar o código 2FA novamente.',
  ),
});

const publicLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: isRateLimitDisabled,
  handler: buildProblemRateLimitHandler(
    'Limite de requisições públicas excedido',
    'Muitas tentativas consecutivas neste link público. Tente novamente em alguns minutos.',
  ),
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: isRateLimitDisabled,
  handler: buildProblemRateLimitHandler(
    'Limite de requisições excedido',
    'Você atingiu o limite temporário de chamadas à API. Aguarde instantes e tente novamente.',
  ),
});

export const apiRouter = express.Router();

apiRouter.get('/health', (_req, res) => {
  try {
    db.prepare('SELECT 1').get();
    res.json({
      status: 'ok',
      uptime_seconds: Math.floor(process.uptime()),
      storage_driver: storageProvider.driver,
      timestamp: new Date().toISOString(),
    });
  } catch {
    res.status(503).json({ status: 'degraded', timestamp: new Date().toISOString() });
  }
});

apiRouter.use(express.json({ limit: '5mb' }));
apiRouter.use(apiLimiter);
apiRouter.use(['/auth/login', '/auth/google', '/auth/2fa/verify'], authLimiter);
apiRouter.use(['/public/shares', '/public/forms'], publicLimiter);

// Wire DB notification creation and operational audit events to real-time WebSocket + Web Push
setNotificationListener((userId, notification) => {
  broadcastNotification(userId, notification);
  if (process.env.NODE_ENV !== 'test') {
    void dispatchWebPushNotification(userId, notification as unknown as NotificationItem).catch(
      () => undefined,
    );
  }
});
setTeamActivityListener((activity) => {
  broadcastTeamActivity(activity);
});

apiRouter.use('/', authRouter);
apiRouter.use('/', clientsRouter);
apiRouter.use('/', requestsRouter);
apiRouter.use('/', officeRouter);
apiRouter.use('/', nativeHubRouter);
apiRouter.use('/', tenantsRouter);

export function createApiRouter() {
  return apiRouter;
}
