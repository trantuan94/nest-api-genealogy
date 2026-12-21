import { APPLICATION_NAME, poolConfigFor } from './pool-config.js';

describe('poolConfigFor', () => {
  const env = {
    DATABASE_URL: 'postgres://user:secret@db:5432/genealogy_db',
    DB_POOL_MAX: 7,
    DB_STATEMENT_TIMEOUT_MS: 15_000,
  };

  it('connects with the URL and bounds the pool and its waits', () => {
    expect(poolConfigFor(env)).toEqual({
      connectionString: env.DATABASE_URL,
      max: 7,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 15_000,
      application_name: APPLICATION_NAME,
    });
  });

  it('sets no statement timeout for 0', () => {
    expect(
      poolConfigFor({ ...env, DB_STATEMENT_TIMEOUT_MS: 0 }).statement_timeout,
    ).toBeUndefined();
  });
});
