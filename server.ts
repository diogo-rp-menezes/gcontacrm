import 'dotenv/config';
import http from 'node:http';
import express from 'express';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { apiRouter } from './server/api';
import { attachRealtimeServer } from './server/realtime';
import { startBackgroundScheduler } from './server/scheduler';
import { seedIfEmpty } from './server/seed';

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  // Ensure schema and default demo accounts exist on fresh/cold non-production starts
  if (!isProd || process.env.ALLOW_PROD_SEED === 'true') {
    seedIfEmpty();
  }

  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: isProd
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'"],
              imgSrc: ["'self'", 'data:', 'blob:'],
              connectSrc: ["'self'", 'ws:', 'wss:'],
              fontSrc: ["'self'", 'data:'],
              objectSrc: ["'none'"],
              frameAncestors: ["'none'"],
            },
          }
        : false,
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(express.json({ limit: '5mb' }));

  // Mount ContaCRM Native REST API v1
  app.use('/api/v1', apiRouter);

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  const httpServer = http.createServer(app);
  attachRealtimeServer(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ContaCRM native server listening on http://localhost:${PORT} (REST + WS /ws)`);
    if (process.env.NODE_ENV !== 'test') {
      startBackgroundScheduler();
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start ContaCRM server:', err);
  process.exit(1);
});
