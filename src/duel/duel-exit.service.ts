import { Injectable } from '@nestjs/common';
import { ConnectionRegistry } from '@/duel/connection-registry.js';
import { DuelPlayService } from '@/duel/duel-play.service.js';
import { MatchmakingService } from '@/duel/matchmaking.service.js';

// Takes a deleted player out of everything live
@Injectable()
export class DuelExitService {
  constructor(
    private readonly play: DuelPlayService,
    private readonly matchmaking: MatchmakingService,
    private readonly connections: ConnectionRegistry,
  ) {}

  leave(userId: string): void {
    // First: a drop would open the reconnect window
    this.play.leave(userId);
    this.matchmaking.drop(userId);
    this.connections.socketOf(userId)?.disconnect(true);
  }
}
