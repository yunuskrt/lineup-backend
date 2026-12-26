import {
  Inject,
  Injectable,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { within } from '@/common/within.js';
import { ENV } from '@/config/config.module.js';
import type { Env } from '@/config/env.schema.js';
import { PrismaClient } from '@/generated/prisma/client.js';

const CONNECT_TIMEOUT_MS = 10_000;
// With the 20 s for saves, under Render's 30 s
export const DISCONNECT_LIMIT_MS = 5_000;

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnApplicationShutdown
{
  constructor(@Inject(ENV) env: Env) {
    super({
      adapter: new PrismaPg({
        connectionString: env.DATABASE_URL,
        connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
      }),
      // Never `query`: it would print lineup rows
      log: ['warn', 'error'],
      errorFormat: 'minimal',
    });
  }

  // With an adapter, $connect() opens nothing
  async onModuleInit(): Promise<void> {
    await this.$connect();
    await this.$queryRaw`SELECT 1`;
  }

  // Last: games are saved while the app shuts down
  async onApplicationShutdown(): Promise<void> {
    // A dead database would hold the exit forever
    await within(this.$disconnect(), DISCONNECT_LIMIT_MS);
  }
}
