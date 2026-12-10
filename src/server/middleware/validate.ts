import type { NextFunction, Request, Response } from 'express';
import type { ZodType } from 'zod';
import type { ApiErrorBody } from '../../shared/types/api.ts';
import type { RequestWithContext } from './requestContext.ts';

export function validateBody<T>(schema: ZodType<T>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const requestId = (req as RequestWithContext).requestId ?? 'unknown';
      const body: ApiErrorBody = {
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request payload failed schema validation',
          details: result.error.issues.map((issue) => ({
            field: issue.path.join('.') || undefined,
            message: issue.message,
          })),
        },
        requestId,
      };
      res.status(400).json(body);
      return;
    }

    req.body = result.data;
    next();
  };
}
