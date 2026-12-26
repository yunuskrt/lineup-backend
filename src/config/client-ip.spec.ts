import type { Request, Response } from 'express';
import { clientIp, PROXY_SECRET_HEADER } from '@/config/client-ip.js';

const SECRET = 's'.repeat(32);
const VISITOR = '203.0.113.7';
const PROXY = '198.51.100.1';
// What Express makes of the hop count
const EXPRESS_IP = '192.0.2.9';

type Headers = Record<string, string | string[] | undefined>;

function resolve(
  headers: Headers,
  secret: string | undefined = SECRET,
  ip: string | undefined = EXPRESS_IP,
) {
  // As Express: ip is a getter on the prototype
  const proto = Object.create(null, {
    ip: { get: () => ip, configurable: true, enumerable: true },
  }) as object;
  const req = Object.assign(Object.create(proto) as Request, {
    headers: { ...headers },
  });
  const next = vi.fn();
  clientIp(secret)(req, {} as Response, next);
  expect(next).toHaveBeenCalledExactlyOnceWith();
  return req;
}

describe('clientIp', () => {
  it.each([
    ['one address', VISITOR, VISITOR],
    ['addresses added on the way', `${VISITOR}, ${PROXY}`, VISITOR],
    ['no spaces', `${VISITOR},${PROXY},10.0.0.1`, VISITOR],
    ['IPv6', `2001:db8::7, ${PROXY}`, '2001:db8::7'],
  ])('takes the visitor from our proxy: %s', (_, forwarded, expected) => {
    const req = resolve({
      [PROXY_SECRET_HEADER]: SECRET,
      'x-forwarded-for': forwarded,
    });
    expect(req.ip).toBe(expected);
    expect(req.headers['x-forwarded-for']).toBe(expected);
  });

  it.each<[string, string | string[] | undefined]>([
    ['missing', undefined],
    ['empty', ''],
    ['wrong, same length', 'x'.repeat(32)],
    ['shorter', 's'.repeat(31)],
    ['longer', 's'.repeat(33)],
    ['sent twice, as Node joins it', `${SECRET}, ${SECRET}`],
    ['a list', [SECRET]],
  ])('ignores a made-up address when the secret is %s', (_, sent) => {
    const req = resolve({
      [PROXY_SECRET_HEADER]: sent,
      'x-forwarded-for': `${VISITOR}, ${PROXY}`,
    });
    expect(req.ip).toBe(EXPRESS_IP);
    expect(req.headers['x-forwarded-for']).toBe(EXPRESS_IP);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['not an address', `unknown, ${PROXY}`],
    ['an address with a port', `${VISITOR}:443`],
  ])('falls back when the forwarded address is %s', (_, forwarded) => {
    const req = resolve({
      [PROXY_SECRET_HEADER]: SECRET,
      'x-forwarded-for': forwarded,
    });
    expect(req.ip).toBe(EXPRESS_IP);
    expect(req.headers['x-forwarded-for']).toBe(EXPRESS_IP);
  });

  it('trusts no header when no secret is configured', () => {
    for (const sent of ['', 'undefined', SECRET]) {
      const req = { headers: {}, ip: EXPRESS_IP } as Request;
      req.headers[PROXY_SECRET_HEADER] = sent;
      req.headers['x-forwarded-for'] = VISITOR;
      clientIp(undefined)(req, {} as Response, vi.fn());
      expect(req.ip).toBe(EXPRESS_IP);
      expect(req.headers).not.toHaveProperty(PROXY_SECRET_HEADER);
    }
  });

  it.each([SECRET, 'wrong'])('drops the secret header: %s', (sent) => {
    const req = resolve({ [PROXY_SECRET_HEADER]: sent });
    expect(req.headers).not.toHaveProperty(PROXY_SECRET_HEADER);
  });

  it('forwards nothing when no address is known', () => {
    const req = { headers: {}, ip: undefined } as unknown as Request;
    req.headers['x-forwarded-for'] = VISITOR;
    clientIp(SECRET)(req, {} as Response, vi.fn());
    expect(req.ip).toBeUndefined();
    expect(req.headers).not.toHaveProperty('x-forwarded-for');
  });
});
