import request from 'supertest';
import { AccountCleanupService } from '@/account/account-cleanup.service.js';
import { NO_PREFERENCE } from '@/game/coin-flip.js';
import { DuelHarness } from '@test/duel/duel-harness.js';
import { guestSession } from '@test/duel/socket-client.js';

const DAY_MS = 24 * 60 * 60_000;
const ago = (days: number) => new Date(Date.now() - days * DAY_MS);

describe('Account clean-up (e2e)', () => {
  let h: DuelHarness;
  const ids: string[] = [];

  async function guest({ created = 40, isExpired = true } = {}) {
    const session = await guestSession(h.server);
    ids.push(session.id);
    await h.prisma.user.update({
      where: { id: session.id },
      data: { createdAt: ago(created) },
    });
    const age = () =>
      h.prisma.session.updateMany({
        where: { userId: session.id },
        data: { expiresAt: isExpired ? ago(1) : ago(-1) },
      });
    return { ...session, age };
  }

  beforeAll(async () => {
    h = await DuelHarness.boot();
  });

  afterAll(async () => {
    await h.prisma.gameSession.deleteMany({
      where: { participants: { some: { userId: { in: ids } } } },
    });
    await h.prisma.user.deleteMany({ where: { id: { in: ids } } });
    await h.close();
  });

  it('deletes only guests who never played and cannot return', async () => {
    const unused = await guest();
    const active = await guest({ isExpired: false });
    const today = await guest({ created: 0 });
    const member = await guest();
    const played = await guest();
    const http = request(h.server);
    const offer = await http
      .post('/solo/sessions')
      .set('Cookie', played.cookie)
      .send(NO_PREFERENCE);
    const path = `/solo/sessions/${offer.body.data.sessionId as string}`;
    const post = (action: string, body = {}) =>
      http.post(`${path}/${action}`).set('Cookie', played.cookie).send(body);
    await post('side', { side: 'home' });
    expect((await post('quit')).status).toBe(200);
    await h.prisma.user.update({
      where: { id: member.id },
      data: { isAnonymous: false },
    });
    for (const one of [unused, active, today, member, played]) await one.age();

    await h.app.get(AccountCleanupService).run();
    // Safe to repeat
    await h.app.get(AccountCleanupService).run();

    const left = await h.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true },
    });
    expect(new Set(left.map((row) => row.id))).toEqual(
      new Set([active, today, member, played].map(({ id }) => id)),
    );
    const sessions = await h.prisma.session.findMany({
      where: { userId: { in: ids } },
      select: { userId: true },
    });
    expect(sessions).toEqual([{ userId: active.id }]);
  });
});
