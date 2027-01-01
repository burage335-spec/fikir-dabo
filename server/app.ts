import express, { type Express } from 'express';
import { initDatabase, IS_SERVERLESS } from './db.ts';
import { coreRouter } from './routes_core.ts';
import { opsRouter } from './routes_ops.ts';
import { adminRouter } from './routes_admin.ts';
import { creditRouter } from './routes_credit.ts';
import {
  ensureCloudSqlReady,
  getLastDbError,
  isCloudSqlConfigured,
  isCloudSqlReady,
  pushErpSnapshotToCloudSql,
} from '../src/db/cloudSync.ts';
import { getDbConnectionDiagnostics } from '../src/db/index.ts';

// All API authentication uses explicit Bearer tokens (no ambient cookies),
// so requests and logins are allowed from any origin, domain, or device.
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
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', async (req, res) => {
    const dbDiag = getDbConnectionDiagnostics();
    if (req.query.checkDb === '1' && isCloudSqlConfigured()) {
      try {
        await ensureCloudSqlReady();
        res.json({
          status: 'ok',
          system: 'FIKIR Bakery & Pastry ERP',
          runtime: IS_SERVERLESS ? 'serverless' : 'server',
          cloudSql: true,
          dbOk: true,
          db: dbDiag,
        });
        return;
      } catch (error) {
        const last = getLastDbError();
        res.status(503).json({
          status: 'error',
          system: 'FIKIR Bakery & Pastry ERP',
          runtime: IS_SERVERLESS ? 'serverless' : 'server',
          cloudSql: true,
          dbOk: false,
          db: dbDiag,
          errorCode: last?.code || 'DB_ERROR',
          error: error instanceof Error ? error.message : 'Database connection failed.',
        });
        return;
      }
    }

    res.json({
      status: 'ok',
      system: 'FIKIR Bakery & Pastry ERP',
      runtime: IS_SERVERLESS ? 'serverless' : 'server',
      cloudSql: isCloudSqlConfigured(),
      cloudReady: isCloudSqlReady(),
      db: dbDiag,
      ...(getLastDbError() ? { lastDbErrorCode: getLastDbError()!.code } : {}),
    });
  });

  // Lazy Cloud SQL/Postgres hydration & write persistence
  app.use('/api', async (req, res, next) => {
    const isWrite = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS';
    const forceVersionCheck = isWrite || /\/(auth|users|credentials|client-portal)/.test(req.path);
    try {
      await ensureCloudSqlReady(forceVersionCheck);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Database connection error';
      res.status(503).json({ error: message });
      return;
    }

    if (isWrite) {
      const syncMirrors = /\/(users|branches|products|inventory|employees|pos|auth|customers|credit-orders|client-portal)/.test(req.path);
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
          const actor = req.authUser?.username || req.clientProfile?.portal_username || 'api';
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
        const actor = req.authUser?.username || req.clientProfile?.portal_username || 'api';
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
  app.use('/api', creditRouter);

  return app;
}
