import { createFirestoreServiceAccountTokenProvider, createFirestoreServiceTokenProvider } from '../auth/firestoreServiceToken.ts';
import { Router } from 'express';
import type { Request, Response } from 'express';
import type { ApiErrorBody } from '../../shared/types/api.ts';
import {
  createFirebaseTokenVerifier,
  type TokenVerifier,
} from '../auth/firebaseTokenVerifier.ts';
import { loadServerConfig } from '../config/env.ts';
import {
  createRequireAuthMiddleware,
  type AuthMiddlewareDeps,
} from '../middleware/auth.ts';
import { AppHttpError } from '../middleware/errorHandler.ts';
import type { RequestWithContext } from '../middleware/requestContext.ts';
import { FirestorePersistenceService } from '../repositories/firestorePersistence.ts';
import { FirestoreRestClient } from '../repositories/firestoreRestClient.ts';
import {
  LiveGeminiInvestigationService,
  type GeminiInvestigationService,
} from '../services/geminiService.ts';
import { AutonomousInvestigationPipeline } from '../services/investigationPipeline.ts';
import { createAiRouter } from './ai.routes.ts';
import { createAuthRouter } from './auth.routes.ts';
import { createHealthRouter } from './health.routes.ts';
import { createMediaRouter } from './media.routes.ts';
import { createReportsRouter } from './reports.routes.ts';
import { createWorkspaceRouter } from './workspace.routes.ts';

export interface ApiRouterDependencies {
  verifyToken?: TokenVerifier;
  persistence?: FirestorePersistenceService;
  geminiService?: GeminiInvestigationService;
  pipeline?: AutonomousInvestigationPipeline;
  bootstrappedAdminEmail?: string;
}

export function createApiRouter(deps: ApiRouterDependencies = {}): Router {
  const apiRouter = Router();
  const config = loadServerConfig();

  apiRouter.use(createHealthRouter());

  let persistence = deps.persistence;
  if (!persistence && config.firebaseProjectId && config.firestoreDatabaseId) {
    const mode = process.env.FIRESTORE_TRUSTED_WRITES;
    const serviceToken = mode === 'metadata'
      ? createFirestoreServiceTokenProvider()
      : mode === 'service-account'
        ? createFirestoreServiceAccountTokenProvider(
            process.env.FIRESTORE_SERVICE_ACCOUNT_EMAIL,
            process.env.FIRESTORE_SERVICE_ACCOUNT_PRIVATE_KEY,
          )
        : undefined;
    const restClient = new FirestoreRestClient(
      config.firebaseProjectId,
      config.firestoreDatabaseId,
      undefined,
      serviceToken,
    );
    persistence = new FirestorePersistenceService(restClient);
  }

  let verifyToken = deps.verifyToken;
  if (!verifyToken && config.firebaseProjectId) {
    verifyToken = createFirebaseTokenVerifier(config.firebaseProjectId);
  }

  if (persistence && verifyToken) {
    const authDeps: AuthMiddlewareDeps = {
      verifyToken,
      hasAdminGrant: (uid, idToken) => persistence.hasAdminGrant(uid, idToken),
      bootstrappedAdminEmail:
        deps.bootstrappedAdminEmail ?? config.bootstrappedAdminEmail,
    };
    const requireAuth = createRequireAuthMiddleware(authDeps);
    const geminiService =
      deps.geminiService ?? new LiveGeminiInvestigationService();
    const pipeline =
      deps.pipeline ??
      new AutonomousInvestigationPipeline(persistence, geminiService);

    apiRouter.use(createAuthRouter(persistence, requireAuth));
    apiRouter.use(createMediaRouter(persistence, requireAuth));
    apiRouter.use(createAiRouter(persistence, geminiService, requireAuth));
    apiRouter.use(createReportsRouter(persistence, pipeline, requireAuth));
    apiRouter.use(createWorkspaceRouter(persistence, geminiService, pipeline, requireAuth));
  } else {
    apiRouter.use((_req, _res, next) => {
      next(
        new AppHttpError(
          503,
          'FIREBASE_NOT_CONFIGURED',
          'Firebase Authentication and Firestore configuration are not available.',
        ),
      );
    });
  }

  apiRouter.use(apiNotFound);
  return apiRouter;
}

export function apiNotFound(req: Request, res: Response): void {
  const body: ApiErrorBody = {
    ok: false,
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: 'This API endpoint or method is not registered.',
    },
    requestId: (req as RequestWithContext).requestId ?? 'unknown',
  };
  res.status(404).json(body);
}
