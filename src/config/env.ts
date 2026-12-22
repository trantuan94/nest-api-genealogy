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
   * Serve the OpenAPI docs (`/docs`, `/docs-json`, `/docs-yaml`). Unset: on
   * everywhere but production, since no guard protects them.
   */
  OPENAPI_ENABLED: z.stringbool().optional(),

  /**
   * pino's level: the least severe written. Unset: `info` in production,
   * `silent` under test, `debug` elsewhere.
   */
  LOG_LEVEL: z
    .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'])
    .optional(),
  /**
   * `json`: one JSON object per line, for a collector. `pretty`: pino-pretty,
   * a devDependency, so never in a production image. Unset: `pretty` in
   * development, `json` elsewhere.
   */
  LOG_FORMAT: z.enum(['json', 'pretty']).optional(),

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
   * The cache's store: `redis://[:password@]host:6379[/db]`, or `rediss://`
   * for TLS. One standalone Redis shared by every instance, so a `del` on one
   * reaches them all.
   */
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  /** Every cache key is `<namespace>::<key>`, so services sharing a Redis cannot collide. */
  CACHE_NAMESPACE: z.string().min(1).default('genealogy'),
  /**
   * The default TTL of an entry, in milliseconds. Never 0 (no expiry): a
   * `del` lost to a Redis outage is reported as done, and the TTL is then
   * the only thing that ends the stale entry.
   */
  CACHE_TTL_MS: z.coerce.number().int().min(1).default(60_000),
  /** A Redis command not answered by then is a miss (a read) or skipped (a write). */
  CACHE_OPERATION_TIMEOUT_MS: z.coerce.number().int().min(1).default(250),
});

export type Env = z.infer<typeof envSchema>;
