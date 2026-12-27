import { Injectable } from '@nestjs/common';
import { AuthFlowService, type WithCookies } from '@/auth/auth-flow.service.js';
import { ApiException } from '@/common/api-exception.js';
import type { DeleteAccountRequest, User } from '@/contract/auth.js';
import { DuelExitService } from '@/duel/duel-exit.service.js';
import type { Prisma } from '@/generated/prisma/client.js';
import { PrismaService } from '@/prisma/prisma.service.js';
import { SoloService } from '@/solo/solo.service.js';
import { ERASED_TEXT } from '@/users/live-users.js';

export const WRONG_PASSWORD = 'That password is incorrect.';

// Hundreds of runs may cascade; Prisma allows 5 s
const DELETE_TIMEOUT_MS = 20_000;

const wrongPassword = () => new ApiException('invalid_input', WRONG_PASSWORD);

// Solo games go; duels stay, without the player (D1)
async function erase(
  tx: Prisma.TransactionClient,
  { id: userId, isGuest }: User,
): Promise<void> {
  // Waits for a save of theirs that is running
  const [row] = await tx.$queryRaw<{ is_anonymous: boolean }[]>`
    SELECT is_anonymous FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
  // A second click: already gone
  if (!row) return;
  // Upgraded meanwhile: now there is a password
  if (isGuest && !row.is_anonymous) throw wrongPassword();

  await tx.gameSession.deleteMany({
    where: { mode: 'solo', participants: { some: { userId } } },
  });
  // Before the seat lets go of the user
  await tx.guess.updateMany({
    where: { round: { participant: { userId } } },
    data: { text: ERASED_TEXT },
  });
  await tx.gameParticipant.updateMany({
    where: { userId },
    data: { userId: null },
  });
  // Sessions, password and stats cascade
  await tx.user.delete({ where: { id: userId }, select: { id: true } });
}

@Injectable()
export class AccountDeletionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthFlowService,
    private readonly solo: SoloService,
    private readonly duels: DuelExitService,
  ) {}

  async delete(
    user: User,
    { password }: DeleteAccountRequest,
    headers: Headers,
  ): Promise<WithCookies<null>> {
    if (!user.isGuest) await this.assertPassword(user.id, password);
    await this.prisma.$transaction((tx) => erase(tx, user), {
      timeout: DELETE_TIMEOUT_MS,
    });
    // Only now: a failed deletion costs no game
    this.solo.forget(user.id);
    this.duels.leave(user.id);
    return this.auth.signOut(headers);
  }

  private async assertPassword(
    userId: string,
    password: string | undefined,
  ): Promise<void> {
    if (!password) throw wrongPassword();
    if (!(await this.auth.isPasswordOf(userId, password))) {
      throw wrongPassword();
    }
  }
}
