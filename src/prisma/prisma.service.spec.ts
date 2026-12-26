import type { Env } from '@/config/env.schema.js';
import { DISCONNECT_LIMIT_MS, PrismaService } from '@/prisma/prisma.service.js';

const env: Env = {
  NODE_ENV: 'test',
  PORT: 8080,
  DATABASE_URL: 'postgresql://u:p@db.example.com/neondb',
  BETTER_AUTH_SECRET: 'k'.repeat(32),
  BETTER_AUTH_URL: 'http://localhost:8080',
  WEB_APP_URL: 'http://localhost:3000',
  MAIL_FROM: 'Lineup <onboarding@resend.dev>',
  MATCH_POOL_INCLUDE_UNSCORED: false,
  TRUST_PROXY_HOPS: 0,
  RATE_LIMITS_ENABLED: true,
  IS_STAGING: false,
  PRO_ENABLED: true,
};

describe('PrismaService', () => {
  let service: PrismaService;

  beforeEach(() => {
    // The pg pool is lazy: no network here
    service = new PrismaService(env);
  });

  it('runs a real query at startup, not just $connect()', async () => {
    const connect = vi.spyOn(service, '$connect').mockResolvedValue();
    const query = vi.spyOn(service, '$queryRaw').mockResolvedValue([]);

    await service.onModuleInit();

    expect(connect).toHaveBeenCalledOnce();
    expect(query).toHaveBeenCalledOnce();
  });

  it('fails startup when the probe query fails', async () => {
    vi.spyOn(service, '$connect').mockResolvedValue();
    vi.spyOn(service, '$queryRaw').mockRejectedValue(
      new Error("Can't reach database server"),
    );

    await expect(service.onModuleInit()).rejects.toThrow(
      "Can't reach database server",
    );
  });

  it('disconnects in the last shutdown step only', async () => {
    const disconnect = vi.spyOn(service, '$disconnect').mockResolvedValue();
    expect(service).not.toHaveProperty('onModuleDestroy');
    expect(service).not.toHaveProperty('beforeApplicationShutdown');
    await service.onApplicationShutdown();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('stops waiting for a database that never answers', async () => {
    vi.useFakeTimers();
    vi.spyOn(service, '$disconnect').mockReturnValue(new Promise(() => {}));
    const ended = vi.fn();
    void service.onApplicationShutdown().then(ended);

    await vi.advanceTimersByTimeAsync(DISCONNECT_LIMIT_MS - 1);
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});
