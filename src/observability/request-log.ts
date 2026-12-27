import type { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

export const UNMATCHED = 'unmatched';
const AUTH_MOUNT = '/api/auth';

// The pattern, never the address: that can hold a search
export function routeOf(req: Request): string {
  const route: unknown = (req.route as { path?: unknown } | undefined)?.path;
  // `/*path` is a middleware's own pattern
  if (typeof route === 'string' && !route.includes('*')) return route;
  const isAuth = req.originalUrl.startsWith(`${AUTH_MOUNT}/`);
  return isAuth ? `${AUTH_MOUNT}/*` : UNMATCHED;
}

export function requestLog(logger: Logger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const startedAt = performance.now();
    res.once('close', () => {
      const route = routeOf(req);
      // Render asks every few seconds
      if (route === '/health') return;
      const code: unknown = res.locals.errorCode;
      logger.log('Request', {
        method: req.method,
        route,
        status: res.statusCode,
        ms: Math.round(performance.now() - startedAt),
        ...(typeof code === 'string' && { code }),
        // The player left before the answer
        ...(!res.writableFinished && { isAborted: true }),
      });
    });
    next();
  };
}
