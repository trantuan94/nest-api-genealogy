import { validateCronExpression } from 'cron';
import { z } from 'zod';

/** A lifetime as `@nestjs/authentication` reads it: `500ms`, `30s`, `15m`, `12h`, `30d`, `2w`. */
const duration = z
  .string()
  .regex(/^\d+(ms|s|m|h|d|w)$/, 'a duration such as 15m, 12h or 30d')
  .transform(
    (value) => value as `${number}${'ms' | 's' | 'm' | 'h' | 'd' | 'w'}`,
  );

/** A signing key, `openssl rand -base64 32`: at least 32 bytes. */
const signingKey = (name: string) =>
  z.string().refine((secret) => Buffer.byteLength(secret, 'utf8') >= 32, {
    message: `${name} must be at least 32 bytes`,
  });

/** An optional variable that may be left blank (`MAIL_USER=`): blank is unset. */
const blankable = <T extends z.ZodType>(schema: T) =>
  z
    .preprocess(
      (value) => (value === '' ? undefined : value),
      schema.optional(),
    )
    .optional();

/**
 * Every environment variable the service reads, validated once at boot by
 * `ConfigModule` (`validationSchema`): a missing or malformed value stops the
 * process before anything connects, rather than surfacing on the first query.
 *
 * Read them through `ConfigService<Env, true>`, which types `get` by key.
 */
/**
 * Express's `trust proxy`: `true`, `false`, a hop count, or addresses and
 * names (`loopback`, `10.0.0.0/8`, comma-separated).
 */
const trustProxy = z
  .string()
  .min(1)
  .transform((value): boolean | number | string =>
    value === 'true'
      ? true
      : value === 'false'
        ? false
        : /^\d+$/.test(value)
          ? Number(value)
          : value,
  );

/**
 * A comma-separated list of origins, each exactly `scheme://host[:port]`:
 * no path, no trailing slash, as a browser sends `Origin`. An entry in any
 * other form would match nothing, so it is refused rather than ignored.
 */
const origins = z
  .string()
  .transform((value) =>
    value
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry !== ''),
  )
  .pipe(
    z.array(
      z.string().refine(
        (entry) => {
          if (!URL.canParse(entry)) return false;
          const url = new URL(entry);
          return (
            (url.protocol === 'https:' || url.protocol === 'http:') &&
            url.origin === entry
          );
        },
        { message: 'an origin such as https://app.example.com' },
      ),
    ),
  );

export const envVariables = z.object({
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
   * Which proxies' `X-Forwarded-For` to believe, so `req.ip` (what the rate
   * limits count by) is the client's. Unset: none. Behind a load balancer
   * without it, every client has the proxy's address and shares its limit;
   * set too wide, a client picks its own address and escapes every limit.
   */
  TRUST_PROXY: trustProxy.optional(),
  /**
   * The browser origins of the frontends that call this API from another
   * origin. Each is allowed by CORS (it may read the responses) AND trusted
   * by the CSRF check (it may send a POST/PATCH/DELETE): a cross-origin
   * frontend needs both. Unset: no CORS headers at all (never `*`), and only
   * same-origin and non-browser callers may write.
   */
  CORS_ORIGINS: origins.optional(),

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

  /**
   * The HS256 key access tokens are signed and verified with: at least 32
   * bytes (`openssl rand -base64 32`). Never derive it from a shorter secret:
   * tokens would then be signed with a key nobody configured.
   */
  JWT_SECRET: signingKey('JWT_SECRET'),
  /** An access token's lifetime: `15m`, `1h`. Short: it outlives a sign-out. */
  JWT_ACCESS_TTL: duration.default('15m'),
  /** One refresh token's lifetime; each refresh replaces it. */
  JWT_REFRESH_TTL: duration.default('30d'),
  /** How long a sign-in can be kept alive by refreshing, however often. */
  JWT_REFRESH_ABSOLUTE_TTL: duration.default('90d'),
  /** Checked on every token when set (`iss`, `aud`). */
  JWT_ISSUER: z.string().min(1).optional(),
  JWT_AUDIENCE: z.string().min(1).optional(),

  /** The clan as its book's cover names it: `dòng họ Nguyễn Đình`. */
  CLAN_NAME: blankable(z.string().trim().max(100)),

  /**
   * The SMTP server every mail goes out through. Unset: no mail is sent
   * (`LogMailTransport` logs it instead), giỗ reminders and password resets
   * stay off, and the application still starts. `MAIL_PORT`: 465 is implicit TLS, anything
   * else upgrades with STARTTLS, required.
   */
  MAIL_HOST: blankable(z.string()),
  MAIL_PORT: blankable(z.coerce.number().int().min(1).max(65535)),
  /** Set with `MAIL_PASSWORD`, or neither for a server that asks no login. */
  MAIL_USER: blankable(z.string()),
  MAIL_PASSWORD: blankable(z.string()),
  /** The sender of every mail: `Gia phả <giapha@example.com>`. */
  MAIL_FROM: blankable(z.string()),
  /**
   * Where this API is reached from outside (`https://giapha.example.com`), to
   * build the links a mail carries. Unset, or not https: reminders and
   * password resets stay off (resets also work on http://localhost).
   */
  PUBLIC_URL: blankable(
    z.url({ protocol: /^https?$/ }).transform((url) => url.replace(/\/+$/, '')),
  ),
  /**
   * Signs the one-click unsubscribe link of a reminder: at least 32 bytes,
   * and refused if equal to `JWT_SECRET`, so neither leaks into the other. Rotating it
   * breaks the links already sent. Unset: reminders stay off.
   */
  REMINDERS_SECRET: blankable(signingKey('REMINDERS_SECRET')),
  /** `false` turns giỗ reminders off even when all they need is configured. */
  REMINDERS_ENABLED: z.stringbool().default(true),
  /** When reminders go out, Vietnam time: a cron expression, by default 7:00. */
  REMINDERS_CRON: z
    .string()
    .refine((value) => validateCronExpression(value).valid, {
      message: 'a cron expression such as 0 7 * * *',
    })
    .default('0 7 * * *'),
  /** A giỗ is reminded of from this many days before it. */
  REMINDERS_DAYS_AHEAD: z.coerce.number().int().min(1).max(60).default(7),
  /** How many generations below the deceased are still reminded. */
  REMINDERS_MAX_GENERATIONS: z.coerce.number().int().min(1).max(200).default(5),
});

/**
 * What the application validates: `envVariables`, and the rules between two
 * of them. Apart, because Zod refuses `pick` on a schema with refinements,
 * and `drizzle.config.ts` picks one variable.
 */
export const envSchema = envVariables
  .refine((env) => !env.MAIL_USER === !env.MAIL_PASSWORD, {
    path: ['MAIL_PASSWORD'],
    message: 'MAIL_USER and MAIL_PASSWORD are set together or not at all',
  })
  .refine((env) => env.REMINDERS_SECRET !== env.JWT_SECRET, {
    path: ['REMINDERS_SECRET'],
    message: 'REMINDERS_SECRET must not be JWT_SECRET',
  });

export type Env = z.infer<typeof envSchema>;
