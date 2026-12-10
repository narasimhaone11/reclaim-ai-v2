import type { NextFunction, Request, Response } from 'express';
import { USER_ROLES, type UserRole } from '../../shared/constants/domain.ts';
import {
  extractBearerToken,
  type TokenVerifier,
} from '../auth/firebaseTokenVerifier.ts';
import { AppHttpError } from '../middleware/errorHandler.ts';
import type { RequestWithContext } from '../middleware/requestContext.ts';
import type { AuthenticatedActor } from '../services/contracts.ts';

export interface RequestWithAuth extends RequestWithContext {
  actor?: AuthenticatedActor;
  rawIdToken?: string;
}

export interface AuthMiddlewareDeps {
  verifyToken: TokenVerifier;
  hasAdminGrant: (uid: string, idToken: string) => Promise<boolean>;
  bootstrappedAdminEmail: string;
}

export function createRequireAuthMiddleware(deps: AuthMiddlewareDeps) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const authReq = req as RequestWithAuth;
    const token = extractBearerToken(req.headers.authorization);

    if (!token) {
      next(
        new AppHttpError(
          401,
          'UNAUTHENTICATED',
          'Missing or malformed Authorization Bearer Firebase ID token.',
        ),
      );
      return;
    }

    const verified = await deps.verifyToken(token).catch(() => null);
    if (!verified) {
      next(new AppHttpError(401, 'INVALID_TOKEN', 'Your sign-in session is invalid or expired.'));
      return;
    }

    try {
      if (!verified.emailVerified) {
        next(
          new AppHttpError(
            403,
            'EMAIL_NOT_VERIFIED',
            'A verified email address is required to access protected resources.',
          ),
        );
        return;
      }

      const isBootstrappedAdmin =
        Boolean(verified.email) &&
        verified.email === deps.bootstrappedAdminEmail;

      let grantedAdmin = false;
      if (!isBootstrappedAdmin) {
        grantedAdmin = await deps.hasAdminGrant(verified.uid, token);
      }

      const role: UserRole =
        isBootstrappedAdmin || grantedAdmin ? USER_ROLES.ADMIN : USER_ROLES.MEMBER;

      authReq.actor = {
        uid: verified.uid,
        email: verified.email,
        emailVerified: verified.emailVerified,
        role,
      };
      authReq.rawIdToken = token;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireAdminMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const authReq = req as RequestWithAuth;
  if (!authReq.actor) {
    next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
    return;
  }
  if (authReq.actor.role !== USER_ROLES.ADMIN) {
    next(
      new AppHttpError(
        403,
        'ADMIN_REQUIRED',
        'Administrator privileges are required for this operation.',
      ),
    );
    return;
  }
  next();
}

export function isAuthorizedForRecord(
  actor: AuthenticatedActor,
  permittedUids: (string | undefined)[],
): boolean {
  if (actor.role === USER_ROLES.ADMIN) {
    return true;
  }
  return permittedUids.some((uid) => Boolean(uid) && uid === actor.uid);
}
