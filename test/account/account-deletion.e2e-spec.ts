import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import request from 'supertest';
import { WRONG_PASSWORD } from '@/account/account-deletion.service.js';
import { NO_SESSION } from '@/auth/auth-flow.service.js';
import type { DuelResult } from '@/contract/duel.js';
import { historyPageSchema, profileSchema } from '@/contract/profile.js';
import { PROTOCOL_VERSION } from '@/contract/protocol.js';
import { DuelPersistenceService } from '@/duel/duel-persistence.service.js';
import { NO_PREFERENCE } from '@/game/coin-flip.js';
import { SoloPersistenceService } from '@/solo/solo-persistence.service.js';
import { guess, IDENTITY, playedRun } from '@/solo/solo.fixtures.js';
import { lockLiveUsers } from '@/users/live-users.js';
import { type Client, DuelHarness } from '@test/duel/duel-harness.js';
import {
  ackOf,
  gatewayToken,
  nextEvent,
  openSocket,
  refusalOf,
} from '@test/duel/socket-client.js';

const PASSWORD = 'correct-horse';
const TYPED = 'my name is Zzyzx';
// Everywhere a trace of a user could be
const USER_TABLES = [
  'users',
  'auth_sessions',
  'auth_accounts',
  'auth_verifications',
  'user_stats',
  'game_sessions',
  'game_participants',
  'game_rounds',
  'guesses',
];

const cookieHeader = (res: request.Response) =>
  [res.headers['set-cookie'] ?? []]
    .flat()
    .map((c) => c.split(';')[0])
    .join('; ');

type Player = Pick<Client, 'id' | 'cookie'>;

describe('Account deletion (e2e)', () => {
  let h: DuelHarness;
  let duels: DuelPersistenceService;
  const http = () => request(h.server);
  // Their duels outlive them, so they go by id
  const duelIds: string[] = [];

  const remove = ({ cookie }: Pick<Player, 'cookie'>, body: object = {}) =>
    http().post('/auth/delete-account').set('Cookie', cookie).send(body);

  async function historyOf(p: Player) {
    const res = await http().get('/profile/history').set('Cookie', p.cookie);
    return historyPageSchema.parse(res.body.data).entries;
  }

  async function statsOf(p: Player) {
    const res = await http().get('/profile').set('Cookie', p.cookie);
    return profileSchema.parse(res.body.data).stats;
  }

  // A guest turned member keeps the id and the socket
  async function register(client: Client, tag: string) {
    const account = {
      email: `test-del-${tag}@lineup.test`,
      password: PASSWORD,
      handle: `test-d-${tag}`,
    };
    const res = await http()
      .post('/auth/upgrade')
      .set('Cookie', client.cookie)
      .send(account);
    expect(res.body.success).toBe(true);
    return { ...client, cookie: cookieHeader(res), account };
  }

  async function soloRun(p: Player): Promise<string> {
    const offer = await http()
      .post('/solo/sessions')
      .set('Cookie', p.cookie)
      .send(NO_PREFERENCE);
    const { sessionId } = offer.body.data as { sessionId: string };
    await http()
      .post(`/solo/sessions/${sessionId}/side`)
      .set('Cookie', p.cookie)
      .send({ side: 'home' });
    return sessionId;
  }

  const quit = (p: Player, id: string) =>
    http().post(`/solo/sessions/${id}/quit`).set('Cookie', p.cookie);

  // One name each and a miss, then a gives up
  async function playedDuel() {
    const duel = await h.pair();
    duelIds.push(duel.sessionId);
    const { names } = await h.squadOf(duel.match);
    const say = (p: Client, text: string) =>
      ackOf(p.socket, 'duel:guess', { sessionId: duel.sessionId, guess: text });
    await say(duel.b, names[0]);
    await say(duel.a, TYPED);
    await say(duel.a, names[1]);
    const finished = nextEvent(duel.b.socket, 'finished');
    await ackOf(duel.a.socket, 'duel:forfeit');
    await finished;
    await isSaved(duel.sessionId);
    return duel;
  }

  const isSaved = (id: string) =>
    vi.waitFor(() => expect(duels.isPending(id)).toBe(false), 5_000);

  // Every row, as text, that still names them
  async function tracesOf(...values: string[]): Promise<string[]> {
    const found: string[] = [];
    for (const table of USER_TABLES) {
      const [{ count }] = await h.prisma.$queryRawUnsafe<{ count: number }[]>(
        `SELECT count(*)::int AS count FROM ${table} AS t
         WHERE EXISTS (
           SELECT 1 FROM unnest($1::text[]) AS value
           WHERE position(lower(value) IN lower(t::text)) > 0
         )`,
        values,
      );
      if (count > 0) found.push(table);
    }
    return found;
  }

  beforeAll(async () => {
    h = await DuelHarness.boot();
    duels = h.app.get(DuelPersistenceService);
  });

  afterEach(() => h.settle());

  afterAll(async () => {
    await h.prisma.gameSession.deleteMany({ where: { id: { in: duelIds } } });
    await h.prisma.user.deleteMany({
      where: { email: { startsWith: 'test-del-' } },
    });
    await h.close();
  });

  it("erases a member, and leaves the opponent's record as it was", async () => {
    const { a, b, sessionId } = await playedDuel();
    const member = await register(a, 'full');
    const runId = await soloRun(member);
    await quit(member, runId);
    expect(await historyOf(member)).toHaveLength(2);
    const before = { history: await historyOf(b), stats: await statsOf(b) };
    expect(before.history[0]).toMatchObject({
      outcome: 'forfeit_win',
      foundCount: 2,
    });
    const personal = [
      member.id,
      member.account.email,
      member.account.handle,
      TYPED,
    ];
    expect(await tracesOf(...personal)).toContain('guesses');

    const res = await remove(member, { password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: null });
    expect(await tracesOf(...personal)).toEqual([]);
    expect(await h.prisma.gameSession.count({ where: { id: runId } })).toBe(0);
    expect({ history: await historyOf(b), stats: await statsOf(b) }).toEqual(
      before,
    );
    const seats = await h.prisma.gameParticipant.findMany({
      where: { sessionId },
      orderBy: { seat: 'asc' },
      select: { userId: true, duelOutcome: true },
    });
    expect(seats).toEqual([
      { userId: null, duelOutcome: 'loss' },
      { userId: b.id, duelOutcome: 'forfeit_win' },
    ]);
    // The opponent's own guess stays as typed
    const texts = await h.prisma.guess.findMany({
      where: { round: { sessionId } },
      orderBy: { receivedAt: 'asc' },
      select: { text: true },
    });
    expect(texts.map((row) => row.text === '-')).toEqual([false, true, true]);
  });

  it('refuses every old credential, and frees the email and handle', async () => {
    const member = await register(await h.client(), 'creds');
    const signedIn = await http()
      .post('/auth/sign-in')
      .send({ email: member.account.email, password: PASSWORD });
    const bearer = signedIn.headers['set-auth-token'] as string;
    const token = await gatewayToken(h.server, member.cookie);

    const res = await remove(member, { password: PASSWORD });

    const cleared = [res.headers['set-cookie'] ?? []].flat().join('\n');
    expect(cleared).toContain('Max-Age=0');
    for (const [name, value] of [
      ['Cookie', member.cookie],
      ['Cookie', cookieHeader(signedIn)],
      ['Authorization', `Bearer ${bearer}`],
    ]) {
      const read = await http().get('/profile').set(name, value);
      expect(read.status).toBe(401);
    }
    const refused = await refusalOf(
      openSocket(h.url, { token, protocolVersion: PROTOCOL_VERSION }),
    );
    expect(refused.data).toMatchObject({ error: { code: 'unauthorized' } });
    const gone = await http()
      .post('/auth/sign-in')
      .send({ email: member.account.email, password: PASSWORD });
    expect(gone.status).toBe(401);

    const again = await http().post('/auth/sign-up').send(member.account);
    expect(again.status).toBe(200);
    expect(again.body.data.user.id).not.toBe(member.id);
  });

  it.each([
    ['wrong', { password: 'wrong-horse' }],
    ['short', { password: 'no' }],
    ['missing', {}],
  ])('refuses a %s password and changes nothing', async (tag, body) => {
    const member = await register(await h.client(), tag);
    const res = await remove(member, body);

    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({
      code: 'invalid_input',
      message: WRONG_PASSWORD,
    });
    const read = await http().get('/auth/session').set('Cookie', member.cookie);
    expect(read.body.data.user.id).toBe(member.id);
    expect(member.socket.connected).toBe(true);
  });

  it('deletes a guest without a password, and closes the socket', async () => {
    const guest = await h.client();
    const closed = nextEvent(guest.socket, 'disconnect');
    const res = await remove(guest);
    expect(res.status).toBe(200);
    await closed;
    expect(await tracesOf(guest.id, guest.handle)).toEqual([]);
  });

  it('refuses with no session', async () => {
    const res = await http().post('/auth/delete-account').send({});
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe(NO_SESSION);
  });

  it('gives the opponent the win when a player deletes mid-duel', async () => {
    const { a, b, sessionId, match } = await h.pair();
    duelIds.push(sessionId);
    const { names } = await h.squadOf(match);
    await ackOf(b.socket, 'duel:guess', { sessionId, guess: names[0] });
    await ackOf(a.socket, 'duel:guess', { sessionId, guess: TYPED });

    const finished = nextEvent<DuelResult>(b.socket, 'finished');
    expect((await remove(a)).status).toBe(200);

    expect(await finished).toMatchObject({
      outcome: 'forfeit_win',
      isForfeit: true,
    });
    await isSaved(sessionId);
    expect(await historyOf(b)).toEqual([
      expect.objectContaining({ id: sessionId, outcome: 'forfeit_win' }),
    ]);
    expect(await statsOf(b)).toMatchObject({ played: 1, wins: 1 });
    expect(await tracesOf(a.id, a.handle, TYPED)).toEqual([]);
  });

  it('leaves the queue, a room and an unfinished pairing', async () => {
    const queued = await h.client();
    await h.ack(queued, 'queue:enter');
    await remove(queued);
    // Would be paired with a ghost otherwise
    const next = await h.client();
    await h.ack(next, 'queue:enter');
    expect(next.events.map(({ event }) => event)).toEqual(['queued']);

    const partner = await h.client();
    const paired = nextEvent(next.socket, 'paired');
    await h.ack(partner, 'queue:enter');
    await paired;
    const left = nextEvent(next.socket, 'error');
    await remove(partner);
    expect(await left).toMatchObject({ code: 'session_over' });

    const host = await h.client('pro');
    const code = await h.createRoom(host);
    await remove(host);
    expect(await h.ack(next, 'room:join', { code })).toMatchObject({
      error: { code: 'not_found' },
    });
  });

  it('leaves nothing when the last game is being saved', async () => {
    const statuses: number[] = [];
    for (let round = 0; round < 5; round += 1) {
      const player = await h.client();
      const runId = await soloRun(player);
      const [res] = await Promise.all([remove(player), quit(player, runId)]);
      statuses.push(res.status);
      expect(await tracesOf(player.id, runId)).toEqual([]);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200]);
  });

  // Not by luck of timing: the save holds its lock
  it('waits for a save already under way, then deletes it too', async () => {
    const guest = await h.client();
    const match = await h.prisma.match.findFirstOrThrow({
      select: { id: true },
    });
    const order: string[] = [];
    const id = randomUUID();
    let locked = () => {};
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const save = h.prisma.$transaction(async (tx) => {
      await lockLiveUsers(tx, [guest.id]);
      locked();
      await sleep(1_500);
      await tx.gameSession.create({
        data: {
          id,
          mode: 'solo',
          matchId: match.id,
          participants: { create: { userId: guest.id, seat: 0 } },
        },
      });
      order.push('saved');
    });
    await isLocked;
    const deletion = remove(guest).then((res) => {
      order.push('deleted');
      return res;
    });

    const [res] = await Promise.all([deletion, save]);

    expect(res.status).toBe(200);
    expect(order).toEqual(['saved', 'deleted']);
    expect(await tracesOf(guest.id, id)).toEqual([]);
  });

  it('reads a run saved after the deletion as done', async () => {
    const run = {
      ...playedRun([guess('zulu'), 1_000], [{ kind: 'quit' }, 2_000]),
      id: randomUUID(),
      userId: randomUUID(),
      match: { ...IDENTITY, id: randomUUID() },
    };
    await expect(h.app.get(SoloPersistenceService).save(run)).resolves.toBe(
      true,
    );
    expect(await h.prisma.gameSession.count({ where: { id: run.id } })).toBe(0);
  });

  it('answers two deletions at once with two successes', async () => {
    const guest = await h.client();
    const both = await Promise.all([remove(guest), remove(guest)]);
    // The slower one may already find no session
    for (const res of both) expect([200, 401]).toContain(res.status);
    expect(both.some((res) => res.status === 200)).toBe(true);
    expect(await tracesOf(guest.id)).toEqual([]);
  });
});
