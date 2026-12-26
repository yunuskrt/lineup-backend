import { request as httpRequest, type Server } from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '@/app.module.js';
import { ENV } from '@/config/config.module.js';
import type { Env } from '@/config/env.schema.js';
import { LineupIoAdapter } from '@/duel/socket.adapter.js';

describe('Requests that used to crash the server (e2e)', () => {
  let app: INestApplication<App>;
  let port: number;
  let origin: string;
  const uncaught: unknown[] = [];
  const onUncaught = (error: unknown) => uncaught.push(error);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    const env = app.get<Env>(ENV);
    origin = env.WEB_APP_URL;
    app.useWebSocketAdapter(new LineupIoAdapter(app, env));
    await app.listen(0, '127.0.0.1');
    const server = app.getHttpServer() as unknown as Server;
    port = (server.address() as AddressInfo).port;
    process.on('uncaughtException', onUncaught);
  });

  afterAll(async () => {
    process.off('uncaughtException', onUncaught);
    await app.close();
  });

  async function expectStillUp() {
    await sleep(300);
    expect(uncaught).toEqual([]);
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.status).toBe(200);
  }

  it('survives bytes after the end of a gzip body', async () => {
    const status = await new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: '/auth/sign-in',
          method: 'POST',
          headers: {
            origin,
            'content-type': 'application/json',
            'content-encoding': 'gzip',
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on('error', reject);
      // Zero padding ends the body; the rest comes late
      req.write(Buffer.concat([gzipSync('{}'), Buffer.alloc(8)]));
      setTimeout(() => req.end(Buffer.alloc(4096, 'A')), 60);
    });

    expect(status).toBe(400);
    await expectStillUp();
  });

  it('survives a dropped upgrade on a path that is not ours', async () => {
    await new Promise<void>((resolve, reject) => {
      const socket = connect(port, '127.0.0.1', () => {
        socket.write(
          'GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
        );
        setTimeout(() => {
          socket.resetAndDestroy();
          resolve();
        }, 20);
      });
      socket.on('error', reject);
    });

    await expectStillUp();
  });
});
