import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorBody } from '../../shared/types/api.ts';
import type { RequestWithContext } from './requestContext.ts';

export class AppHttpError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.name = 'AppHttpError';
  }
}

export function errorHandlerMiddleware(
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const requestId = (req as RequestWithContext).requestId ?? 'unknown';

  if (res.headersSent) {
    next(err);
    return;
  }

  const parserType = (err as { type?: string } | null)?.type;
  if (parserType === 'entity.parse.failed' || parserType === 'entity.too.large') {
    const tooLarge = parserType === 'entity.too.large';
    err = new AppHttpError(
      tooLarge ? 413 : 400,
      tooLarge ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON',
      tooLarge ? 'Request body is too large.' : 'Request body must be valid JSON.',
    );
  }

  if (err instanceof AppHttpError) {
    const body: ApiErrorBody = {
      ok: false,
      error: {
        code: err.code,
        message: err.message,
      },
      requestId,
    };
    res.status(err.statusCode).json(body);
    return;
  }

  console.error(`[${requestId}] Unhandled server error`, err instanceof Error ? err.name : typeof err);
  const body: ApiErrorBody = {
    ok: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected server error occurred.',
    },
    requestId,
  };
  res.status(500).json(body);
}
