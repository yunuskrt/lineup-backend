import type { ConnectionRegistry } from '@/duel/connection-registry.js';
import { DuelExitService } from '@/duel/duel-exit.service.js';
import type { DuelPlayService } from '@/duel/duel-play.service.js';
import type { MatchmakingService } from '@/duel/matchmaking.service.js';

function setup(isConnected: boolean) {
  const steps: string[] = [];
  const service = new DuelExitService(
    {
      leave: (id: string) => steps.push(`forfeit ${id}`),
    } as unknown as DuelPlayService,
    {
      drop: (id: string) => steps.push(`drop ${id}`),
    } as unknown as MatchmakingService,
    {
      socketOf: (id: string) =>
        isConnected
          ? { disconnect: () => steps.push(`disconnect ${id}`) }
          : null,
    } as unknown as ConnectionRegistry,
  );
  return { service, steps };
}

describe('DuelExitService', () => {
  it('forfeits, leaves the rest, then disconnects', () => {
    const { service, steps } = setup(true);
    service.leave('u-1');
    expect(steps).toEqual(['forfeit u-1', 'drop u-1', 'disconnect u-1']);
  });

  it('works for a player with no socket', () => {
    const { service, steps } = setup(false);
    service.leave('u-1');
    expect(steps).toEqual(['forfeit u-1', 'drop u-1']);
  });
});
