import { failureKind } from '@/prisma/save-errors.js';
import { ClearError } from '@scripts/clear-players/clear-players.js';

// Each one fails before anything is deleted
const HINTS: Record<string, string> = {
  '28P01': 'wrong user or password in DATABASE_URL',
  '55P03': 'the tables are in use, try again in a minute',
  P1000: 'wrong user or password in DATABASE_URL',
  P1001: "can't reach the database, check DATABASE_URL",
};

// Prisma keeps Postgres's own code in its meta
function postgresCode(error: unknown): string | null {
  const [, code] =
    /"originalCode":"([0-9A-Z]{5})"/.exec(JSON.stringify(error) ?? '') ?? [];
  return code ?? null;
}

const kindOf = (error: unknown) => postgresCode(error) ?? failureKind(error);

// Other errors can quote the connection: codes only
export function describeFailure(error: unknown): string {
  if (error instanceof ClearError) return error.message;
  const kind = kindOf(error);
  return HINTS[kind]
    ? `${HINTS[kind]} (${kind}).`
    : `database error (${kind}).`;
}

// A connection lost at commit is the unsure case
export function afterFailure(error: unknown): string {
  return error instanceof ClearError || HINTS[kindOf(error)]
    ? 'Nothing was deleted.'
    : 'Run the dry run to see the current counts.';
}
