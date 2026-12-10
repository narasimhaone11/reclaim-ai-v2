import { Router } from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { VALIDATION_LIMITS } from '../../shared/constants/domain.ts';
import type { ApiSuccessBody } from '../../shared/types/api.ts';
import {
  uploadPrivateMediaSchema,
  type UploadPrivateMediaInput,
} from '../../validation/media.schema.ts';
import {
  isAuthorizedForRecord,
  type RequestWithAuth,
} from '../middleware/auth.ts';
import { AppHttpError } from '../middleware/errorHandler.ts';
import { defaultRateLimiter } from '../middleware/rateLimit.ts';
import { validateBody } from '../middleware/validate.ts';
import type { FirestorePersistenceService } from '../repositories/firestorePersistence.ts';
import { FirestoreRestError } from '../repositories/firestoreRestClient.ts';
import { stripImageMetadataServerSide } from '../services/imageSanitizer.ts';

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{4,128}$/;

function matchesImageMagicBytes(
  buf: Buffer,
  mimeType: UploadPrivateMediaInput['mimeType'],
): boolean {
  if (buf.byteLength < 12) return false;
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    );
  }
  if (mimeType === 'image/webp') {
    return (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function createMediaRouter(
  persistence: FirestorePersistenceService,
  requireAuth: RequestHandler = (_req, _res, next) => next(),
): Router {
  const router = Router();

  router.post(
    '/media',
    requireAuth,
    validateBody(uploadPrivateMediaSchema),
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      try {
        defaultRateLimiter.checkAndConsume(
          `media_upload:${authReq.actor.uid}`,
          20,
          5 * 60 * 1000,
          'Too many photo uploads. Please wait a moment before uploading again.',
        );
        const input = req.body as UploadPrivateMediaInput;
        const rawDecoded = Buffer.from(input.base64Data, 'base64');

        if (
          rawDecoded.byteLength < 12 ||
          rawDecoded.byteLength > VALIDATION_LIMITS.MAX_PRIVATE_MEDIA_DECODED_BYTES
        ) {
          next(
            new AppHttpError(
              400,
              'MEDIA_SIZE_LIMIT',
              'Image exceeds the maximum private storage size limit.',
            ),
          );
          return;
        }

        if (!matchesImageMagicBytes(rawDecoded, input.mimeType)) {
          next(
            new AppHttpError(
              400,
              'INVALID_IMAGE_FILE',
              'Uploaded file content does not match a valid JPEG, PNG, or WebP image.',
            ),
          );
          return;
        }

        const sanitizedBuffer = stripImageMetadataServerSide(
          rawDecoded,
          input.mimeType,
        );
        const sanitizedInput: UploadPrivateMediaInput = {
          ...input,
          base64Data: sanitizedBuffer.toString('base64'),
        };

        const saved = await persistence.createPrivateMedia(
          authReq.actor,
          sanitizedInput,
          sanitizedBuffer.byteLength,
          authReq.rawIdToken,
        );

        const body: ApiSuccessBody<{
          mediaId: string;
          mimeType: string;
          byteSize: number;
        }> = {
          ok: true,
          data: saved,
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

  router.get(
    '/media/:mediaId',
    requireAuth,
    async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as RequestWithAuth;
      if (!authReq.actor || !authReq.rawIdToken) {
        next(new AppHttpError(401, 'UNAUTHENTICATED', 'Authentication required.'));
        return;
      }

      const mediaId = String(req.params.mediaId ?? '');
      if (!VALID_ID_REGEX.test(mediaId)) {
        next(new AppHttpError(400, 'INVALID_ID', 'Invalid media identifier.'));
        return;
      }

      try {
        const media = await persistence.getPrivateMediaById(
          mediaId,
          authReq.rawIdToken,
        );
        if (!media) {
          next(new AppHttpError(404, 'NOT_FOUND', 'Image not found.'));
          return;
        }

        if (!isAuthorizedForRecord(authReq.actor, [media.ownerUid])) {
          next(
            new AppHttpError(
              403,
              'FORBIDDEN',
              'Private item images are restricted to the uploader and administrators.',
            ),
          );
          return;
        }

        const buffer = Buffer.from(media.base64Data, 'base64');
        res.setHeader('Content-Type', media.mimeType);
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.status(200).send(buffer);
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
