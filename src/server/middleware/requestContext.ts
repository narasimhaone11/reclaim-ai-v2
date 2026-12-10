import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface RequestWithContext extends Request {
  requestId?: string;
}

export function requestContextMiddleware(
  req: RequestWithContext,
  res: Response,
  next: NextFunction,
): void {
  const requestId = crypto.randomUUID();
  const startedAt = Date.now();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  if (/^\/api(?:\/|$)/.test(req.originalUrl || req.url || '')) {
    res.setHeader('Cache-Control', 'private, no-store');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');

  res.on('finish', () => {
    const cleanPath = (req.originalUrl || req.url || '').split('?')[0];
    if (!cleanPath.startsWith('/api/')) return;
    if (process.env.NODE_ENV === 'test') return;

    console.info(
      JSON.stringify({
        service: 'reclaim-ai',
        component: 'http',
        requestId,
        method: req.method,
        path: cleanPath,
        status: res.statusCode,
        durationMs: Date.now() - startedAt,
      }),
    );
  });

  next();
}
