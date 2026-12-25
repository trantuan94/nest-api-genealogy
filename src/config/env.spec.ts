import { envSchema } from './env.js';

describe('envSchema', () => {
  const DATABASE_URL = 'postgres://user:secret@localhost:5432/genealogy_db';
  const REDIS_URL = 'redis://localhost:6379';
  const JWT_SECRET = 'a'.repeat(32);
  const required = { DATABASE_URL, REDIS_URL, JWT_SECRET };

  it('applies the defaults and coerces numbers from strings', () => {
    expect(
      envSchema.parse({ ...required, PORT: '4000', DB_POOL_MAX: '5' }),
    ).toEqual({
      NODE_ENV: 'development',
      PORT: 4000,
      DATABASE_URL,
      DB_POOL_MAX: 5,
      DB_STATEMENT_TIMEOUT_MS: 30_000,
      REDIS_URL,
      CACHE_NAMESPACE: 'genealogy',
      CACHE_TTL_MS: 60_000,
      CACHE_OPERATION_TIMEOUT_MS: 250,
      JWT_SECRET,
      JWT_ACCESS_TTL: '15m',
      JWT_REFRESH_TTL: '30d',
      JWT_REFRESH_ABSOLUTE_TTL: '90d',
      REMINDERS_ENABLED: true,
      REMINDERS_CRON: '0 7 * * *',
      REMINDERS_DAYS_AHEAD: 7,
      REMINDERS_MAX_GENERATIONS: 5,
    });
  });

  it.each([
    { REMINDERS_CRON: 'every morning' },
    { REMINDERS_DAYS_AHEAD: '0' },
    { REMINDERS_MAX_GENERATIONS: '0' },
    { REMINDERS_ENABLED: 'maybe' },
  ])('refuses %o', (bad) => {
    expect(envSchema.safeParse({ ...required, ...bad }).success).toBe(false);
  });

  it('requires DATABASE_URL, REDIS_URL and JWT_SECRET', () => {
    const result = envSchema.safeParse({});
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([
      ['DATABASE_URL'],
      ['REDIS_URL'],
      ['JWT_SECRET'],
    ]);
  });

  it.each(['postgresql://u@h/db', 'postgres://u@h/db?sslmode=verify-full'])(
    'accepts %s',
    (url) => {
      expect(
        envSchema.safeParse({ ...required, DATABASE_URL: url }).success,
      ).toBe(true);
    },
  );

  it.each(['mysql://u@h/db', 'localhost:5432/db', 'not a url'])(
    'refuses %s',
    (url) => {
      expect(
        envSchema.safeParse({ ...required, DATABASE_URL: url }).success,
      ).toBe(false);
    },
  );

  it('refuses a pool of zero and a negative statement timeout', () => {
    expect(envSchema.safeParse({ ...required, DB_POOL_MAX: '0' }).success).toBe(
      false,
    );
    expect(
      envSchema.safeParse({ ...required, DB_STATEMENT_TIMEOUT_MS: '-1' })
        .success,
    ).toBe(false);
  });

  it.each(['redis://localhost:6379/2', 'rediss://:secret@cache.internal:6380'])(
    'accepts the Redis URL %s',
    (url) => {
      expect(envSchema.safeParse({ ...required, REDIS_URL: url }).success).toBe(
        true,
      );
    },
  );

  it.each(['http://localhost:6379', 'localhost:6379'])(
    'refuses the Redis URL %s',
    (url) => {
      expect(envSchema.safeParse({ ...required, REDIS_URL: url }).success).toBe(
        false,
      );
    },
  );

  it('refuses an empty namespace, a TTL of 0 (never expires) and no timeout', () => {
    for (const bad of [
      { CACHE_NAMESPACE: '' },
      { CACHE_TTL_MS: '0' },
      { CACHE_OPERATION_TIMEOUT_MS: '0' },
    ]) {
      expect(envSchema.safeParse({ ...required, ...bad }).success).toBe(false);
    }
  });

  it.each([
    ['true', true],
    ['false', false],
    ['1', true],
    ['0', false],
  ])('reads OPENAPI_ENABLED=%s as %s', (raw, expected) => {
    expect(
      envSchema.parse({ ...required, OPENAPI_ENABLED: raw }).OPENAPI_ENABLED,
    ).toBe(expected);
  });

  it('leaves OPENAPI_ENABLED unset when absent, and refuses a non-boolean', () => {
    expect(envSchema.parse(required).OPENAPI_ENABLED).toBeUndefined();
    expect(
      envSchema.safeParse({ ...required, OPENAPI_ENABLED: 'maybe' }).success,
    ).toBe(false);
  });

  it('accepts a log level and format, and refuses others', () => {
    expect(
      envSchema.parse({ ...required, LOG_LEVEL: 'warn', LOG_FORMAT: 'json' }),
    ).toMatchObject({ LOG_LEVEL: 'warn', LOG_FORMAT: 'json' });
    expect(
      envSchema.safeParse({ ...required, LOG_LEVEL: 'loud' }).success,
    ).toBe(false);
    expect(
      envSchema.safeParse({ ...required, LOG_FORMAT: 'xml' }).success,
    ).toBe(false);
  });

  it('refuses a JWT_SECRET under 32 bytes, counted in bytes not characters', () => {
    expect(
      envSchema.safeParse({ ...required, JWT_SECRET: 'a'.repeat(31) }).success,
    ).toBe(false);
    // 11 three-byte characters: 33 bytes.
    expect(
      envSchema.safeParse({ ...required, JWT_SECRET: 'ệ'.repeat(11) }).success,
    ).toBe(true);
  });

  it('accepts token lifetimes as durations, and refuses a bare number', () => {
    expect(
      envSchema.parse({
        ...required,
        JWT_ACCESS_TTL: '5m',
        JWT_REFRESH_TTL: '7d',
      }),
    ).toMatchObject({ JWT_ACCESS_TTL: '5m', JWT_REFRESH_TTL: '7d' });
    for (const ttl of ['900', '15 m', '15min', '']) {
      expect(
        envSchema.safeParse({ ...required, JWT_ACCESS_TTL: ttl }).success,
      ).toBe(false);
    }
  });

  it.each([
    ['true', true],
    ['false', false],
    ['1', 1],
    ['loopback', 'loopback'],
    ['10.0.0.0/8, 127.0.0.1', '10.0.0.0/8, 127.0.0.1'],
  ])('reads TRUST_PROXY %j as Express does', (raw, parsed) => {
    expect(envSchema.parse({ ...required, TRUST_PROXY: raw }).TRUST_PROXY).toBe(
      parsed,
    );
  });

  it('leaves TRUST_PROXY unset when absent, and refuses an empty one', () => {
    expect(envSchema.parse(required).TRUST_PROXY).toBeUndefined();
    expect(envSchema.safeParse({ ...required, TRUST_PROXY: '' }).success).toBe(
      false,
    );
  });

  it('reads CORS_ORIGINS as a list of origins, spaces and empty entries dropped', () => {
    expect(
      envSchema.parse({
        ...required,
        CORS_ORIGINS: 'https://app.example.com, http://localhost:5173,',
      }).CORS_ORIGINS,
    ).toEqual(['https://app.example.com', 'http://localhost:5173']);
  });

  it.each([
    'https://app.example.com/',
    'https://app.example.com/path',
    'app.example.com',
    'ftp://app.example.com',
    '*',
    'https://APP.example.com',
  ])('refuses the CORS origin %s, which no browser would send', (origin) => {
    expect(
      envSchema.safeParse({ ...required, CORS_ORIGINS: origin }).success,
    ).toBe(false);
  });

  it('leaves mail and reminders unset, trims PUBLIC_URL, and refuses a short REMINDERS_SECRET', () => {
    const parsed = envSchema.parse(required);
    expect(parsed.MAIL_HOST).toBeUndefined();
    expect(parsed.REMINDERS_SECRET).toBeUndefined();
    expect(
      envSchema.parse({ ...required, PUBLIC_URL: 'https://giapha.example/' })
        .PUBLIC_URL,
    ).toBe('https://giapha.example');
    expect(
      envSchema.safeParse({ ...required, PUBLIC_URL: 'ftp://giapha.example' })
        .success,
    ).toBe(false);
    expect(
      envSchema.safeParse({ ...required, REMINDERS_SECRET: 'a'.repeat(31) })
        .success,
    ).toBe(false);
    expect(envSchema.parse({ ...required, MAIL_PORT: '465' }).MAIL_PORT).toBe(
      465,
    );
  });

  it('reads a blank mail or reminders variable as unset', () => {
    const parsed = envSchema.parse({
      ...required,
      MAIL_HOST: '',
      MAIL_PORT: '',
      MAIL_USER: '',
      MAIL_PASSWORD: '',
      MAIL_FROM: '',
      PUBLIC_URL: '',
      REMINDERS_SECRET: '',
    });
    expect(parsed).toEqual(envSchema.parse(required));
  });

  it('refuses half a mail login, and REMINDERS_SECRET equal to JWT_SECRET', () => {
    const messages = (extra: object) =>
      envSchema
        .safeParse({ ...required, ...extra })
        .error?.issues.map((issue) => issue.message);
    const half = ['MAIL_USER and MAIL_PASSWORD are set together or not at all'];
    expect(messages({ MAIL_USER: 'giapha' })).toEqual(half);
    expect(messages({ MAIL_PASSWORD: 'app-password' })).toEqual(half);
    expect(
      messages({ MAIL_USER: 'giapha', MAIL_PASSWORD: 'app-password' }),
    ).toBeUndefined();
    expect(messages({ REMINDERS_SECRET: JWT_SECRET })).toEqual([
      'REMINDERS_SECRET must not be JWT_SECRET',
    ]);
    expect(messages({ REMINDERS_SECRET: 'b'.repeat(31) })).toEqual([
      'REMINDERS_SECRET must be at least 32 bytes',
    ]);
  });

  it('names the clan when told to, and treats a blank as unset', () => {
    const clan = (CLAN_NAME?: string) =>
      envSchema.parse({ ...required, CLAN_NAME }).CLAN_NAME;
    expect(clan(' dòng họ Nguyễn ')).toBe('dòng họ Nguyễn');
    expect(clan('')).toBeUndefined();
    expect(clan()).toBeUndefined();
  });
});
