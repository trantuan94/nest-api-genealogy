import { envSchema } from './env.js';

describe('envSchema', () => {
  const DATABASE_URL = 'postgres://user:secret@localhost:5432/genealogy_db';

  it('applies the defaults and coerces numbers from strings', () => {
    expect(
      envSchema.parse({ DATABASE_URL, PORT: '4000', DB_POOL_MAX: '5' }),
    ).toEqual({
      NODE_ENV: 'development',
      PORT: 4000,
      DATABASE_URL,
      DB_POOL_MAX: 5,
      DB_STATEMENT_TIMEOUT_MS: 30_000,
    });
  });

  it('requires DATABASE_URL', () => {
    const result = envSchema.safeParse({});
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([
      ['DATABASE_URL'],
    ]);
  });

  it.each(['postgresql://u@h/db', 'postgres://u@h/db?sslmode=verify-full'])(
    'accepts %s',
    (url) => {
      expect(envSchema.safeParse({ DATABASE_URL: url }).success).toBe(true);
    },
  );

  it.each(['mysql://u@h/db', 'localhost:5432/db', 'not a url'])(
    'refuses %s',
    (url) => {
      expect(envSchema.safeParse({ DATABASE_URL: url }).success).toBe(false);
    },
  );

  it('refuses a pool of zero and a negative statement timeout', () => {
    expect(
      envSchema.safeParse({ DATABASE_URL, DB_POOL_MAX: '0' }).success,
    ).toBe(false);
    expect(
      envSchema.safeParse({ DATABASE_URL, DB_STATEMENT_TIMEOUT_MS: '-1' })
        .success,
    ).toBe(false);
  });
});
