import {
  describeError,
  errorLabel,
  formatReport,
  isOwnFrame,
  REPORT_EVERY_MS,
  ReportLimiter,
  reportKey,
} from '@/observability/error-report.js';

const PRIVATE =
  'fan@lineup.gg 203.0.113.9 eyJhbGciOi.J9 guess=Zlatan squad: Maldini, Nesta';
const LEAK = /fan@|203\.0|eyJ|Zlatan|Maldini|Nesta/;

class PrismaLikeError extends Error {
  override name = 'PrismaClientKnownRequestError';
  readonly meta = { target: PRIVATE };

  constructor(readonly code: string) {
    super(PRIVATE);
  }
}

describe('describeError', () => {
  it('keeps the class, the code and the place, never the text', () => {
    const report = describeError('Envelope', new PrismaLikeError('P2024'), {
      on: 'GET /profile',
    });
    expect(report).toMatchObject({
      where: 'Envelope',
      type: 'PrismaClientKnownRequestError',
      code: 'P2024',
      on: 'GET /profile',
    });
    expect(report.frames[0]).toMatchObject({
      file: 'src/observability/error-report.spec.ts',
    });
    expect(report.frames[0].line).toBeGreaterThan(0);
    expect(JSON.stringify(report) + formatReport(report)).not.toMatch(LEAK);
  });

  it('is not fooled by text that looks like a frame', () => {
    const error = new Error('x\n    at Maldini (/squad/Nesta.js:1:1)');
    const { frames } = describeError('Socket', error);
    expect(frames.length).toBeGreaterThan(0);
    expect(JSON.stringify(frames)).not.toMatch(LEAK);
  });

  it('reads a frame from its text once the message changed', () => {
    const error = new Error('first Zlatan');
    error.message = 'second';
    expect(JSON.stringify(describeError('Socket', error))).not.toMatch(LEAK);
  });

  it.each([
    ['a string', PRIVATE, 'string'],
    ['an object', { email: PRIVATE }, 'object'],
    ['nothing', undefined, 'undefined'],
  ])('names %s by its type only', (_, thrown, type) => {
    expect(describeError('Crash', thrown)).toEqual({
      where: 'Crash',
      type,
      code: null,
      on: null,
      frames: [],
    });
  });

  it('drops a name or a code that holds anything else', () => {
    const error = Object.assign(new Error('x'), {
      name: PRIVATE,
      code: PRIVATE,
    });
    expect(describeError('Auth', error)).toMatchObject({
      type: 'Error',
      code: null,
    });
  });

  it('reads the frames V8 writes', () => {
    const error = new Error('x');
    error.stack = [
      'Error: x',
      `    at SoloService.guess (file://${process.cwd()}/dist/solo/solo.service.js:210:9)`,
      '    at async Object.<anonymous> (/home/yunus/node_modules/pg/dist/client.js:5:1)',
      '    at new Thing (node:internal/x:7:2)',
      '    at file:///srv/app/dist/main.js:3:4',
      '    at Array.map (<anonymous>)',
    ].join('\n');
    const { frames } = describeError('Socket', error);
    expect(frames).toEqual([
      { file: 'dist/solo/solo.service.js', fn: 'SoloService.guess', line: 210 },
      {
        file: 'node_modules/pg/dist/client.js',
        fn: 'Object.<anonymous>',
        line: 5,
      },
      { file: 'node:internal/x', fn: 'Thing', line: 7 },
      { file: 'dist/main.js', fn: '?', line: 3 },
    ]);
    expect(frames.map(isOwnFrame)).toEqual([true, false, false, true]);
  });
});

describe('errorLabel', () => {
  it('is the class, and the code if there is one', () => {
    expect(errorLabel(new TypeError(PRIVATE))).toBe('TypeError');
    expect(errorLabel(new PrismaLikeError('P2002'))).toBe(
      'PrismaClientKnownRequestError P2002',
    );
  });
});

describe('reportKey', () => {
  const at = (line: number, type = 'TypeError') => ({
    where: 'Socket' as const,
    type,
    code: null,
    on: 'duel:guess',
    frames: [
      { file: 'node:internal/x', fn: 'a', line: 1 },
      { file: 'dist/duel/duel-play.service.js', fn: 'b', line },
    ],
  });

  it('is the same for one bug, whatever the route', () => {
    expect(reportKey(at(5))).toBe(reportKey({ ...at(5), on: 'other' }));
  });

  it('differs by place and by class', () => {
    expect(reportKey(at(5))).not.toBe(reportKey(at(6)));
    expect(reportKey(at(5))).not.toBe(reportKey(at(5, 'RangeError')));
  });
});

describe('ReportLimiter', () => {
  it('allows one an hour for each key', () => {
    const limiter = new ReportLimiter();
    expect(limiter.allow('a', 0)).toBe(true);
    expect(limiter.allow('a', REPORT_EVERY_MS - 1)).toBe(false);
    expect(limiter.allow('b', 1)).toBe(true);
    expect(limiter.allow('a', REPORT_EVERY_MS)).toBe(true);
    expect(limiter.allow('a', REPORT_EVERY_MS + 1)).toBe(false);
  });

  it('forgets the oldest key, so memory stays small', () => {
    const limiter = new ReportLimiter();
    for (let i = 0; i <= 500; i++) limiter.allow(`k${i}`, 0);
    expect(limiter.allow('k500', 1)).toBe(false);
    expect(limiter.allow('k0', 1)).toBe(true);
  });
});
