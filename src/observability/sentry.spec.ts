import { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import type { ErrorEvent } from '@sentry/node';
import type { Env } from '@/config/env.schema.js';
import type { ErrorReport } from '@/observability/error-report.js';
import {
  flushReports,
  loadReports,
  reportError,
} from '@/observability/reporter.js';
import { dropSink } from '@/observability/reporter.fixtures.js';
import { environmentOf, prepareSentry } from '@/observability/sentry.js';
import { onlyAllowed, toEvent } from '@/observability/sentry-event.js';

const { workers } = vi.hoisted(() => ({ workers: [] as FakeWorker[] }));

// Stands in for the thread; the e2e suite starts a real one
class FakeWorker extends EventEmitter {
  readonly unref = vi.fn();
  readonly postMessage = vi.fn();
  constructor(
    readonly file: URL,
    readonly options: { workerData: unknown; env: unknown },
  ) {
    super();
    workers.push(this);
  }
}
vi.mock('node:worker_threads', () => ({
  Worker: function (...args: ConstructorParameters<typeof FakeWorker>) {
    return new FakeWorker(...args);
  },
}));

const REPORT: ErrorReport = {
  where: 'Envelope',
  type: 'TypeError',
  code: 'P2024',
  on: 'GET /profile',
  frames: [
    { file: 'dist/users/users.service.js', fn: 'profile', line: 12 },
    { file: 'node_modules/pg/lib/client.js', fn: 'query', line: 3 },
  ],
};

describe('environmentOf', () => {
  it.each([
    ['production', false, 'production'],
    ['production', true, 'staging'],
    ['development', false, 'development'],
    ['test', true, 'development'],
  ] as const)('%s with IS_STAGING %s is %s', (NODE_ENV, IS_STAGING, name) => {
    expect(environmentOf({ NODE_ENV, IS_STAGING })).toBe(name);
  });
});

describe('toEvent', () => {
  it('puts the oldest call first and marks our own code', () => {
    const event = toEvent(REPORT);
    expect(event.level).toBe('error');
    expect(event.tags).toEqual({
      where: 'Envelope',
      code: 'P2024',
      on: 'GET /profile',
    });
    const [exception] = event.exception?.values ?? [];
    expect(exception).toMatchObject({
      type: 'TypeError',
      value: 'Caught in Envelope, P2024',
    });
    expect(
      exception.stacktrace?.frames?.map((f) => [f.lineno, f.in_app]),
    ).toEqual([
      [3, false],
      [12, true],
    ]);
  });

  it('marks a crash as fatal', () => {
    expect(toEvent({ ...REPORT, where: 'Crash' }).level).toBe('fatal');
  });
});

describe('onlyAllowed', () => {
  it('drops whatever the SDK adds', () => {
    const event = {
      ...toEvent(REPORT),
      type: undefined,
      event_id: 'e'.repeat(32),
      timestamp: 1,
      platform: 'node',
      environment: 'staging',
      release: 'd629c6e',
      server_name: 'yunus-mac',
      user: { ip_address: '203.0.113.9', email: 'fan@lineup.gg' },
      request: { url: '/x?q=Zlatan', cookies: { s: 'token' } },
      breadcrumbs: [{ message: 'console' }],
      extra: { guess: 'Zlatan' },
      contexts: { trace: { trace_id: 't', span_id: 's' } },
    } as ErrorEvent;

    const sent = onlyAllowed(event);

    expect(Object.keys(sent).sort()).toEqual(
      [
        'contexts',
        'environment',
        'event_id',
        'exception',
        'fingerprint',
        'level',
        'platform',
        'release',
        'tags',
        'timestamp',
        'type',
      ].sort(),
    );
    expect(sent.contexts).toEqual({
      runtime: { name: 'node', version: process.version },
    });
    expect(JSON.stringify(sent)).not.toMatch(/203\.0|fan@|Zlatan|token|mac/);
  });
});

describe('prepareSentry', () => {
  const DSN = 'https://key@sentry.example.com/7';
  const env = {
    NODE_ENV: 'production',
    IS_STAGING: true,
    SENTRY_DSN: DSN,
    RENDER_GIT_COMMIT: 'abc1234',
    BETTER_AUTH_SECRET: 'never-shared',
  } as Env;
  let logged: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    workers.length = 0;
    logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    dropSink();
    vi.restoreAllMocks();
  });

  async function started() {
    prepareSentry(env);
    const loaded = loadReports();
    workers[0].emit('message', 'ready');
    await loaded;
    return workers[0];
  }

  it('starts nothing without a DSN', async () => {
    prepareSentry({ ...env, SENTRY_DSN: undefined });
    await loadReports();
    expect(workers).toEqual([]);
  });

  it('starts one thread, with the settings and none of our secrets', async () => {
    const worker = await started();
    await loadReports();

    expect(workers).toHaveLength(1);
    expect(worker.options).toEqual({
      workerData: { dsn: DSN, environment: 'staging', release: 'abc1234' },
      env: {},
    });
    expect(worker.unref).toHaveBeenCalledOnce();
  });

  it('hands over a report, then waits until it is sent', async () => {
    const worker = await started();
    reportError('Socket', new TypeError('Zlatan'));
    expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({
      report: expect.objectContaining({ where: 'Socket', type: 'TypeError' }),
    });

    const done = vi.fn();
    const flushed = flushReports().then(done);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    worker.emit('message', 'flushed');
    await flushed;
    expect(done).toHaveBeenCalledOnce();
  });

  it('carries on without a thread that died, saying so once', async () => {
    const worker = await started();
    worker.emit('error', new Error('DSN https://key@sentry.example.com'));

    expect(() => reportError('Socket', new Error('x'))).not.toThrow();
    // A dead thread never answers: nothing is asked
    await flushReports();
    expect(worker.postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ flushMs: expect.any(Number) }),
    );
    expect(logged.mock.calls).toEqual([['Sentry is off (Error)']]);
  });

  it('gives up on a thread that cannot start', async () => {
    prepareSentry(env);
    const loaded = loadReports();
    workers[0].emit('error', new Error('no such file'));
    await expect(loaded).resolves.toBeUndefined();
    reportError('Socket', new Error('x'));
    expect(workers[0].postMessage).not.toHaveBeenCalled();
  });
});
