import { Prisma } from '@/generated/prisma/client.js';

export const USAGE =
  'Usage: npm run db:clear-players -- --target production [--apply]';

// Children first: some foreign keys refuse a delete
export const CLEARED_TABLES = [
  'guesses',
  'game_rounds',
  'game_participants',
  'game_sessions',
  'user_stats',
  'auth_sessions',
  'auth_accounts',
  'auth_verifications',
  'users',
] as const;

export const KEPT_TABLES = [
  'competitions',
  'seasons',
  'clubs',
  'club_aliases',
  'players',
  'player_aliases',
  'matches',
  'match_teams',
  'lineups',
  'match_events',
  'memorability_scores',
  'auth_jwks',
  '_prisma_migrations',
] as const;

const ALL_TABLES = [...CLEARED_TABLES, ...KEPT_TABLES];

export type Target = 'production';
export type TableName = (typeof ALL_TABLES)[number];
export type Counts = Record<TableName, number>;
export type Options = { target: Target; apply: boolean };
export type Outcome = { before: Counts; after: Counts };

// Neon ids, not secrets: they name, never open
export const NEON_PROJECT = 'falling-resonance-57080969';
export const NEON_BRANCHES: Record<Target, string> = {
  production: 'br-square-feather-b17d6fhc',
};

// Its text is ours, so it is safe to print
export class ClearError extends Error {}

type Db = Pick<Prisma.TransactionClient, '$queryRaw' | '$executeRaw'>;

export function parseArgs(argv: readonly string[]): Options {
  const targets: string[] = [];
  let apply = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--apply') apply = true;
    else if (argv[i] === '--target') targets.push(argv[(i += 1)] ?? '');
    // Not echoed: it could be a pasted secret
    else throw new ClearError(`Unknown argument. ${USAGE}`);
  }
  const [target] = targets;
  if (targets.length !== 1 || !isTarget(target)) {
    throw new ClearError(`Name the target. ${USAGE}`);
  }
  return { target, apply };
}

function isTarget(value: string | undefined): value is Target {
  return value === 'production';
}

type Identity = { project: string | null; branch: string | null };

// Neon sets both at startup; the URL can't change them
export async function confirmTarget(db: Db, target: Target): Promise<string> {
  const [found] = await db.$queryRaw<Identity[]>`
    SELECT current_setting('neon.project_id', true) AS project,
           current_setting('neon.branch_id', true) AS branch`;
  if (!found?.project || !found.branch) {
    throw new ClearError('This is not a Neon database.');
  }
  if (found.project !== NEON_PROJECT) {
    throw new ClearError('This database is in another Neon project.');
  }
  const expected = NEON_BRANCHES[target];
  if (found.branch !== expected) {
    throw new ClearError(
      `This is not ${target}: connected to ${found.branch}, expected ${expected}.`,
    );
  }
  return found.branch;
}

// A table added later must be put in a list first
async function checkTables(db: Db): Promise<void> {
  const rows = await db.$queryRaw<{ name: string }[]>`
    SELECT table_name::text AS name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
  const found = new Set(rows.map((row) => row.name));
  const known = new Set<string>(ALL_TABLES);
  const missing = ALL_TABLES.filter((name) => !found.has(name));
  const unknown = [...found].filter((name) => !known.has(name));
  if (missing.length === 0 && unknown.length === 0) return;
  throw new ClearError(
    `The tables differ from the script's lists. Missing: ${missing.join(', ') || 'none'}. Unknown: ${unknown.join(', ') || 'none'}.`,
  );
}

// Names come from the constants above, never input
const tableSql = (name: TableName) => Prisma.raw(`public."${name}"`);

const COUNT_ALL = Prisma.join(
  ALL_TABLES.map(
    (name) =>
      Prisma.sql`SELECT ${name}::text AS name, count(*)::int AS rows FROM ${tableSql(name)}`,
  ),
  ' UNION ALL ',
);

async function countRows(db: Db): Promise<Counts> {
  const rows =
    await db.$queryRaw<{ name: TableName; rows: number }[]>(COUNT_ALL);
  return Object.fromEntries(rows.map((row) => [row.name, row.rows])) as Counts;
}

export function checkResult({ before, after }: Outcome): void {
  const changed = KEPT_TABLES.filter((name) => before[name] !== after[name]);
  if (changed.length > 0) {
    throw new ClearError(`Row counts changed in: ${changed.join(', ')}.`);
  }
  const left = CLEARED_TABLES.filter((name) => after[name] !== 0);
  if (left.length > 0) {
    throw new ClearError(`Rows are left in: ${left.join(', ')}.`);
  }
}

// Runs in one transaction: any throw rolls it all back
export async function clearPlayers(
  tx: Db,
  { target, apply }: Options,
): Promise<Outcome> {
  if (!apply) {
    // Must come first; Postgres then refuses any write
    await tx.$executeRaw`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`;
  }
  const branch = await confirmTarget(tx, target);
  console.log(`Target confirmed: ${target} (Neon branch ${branch})`);
  await checkTables(tx);

  if (!apply) {
    const before = await countRows(tx);
    return { before, after: before };
  }

  // No sign-up or saved game can slip in between
  await tx.$executeRaw`SET LOCAL lock_timeout = '10s'`;
  const locked = Prisma.join(CLEARED_TABLES.map(tableSql));
  await tx.$executeRaw`LOCK TABLE ${locked} IN SHARE ROW EXCLUSIVE MODE`;

  const before = await countRows(tx);
  for (const name of CLEARED_TABLES) {
    await tx.$executeRaw`DELETE FROM ${tableSql(name)}`;
  }
  const outcome = { before, after: await countRows(tx) };
  checkResult(outcome);
  return outcome;
}

export function formatTable({ before, after }: Outcome): string {
  const line = (cells: [string, string, string]) =>
    `${cells[0].padEnd(20)} ${cells[1].padStart(8)} ${cells[2].padStart(8)}`;
  const rows = (names: readonly TableName[]) =>
    names.map((name) =>
      line([name, String(before[name]), String(after[name])]),
    );
  return [
    line(['Players and games', 'before', 'after']),
    ...rows(CLEARED_TABLES),
    '',
    line(['Never changed', 'before', 'after']),
    ...rows(KEPT_TABLES),
  ].join('\n');
}
