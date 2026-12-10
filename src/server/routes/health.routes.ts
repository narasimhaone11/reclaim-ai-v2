import { Router } from 'express';
import type { Request, Response } from 'express';
import type { ApiSuccessBody, SystemHealthData } from '../../shared/types/api.ts';
import { loadServerConfig } from '../config/env.ts';
import type { RequestWithContext } from '../middleware/requestContext.ts';

export function buildSystemHealthPayload(): SystemHealthData {
  const config = loadServerConfig();

  return {
    service: 'reclaim-ai-api',
    status: 'ready',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor(process.uptime()),
    capabilities: {
      geminiApiConfigured: config.geminiApiConfigured,
      firebaseConfigPresent: config.firebaseConfigPresent,
      privateStorageMode: config.firebaseConfigPresent
        ? 'firestore_private'
        : 'pending_setup',
      nodeVersion: process.version,
      currentPhase: 8,
    },
  };
}

export function createHealthRouter(): Router {
  const router = Router();

  router.get('/health', (req: Request, res: Response) => {
    const requestId = (req as RequestWithContext).requestId ?? 'unknown';
    const responseBody: ApiSuccessBody<SystemHealthData> = {
      ok: true,
      data: buildSystemHealthPayload(),
      requestId,
    };
    res.status(200).json(responseBody);
  });

  return router;
}
