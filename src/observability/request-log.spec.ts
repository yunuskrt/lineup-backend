import { EventEmitter } from 'node:events';
import type { Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { requestLog, routeOf } from '@/observability/request-log.js';

type Case = {
  path?: string;
  url?: string;
  status?: number;
  code?: string;
  isFinished?: boolean;
};

function lineFor({ path, url = '/x', status = 200, code, isFinished }: Case) {
  const log = vi.fn();
  const next = vi.fn();
  const req = { method: 'GET', originalUrl: url } as Request;
  const res = Object.assign(new EventEmitter(), {
    locals: code ? { errorCode: code } : {},
    statusCode: status,
    writableFinished: isFinished ?? true,
  });
  requestLog({ log } as unknown as Logger)(
    req,
    res as unknown as Response,
    next,
  );
  expect(next).toHaveBeenCalledOnce();
  // The router sets it after our middleware ran
  if (path) req.route = { path };
  res.emit('close');
  return log.mock.calls[0] as [string, Record<string, unknown>] | undefined;
}

describe('requestLog', () => {
  it('logs the pattern, never the address', () => {
    const line = lineFor({
      path: '/catalog/matches',
      url: '/catalog/matches?q=milan%202005',
    });
    expect(line).toEqual([
      'Request',
      {
        method: 'GET',
        route: '/catalog/matches',
        status: 200,
        ms: expect.any(Number),
      },
    ]);
  });

  it('adds the error code and an answer nobody waited for', () => {
    const line = lineFor({
      path: '/solo/sessions/:sessionId/guesses',
      status: 409,
      code: 'session_over',
      isFinished: false,
    });
    expect(line?.[1]).toMatchObject({
      status: 409,
      code: 'session_over',
      isAborted: true,
    });
  });

  it('skips the health check', () => {
    expect(lineFor({ path: '/health', url: '/health' })).toBeUndefined();
  });
});

describe('routeOf', () => {
  const of = (originalUrl: string, path?: string) =>
    routeOf({ originalUrl, route: path && { path } } as Request);

  it('names Better Auth as one route, without its token', () => {
    expect(of('/api/auth/verify-email?token=abc')).toBe('/api/auth/*');
  });

  it('never repeats an address it does not know', () => {
    expect(of('/fan@lineup.gg')).toBe('unmatched');
    expect(of('/fan@lineup.gg', '/*path')).toBe('unmatched');
  });
});
