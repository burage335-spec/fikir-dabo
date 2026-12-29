import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { createServer as createViteServer } from 'vite';
import { createApiApp } from './server/app.ts';

async function startServer() {
  const app = createApiApp();

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    // In middleware mode with HMR/WS disabled, Vite 8 still injects /@vite/client
    // which opens a WebSocket and rejects with "WebSocket closed without opened.".
    // Also, plugins like vite-plugin-pwa call import.meta.hot.send(), which throws
    // SendBeforeConnectError if transport.connect() never runs. Neutralize the
    // underlying wsTransport calls so transport connects cleanly as a no-op.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) return next();
        const patched = result.code
          .replaceAll(
            'await wsTransport.connect(handlers);',
            'return;'
          )
          .replaceAll(
            'await wsTransport.disconnect();',
            'return;'
          )
          .replaceAll(
            'wsTransport.send(data);',
            'return;'
          )
          .replace(
            'const socket = new WebSocket(socketUrl, "vite-ping");',
            'return false;'
          );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).send(patched);
      } catch (err) {
        next(err);
      }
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
