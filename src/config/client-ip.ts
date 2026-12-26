import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { NextFunction, Request, Response } from 'express';

// Set by our own proxy on every rewrite
export const PROXY_SECRET_HEADER = 'x-origin-secret';
// First entry: the visitor, as our proxy saw it
const VISITOR_HEADER = 'x-forwarded-for';
// The only header Better Auth reads
const RESOLVED_HEADER = 'x-forwarded-for';

const digest = (text: string) => createHash('sha256').update(text).digest();

function firstAddress(header: string | string[] | undefined): string | null {
  const first = String(header ?? '')
    .split(',')[0]
    .trim();
  return isIP(first) ? first : null;
}

// One address per request, for every later reader
export function clientIp(secret: string | undefined) {
  const expected = secret === undefined ? null : digest(secret);

  return (req: Request, _res: Response, next: NextFunction): void => {
    const sent = req.headers[PROXY_SECRET_HEADER];
    // Never reaches a handler or an error report
    delete req.headers[PROXY_SECRET_HEADER];

    // Digests: equal lengths, compared in constant time
    const isOurProxy =
      expected !== null &&
      typeof sent === 'string' &&
      timingSafeEqual(digest(sent), expected);
    const visitor = isOurProxy
      ? firstAddress(req.headers[VISITOR_HEADER])
      : null;
    // Else Express's own answer, by TRUST_PROXY_HOPS
    const ip = visitor ?? req.ip;

    // Rate limits read req.ip, Better Auth the header
    Object.defineProperty(req, 'ip', { value: ip, configurable: true });
    if (ip === undefined) delete req.headers[RESOLVED_HEADER];
    else req.headers[RESOLVED_HEADER] = ip;
    next();
  };
}
