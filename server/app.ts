import express, { type Express } from 'express';
import { initDatabase, IS_SERVERLESS } from './db.ts';
import { coreRouter } from './routes_core.ts';
import { opsRouter } from './routes_ops.ts';
import { adminRouter } from './routes_admin.ts';
import {
  ensureCloudSqlReady,
  isCloudSqlConfigured,
  pushErpSnapshotToCloudSql,
} from '../src/db/cloudSync.ts';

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

function isAllowedOrigin(origin?: string): boolean {
  if (!origin) return false;
  if (ALLOWED_PORTAL_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'https:' && parsed.hostname.endsWith('.vercel.app');
  } catch {
    return false;
  }
}

let initialized = false;
function ensureLocalDbInitialized() {
  if (!initialized) {
    initDatabase();
    initialized = true;
  }
}

export function createApiApp(): Express {
  ensureLocalDbInitialized();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10mb' }));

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
    res.json({
      status: 'ok',
      system: 'FIKIR Bakery & Pastry ERP',
      runtime: IS_SERVERLESS ? 'serverless' : 'server',
      cloudSql: isCloudSqlConfigured(),
    });
  });

  // Lazy Cloud SQL/Postgres hydration & write persistence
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
      if (IS_SERVERLESS && isCloudSqlConfigured()) {
        const origJson = res.json.bind(res);
        const origSend = res.send.bind(res);
        let synced = false;

        const restore = () => {
          res.json = origJson;
          res.send = origSend;
        };

        const flushSync = async () => {
          if (synced || res.statusCode >= 400) return;
          synced = true;
          const actor = req.authUser?.username || 'api';
          try {
            await pushErpSnapshotToCloudSql(actor, syncMirrors);
          } catch {
            // Keep HTTP response intact even if background mirror sync hits a transient error
          }
        };

        res.json = ((body?: any) => {
          restore();
          flushSync().finally(() => origJson(body));
          return res;
        }) as typeof res.json;

        res.send = ((body?: any) => {
          restore();
          if (res.headersSent) return origSend(body);
          flushSync().finally(() => origSend(body));
          return res;
        }) as typeof res.send;
      } else {
        const actor = req.authUser?.username || 'api';
        res.on('finish', () => {
          if (res.statusCode < 400) {
            pushErpSnapshotToCloudSql(actor, syncMirrors).catch(() => {});
          }
        });
      }
    }

    next();
  });

  app.use('/api', coreRouter);
  app.use('/api', opsRouter);
  app.use('/api', adminRouter);

  return app;
}
