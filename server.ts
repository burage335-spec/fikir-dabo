import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { createServer as createViteServer } from 'vite';
import { initDatabase } from './server/db.ts';
import { coreRouter } from './server/routes_core.ts';
import { opsRouter } from './server/routes_ops.ts';
import { adminRouter } from './server/routes_admin.ts';
import { ensureCloudSqlReady, pushErpSnapshotToCloudSql } from './src/db/cloudSync.ts';

async function startServer() {
  initDatabase();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10mb' }));

  const ALLOWED_PORTAL_ORIGINS = new Set([
    'https://fikir-bakeryerp.vercel.app',
    'https://fikitbakery.com',
    'https://www.fikitbakery.com',
    'http://fikitbakery.com',
    'http://www.fikitbakery.com',
    'https://fikirbakery.com',
    'https://www.fikirbakery.com',
    'http://fikirbakery.com',
    'http://www.fikirbakery.com',
  ]);

  const isAllowedOrigin = (origin?: string) => {
    if (!origin) return false;
    if (ALLOWED_PORTAL_ORIGINS.has(origin)) return true;
    try {
      const parsed = new URL(origin);
      return parsed.protocol === 'https:' && parsed.hostname.endsWith('.vercel.app');
    } catch {
      return false;
    }
  };

  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isAllowedOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', system: 'FIKIR Bakery & Pastry ERP' });
  });

  // Lazy Cloud SQL hydration & write persistence (no eager startup probes)
  app.use('/api', async (req, res, next) => {
    try {
      await ensureCloudSqlReady();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Database connection error';
      res.status(503).json({ error: message });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      const syncMirrors = /\/(users|branches|products|employees|pos|auth)/.test(req.path);
      const actor = req.authUser?.username || 'api';
      res.on('finish', () => {
        if (res.statusCode < 400) {
          pushErpSnapshotToCloudSql(actor, syncMirrors).catch(() => {});
        }
      });
    }

    next();
  });

  app.use('/api', coreRouter);
  app.use('/api', opsRouter);
  app.use('/api', adminRouter);

  const isProd = process.env.NODE_ENV === 'production';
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
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`FIKIR Bakery & Pastry ERP server running on port ${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
