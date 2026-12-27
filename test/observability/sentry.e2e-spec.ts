import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { hostname } from 'node:os';
import type { WorkerOptions } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import type { Env } from '@/config/env.schema.js';
import { dropSink } from '@/observability/reporter.fixtures.js';
import {
  flushReports,
  loadReports,
  reportError,
} from '@/observability/reporter.js';
import { prepareSentry } from '@/observability/sentry.js';

// The built server runs .js; here tsx runs the source
vi.mock('node:worker_threads', async (original) => {
  const real = await original<typeof import('node:worker_threads')>();
  return {
    ...real,
    Worker: class extends real.Worker {
      constructor(file: URL, options: WorkerOptions) {
        super(new URL(file.href.replace(/\.js$/, '.ts')), {
          ...options,
          execArgv: ['--import', 'tsx'],
        });
      }
    },
  };
});

type Received = { url: string; body: string };

describe('Sentry thread (e2e)', () => {
  let server: Server;
  let received: Received[];

  beforeAll(async () => {
    server = createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on('data', (part: Buffer) => parts.push(part));
      req.on('end', () => {
        const raw = Buffer.concat(parts);
        const isZipped = req.headers['content-encoding'] === 'gzip';
        const body = (isZipped ? gunzipSync(raw) : raw).toString();
        received.push({ url: req.url ?? '', body });
        res.end('{}');
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  });

  beforeEach(async () => {
    received = [];
    const { port } = server.address() as AddressInfo;
    prepareSentry({
      NODE_ENV: 'production',
      IS_STAGING: true,
      SENTRY_DSN: `http://key@127.0.0.1:${port}/7`,
      RENDER_GIT_COMMIT: 'abc1234',
    } as Env);
    await loadReports();
  });

  afterEach(dropSink);
  afterAll(() => new Promise((done) => server.close(done)));

  it('sends only what is allowed, before the flush ends', async () => {
    const error = new TypeError('Zlatan fan@lineup.gg');
    reportError('Envelope', error, { on: 'GET /profile' });
    await flushReports();

    expect(received).toHaveLength(1);
    const [{ url, body }] = received;
    expect(url).toContain('/api/7/envelope/');
    expect(body).not.toMatch(/Zlatan|fan@/);
    expect(body).not.toContain(hostname());

    const event = JSON.parse(body.split('\n')[2]) as Record<string, unknown>;
    expect(event).toMatchObject({
      level: 'error',
      environment: 'staging',
      release: 'abc1234',
      tags: { where: 'Envelope', on: 'GET /profile' },
      exception: { values: [{ type: 'TypeError' }] },
    });
    // Added after our allowlist: the package, nothing automatic
    const version = expect.any(String) as string;
    expect(event.sdk).toEqual({
      name: 'sentry.javascript.node',
      version,
      integrations: [],
      packages: [{ name: 'npm:@sentry/node', version }],
    });
    // A new field from a new Sentry version fails here
    expect(Object.keys(event).toSorted()).toEqual([
      'contexts',
      'environment',
      'event_id',
      'exception',
      'fingerprint',
      'level',
      'platform',
      'release',
      'sdk',
      'tags',
      'timestamp',
    ]);
  });

  it('sends nothing on its own', async () => {
    await flushReports();
    expect(received).toEqual([]);
  });
});
