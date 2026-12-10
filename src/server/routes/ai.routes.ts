import { Router } from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ApiSuccessBody } from '../../shared/types/api.ts';
import type { MediaAnalysisResult } from '../../shared/types/domain.ts';
import {
  analyzeMediaRequestSchema,
  type AnalyzeMediaRequestInput,
} from '../../validation/ai.schema.ts';
import {
  isAuthorizedForRecord,
  type RequestWithAuth,
} from '../middleware/auth.ts';
import { AppHttpError } from '../middleware/errorHandler.ts';
import { defaultRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import type { FirestorePersistenceService } from '../repositories/firestorePersistence.ts';
import { FirestoreRestError } from '../repositories/firestoreRestClient.ts';
import {
  getGeminiModel,
  GeminiUnavailableError,
  type GeminiImageInput,
  type GeminiInvestigationService,
} from '../services/geminiService.ts';
import { sha256Hex } from '../services/sealedVerification.ts';

export function createAiRouter(
  persistence: FirestorePersistenceService,
  gemini: GeminiInvestigationService,
  requireAuth: RequestHandler = (_req, _res, next) => next(),
): Router {
  const router = Router();

  router.post(
    '/ai/analyze-media',
    requireAuth,
    validateBody(analyzeMediaRequestSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      try {
        defaultRateLimiter.checkAndConsume(
          `ai_analyze:${authReq.actor.uid}`,
          15,
          5 * 60 * 1000,
          'Too many photo identification requests. Please wait a moment and try again.',
        );
        const input = req.body as AnalyzeMediaRequestInput;
        const images: GeminiImageInput[] = [];
        const loadedHashes: string[] = [];

        for (const mediaId of input.mediaIds) {
          const media = await persistence.getPrivateMediaById(
            mediaId,
            authReq.rawIdToken,
          );
          if (!media) {
            next(
              new AppHttpError(
                404,
                'NOT_FOUND',
                `Uploaded photo ${mediaId} could not be found.`,
              ),
            );
            return;
          }
          if (!isAuthorizedForRecord(authReq.actor, [media.ownerUid])) {
            next(
              new AppHttpError(
                403,
                'FORBIDDEN',
                'You can only analyze photos you uploaded.',
              ),
            );
            return;
          }
          images.push({
            mimeType: media.mimeType,
            base64Data: media.base64Data,
          });
          loadedHashes.push(sha256Hex(media.base64Data));
        }

        const primaryMediaId = input.mediaIds[0];
        const combinedHash = sha256Hex(loadedHashes.join(':'));

        // Cache hit avoids redundant Gemini Vision calls for the same photo set
        const cached = await persistence
          .getMediaAnalysisById(primaryMediaId, authReq.rawIdToken)
          .catch(() => null);
        if (cached && cached.imageHash === combinedHash && cached.modelUsed === getGeminiModel()) {
          const body: ApiSuccessBody<{
            analysis: MediaAnalysisResult;
            fallbackRequired: false;
            message: string;
          }> = {
            ok: true,
            data: {
              analysis: cached,
              fallbackRequired: false,
              message: 'Loaded cached photo identification.',
            },
            requestId: authReq.requestId ?? 'unknown',
          };
          res.status(200).json(body);
          return;
        }

        if (!gemini.isConfigured()) {
          console.warn('Photo analysis skipped', { requestId: authReq.requestId, reason: 'GEMINI_NOT_CONFIGURED' });
          const body: ApiSuccessBody<{
            analysis: null;
            fallbackRequired: true;
            message: string;
          }> = {
            ok: true,
            data: {
              analysis: null,
              fallbackRequired: true,
              message:
                'Automatic photo identification is not configured. Please enter the item details manually.',
            },
            requestId: authReq.requestId ?? 'unknown',
          };
          res.status(200).json(body);
          return;
        }

        const extracted = await gemini.analyzeItemPhotos(images, input.hintText);
        const saved = await persistence.upsertMediaAnalysis(
          authReq.actor.uid,
          {
            mediaId: primaryMediaId,
            imageHash: combinedHash,
            modelUsed: getGeminiModel(),
            ...extracted,
          },
          authReq.rawIdToken,
        );

        const body: ApiSuccessBody<{
          analysis: MediaAnalysisResult;
          fallbackRequired: false;
          message: string;
        }> = {
          ok: true,
          data: {
            analysis: saved,
            fallbackRequired: false,
            message: 'Item details identified from your photo. Review or edit anything before submitting.',
          },
          requestId: authReq.requestId ?? 'unknown',
        };
        res.status(200).json(body);
      } catch (err) {
        if (err instanceof GeminiUnavailableError) {
          console.warn('Photo analysis failed', { requestId: authReq.requestId, reason: err.message });
          const body: ApiSuccessBody<{
            analysis: null;
            fallbackRequired: true;
            message: string;
          }> = {
            ok: true,
            data: {
              analysis: null,
              fallbackRequired: true,
              message:
                'We could not auto-identify the photo right now. You can continue by filling in the item details manually.',
            },
            requestId: authReq.requestId ?? 'unknown',
          };
          res.status(200).json(body);
          return;
        }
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
