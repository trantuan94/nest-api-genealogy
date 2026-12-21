import { z } from 'zod';

/**
 * Every environment variable the service reads, validated once at boot by
 * `ConfigModule` (`validationSchema`): a missing or malformed value stops the
 * process before anything connects, rather than surfacing on the first query.
 *
 * Read them through `ConfigService<Env, true>`, which types `get` by key.
 */
export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),

  /**
   * `postgres://user:password@host:5432/db`. TLS is part of the URL
   * (`?sslmode=verify-full`), so the application and drizzle-kit, which both
   * read this one value, cannot connect differently.
   */
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DB_POOL_MAX: z.coerce.number().int().min(1).default(10),
  /** A statement running longer is cancelled by the server; 0 disables it. */
  DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(0).default(30_000),

  /**
   * `redis://[:password@]host:6379[/db]`, or `rediss://` for TLS. One
   * standalone Redis, shared by every replica: the cache's evictions reach
   * all of them only because the store is shared.
   */
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  /** Prepended to every key, so services sharing one Redis cannot collide. */
  REDIS_KEY_PREFIX: z.string().min(1).default('genealogy:'),
});

export type Env = z.infer<typeof envSchema>;
