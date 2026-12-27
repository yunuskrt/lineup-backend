import { readFileSync } from 'node:fs';
import type { DuelOutcome } from '@/generated/prisma/client.js';
import { buildUsers } from '@test/schema/schema-fixtures.js';
import { type Tx, useRolledBackDb } from '@test/schema/schema-test-utils.js';

const QUERY = readFileSync('scripts/reports/draw-rate.sql', 'utf8');
const COMPETITION = 'Test Draw Rate Cup';
const T0 = new Date('2026-10-03T12:00:00.000Z');
const END = new Date('2026-10-03T12:05:00.000Z');

type Row = {
  competition: string;
  era: string;
  duels: number;
  draws: number;
  forfeits: number;
  draw_percent: number | null;
};
type Outcomes = [DuelOutcome, DuelOutcome];

const DRAW: Outcomes = ['draw', 'draw'];
const WIN: Outcomes = ['win', 'loss'];
const FORFEIT: Outcomes = ['loss', 'forfeit_win'];

async function buildSeasons(tx: Tx) {
  const competition = await tx.competition.create({
    data: { slug: 'test-draw-rate', kind: 'league', name: COMPETITION },
  });
  const [a, b] = await buildUsers(tx, 2);

  // A match of that season, and one duel on it
  return async (startYear: number, outcomes: Outcomes | null) => {
    const label = `${startYear}-${String(startYear + 1).slice(2)}`;
    const season = await tx.season.upsert({
      where: {
        competitionId_label: { competitionId: competition.id, label },
      },
      create: { competitionId: competition.id, label, startYear },
      update: {},
    });
    const match = await tx.match.create({
      data: {
        slug: `test-draw-rate-${startYear}-${outcomes?.join('-') ?? 'active'}`,
        seasonId: season.id,
        date: new Date(`${startYear}-11-01`),
      },
    });
    await tx.gameSession.create({
      data: {
        mode: 'duel',
        status: outcomes ? 'over' : 'active',
        matchId: match.id,
        side: 'home',
        startedAt: T0,
        endedAt: outcomes ? END : null,
        participants: {
          create: [a, b].map((user, seat) => ({
            userId: user.id,
            seat,
            duelOutcome: outcomes?.[seat] ?? null,
          })),
        },
      },
    });
  };
}

describe('Draw rate report (e2e)', () => {
  const { rolledBack } = useRolledBackDb();

  it('counts finished duels by era, at the edges too', async () => {
    const rows = await rolledBack(async (tx) => {
      const duel = await buildSeasons(tx);
      await duel(2007, DRAW);
      await duel(2007, WIN);
      await duel(2008, WIN);
      await duel(2015, FORFEIT);
      await duel(2016, FORFEIT);
      // Still in play: not counted
      await duel(2016, null);
      return tx.$queryRawUnsafe<Row[]>(QUERY);
    });

    // The whole pool first, whatever else the branch holds
    expect(rows[0]).toMatchObject({ competition: 'All', era: 'All' });
    const ours = rows
      .filter(({ competition }) => competition === COMPETITION)
      .map((row) => [
        row.era,
        row.duels,
        row.draws,
        row.forfeits,
        row.draw_percent,
      ]);
    expect(ours).toEqual([
      ['All', 5, 1, 2, 33.3],
      ['2000-07', 2, 1, 0, 50],
      ['2008-15', 2, 0, 1, 0],
      // Only a forfeit: no rate, not a zero
      ['2016-25', 1, 0, 1, null],
    ]);
  });
});
