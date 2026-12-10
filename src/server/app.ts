import express, { type Express } from 'express';
import { createApiApp } from './apiApp.ts';
import fs from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { loadServerConfig } from './config/env.ts';
import { errorHandlerMiddleware } from './middleware/errorHandler.ts';
import type { ApiRouterDependencies } from './routes/index.ts';

export async function createApp(
  config = loadServerConfig(),
  dependencies: ApiRouterDependencies = {},
  httpServer?: Server,
): Promise<Express> {
  const app = createApiApp(dependencies);

  if (!config.isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(httpServer ? { ws: { server: httpServer } } : {}),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    httpServer?.once('close', () => {
      void vite.close().catch(() => console.warn('Could not close the Vite development server.'));
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(503).json({
          ok: false,
          error: {
            code: 'BUILD_MISSING',
            message: 'Production bundle not built. Run bun run build first.',
          },
        });
      }
    });
  }

  app.use(errorHandlerMiddleware);

  return app;
}
