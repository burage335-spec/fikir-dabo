import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiApp } from '../server/app.ts';

let cachedApp: ReturnType<typeof createApiApp> | null = null;

function getApp() {
  if (!cachedApp) {
    cachedApp = createApiApp();
  }
  return cachedApp;
}

const REWRITE_PATH_PARAM = '__fikir_api_path';

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const rawUrl = req.url || '/api';

  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    if (parsed.searchParams.has(REWRITE_PATH_PARAM)) {
      const forwardedPath = (parsed.searchParams.get(REWRITE_PATH_PARAM) || '').replace(/^\/+/, '');
      parsed.searchParams.delete(REWRITE_PATH_PARAM);

      if (
        forwardedPath.includes('\0') ||
        forwardedPath.includes('\\') ||
        /[\r\n]/.test(forwardedPath) ||
        /^https?:\/\//i.test(forwardedPath) ||
        forwardedPath.split('/').some((seg) => seg === '..')
      ) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: 'Invalid API path.' }));
        return;
      }

      const remainingQuery = parsed.searchParams.toString();
      req.url = `/api/${forwardedPath}${remainingQuery ? `?${remainingQuery}` : ''}`;
    } else if (!parsed.pathname.startsWith('/api')) {
      req.url = `/api${parsed.pathname.startsWith('/') ? parsed.pathname : `/${parsed.pathname}`}${parsed.search}`;
    }
  } catch {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Malformed request URL.' }));
    return;
  }

  const app = getApp();
  return app(req as any, res as any);
}
