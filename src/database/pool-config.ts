import type { PoolConfig } from 'pg';
import type { Env } from '../config/env.js';

export type DatabaseEnv = Pick<
  Env,
  'DATABASE_URL' | 'DB_POOL_MAX' | 'DB_STATEMENT_TIMEOUT_MS'
>;

/** Names the service in `pg_stat_activity`. */
export const APPLICATION_NAME = 'nest-api-genealogy';

/**
 * The one translation of configuration into pg pool options, used by the
 * application's pool and by the production migrator, so both reach the same
 * database the same way.
 */
export const poolConfigFor = (env: DatabaseEnv): PoolConfig => ({
  connectionString: env.DATABASE_URL,
  max: env.DB_POOL_MAX,
  // A connection attempt that hangs must fail, not queue every request.
  connectionTimeoutMillis: 5_000,
  idleTimeoutMillis: 30_000,
  statement_timeout: env.DB_STATEMENT_TIMEOUT_MS || undefined,
  application_name: APPLICATION_NAME,
});
