import { Router } from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import type { ApiSuccessBody } from '../../shared/types/api.ts';
import type { UserProfile } from '../../shared/types/domain.ts';
import {
  requireAdminMiddleware,
  type RequestWithAuth,
} from '../middleware/auth.ts';
import { AppHttpError } from '../middleware/errorHandler.ts';
import { validateBody } from '../middleware/validate.ts';
import type { FirestorePersistenceService } from '../repositories/firestorePersistence.ts';
import { FirestoreRestError } from '../repositories/firestoreRestClient.ts';
import type { AuthenticatedActor } from '../services/contracts.ts';

const grantAdminSchema = z.object({
  targetUid: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{1,128}$/, 'Invalid target user UID'),
});

export interface AuthSessionData {
  actor: AuthenticatedActor;
  profile: UserProfile;
}

export function createAuthRouter(
  persistence: FirestorePersistenceService,
  requireAuth: RequestHandler = (_req, _res, next) => next(),
): Router {
  const router = Router();

  router.get(
    '/auth/me',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      try {
        const rawDisplayName = req.headers['x-user-display-name'];
        const displayName =
          typeof rawDisplayName === 'string'
            ? rawDisplayName
                .replace(/[\u0000-\u001F\u007F]/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 80) || undefined
            : undefined;

        const profile = await persistence.ensureUserProfile(
          authReq.actor,
          displayName,
          authReq.rawIdToken,
        );

        const body: ApiSuccessBody<AuthSessionData> = {
          ok: true,
          data: {
            actor: authReq.actor,
            profile,
          },
          requestId: authReq.requestId ?? 'unknown',
        };
        res.status(200).json(body);
      } catch (err) {
        if (err instanceof FirestoreRestError) {
          next(new AppHttpError(err.statusCode, err.firestoreStatus, err.message));
          return;
        }
        next(err);
      }
    },
  );

  router.post(
    '/admin/grants',
    requireAuth,
    requireAdminMiddleware,
    validateBody(grantAdminSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      try {
        const { targetUid } = req.body as z.infer<typeof grantAdminSchema>;
        await persistence.grantAdminRole(
          targetUid,
          authReq.actor.uid,
          authReq.rawIdToken,
        );
        const body: ApiSuccessBody<{ targetUid: string; grantedByUid: string }> = {
          ok: true,
          data: {
            targetUid,
            grantedByUid: authReq.actor.uid,
          },
          requestId: authReq.requestId ?? 'unknown',
        };
        res.status(201).json(body);
      } catch (err) {
        if (err instanceof FirestoreRestError) {
          next(new AppHttpError(err.statusCode, err.firestoreStatus, err.message));
          return;
        }
        next(err);
      }
    },
  );

  return router;
}
