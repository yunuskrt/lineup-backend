import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client.js';
import {
  ClearError,
  clearPlayers,
  formatTable,
  parseArgs,
} from '@scripts/clear-players/clear-players.js';
import {
  afterFailure,
  describeFailure,
} from '@scripts/clear-players/describe-failure.js';

const TRANSACTION_TIMEOUT_MS = 120_000;

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  // The terminal's only: .env is never read here
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new ClearError('DATABASE_URL is not set in this terminal.');
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg({
      connectionString,
      connectionTimeoutMillis: 30_000,
    }),
    log: [],
    errorFormat: 'minimal',
  });
  try {
    const outcome = await prisma.$transaction(
      (tx) => clearPlayers(tx, options),
      { maxWait: 30_000, timeout: TRANSACTION_TIMEOUT_MS },
    );
    console.log(`\n${formatTable(outcome)}\n`);
    console.log(
      options.apply
        ? `Done: ${options.target} has no players or games left.`
        : 'Dry run: nothing was deleted. Add --apply to delete.',
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(`Stopped: ${describeFailure(error)}`);
  console.error(afterFailure(error));
  process.exitCode = 1;
});
