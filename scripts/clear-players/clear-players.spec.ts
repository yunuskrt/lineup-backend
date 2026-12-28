import { readFileSync } from 'node:fs';
import {
  checkResult,
  CLEARED_TABLES,
  ClearError,
  confirmTarget,
  type Counts,
  formatTable,
  KEPT_TABLES,
  NEON_BRANCHES,
  NEON_PROJECT,
  parseArgs,
} from '@scripts/clear-players/clear-players.js';
import {
  afterFailure,
  describeFailure,
} from '@scripts/clear-players/describe-failure.js';

const counts = (changes: Partial<Counts> = {}): Counts => ({
  ...(Object.fromEntries(
    [...CLEARED_TABLES, ...KEPT_TABLES].map((name) => [name, 5]),
  ) as Counts),
  ...changes,
});
const cleared = Object.fromEntries(CLEARED_TABLES.map((name) => [name, 0]));

describe('parseArgs', () => {
  it('is a dry run unless --apply is given', () => {
    expect(parseArgs(['--target', 'production'])).toEqual({
      target: 'production',
      apply: false,
    });
    expect(parseArgs(['--apply', '--target', 'production'])).toEqual({
      target: 'production',
      apply: true,
    });
  });

  it.each([
    [[]],
    [['--apply']],
    [['--target']],
    [['--target', '--apply']],
    [['--target', 'dev']],
    [['--target', 'staging', '--apply']],
    [['--target', 'Production']],
    [['--target', 'production', '--target', 'production']],
    [['production']],
  ])('refuses %j', (argv) => {
    expect(() => parseArgs(argv)).toThrow(ClearError);
  });

  it('never repeats an argument it does not know', () => {
    const secret = 'postgresql://u:hunter2@host/db';
    expect(() => parseArgs(['--target', 'production', secret])).toThrow(
      /^Unknown argument\. Usage/,
    );
  });
});

describe('confirmTarget', () => {
  const database = (project: string | null, branch: string | null) =>
    ({ $queryRaw: () => Promise.resolve([{ project, branch }]) }) as never;

  it('accepts production', async () => {
    const branch = NEON_BRANCHES.production;
    await expect(
      confirmTarget(database(NEON_PROJECT, branch), 'production'),
    ).resolves.toBe(branch);
  });

  it.each([
    // dev, then ingest
    [NEON_PROJECT, 'br-noisy-queen-b1lzkl00'],
    [NEON_PROJECT, 'br-steep-paper-b1z0rlqq'],
    ['another-project', NEON_BRANCHES.production],
    [null, null],
    [NEON_PROJECT, null],
    ['', ''],
  ])('refuses project %s, branch %s', async (project, branch) => {
    await expect(
      confirmTarget(database(project, branch), 'production'),
    ).rejects.toThrow(ClearError);
  });
});

describe('the table lists', () => {
  it('cover every table of the schema once', () => {
    const schema = readFileSync('prisma/schema.prisma', 'utf8');
    const models = schema.match(/^model [\s\S]*?^}/gm) ?? [];
    const tables = models.map((model) => /@@map\("(\w+)"\)/.exec(model)?.[1]);
    const listed = [...CLEARED_TABLES, ...KEPT_TABLES];
    expect(new Set(listed)).toEqual(new Set([...tables, '_prisma_migrations']));
    expect(new Set(listed).size).toBe(listed.length);
  });
});

describe('checkResult', () => {
  it('accepts empty player tables and unchanged others', () => {
    expect(() =>
      checkResult({ before: counts(), after: counts(cleared) }),
    ).not.toThrow();
  });

  it.each(KEPT_TABLES)('refuses a changed count in %s', (name) => {
    for (const rows of [4, 6]) {
      const after = counts({ ...cleared, [name]: rows });
      expect(() => checkResult({ before: counts(), after })).toThrow(name);
    }
  });

  it.each(CLEARED_TABLES)('refuses rows left in %s', (name) => {
    const after = counts({ ...cleared, [name]: 1 });
    expect(() => checkResult({ before: counts(), after })).toThrow(name);
  });
});

describe('formatTable', () => {
  it('shows both counts of every table', () => {
    const text = formatTable({ before: counts(), after: counts(cleared) });
    expect(text).toMatch(/^users +5 +0$/m);
    expect(text).toMatch(/^matches +5 +5$/m);
    for (const name of [...CLEARED_TABLES, ...KEPT_TABLES]) {
      expect(text).toMatch(new RegExp(`^${name} `, 'm'));
    }
  });
});

describe('describeFailure', () => {
  it('prints our own refusals as written', () => {
    const error = new ClearError('This is not production.');
    expect(describeFailure(error)).toBe('This is not production.');
    expect(afterFailure(error)).toBe('Nothing was deleted.');
  });

  it('never prints the text of another error', () => {
    const error = new Error('postgresql://u:hunter2@host/db refused');
    expect(describeFailure(error)).toBe('database error (Error).');
    expect(afterFailure(error)).toContain('Run the dry run');
  });
});
