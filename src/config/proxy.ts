import type { NestExpressApplication } from '@nestjs/platform-express';
import { clientIp } from '@/config/client-ip.js';
import type { Env } from '@/config/env.schema.js';

// 0 trusts no proxy: req.ip is the socket's address
export function applyTrustProxy(app: NestExpressApplication, env: Env): void {
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  // Before init, so ahead of Better Auth and guards
  app.use(clientIp(env.PROXY_SECRET));
}
