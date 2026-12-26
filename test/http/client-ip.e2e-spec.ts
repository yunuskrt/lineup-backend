import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '@/app.module.js';
import { RATE_LIMITS } from '@/common/rate-limits.js';
import { PROXY_SECRET_HEADER } from '@/config/client-ip.js';
import { ENV } from '@/config/config.module.js';
import { loadEnv } from '@/config/load-env.js';
import { applyTrustProxy } from '@/config/proxy.js';
import { PrismaService } from '@/prisma/prisma.service.js';

const SECRET = 'e2e-proxy-secret'.repeat(2);
// Shared by every visitor behind our proxy
const PROXY = '198.51.100.1';

describe('Client IP (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const guests: string[] = [];

  beforeAll(async () => {
    const env = loadEnv();
    if (!env.success) throw new Error('E2E needs a valid .env');
    // As in production: limits on, one hop trusted
    const live = {
      ...env.data,
      RATE_LIMITS_ENABLED: true,
      TRUST_PROXY_HOPS: 1,
      PROXY_SECRET: SECRET,
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV)
      .useValue(live)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    applyTrustProxy(app, live);
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: { in: guests } } });
    await app.close();
  });

  async function guest(headers: Record<string, string>) {
    const res = await request(app.getHttpServer())
      .post('/auth/guest')
      .set(headers);
    const id = res.body.data?.user.id as string | undefined;
    if (id) guests.push(id);
    return { status: res.status, id };
  }

  // Browser → our proxy → the host's edge → here
  const throughProxy = (visitor: string) =>
    guest({
      [PROXY_SECRET_HEADER]: SECRET,
      'X-Forwarded-For': `${visitor}, ${PROXY}`,
    });

  // The edge appends the caller's real address
  const direct = (madeUp: string, caller: string, secret?: string) =>
    guest({
      'X-Forwarded-For': `${madeUp}, ${caller}`,
      ...(secret && { [PROXY_SECRET_HEADER]: secret }),
    });

  const storedIp = async (userId: string | undefined) => {
    const session = await prisma.session.findFirstOrThrow({
      where: { userId },
      select: { ipAddress: true },
    });
    return session.ipAddress;
  };

  it('limits each visitor behind the proxy on their own', async () => {
    for (let i = 0; i < RATE_LIMITS.guest.limit; i += 1) {
      expect((await throughProxy('203.0.113.1')).status).toBe(200);
    }
    expect((await throughProxy('203.0.113.1')).status).toBe(429);
    expect((await throughProxy('203.0.113.2')).status).toBe(200);
  });

  it('limits a direct caller who changes the address each time', async () => {
    const caller = '198.51.100.50';
    for (let i = 0; i < RATE_LIMITS.guest.limit; i += 1) {
      expect((await direct(`203.0.113.${100 + i}`, caller)).status).toBe(200);
    }
    expect((await direct('203.0.113.200', caller)).status).toBe(429);
    // A wrong secret buys nothing
    const guessed = await direct('203.0.113.201', caller, 'x'.repeat(32));
    expect(guessed.status).toBe(429);
  });

  it("stores the visitor's address on the session", async () => {
    const { id } = await throughProxy('203.0.113.3');
    expect(await storedIp(id)).toBe('203.0.113.3');
  });

  it("stores a direct caller's own address, not the made-up one", async () => {
    const { id } = await direct('203.0.113.4', '198.51.100.51');
    expect(await storedIp(id)).toBe('198.51.100.51');
  });
});
