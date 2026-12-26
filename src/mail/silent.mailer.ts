import type { Mailer } from '@/mail/mailer.js';

// Production with no key: sends and logs nothing
export class SilentMailer implements Mailer {
  send(): Promise<void> {
    return Promise.resolve();
  }
}
