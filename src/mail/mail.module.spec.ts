import { Logger } from '@nestjs/common';
import type { Env } from '@/config/env.schema.js';
import { LogMailer } from '@/mail/log.mailer.js';
import { createMailer } from '@/mail/mail.module.js';
import type { Mailer } from '@/mail/mailer.js';
import { ResendMailer } from '@/mail/resend.mailer.js';
import { SilentMailer } from '@/mail/silent.mailer.js';

describe('createMailer', () => {
  const logger = new Logger('test');
  const env = { MAIL_FROM: 'Lineup <onboarding@resend.dev>' } as Env;
  const log = vi.spyOn(logger, 'log');
  const warn = vi.spyOn(logger, 'warn');

  beforeEach(() => {
    log.mockReset().mockImplementation(() => undefined);
    warn.mockReset().mockImplementation(() => undefined);
  });

  it('sends through Resend when a key is set', () => {
    const mailer = createMailer({ ...env, RESEND_API_KEY: 're_k' }, logger);
    expect(mailer).toBeInstanceOf(ResendMailer);
    expect(log).toHaveBeenCalledWith('Sending mail through Resend');
  });

  it.each(['development', 'test'] as const)(
    'falls back to the log, and says so, without a key in %s',
    (NODE_ENV) => {
      const mailer = createMailer({ ...env, NODE_ENV }, logger);
      expect(mailer).toBeInstanceOf(LogMailer);
      expect(warn).toHaveBeenCalledWith(
        'No RESEND_API_KEY: mail goes to the log',
      );
    },
  );

  it('turns email off, and says so once, without a key in production', () => {
    const production = { ...env, NODE_ENV: 'production' } as Env;
    const mailer = createMailer(production, logger);
    expect(mailer).toBeInstanceOf(SilentMailer);
    expect(warn.mock.calls).toEqual([['No RESEND_API_KEY: email is off']]);
  });

  it('still sends in production with a key', () => {
    const production = { ...env, NODE_ENV: 'production' } as Env;
    const mailer = createMailer(
      { ...production, RESEND_API_KEY: 're_k' },
      logger,
    );
    expect(mailer).toBeInstanceOf(ResendMailer);
  });

  it('never logs the key', () => {
    createMailer({ ...env, RESEND_API_KEY: 're_secret' }, logger);
    expect(JSON.stringify(log.mock.calls)).not.toContain('re_secret');
  });
});

describe('LogMailer', () => {
  it('logs the subject and body, never the address', async () => {
    const log = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);

    await new LogMailer().send({
      to: 'fan@lineup.gg',
      subject: 'Confirm your Lineup email',
      text: 'open http://localhost:8080/api/auth/verify-email?token=t',
      html: '<p>ignored</p>',
    });

    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain('Confirm your Lineup email');
    expect(logged).toContain('verify-email?token=t');
    expect(logged).not.toContain('fan@lineup.gg');
  });
});

describe('SilentMailer', () => {
  it('sends nothing and logs nothing', async () => {
    const levels = ['log', 'warn', 'error', 'debug', 'verbose'] as const;
    const spies = levels.map((level) =>
      vi
        .spyOn(Logger.prototype, level)
        .mockReset()
        .mockImplementation(() => undefined),
    );
    const request = vi.spyOn(globalThis, 'fetch');
    const mailer: Mailer = new SilentMailer();
    await mailer.send({
      to: 'fan@lineup.gg',
      subject: 'Confirm your Lineup email',
      text: 'open http://localhost:8080/api/auth/verify-email?token=t',
      html: '<p>ignored</p>',
    });
    for (const spy of [...spies, request]) {
      expect(spy).not.toHaveBeenCalled();
    }
  });
});
