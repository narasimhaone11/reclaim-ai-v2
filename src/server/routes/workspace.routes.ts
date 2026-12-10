import { Router } from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import type { ApiSuccessBody } from '../../shared/types/api.ts';
import type {
  AgentActivityLog,
  HandoverRecord,
  Investigation,
  MatchCandidate,
  NotificationItem,
  Report,
  VerificationChallenge,
} from '../../shared/types/domain.ts';
import {
  approveHandoverSchema,
  confirmRecoverySchema,
  escalateClaimSchema,
  rejectClaimSchema,
  requestEvidenceSchema,
  revokeRecoverySchema,
  submitVerificationAnswersSchema,
  verifyRecoveryCodeSchema,
} from '../../validation/workspace.schema.ts';
import { NotificationAgent } from '../agents/notificationAgent.ts';
import { RecoveryAgent } from '../agents/recoveryAgent.ts';
import { VerificationAgent } from '../agents/verificationAgent.ts';
import {
  isAuthorizedForRecord,
  requireAdminMiddleware,
  type RequestWithAuth,
} from '../middleware/auth.ts';
import { AppHttpError } from '../middleware/errorHandler.ts';
import { defaultRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import type { FirestorePersistenceService } from '../repositories/firestorePersistence.ts';
import { FirestoreRestError } from '../repositories/firestoreRestClient.ts';
import type { GeminiInvestigationService } from '../services/geminiService.ts';
import type { AutonomousInvestigationPipeline } from '../services/investigationPipeline.ts';

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{4,128}$/;

export function createWorkspaceRouter(
  persistence: FirestorePersistenceService,
  gemini?: GeminiInvestigationService,
  pipeline?: AutonomousInvestigationPipeline,
  requireAuth: RequestHandler = (_req, _res, next) => next(),
): Router {
  const router = Router();
  const notificationAgent = new NotificationAgent(persistence);
  const verificationAgent = new VerificationAgent(
    persistence,
    gemini,
    notificationAgent,
  );
  const recoveryAgent = new RecoveryAgent(persistence, notificationAgent);

  router.get('/matches', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    const authReq = req as RequestWithAuth;
    if (!authReq.actor || !authReq.rawIdToken) {
      next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
      return;
    }
    try {
      const matches = await persistence.listMatchesForActor(
        authReq.actor,
        authReq.rawIdToken,
      );
      const body: ApiSuccessBody<{ matches: MatchCandidate[] }> = {
        ok: true,
        data: { matches },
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
  });

  router.post(
    '/matches/:matchId/claims',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const matchId = String(req.params.matchId ?? '');
      if (!VALID_ID_REGEX.test(matchId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid match identifier.'));
        return;
      }

      try {
        const result = await verificationAgent.startVerification(
          matchId,
          authReq.actor,
          authReq.rawIdToken,
        );
        const body: ApiSuccessBody<{ claim: VerificationChallenge }> = {
          ok: true,
          data: { claim: result.claim },
          requestId: authReq.requestId ?? 'unknown',
        };
        res.status(result.created ? 201 : 200).json(body);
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
    '/claims/:claimId/submit',
    requireAuth,
    validateBody(submitVerificationAnswersSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const claimId = String(req.params.claimId ?? '');
      if (!VALID_ID_REGEX.test(claimId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid claim identifier.'));
        return;
      }

      try {
        const input = req.body as z.infer<typeof submitVerificationAnswersSchema>;
        const result = await verificationAgent.submitAnswers(
          claimId,
          input.answers,
          authReq.actor,
          authReq.rawIdToken,
          input.mediaIds,
        );

        const body: ApiSuccessBody<{
          claim: VerificationChallenge;
          recovery: HandoverRecord | null;
        }> = {
          ok: true,
          data: result,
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
    '/claims/:claimId/approve',
    requireAuth,
    validateBody(approveHandoverSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const claimId = String(req.params.claimId ?? '');
      if (!VALID_ID_REGEX.test(claimId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid claim identifier.'));
        return;
      }

      try {
        const input = req.body as z.infer<typeof approveHandoverSchema>;
        const result = await recoveryAgent.approveHandover(
          claimId,
          input,
          authReq.actor,
          authReq.rawIdToken,
        );

        // SECURITY: Never return the owner's 6-digit recovery code to the finder/approver here.
        const body: ApiSuccessBody<{
          claim: VerificationChallenge | null;
          recovery: HandoverRecord;
        }> = {
          ok: true,
          data: result,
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
    '/claims/:claimId/request-evidence',
    requireAuth,
    validateBody(requestEvidenceSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const claimId = String(req.params.claimId ?? '');
      if (!VALID_ID_REGEX.test(claimId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid claim identifier.'));
        return;
      }

      try {
        const input = req.body as z.infer<typeof requestEvidenceSchema>;
        const claim = await recoveryAgent.requestAdditionalEvidence(
          claimId,
          input,
          authReq.actor,
          authReq.rawIdToken,
        );
        const body: ApiSuccessBody<{ claim: VerificationChallenge }> = {
          ok: true,
          data: { claim },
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
    '/claims/:claimId/reject',
    requireAuth,
    validateBody(rejectClaimSchema.optional().default({})),
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const claimId = String(req.params.claimId ?? '');
      if (!VALID_ID_REGEX.test(claimId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid claim identifier.'));
        return;
      }

      try {
        const input = (req.body ?? {}) as z.infer<typeof rejectClaimSchema>;
        const updatedClaim = await recoveryAgent.rejectClaim(
          claimId,
          authReq.actor,
          authReq.rawIdToken,
          input.reason,
        );

        const body: ApiSuccessBody<{ claim: VerificationChallenge }> = {
          ok: true,
          data: { claim: updatedClaim },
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
    '/claims/:claimId/escalate',
    requireAuth,
    validateBody(escalateClaimSchema.optional().default({})),
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const claimId = String(req.params.claimId ?? '');
      if (!VALID_ID_REGEX.test(claimId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid claim identifier.'));
        return;
      }

      try {
        const input = (req.body ?? {}) as z.infer<typeof escalateClaimSchema>;
        const updatedClaim = await recoveryAgent.escalateClaim(
          claimId,
          authReq.actor,
          authReq.rawIdToken,
          input.reason,
        );

        const body: ApiSuccessBody<{ claim: VerificationChallenge }> = {
          ok: true,
          data: { claim: updatedClaim },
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
    '/recoveries/:recoveryId/verify-code',
    requireAuth,
    validateBody(verifyRecoveryCodeSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const recoveryId = String(req.params.recoveryId ?? '');
      if (!VALID_ID_REGEX.test(recoveryId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid recovery identifier.'));
        return;
      }

      try {
        const input = req.body as z.infer<typeof verifyRecoveryCodeSchema>;
        const updatedRecovery = await recoveryAgent.verifyHandoverCode(
          recoveryId,
          input,
          authReq.actor,
          authReq.rawIdToken,
        );

        const body: ApiSuccessBody<{ recovery: HandoverRecord }> = {
          ok: true,
          data: { recovery: updatedRecovery },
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
    '/recoveries/:recoveryId/confirm',
    requireAuth,
    validateBody(confirmRecoverySchema),
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const recoveryId = String(req.params.recoveryId ?? '');
      if (!VALID_ID_REGEX.test(recoveryId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid recovery identifier.'));
        return;
      }

      try {
        const input = req.body as z.infer<typeof confirmRecoverySchema>;
        const updatedRecovery = await recoveryAgent.confirmHandover(
          recoveryId,
          input,
          authReq.actor,
          authReq.rawIdToken,
        );

        const body: ApiSuccessBody<{ recovery: HandoverRecord }> = {
          ok: true,
          data: { recovery: updatedRecovery },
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
    '/recoveries/:recoveryId/regenerate-code',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const recoveryId = String(req.params.recoveryId ?? '');
      if (!VALID_ID_REGEX.test(recoveryId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid recovery identifier.'));
        return;
      }

      try {
        const updatedRecovery = await recoveryAgent.regenerateRecoveryCode(
          recoveryId,
          authReq.actor,
          authReq.rawIdToken,
        );

        const body: ApiSuccessBody<{ recovery: HandoverRecord }> = {
          ok: true,
          data: { recovery: updatedRecovery },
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
    '/recoveries/:recoveryId/revoke',
    requireAuth,
    validateBody(revokeRecoverySchema.optional().default({})),
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const recoveryId = String(req.params.recoveryId ?? '');
      if (!VALID_ID_REGEX.test(recoveryId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid recovery identifier.'));
        return;
      }

      try {
        const input = (req.body ?? {}) as z.infer<typeof revokeRecoverySchema>;
        const updatedRecovery = await recoveryAgent.revokeHandover(
          recoveryId,
          authReq.actor,
          authReq.rawIdToken,
          input.reason,
        );

        const body: ApiSuccessBody<{ recovery: HandoverRecord }> = {
          ok: true,
          data: { recovery: updatedRecovery },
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
    '/agent-jobs/:jobId/retry',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }
      if (!pipeline) {
        next(
          new AppHttpError(
            503,
            'PIPELINE_UNAVAILABLE',
            'Investigation pipeline is not initialized.',
          ),
        );
        return;
      }

      const jobId = String(req.params.jobId ?? '');
      if (!VALID_ID_REGEX.test(jobId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid job identifier.'));
        return;
      }

      try {
        defaultRateLimiter.checkAndConsume(
          `agent_retry:${authReq.actor.uid}`,
          8,
          5 * 60 * 1000,
          'Too many investigation retry requests. Please wait a moment and try again.',
        );
        const job = await persistence.getAgentJobById(jobId, authReq.rawIdToken);
        if (!job) {
          next(new AppHttpError(404, 'NOT_FOUND', 'Investigation job not found.'));
          return;
        }
        const report = await persistence.getReportById(
          job.triggerReportId,
          authReq.rawIdToken,
          authReq.actor,
        );
        if (!report || !isAuthorizedForRecord(authReq.actor, [report.reporterUid])) {
          next(
            new AppHttpError(
              403,
              'FORBIDDEN',
              'You are not authorized to retry this investigation.',
            ),
          );
          return;
        }

        const retried = await pipeline.retryInvestigationJob(
          jobId,
          authReq.actor,
          authReq.rawIdToken,
        );

        const body: ApiSuccessBody<{ job: Investigation }> = {
          ok: true,
          data: { job: retried },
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

  router.get('/claims', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    const authReq = req as RequestWithAuth;
    if (!authReq.actor || !authReq.rawIdToken) {
      next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
      return;
    }
    try {
      const claims = await persistence.listClaimsForActor(
        authReq.actor,
        authReq.rawIdToken,
      );
      const body: ApiSuccessBody<{ claims: VerificationChallenge[] }> = {
        ok: true,
        data: { claims },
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
  });

  router.get(
    '/notifications',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }
      try {
        const notifications = await persistence.listNotificationsForActor(
          authReq.actor,
          authReq.rawIdToken,
        );
        const body: ApiSuccessBody<{ notifications: NotificationItem[] }> = {
          ok: true,
          data: { notifications },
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

  router.patch(
    '/notifications/:notificationId/read',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }
      const notificationId = String(req.params.notificationId ?? '');
      if (!VALID_ID_REGEX.test(notificationId)) {
        next(
          new AppHttpError(400, 'INVALID_ID', 'Invalid notification identifier.'),
        );
        return;
      }
      try {
        await persistence.markNotificationRead(
          notificationId,
          authReq.actor,
          authReq.rawIdToken,
        );
        const body: ApiSuccessBody<{ id: string; read: true }> = {
          ok: true,
          data: { id: notificationId, read: true },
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
    '/notifications/read-all',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }
      try {
        const updatedCount = await persistence.markAllNotificationsRead(
          authReq.actor,
          authReq.rawIdToken,
        );
        const body: ApiSuccessBody<{ updatedCount: number }> = {
          ok: true,
          data: { updatedCount },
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

  router.get('/agent-jobs', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    const authReq = req as RequestWithAuth;
    if (!authReq.actor || !authReq.rawIdToken) {
      next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
      return;
    }
    try {
      const agentJobs = await persistence.listAgentJobsForActor(
        authReq.actor,
        authReq.rawIdToken,
      );
      const body: ApiSuccessBody<{ agentJobs: Investigation[] }> = {
        ok: true,
        data: { agentJobs },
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
  });

  router.get(
    '/agent-events',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }
      try {
        const agentEvents = await persistence.listAgentEventsForActor(
          authReq.actor,
          authReq.rawIdToken,
        );
        const body: ApiSuccessBody<{ agentEvents: AgentActivityLog[] }> = {
          ok: true,
          data: { agentEvents },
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

  router.get('/recoveries', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    const authReq = req as RequestWithAuth;
    if (!authReq.actor || !authReq.rawIdToken) {
      next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
      return;
    }
    try {
      const recoveries = await persistence.listRecoveriesForActor(
        authReq.actor,
        authReq.rawIdToken,
      );
      const body: ApiSuccessBody<{ recoveries: HandoverRecord[] }> = {
        ok: true,
        data: { recoveries },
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
  });

  router.get(
    '/admin/overview',
    requireAuth,
    requireAdminMiddleware,
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }
      try {
        const [reports, matches, claims, agentJobs, recoveries] = await Promise.all([
          persistence.listReportsForActor(authReq.actor, authReq.rawIdToken),
          persistence.listMatchesForActor(authReq.actor, authReq.rawIdToken),
          persistence.listClaimsForActor(authReq.actor, authReq.rawIdToken),
          persistence.listAgentJobsForActor(authReq.actor, authReq.rawIdToken),
          persistence.listRecoveriesForActor(authReq.actor, authReq.rawIdToken),
        ]);

        const body: ApiSuccessBody<{
          counts: {
            reports: number;
            matches: number;
            claims: number;
            agentJobs: number;
            recoveries: number;
          };
          recentReports: Report[];
        }> = {
          ok: true,
          data: {
            counts: {
              reports: reports.length,
              matches: matches.length,
              claims: claims.length,
              agentJobs: agentJobs.length,
              recoveries: recoveries.length,
            },
            recentReports: reports.slice(0, 10),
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

  return router;
}
