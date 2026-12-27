import { Module } from '@nestjs/common';
import { AccountCleanupService } from '@/account/account-cleanup.service.js';
import { AccountDeletionService } from '@/account/account-deletion.service.js';
import { AccountController } from '@/account/account.controller.js';
import { AuthModule } from '@/auth/auth.module.js';
import { SYSTEM_CLOCK } from '@/common/clock.js';
import { DuelModule } from '@/duel/duel.module.js';
import { SoloModule } from '@/solo/solo.module.js';

@Module({
  imports: [AuthModule, SoloModule, DuelModule],
  controllers: [AccountController],
  providers: [AccountDeletionService, AccountCleanupService, SYSTEM_CLOCK],
})
export class AccountModule {}
