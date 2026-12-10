import express from 'express';
import { requestContextMiddleware } from './middleware/requestContext.ts';
import { apiNotFound, createApiRouter, type ApiRouterDependencies } from './routes/index.ts';

export function createApiApp(dependencies: ApiRouterDependencies = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(requestContextMiddleware);
  app.use('/api', express.json({ limit: '2mb' }));
  app.use('/api/v1', createApiRouter(dependencies));
  app.use('/api', apiNotFound);
  return app;
}
