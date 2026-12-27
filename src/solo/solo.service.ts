import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ApiException } from '@/common/api-exception.js';
import { CLOCK, type Clock } from '@/common/clock.js';
import { ENV } from '@/config/config.module.js';
import type { Env } from '@/config/env.schema.js';
import type { User } from '@/contract/auth.js';
import type { Side } from '@/contract/common.js';
import { SOLO_DAILY_RUNS } from '@/contract/constants.js';
import type { Filters, MatchIdentity } from '@/contract/match.js';
import type {
  SoloAllowance,
  SoloGuessRequest,
  SoloGuessResponse,
  SoloMatchOffer,
  SoloSession,
  SoloStartRequest,
  SoloSummary,
} from '@/contract/solo.js';
import { startRound } from '@/game/clock.js';
import {
  applyTimed,
  createTimedGame,
  type TimedInput,
  type TimedRejection,
  type TimedStep,
} from '@/game/timed-game.js';
import {
  MATCH_IDENTITY_SELECT,
  toMatchIdentity,
} from '@/matches/match-refs.js';
import { MatchSelectorService } from '@/matches/match-selector.service.js';
import { SquadLoaderService } from '@/matches/squad-loader.service.js';
import { toGuessResult } from '@/matches/squad-views.js';
import { PrismaService } from '@/prisma/prisma.service.js';
import { isCapped, soloAllowance, utcDayStart } from '@/solo/daily-cap.js';
import { SoloPersistenceService } from '@/solo/solo-persistence.service.js';
import {
  isOver,
  isUnsaved,
  type OfferedRun,
  type PlayedRun,
  type SoloRun,
} from '@/solo/solo-run.js';
import { SoloSessionStore } from '@/solo/solo-session.store.js';
import { toSoloSession, toSoloSummary } from '@/solo/solo-views.js';

export const SOLO_MESSAGES = {
  emptyPool: 'No match fits those filters. Try widening them.',
  notFound: 'That run no longer exists.',
  sideTaken: 'A side has already been chosen for this run.',
  noSide: 'Choose a side first.',
  otherRun: 'That guess is for another run.',
  runOver: 'This run has already finished.',
  roundOver: 'That round had already ended.',
  stillPlaying: 'The run is still in progress.',
  notAllowed: 'That is not allowed in a solo run.',
  proToPick: 'Picking a match needs Pro.',
  proToPractise: 'Practice needs Pro.',
  notInGame: "That match isn't in the game.",
  dailyCap: `You've played your ${SOLO_DAILY_RUNS} solo runs today. Duels are unlimited.`,
} as const;

// Never echoes the guess (HC 2)
export function rejectionError(rejected: TimedRejection): ApiException {
  switch (rejected) {
    case 'session_over':
      return new ApiException('session_over', SOLO_MESSAGES.runOver);
    case 'round_over':
      return new ApiException('session_over', SOLO_MESSAGES.roundOver);
    default:
      return new ApiException('forbidden', SOLO_MESSAGES.notAllowed);
  }
}

@Injectable()
export class SoloService {
  private isSweeping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly selector: MatchSelectorService,
    private readonly squads: SquadLoaderService,
    private readonly store: SoloSessionStore,
    private readonly persistence: SoloPersistenceService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async start(
    user: User,
    { matchId, practice = false, ...filters }: SoloStartRequest,
  ): Promise<SoloMatchOffer> {
    // R13, R14: before the cap, whatever Free's count
    if ((practice || matchId !== undefined) && user.tier !== 'pro') {
      const message = practice
        ? SOLO_MESSAGES.proToPractise
        : SOLO_MESSAGES.proToPick;
      throw new ApiException('forbidden', message, { reason: 'pro_required' });
    }
    // First: a refusal ends no run and picks no match
    if (user.tier === 'free' && !practice) {
      const at = this.clock.now();
      this.assertUnderCap(user, await this.savedToday(user.id, at), at);
    }
    const match = await this.identityOf(
      matchId === undefined
        ? await this.pick(filters)
        : await this.picked(matchId),
    );

    const now = this.clock.now();
    await this.endOpenRun(user.id, now);
    const run: OfferedRun = {
      id: randomUUID(),
      userId: user.id,
      match,
      touchedAt: now,
      practice,
      side: null,
      squad: null,
      timed: null,
      firstRound: null,
      effects: [],
    };
    this.store.save(run);
    return {
      sessionId: run.id,
      match,
      home: match.home,
      away: match.away,
    };
  }

  async chooseSide(
    user: User,
    sessionId: string,
    side: Side,
  ): Promise<SoloSession> {
    const offer = this.offerOf(sessionId, user);
    const squad = await this.squads.load(offer.match.id, side);
    // Practice never counts toward the cap
    const isCounted = user.tier === 'free' && !offer.practice;
    // Last await: then count and claim as one step
    const saved = isCounted
      ? await this.savedToday(user.id, this.clock.now())
      : [];
    // A concurrent call may have taken it meanwhile
    this.offerOf(sessionId, user);

    const now = this.clock.now();
    if (isCounted) this.assertUnderCap(user, saved, now);
    const timed = createTimedGame(
      { mode: 'solo', squad: squad.entries, practice: offer.practice },
      now,
    );
    // Practice has no clock: an anchor for the figures
    const firstRound = timed.round ?? startRound(now);
    const run: PlayedRun = {
      ...offer,
      touchedAt: now,
      side,
      squad,
      timed,
      firstRound,
      effects: [],
      savedAt: null,
    };
    this.store.save(run);
    return toSoloSession(run);
  }

  async guess(
    user: User,
    sessionId: string,
    request: SoloGuessRequest,
  ): Promise<SoloGuessResponse> {
    if (request.sessionId !== sessionId) {
      throw new ApiException('invalid_input', SOLO_MESSAGES.otherRun);
    }
    const input: TimedInput = { kind: 'guess', seat: 0, text: request.guess };
    const { run, step } = await this.apply(user, sessionId, input);
    if (step.rejected) throw rejectionError(step.rejected);

    const resolved = step.effects.find(
      (effect) => effect.kind === 'guess_resolved',
    );
    if (!resolved) throw new Error('An accepted guess was not resolved');
    return {
      result: toGuessResult(resolved.verdict, run.squad),
      session: toSoloSession(run),
    };
  }

  async sync(user: User, sessionId: string): Promise<SoloSession> {
    const { run } = await this.apply(user, sessionId, { kind: 'tick' });
    return toSoloSession(run);
  }

  async quit(user: User, sessionId: string): Promise<SoloSummary> {
    const { run, step } = await this.apply(user, sessionId, { kind: 'quit' });
    // An ended run keeps its own end reason
    if (step.rejected && step.rejected !== 'session_over') {
      throw rejectionError(step.rejected);
    }
    return toSoloSummary(run, user.tier);
  }

  async summary(user: User, sessionId: string): Promise<SoloSummary> {
    const { run } = await this.apply(user, sessionId, { kind: 'tick' });
    if (!isOver(run)) {
      throw new ApiException('forbidden', SOLO_MESSAGES.stillPlaying);
    }
    return toSoloSummary(run, user.tier);
  }

  async allowance(user: User): Promise<SoloAllowance> {
    const now = this.clock.now();
    const saved = await this.savedToday(user.id, now);
    return soloAllowance(user.tier, this.usedToday(user.id, saved, now), now);
  }

  // Ends abandoned runs, saves them, frees memory
  async sweep(): Promise<void> {
    if (this.isSweeping) return;
    this.isSweeping = true;
    try {
      const now = this.clock.now();
      for (const { id, userId } of this.store.played()) {
        // Re-read: a request may have moved it on
        const run = this.store.get(id, userId);
        // Practice has no clock to tick and no save
        if (!run?.side || run.practice) continue;
        const tick = applyTimed(run.timed, { kind: 'tick' }, now);
        // The clock moving is not the player's touch
        await this.settle(this.record(run, tick, run.touchedAt), now);
      }
      this.store.evictIdle(now);
    } finally {
      this.isSweeping = false;
    }
  }

  // Account deleted: nothing of theirs is saved
  forget(userId: string): void {
    this.store.dropAllOf(userId);
  }

  // Shutdown: runs in play end as a quit
  endAll(): number {
    const now = this.clock.now();
    let dropped = 0;
    for (const run of this.store.open()) {
      if (this.endOpen(run, now) === null) dropped += 1;
    }
    return dropped;
  }

  unsavedCount(): number {
    return this.store.unsaved().length;
  }

  // One by one: a small server, a small pool
  async saveAll(): Promise<void> {
    for (const run of this.store.unsaved()) {
      await this.settle(run, this.clock.now());
    }
  }

  private async pick(filters: Filters): Promise<string> {
    const selection = await this.selector.select(filters);
    if ('emptyBecause' in selection) {
      throw new ApiException('empty_pool', SOLO_MESSAGES.emptyPool, {
        emptyBecause: selection.emptyBecause,
      });
    }
    return selection.matchId;
  }

  // Replays allowed: no check against history
  private async picked(matchId: string): Promise<string> {
    if (!(await this.selector.isPlayable(matchId))) {
      throw new ApiException('not_found', SOLO_MESSAGES.notInGame);
    }
    return matchId;
  }

  // Saved since UTC midnight, by side pick time
  private async savedToday(userId: string, now: number): Promise<string[]> {
    const rows = await this.prisma.gameSession.findMany({
      where: {
        mode: 'solo',
        startedAt: { gte: new Date(utcDayStart(now)) },
        participants: { some: { userId } },
      },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  // Sync: the side pick counts and claims at once
  private usedToday(
    userId: string,
    saved: readonly string[],
    now: number,
  ): number {
    const since = utcDayStart(now);
    const ids = new Set(saved);
    for (const run of this.store.played()) {
      if (run.practice) continue;
      if (run.userId === userId && run.firstRound.startedAt >= since) {
        ids.add(run.id);
      }
    }
    return ids.size;
  }

  private assertUnderCap(user: User, saved: readonly string[], now: number) {
    if (user.tier !== 'free') return;
    const used = this.usedToday(user.id, saved, now);
    const allowance = soloAllowance(user.tier, used, now);
    if (!isCapped(allowance)) return;
    throw new ApiException('forbidden', SOLO_MESSAGES.dailyCap, {
      reason: 'daily_cap',
      retryAfterMs: allowance.resetsAt - now,
    });
  }

  private async identityOf(matchId: string): Promise<MatchIdentity> {
    const match = await this.prisma.match.findUniqueOrThrow({
      where: { id: matchId },
      select: MATCH_IDENTITY_SELECT,
    });
    return toMatchIdentity(match, this.env.ASSET_BASE_URL);
  }

  // One open run per user: the old one ends
  private async endOpenRun(userId: string, now: number): Promise<void> {
    const open = this.store.activeOf(userId);
    const ended = open && this.endOpen(open, now);
    if (ended) await this.settle(ended, now);
  }

  // Null for an offer or practice: never saved
  private endOpen(run: SoloRun, now: number): PlayedRun | null {
    if (run.side === null || run.practice) {
      this.store.drop(run.id);
      return null;
    }
    const step = applyTimed(run.timed, { kind: 'quit' }, now);
    return this.record(run, step, now);
  }

  // A failed save stays unsaved for the sweep
  private async settle(run: PlayedRun, now: number): Promise<void> {
    if (!isUnsaved(run)) return;
    if (await this.persistence.save(run)) this.store.markSaved(run.id, now);
  }

  private offerOf(sessionId: string, user: User): OfferedRun {
    const run = this.store.get(sessionId, user.id);
    if (!run) throw new ApiException('not_found', SOLO_MESSAGES.notFound);
    if (run.side !== null) {
      throw new ApiException('forbidden', SOLO_MESSAGES.sideTaken);
    }
    return run;
  }

  private playedOf(sessionId: string, user: User): PlayedRun {
    const run = this.store.get(sessionId, user.id);
    if (!run) throw new ApiException('not_found', SOLO_MESSAGES.notFound);
    if (run.side === null) {
      throw new ApiException('invalid_input', SOLO_MESSAGES.noSide);
    }
    return run;
  }

  // Catch-up is kept even when the input is refused
  private async apply(user: User, sessionId: string, input: TimedInput) {
    const now = this.clock.now();
    const played = this.playedOf(sessionId, user);
    const step = applyTimed(played.timed, input, now);
    // R14: a sync or refused input isn't play
    const isRead =
      played.practice && (input.kind === 'tick' || step.rejected !== null);
    const run = this.record(played, step, isRead ? played.touchedAt : now);
    await this.settle(run, now);
    return { run, step };
  }

  private record(
    run: PlayedRun,
    step: TimedStep,
    touchedAt: number,
  ): PlayedRun {
    const next: PlayedRun = {
      ...run,
      timed: step.timed,
      effects: [...run.effects, ...step.effects],
      touchedAt,
    };
    this.store.save(next);
    return next;
  }
}
