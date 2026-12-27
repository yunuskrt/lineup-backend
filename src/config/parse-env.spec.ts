import { formatEnvIssues, parseEnv } from '@/config/parse-env.js';

const DATABASE_URL = 'postgresql://lineup:secret@db.example.com/neondb';
const BETTER_AUTH_SECRET = 'k'.repeat(32);
const BETTER_AUTH_URL = 'http://localhost:8080';
const WEB_APP_URL = 'http://localhost:3000';
const MAIL_FROM = 'Lineup <onboarding@resend.dev>';
const RESEND_API_KEY = 're_test_key';
const PROXY_SECRET = 'p'.repeat(32);
// What production refuses to boot without
const PRODUCTION = {
  BETTER_AUTH_URL: 'https://api.lineup.gg',
  WEB_APP_URL: 'https://app.lineup.gg',
  PROXY_SECRET,
};
const base = {
  DATABASE_URL,
  BETTER_AUTH_SECRET,
  BETTER_AUTH_URL,
  WEB_APP_URL,
  MAIL_FROM,
};

describe('parseEnv', () => {
  it('applies defaults when optional keys are unset', () => {
    expect(parseEnv(base)).toEqual({
      success: true,
      data: {
        NODE_ENV: 'development',
        PORT: 8080,
        MATCH_POOL_INCLUDE_UNSCORED: false,
        TRUST_PROXY_HOPS: 0,
        RATE_LIMITS_ENABLED: true,
        IS_STAGING: false,
        PRO_ENABLED: false,
        ...base,
      },
    });
  });

  it('coerces PORT to a number', () => {
    const prod = {
      ...base,
      ...PRODUCTION,
      NODE_ENV: 'production',
      RESEND_API_KEY,
    };
    const result = parseEnv({ ...prod, PORT: '8090' });
    expect(result).toEqual({
      success: true,
      data: {
        ...prod,
        PORT: 8090,
        MATCH_POOL_INCLUDE_UNSCORED: false,
        TRUST_PROXY_HOPS: 0,
        RATE_LIMITS_ENABLED: true,
        IS_STAGING: false,
        PRO_ENABLED: false,
      },
    });
  });

  it('ignores keys outside the schema', () => {
    const result = parseEnv({ ...base, PATH: '/usr/bin' });
    if (!result.success) throw new Error('expected success');
    expect(result.data).not.toHaveProperty('PATH');
  });

  it.each([
    ['empty', ''],
    ['whitespace', '  '],
    ['non-numeric', 'abc'],
    ['fractional', '80.5'],
    ['zero', '0'],
    ['out of range', '65536'],
  ])('rejects a %s PORT', (_, port) => {
    const result = parseEnv({ ...base, PORT: port });
    expect(result.success).toBe(false);
    expect(!result.success && result.error.map((i) => i.key)).toEqual(['PORT']);
  });

  it('rejects an unknown NODE_ENV', () => {
    const result = parseEnv({ ...base, NODE_ENV: 'staging' });
    expect(!result.success && result.error.map((i) => i.key)).toEqual([
      'NODE_ENV',
    ]);
  });

  it('accepts both postgres URL schemes', () => {
    for (const url of [DATABASE_URL, 'postgres://u:p@localhost:5432/db']) {
      expect(parseEnv({ ...base, DATABASE_URL: url }).success).toBe(true);
    }
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['not a URL', 'neondb'],
    ['another scheme', 'mysql://u:p@localhost/db'],
  ])('rejects a %s DATABASE_URL', (_, url) => {
    const result = parseEnv({ ...base, DATABASE_URL: url });
    expect(!result.success && result.error.map((i) => i.key)).toEqual([
      'DATABASE_URL',
    ]);
  });

  it('reports every bad key at once', () => {
    const result = parseEnv({ NODE_ENV: 'staging', PORT: 'abc' });
    expect(!result.success && result.error.map((i) => i.key)).toEqual([
      'NODE_ENV',
      'PORT',
      'DATABASE_URL',
      'BETTER_AUTH_SECRET',
      'BETTER_AUTH_URL',
      'WEB_APP_URL',
    ]);
  });

  describe('mail keys', () => {
    it('keeps WEB_APP_URL as an origin', () => {
      const result = parseEnv({
        ...base,
        WEB_APP_URL: 'https://app.lineup.gg/',
      });
      expect(result.success && result.data.WEB_APP_URL).toBe(
        'https://app.lineup.gg',
      );
    });

    it.each([
      ['missing', undefined],
      ['not a URL', 'localhost:3000'],
      ['another scheme', 'ftp://localhost'],
    ])('rejects a %s WEB_APP_URL', (_, url) => {
      const result = parseEnv({ ...base, WEB_APP_URL: url });
      expect(!result.success && result.error.map((i) => i.key)).toEqual([
        'WEB_APP_URL',
      ]);
    });

    it.each(['Lineup <no-reply@lineup.gg>', 'no-reply@lineup.gg'])(
      'accepts the sender %s',
      (from) => {
        expect(parseEnv({ ...base, MAIL_FROM: from }).success).toBe(true);
      },
    );

    it.each([
      ['empty', ''],
      ['no address', 'Lineup'],
      ['an unclosed bracket', 'Lineup <no-reply@lineup.gg'],
    ])('rejects a MAIL_FROM: %s', (_, from) => {
      for (const key of [undefined, RESEND_API_KEY]) {
        const result = parseEnv({
          ...base,
          MAIL_FROM: from,
          RESEND_API_KEY: key,
        });
        expect(!result.success && result.error).toEqual([
          { key: 'MAIL_FROM', reason: 'Name <address> or address' },
        ]);
      }
    });

    it.each(['development', 'test', 'production'])(
      'needs neither mail key in %s',
      (NODE_ENV) => {
        const { MAIL_FROM: _, ...noMail } = base;
        const result = parseEnv({ ...noMail, ...PRODUCTION, NODE_ENV });
        if (!result.success) throw new Error('expected success');
        expect(result.data.MAIL_FROM).toBeUndefined();
        expect(result.data.RESEND_API_KEY).toBeUndefined();
      },
    );

    it.each(['development', 'production'])(
      'needs a sender with a key in %s',
      (NODE_ENV) => {
        const live = { ...base, ...PRODUCTION, NODE_ENV, RESEND_API_KEY };
        const result = parseEnv({ ...live, MAIL_FROM: undefined });
        expect(!result.success && result.error).toEqual([
          { key: 'MAIL_FROM', reason: 'Required with RESEND_API_KEY' },
        ]);
        expect(parseEnv(live).success).toBe(true);
      },
    );

    it('reports a missing sender with the other bad keys', () => {
      const result = parseEnv({ RESEND_API_KEY, PORT: 'abc' });
      const keys = !result.success && result.error.map((i) => i.key);
      expect(keys).toContain('PORT');
      expect(keys).toContain('MAIL_FROM');
    });

    it.each([
      ['empty', ''],
      ['not a Resend key', 'sk_live_123'],
    ])('rejects an %s RESEND_API_KEY', (_, key) => {
      const result = parseEnv({ ...base, RESEND_API_KEY: key });
      expect(!result.success && result.error.map((i) => i.key)).toEqual([
        'RESEND_API_KEY',
      ]);
    });
  });

  it.each([
    ['missing', undefined],
    ['31 characters', 'k'.repeat(31)],
  ])('rejects a %s BETTER_AUTH_SECRET', (_, secret) => {
    const result = parseEnv({ ...base, BETTER_AUTH_SECRET: secret });
    expect(!result.success && result.error.map((i) => i.key)).toEqual([
      'BETTER_AUTH_SECRET',
    ]);
  });

  it.each([
    ['missing', undefined],
    ['not a URL', 'localhost:8080'],
    ['another scheme', 'ftp://localhost'],
  ])('rejects a %s BETTER_AUTH_URL', (_, url) => {
    const result = parseEnv({ ...base, BETTER_AUTH_URL: url });
    expect(!result.success && result.error.map((i) => i.key)).toEqual([
      'BETTER_AUTH_URL',
    ]);
  });

  describe('COOKIE_DOMAIN', () => {
    const live = { ...base, ...PRODUCTION };

    it('is optional, and absent by default', () => {
      const result = parseEnv(base);
      expect(result.success && result.data.COOKIE_DOMAIN).toBeUndefined();
    });

    it.each([
      ['the shared parent', 'lineup.gg', 'lineup.gg'],
      ['a leading dot, dropped', '.lineup.gg', 'lineup.gg'],
      ['upper case, lowered', 'LineUp.GG', 'lineup.gg'],
    ])('accepts %s', (_, domain, stored) => {
      const result = parseEnv({ ...live, COOKIE_DOMAIN: domain });
      expect(result.success && result.data.COOKIE_DOMAIN).toBe(stored);
    });

    it('accepts the exact host when both URLs share it', () => {
      const same = {
        ...base,
        BETTER_AUTH_URL: 'https://lineup.gg',
        WEB_APP_URL: 'https://lineup.gg',
      };
      expect(parseEnv({ ...same, COOKIE_DOMAIN: 'lineup.gg' }).success).toBe(
        true,
      );
    });

    it.each([
      ['a domain neither host sits under', 'example.com'],
      ['a host only the API has', 'api.lineup.gg'],
      ['a lookalike suffix', 'ineup.gg'],
    ])('refuses %s', (_, domain) => {
      const result = parseEnv({ ...live, COOKIE_DOMAIN: domain });
      expect(!result.success && result.error.map((i) => i.key)).toEqual([
        'COOKIE_DOMAIN',
      ]);
    });

    it.each([
      ['a bare top-level domain', 'gg'],
      ['a URL', 'https://lineup.gg'],
      ['a port', 'lineup.gg:443'],
      ['an empty string', ''],
    ])('refuses %s as a domain', (_, domain) => {
      const result = parseEnv({ ...live, COOKIE_DOMAIN: domain });
      expect(!result.success && result.error.map((i) => i.key)).toEqual([
        'COOKIE_DOMAIN',
      ]);
    });
  });

  it('reports a bad URL on its own key, without throwing', () => {
    const result = parseEnv({
      ...base,
      ...PRODUCTION,
      BETTER_AUTH_URL: 'not a url',
      COOKIE_DOMAIN: 'lineup.gg',
    });
    expect(!result.success && result.error.map((i) => i.key)).toEqual([
      'BETTER_AUTH_URL',
    ]);
  });

  describe('https in production', () => {
    const prod = {
      ...base,
      ...PRODUCTION,
      NODE_ENV: 'production',
      RESEND_API_KEY,
    };

    it('accepts https on both URLs', () => {
      expect(parseEnv(prod).success).toBe(true);
    });

    it.each(['BETTER_AUTH_URL', 'WEB_APP_URL'])(
      'refuses plain http for %s',
      (key) => {
        const result = parseEnv({ ...prod, [key]: 'http://lineup.gg' });
        expect(!result.success && result.error).toEqual([
          { key, reason: 'Production needs https' },
        ]);
      },
    );

    it('allows plain http outside production', () => {
      expect(parseEnv({ ...base, NODE_ENV: 'development' }).success).toBe(true);
    });
  });

  describe('MATCH_POOL_INCLUDE_UNSCORED', () => {
    const prod = {
      ...base,
      ...PRODUCTION,
      NODE_ENV: 'production',
      RESEND_API_KEY,
    };

    it.each([
      ['true', true],
      ['false', false],
      ['1', true],
      ['0', false],
    ])('parses %s outside production', (raw, flag) => {
      const result = parseEnv({ ...base, MATCH_POOL_INCLUDE_UNSCORED: raw });
      expect(result.success && result.data.MATCH_POOL_INCLUDE_UNSCORED).toBe(
        flag,
      );
    });

    it.each(['', 'maybe'])('rejects %j', (raw) => {
      const result = parseEnv({ ...base, MATCH_POOL_INCLUDE_UNSCORED: raw });
      expect(!result.success && result.error.map((i) => i.key)).toEqual([
        'MATCH_POOL_INCLUDE_UNSCORED',
      ]);
    });

    it('is refused as true in production', () => {
      const result = parseEnv({ ...prod, MATCH_POOL_INCLUDE_UNSCORED: 'true' });
      expect(!result.success && result.error).toEqual([
        {
          key: 'MATCH_POOL_INCLUDE_UNSCORED',
          reason: 'Must be false in production',
        },
      ]);
    });

    it('is allowed as false in production', () => {
      const result = parseEnv({
        ...prod,
        MATCH_POOL_INCLUDE_UNSCORED: 'false',
      });
      expect(result.success).toBe(true);
    });
  });

  describe('TRUST_PROXY_HOPS', () => {
    it('coerces a hop count', () => {
      const result = parseEnv({ ...base, TRUST_PROXY_HOPS: '1' });
      expect(result.success && result.data.TRUST_PROXY_HOPS).toBe(1);
    });

    it.each(['-1', '1.5', '11', 'proxy'])('rejects %j', (raw) => {
      const result = parseEnv({ ...base, TRUST_PROXY_HOPS: raw });
      expect(!result.success && result.error.map((i) => i.key)).toEqual([
        'TRUST_PROXY_HOPS',
      ]);
    });
  });

  describe('PROXY_SECRET', () => {
    it('is optional outside production', () => {
      const result = parseEnv(base);
      expect(result.success && result.data.PROXY_SECRET).toBeUndefined();
    });

    it.each(['false', 'true'])(
      'is required in production, IS_STAGING=%s',
      (IS_STAGING) => {
        const live = { ...base, ...PRODUCTION, NODE_ENV: 'production' };
        const result = parseEnv({
          ...live,
          IS_STAGING,
          PROXY_SECRET: undefined,
        });
        expect(!result.success && result.error).toEqual([
          { key: 'PROXY_SECRET', reason: 'Required in production' },
        ]);
      },
    );

    it.each(['', 'p'.repeat(31)])('rejects a short one: %j', (secret) => {
      for (const NODE_ENV of ['development', 'production']) {
        const result = parseEnv({
          ...base,
          ...PRODUCTION,
          NODE_ENV,
          PROXY_SECRET: secret,
        });
        expect(!result.success && result.error.map((i) => i.key)).toEqual([
          'PROXY_SECRET',
        ]);
      }
    });
  });

  describe('RATE_LIMITS_ENABLED', () => {
    const prod = {
      ...base,
      ...PRODUCTION,
      NODE_ENV: 'production',
      RESEND_API_KEY,
    };

    it('may be switched off outside production', () => {
      const result = parseEnv({ ...base, RATE_LIMITS_ENABLED: 'false' });
      expect(result.success && result.data.RATE_LIMITS_ENABLED).toBe(false);
    });

    it('is refused as false in production', () => {
      const result = parseEnv({ ...prod, RATE_LIMITS_ENABLED: 'false' });
      expect(!result.success && result.error).toEqual([
        { key: 'RATE_LIMITS_ENABLED', reason: 'Must be true in production' },
      ]);
    });

    it('may be switched off on staging', () => {
      const result = parseEnv({
        ...prod,
        IS_STAGING: 'true',
        RATE_LIMITS_ENABLED: 'false',
      });
      expect(result.success && result.data.RATE_LIMITS_ENABLED).toBe(false);
    });
  });

  describe('IS_STAGING', () => {
    const staging = {
      ...base,
      ...PRODUCTION,
      NODE_ENV: 'production',
      IS_STAGING: 'true',
    };

    it('leaves the limits on by default', () => {
      const result = parseEnv(staging);
      expect(result.success && result.data.RATE_LIMITS_ENABLED).toBe(true);
    });

    it.each([
      ['MATCH_POOL_INCLUDE_UNSCORED', 'true'],
      ['BETTER_AUTH_URL', 'http://api.lineup.gg'],
      ['WEB_APP_URL', 'http://app.lineup.gg'],
    ])('loosens nothing else: %s', (key, value) => {
      const result = parseEnv({ ...staging, [key]: value });
      expect(!result.success && result.error.map((i) => i.key)).toEqual([key]);
    });

    it('rejects a value that is not a boolean', () => {
      const result = parseEnv({ ...base, IS_STAGING: 'maybe' });
      expect(!result.success && result.error.map((i) => i.key)).toEqual([
        'IS_STAGING',
      ]);
    });
  });

  describe('PRO_ENABLED', () => {
    it.each([
      ['true', true],
      ['false', false],
    ])('parses %j', (raw, expected) => {
      const result = parseEnv({ ...base, PRO_ENABLED: raw });
      expect(result.success && result.data.PRO_ENABLED).toBe(expected);
    });

    it('rejects a value that is not a boolean', () => {
      const result = parseEnv({ ...base, PRO_ENABLED: 'pro' });
      expect(!result.success && result.error.map((i) => i.key)).toEqual([
        'PRO_ENABLED',
      ]);
    });
  });

  describe('ASSET_BASE_URL', () => {
    const BUCKET = 'https://bucket.example.com/images';

    it('is optional, and absent by default', () => {
      const result = parseEnv(base);
      expect(result.success && result.data.ASSET_BASE_URL).toBeUndefined();
    });

    it.each([
      ['as given', BUCKET],
      ['without a trailing slash', `${BUCKET}/`],
    ])('keeps the base %s', (_, url) => {
      const result = parseEnv({ ...base, ASSET_BASE_URL: url });
      expect(result.success && result.data.ASSET_BASE_URL).toBe(BUCKET);
    });

    it.each([
      ['plain http', 'http://bucket.example.com/images'],
      ['a non-URL', 'images'],
      ['an empty string', ''],
    ])('refuses %s', (_, url) => {
      const result = parseEnv({ ...base, ASSET_BASE_URL: url });
      expect(!result.success && result.error.map((i) => i.key)).toEqual([
        'ASSET_BASE_URL',
      ]);
    });
  });

  describe('SENTRY_DSN', () => {
    const DSN = 'https://0a1b2c@o1.ingest.de.sentry.io/42';

    it('is optional, and absent by default', () => {
      const result = parseEnv(base);
      expect(result.success && result.data.SENTRY_DSN).toBeUndefined();
    });

    it('keeps a DSN as given', () => {
      const result = parseEnv({ ...base, SENTRY_DSN: DSN });
      expect(result.success && result.data.SENTRY_DSN).toBe(DSN);
    });

    it.each([
      ['plain http', DSN.replace('https', 'http')],
      ['no key', 'https://o1.ingest.de.sentry.io/42'],
      ['no project', DSN.replace('/42', '')],
      ['spaces around it', ` ${DSN}`],
      ['an empty string', ''],
    ])('refuses %s, without repeating it', (_, dsn) => {
      const result = parseEnv({ ...base, SENTRY_DSN: dsn });
      if (result.success) throw new Error('expected failure');
      expect(result.error.map((i) => i.key)).toEqual(['SENTRY_DSN']);
      expect(formatEnvIssues(result.error)).not.toContain('0a1b2c');
    });
  });

  it('never echoes a rejected value', () => {
    const values = {
      NODE_ENV: 'hunter2-secret',
      PORT: 'leaked-token-9f3a',
      DATABASE_URL: 'mysql://admin:s3cr3t-pw@db.internal/prod',
      BETTER_AUTH_SECRET: 'short-auth-secret-x9',
      RESEND_API_KEY: 'sk_leaked_resend_9f3a',
      PROXY_SECRET: 'short-proxy-secret-x9',
    };
    const result = parseEnv(values);
    if (result.success) throw new Error('expected failure');
    const output = formatEnvIssues(result.error);
    for (const key of Object.keys(values)) expect(output).toContain(key);
    expect(output).not.toContain(values.NODE_ENV);
    expect(output).not.toContain(values.PORT);
    expect(output).not.toContain('s3cr3t-pw');
    expect(output).not.toContain('db.internal');
    expect(output).not.toContain(values.BETTER_AUTH_SECRET);
    expect(output).not.toContain(values.RESEND_API_KEY);
    expect(output).not.toContain(values.PROXY_SECRET);
  });
});
