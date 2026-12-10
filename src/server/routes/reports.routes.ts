import { Router } from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { DOMAIN_EVENTS } from '../../shared/constants/domain.ts';
import type { ApiSuccessBody } from '../../shared/types/api.ts';
import type {
  ClarificationThread,
  Investigation,
  Report,
  ReportInvestigationView,
} from '../../shared/types/domain.ts';
import {
  clarifyReportSchema,
  createReportSchema,
  updateReportSchema,
  type ClarifyReportInput,
  type CreateReportInput,
  type UpdateReportInput,
} from '../../validation/report.schema.ts';
import {
  isAuthorizedForRecord,
  type RequestWithAuth,
} from '../middleware/auth.ts';
import { AppHttpError } from '../middleware/errorHandler.ts';
import { defaultRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import type {
  FirestorePersistenceService,
  StoredPrivateEvidenceDocument,
} from '../repositories/firestorePersistence.ts';
import { FirestoreRestError } from '../repositories/firestoreRestClient.ts';
import type { AutonomousInvestigationPipeline } from '../services/investigationPipeline.ts';
import {
  PendingGeminiTriggerBoundary,
  type InvestigationTriggerBoundary,
} from '../services/investigationTrigger.ts';

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{4,128}$/;

export function createReportsRouter(
  persistence: FirestorePersistenceService,
  triggerOrPipeline:
    | InvestigationTriggerBoundary
    | AutonomousInvestigationPipeline = new PendingGeminiTriggerBoundary(),
  requireAuth: RequestHandler = (_req, _res, next) => next(),
): Router {
  const router = Router();

  const triggerInvestigation = async (
    report: Report,
    actor: NonNullable<RequestWithAuth['actor']>,
    idToken: string,
    eventType:
      | typeof DOMAIN_EVENTS.REPORT_CREATED
      | typeof DOMAIN_EVENTS.REPORT_UPDATED = DOMAIN_EVENTS.REPORT_CREATED,
  ): Promise<{ status: string; investigationId?: string }> => {
    if ('scheduleInvestigation' in triggerOrPipeline) {
      const job = await triggerOrPipeline.scheduleInvestigation(
        report,
        actor,
        idToken,
        eventType,
      );
      return { status: job.status, investigationId: job.id };
    }
    const res = await triggerOrPipeline.onReportPersisted(report);
    return { status: res.status };
  };

  router.get(
    '/reports',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      try {
        const reports = await persistence.listReportsForActor(
          authReq.actor,
          authReq.rawIdToken,
        );
        const body: ApiSuccessBody<{ reports: Report[] }> = {
          ok: true,
          data: { reports },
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
    '/reports',
    requireAuth,
    validateBody(createReportSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      try {
        defaultRateLimiter.checkAndConsume(
          `report_create:${authReq.actor.uid}`,
          12,
          10 * 60 * 1000,
          'You have submitted several reports recently. Please wait a few minutes before creating another.',
        );
        const input = req.body as CreateReportInput;
        const idempotencyKey = req.get('Idempotency-Key');
        if (idempotencyKey && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(idempotencyKey)) {
          throw new AppHttpError(400, 'INVALID_IDEMPOTENCY_KEY', 'Invalid report submission key.');
        }
        const { report, privateEvidenceId, replayed } = await persistence.createReport(
          authReq.actor,
          input,
          authReq.rawIdToken,
          idempotencyKey,
        );

        const investigationStatus = await triggerInvestigation(
          report, authReq.actor, authReq.rawIdToken,
        ).catch((error: unknown) => {
          console.warn('Report saved, investigation scheduling failed', {
            requestId: authReq.requestId,
            reason: error instanceof Error ? error.name : typeof error,
          });
          return { status: 'scheduling_failed', investigationId: undefined };
        });

        const body: ApiSuccessBody<{
          report: Report;
          privateEvidenceId: string | null;
          investigationStatus: string;
          investigationId?: string;
        }> = {
          ok: true,
          data: {
            report,
            privateEvidenceId,
            investigationStatus: investigationStatus.status,
            ...(investigationStatus.investigationId
              ? { investigationId: investigationStatus.investigationId }
              : {}),
          },
          requestId: authReq.requestId ?? 'unknown',
        };
        res.status(replayed ? 200 : 201).json(body);
      } catch (err) {
        if (err instanceof FirestoreRestError) {
          next(new AppHttpError(err.statusCode, err.firestoreStatus, err.message));
          return;
        }
        next(err);
      }
    },
  );

  router.get(
    '/reports/:reportId',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const reportId = String(req.params.reportId ?? '');
      if (!VALID_ID_REGEX.test(reportId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid report identifier.'));
        return;
      }

      try {
        defaultRateLimiter.checkAndConsume(
          `report_clarify:${authReq.actor.uid}`,
          15,
          10 * 60 * 1000,
          'Too many follow-up submissions. Please wait a moment and try again.',
        );
        const report = await persistence.getReportById(
          reportId,
          authReq.rawIdToken,
          authReq.actor,
        );
        if (!report) {
          next(new AppHttpError(404, 'NOT_FOUND', 'Report not found.'));
          return;
        }

        if (!isAuthorizedForRecord(authReq.actor, [report.reporterUid])) {
          next(
            new AppHttpError(
              403,
              'FORBIDDEN',
              'You are not authorized to access this report.',
            ),
          );
          return;
        }

        const body: ApiSuccessBody<{ report: Report }> = {
          ok: true,
          data: { report },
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
    '/reports/:reportId/investigation',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      const { actor, rawIdToken, requestId } = req as RequestWithAuth;
      try {
        if (!actor || !rawIdToken) {
          throw new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.');
        }
        if (!VALID_ID_REGEX.test(req.params.reportId)) {
          throw new AppHttpError(400, 'INVALID_ID', 'Invalid report identifier.');
        }
        defaultRateLimiter.checkAndConsume(
          `investigation_start:${actor.uid}`, 15, 5 * 60 * 1000,
          'Too many search requests. Please try again in a few minutes.',
        );
        const report = await persistence.getReportById(req.params.reportId, rawIdToken, actor);
        if (!report || report.reporterUid !== actor.uid) {
          throw new AppHttpError(404, 'NOT_FOUND', 'Report not found.');
        }
        if (report.status === 'closed' || report.status === 'reunited') {
          throw new AppHttpError(409, 'REPORT_CLOSED', 'This report is already closed.');
        }
        if (!('scheduleInvestigation' in triggerOrPipeline)) {
          throw new AppHttpError(503, 'INVESTIGATION_UNAVAILABLE', 'Search is currently unavailable.');
        }
        const job = await triggerOrPipeline.scheduleInvestigation(report, actor, rawIdToken);
        const body: ApiSuccessBody<{ job: Investigation }> = {
          ok: true,
          data: { job },
          requestId: requestId ?? 'unknown',
        };
        res.status(202).json(body);
      } catch (err) {
        if (err instanceof FirestoreRestError) {
          next(new AppHttpError(err.statusCode, err.firestoreStatus, 'Could not start the search.'));
          return;
        }
        next(err);
      }
    },
  );

  router.get(
    '/reports/:reportId/investigation',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const reportId = String(req.params.reportId ?? '');
      if (!VALID_ID_REGEX.test(reportId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid report identifier.'));
        return;
      }

      try {
        const report = await persistence.getReportById(
          reportId,
          authReq.rawIdToken,
          authReq.actor,
        );
        if (!report) {
          next(new AppHttpError(404, 'NOT_FOUND', 'Report not found.'));
          return;
        }

        if (!isAuthorizedForRecord(authReq.actor, [report.reporterUid])) {
          next(
            new AppHttpError(
              403,
              'FORBIDDEN',
              'You are not authorized to view this investigation.',
            ),
          );
          return;
        }

        let view: ReportInvestigationView;
        if ('orchestrator' in triggerOrPipeline) {
          view = await triggerOrPipeline.orchestrator.getInvestigationViewForReport(
            report,
            authReq.actor,
            authReq.rawIdToken,
          );
        } else {
          view = {
            reportId: report.id,
            caseState: 'OPEN',
            job: null,
            events: [],
            clarification: null,
            activeMatchCount: 0,
          };
        }

        const body: ApiSuccessBody<ReportInvestigationView> = {
          ok: true,
          data: view,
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
    '/reports/:reportId/clarify',
    requireAuth,
    validateBody(clarifyReportSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const reportId = String(req.params.reportId ?? '');
      if (!VALID_ID_REGEX.test(reportId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid report identifier.'));
        return;
      }

      if (!('orchestrator' in triggerOrPipeline)) {
        next(
          new AppHttpError(
            503,
            'PIPELINE_UNAVAILABLE',
            'Investigation orchestrator is not initialized.',
          ),
        );
        return;
      }

      try {
        const report = await persistence.getReportById(
          reportId,
          authReq.rawIdToken,
          authReq.actor,
        );
        if (!report) {
          next(new AppHttpError(404, 'NOT_FOUND', 'Report not found.'));
          return;
        }

        if (!isAuthorizedForRecord(authReq.actor, [report.reporterUid])) {
          next(
            new AppHttpError(
              403,
              'FORBIDDEN',
              'Only the report owner or an administrator can submit follow-up details.',
            ),
          );
          return;
        }

        const input = req.body as ClarifyReportInput;
        const result =
          await triggerOrPipeline.orchestrator.handleClarificationSubmission(
            report,
            input,
            authReq.actor,
            authReq.rawIdToken,
          );

        const body: ApiSuccessBody<{
          report: Report;
          clarification: ClarificationThread;
          job: Investigation;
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

  router.patch(
    '/reports/:reportId',
    requireAuth,
    validateBody(updateReportSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const reportId = String(req.params.reportId ?? '');
      if (!VALID_ID_REGEX.test(reportId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid report identifier.'));
        return;
      }

      try {
        defaultRateLimiter.checkAndConsume(
          `report_update:${authReq.actor.uid}`,
          20,
          10 * 60 * 1000,
          'Too many report edits. Please wait a moment and try again.',
        );
        const input = req.body as UpdateReportInput;
        const report = await persistence.updateReportForActor(
          reportId,
          authReq.actor,
          input,
          authReq.rawIdToken,
        );

        const investigationStatus = await triggerInvestigation(
          report,
          authReq.actor,
          authReq.rawIdToken,
          DOMAIN_EVENTS.REPORT_UPDATED,
        );

        const body: ApiSuccessBody<{
          report: Report;
          investigationStatus: string;
        }> = {
          ok: true,
          data: { report, investigationStatus: investigationStatus.status },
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
    '/reports/:reportId/close',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const reportId = String(req.params.reportId ?? '');
      if (!VALID_ID_REGEX.test(reportId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid report identifier.'));
        return;
      }

      try {
        const report = await persistence.closeReportForActor(
          reportId,
          authReq.actor,
          authReq.rawIdToken,
        );

        const openClarification = await persistence
          .getClarificationThread(reportId, authReq.rawIdToken)
          .catch(() => null);
        if (openClarification && openClarification.status !== 'resolved') {
          await persistence
            .upsertClarificationThread(
              {
                ...openClarification,
                status: 'resolved',
              },
              authReq.rawIdToken,
            )
            .catch(() => undefined);
        }

        const jobs = await persistence
          .listAgentJobsForReport(
            report.id,
            report.reporterUid,
            authReq.actor.role === 'admin',
            authReq.rawIdToken,
          )
          .catch(() => []);
        if (jobs[0]) {
          await persistence
            .createAgentEvent(
              {
                jobId: jobs[0].id,
                reportId: report.id,
                ownerUid: authReq.actor.uid,
                agent: 'orchestrator',
                action: 'close_report',
                summary: 'Report closed by owner; automated matching paused.',
                outcome: 'closed',
                durationMs: 0,
              },
              authReq.rawIdToken,
            )
            .catch(() => undefined);
        }

        const body: ApiSuccessBody<{ report: Report }> = {
          ok: true,
          data: { report },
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

  router.get(
    '/reports/:reportId/private-evidence',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const reportId = String(req.params.reportId ?? '');
      if (!VALID_ID_REGEX.test(reportId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid report identifier.'));
        return;
      }

      try {
        const report = await persistence.getReportById(
          reportId,
          authReq.rawIdToken,
          authReq.actor,
        );
        if (!report) {
          next(new AppHttpError(404, 'NOT_FOUND', 'Report not found.'));
          return;
        }

        if (!isAuthorizedForRecord(authReq.actor, [report.reporterUid])) {
          next(
            new AppHttpError(
              403,
              'FORBIDDEN',
              'Confidential evidence is restricted to the report owner or an administrator.',
            ),
          );
          return;
        }

        const evidence = await persistence.listPrivateEvidenceForReport(
          reportId,
          authReq.actor,
          authReq.rawIdToken,
        );
        const body: ApiSuccessBody<{ evidence: StoredPrivateEvidenceDocument[] }> = {
          ok: true,
          data: { evidence },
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
