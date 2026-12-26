import request from 'supertest';
import { historyPageSchema, profileSchema } from '@/contract/profile.js';
import type { DuelResult } from '@/contract/duel.js';
import { NO_PREFERENCE } from '@/game/coin-flip.js';
import { type Client, DuelHarness } from '@test/duel/duel-harness.js';
import { nextEvent, removeGuests } from '@test/duel/socket-client.js';

const RESTARTED = {
  code: 'server_error',
  message: "The server restarted, so this duel doesn't count.",
  retryAfterMs: null,
};

// One app closes; the other reads what it left
describe('Shutdown (e2e)', () => {
  let closing: DuelHarness;
  let next: DuelHarness;
  let isClosed = false;
  const guests: string[] = [];

  async function historyOf(client: Client) {
    const res = await request(next.server)
      .get('/profile/history')
      .set('Cookie', client.cookie);
    return historyPageSchema.parse(res.body.data).entries;
  }

  async function statsOf(client: Client) {
    const res = await request(next.server)
      .get('/profile')
      .set('Cookie', client.cookie);
    return profileSchema.parse(res.body.data).stats;
  }

  async function startRun(client: Client): Promise<string> {
    const offer = await request(closing.server)
      .post('/solo/sessions')
      .set('Cookie', client.cookie)
      .send(NO_PREFERENCE);
    const { sessionId } = offer.body.data as { sessionId: string };
    const side = await request(closing.server)
      .post(`/solo/sessions/${sessionId}/side`)
      .set('Cookie', client.cookie)
      .send({ side: 'home' });
    expect(side.body.success).toBe(true);
    return sessionId;
  }

  beforeAll(async () => {
    [closing, next] = await Promise.all([
      DuelHarness.boot(),
      DuelHarness.boot(),
    ]);
  });

  afterAll(async () => {
    await removeGuests(next.prisma, guests);
    // Only if the case failed before its own close
    if (!isClosed) await closing.close();
    await next.close();
  });

  it('keeps finished games, ends runs and drops duels in play', async () => {
    const solo = await closing.client();
    const runId = await startRun(solo);
    const inPlay = await closing.pair();
    const over = await closing.pair();
    guests.push(
      ...[solo, inPlay.a, inPlay.b, over.a, over.b].map(({ id }) => id),
    );

    const told = [inPlay.a, inPlay.b].map(({ socket }) =>
      nextEvent(socket, 'error'),
    );
    const finished = nextEvent<DuelResult>(over.a.socket, 'finished');
    await closing.ack(over.b, 'duel:forfeit');
    await finished;
    // No wait for the save: the close has to
    await closing.app.close();
    isClosed = true;

    expect(await Promise.all(told)).toEqual([RESTARTED, RESTARTED]);
    for (const { events } of [inPlay.a, inPlay.b]) {
      const names = events.map(({ event }) => event);
      expect(names).not.toContain('finished');
      expect(names).not.toContain('opponentConnection');
    }

    expect(await historyOf(solo)).toEqual([
      expect.objectContaining({
        id: runId,
        mode: 'solo',
        outcome: 'quit',
        livesRemaining: 3,
      }),
    ]);
    expect(await historyOf(over.a)).toEqual([
      expect.objectContaining({ id: over.sessionId, outcome: 'forfeit_win' }),
    ]);
    expect(await historyOf(over.b)).toEqual([
      expect.objectContaining({ id: over.sessionId, outcome: 'loss' }),
    ]);
    expect(await statsOf(over.a)).toMatchObject({ played: 1, wins: 1 });
    expect(await statsOf(over.b)).toMatchObject({ played: 1, losses: 1 });

    for (const player of [inPlay.a, inPlay.b]) {
      expect(await historyOf(player)).toEqual([]);
      expect(await statsOf(player)).toMatchObject({ played: 0 });
    }
    const row = await next.prisma.gameSession.findUnique({
      where: { id: inPlay.sessionId },
    });
    expect(row).toBeNull();
  });
});
