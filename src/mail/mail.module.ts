import { Logger, Module } from '@nestjs/common';
import { ENV } from '@/config/config.module.js';
import type { Env } from '@/config/env.schema.js';
import { LogMailer } from '@/mail/log.mailer.js';
import { MAILER, type Mailer } from '@/mail/mailer.js';
import { ResendMailer } from '@/mail/resend.mailer.js';
import { SilentMailer } from '@/mail/silent.mailer.js';

export function createMailer(env: Env, logger = new Logger('Mail')): Mailer {
  // The schema requires the sender with a key
  if (env.RESEND_API_KEY && env.MAIL_FROM) {
    logger.log('Sending mail through Resend');
    return new ResendMailer(env.RESEND_API_KEY, env.MAIL_FROM);
  }
  if (env.NODE_ENV === 'production') {
    logger.warn('No RESEND_API_KEY: email is off');
    return new SilentMailer();
  }
  logger.warn('No RESEND_API_KEY: mail goes to the log');
  return new LogMailer();
}

@Module({
  providers: [{ provide: MAILER, inject: [ENV], useFactory: createMailer }],
  exports: [MAILER],
})
export class MailModule {}
