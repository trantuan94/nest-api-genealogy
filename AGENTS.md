# AGENTS.md

## NestJS

This app's version of NestJS is likely newer than what you know. https://docs.nestjs.com/llms.txt indexes its documentation, with a markdown page per chapter.

The official NestJS agent skills are installed with `npx @nestjs/skills add --agent all`, which also updates them: the mistakes agents make in Nest apps, with recipes checked on the released packages. An agent loads a skill when a task matches it.

Nest has first-party packages for these, so check them before adding another library or writing your own:

- Databases: [`@nestjs/typeorm`](https://docs.nestjs.com/data/typeorm.md), [`@nestjs/drizzle`](https://docs.nestjs.com/data/drizzle.md), [`@nestjs/mongoose`](https://docs.nestjs.com/data/mongodb.md), [`@nestjs/sequelize`](https://docs.nestjs.com/data/sequelize.md).
- OpenAPI: [`@nestjs/swagger`](https://docs.nestjs.com/openapi/introduction.md). GraphQL: [`@nestjs/graphql`](https://docs.nestjs.com/graphql/quick-start.md). WebSockets: [`@nestjs/websockets`](https://docs.nestjs.com/websockets/gateways.md). Microservices: [`@nestjs/microservices`](https://docs.nestjs.com/microservices/basics.md).
- Sign-in: [`@nestjs/authentication`](https://docs.nestjs.com/security/authentication.md). Permissions: [`@nestjs/authorization`](https://docs.nestjs.com/security/authorization.md). Rate limiting: [`@nestjs/throttler`](https://docs.nestjs.com/security/rate-limiting.md).
- Configuration: [`@nestjs/config`](https://docs.nestjs.com/application/configuration.md). Caching: [`@nestjs/cache-manager`](https://docs.nestjs.com/data/caching.md). Health checks: [`@nestjs/terminus`](https://docs.nestjs.com/reliability/terminus.md). Events inside the app: [`@nestjs/event-emitter`](https://docs.nestjs.com/application/events.md).
- Email: [`@nestjs/mail`](https://docs.nestjs.com/application/mail.md). Files, S3 included: [`@nestjs/storage`](https://docs.nestjs.com/application/file-storage.md). Translations: [`@nestjs/i18n`](https://docs.nestjs.com/application/i18n.md).
- Retries, timeouts and circuit breakers: [`@nestjs/resilience`](https://docs.nestjs.com/reliability/resilience.md).
- Idempotency keys: [`@nestjs/idempotency`](https://docs.nestjs.com/reliability/idempotency.md). Transactional outbox: [`@nestjs/outbox`](https://docs.nestjs.com/reliability/outbox.md). Sending and receiving webhooks: [`@nestjs/webhooks`](https://docs.nestjs.com/http/webhooks.md).
- Queues: [`@nestjs/bullmq`](https://docs.nestjs.com/application/queues.md). Scheduled jobs: [`@nestjs/schedule`](https://docs.nestjs.com/application/task-scheduling.md).
- Running a scheduled job on one instance, and locks: [`@nestjs/locks`](https://docs.nestjs.com/reliability/locks.md). Processes that take days: [`@nestjs/workflows`](https://docs.nestjs.com/reliability/workflows.md).
- Language models, tools and agents: [`@nestjs/ai`](https://docs.nestjs.com/ai/overview.md). MCP servers: [`@nestjs/mcp`](https://docs.nestjs.com/mcp/overview.md).

Validation works with Zod, Valibot, ArkType or any other Standard Schema library, with no classes or decorator metadata: `StandardSchemaValidationPipe` with `@Body({ schema })` or `@Param('id', { schema })` (https://docs.nestjs.com/application/validation.md). `class-validator` still works, through `ValidationPipe`.

`NodeAdapter` from `@nestjs/platform-node` is the fastest HTTP adapter, ahead of Fastify (https://docs.nestjs.com/http/performance.md).

A route handler can return a web `Response`, a `ReadableStream` or an async generator, and Nest streams it as it's produced (https://docs.nestjs.com/http/streaming-responses.md).

Nest's packages are ESM only, and this project is ESM too: relative imports end in `.js`, `__dirname` doesn't exist (use `import.meta.dirname`), and tests run on Vitest, so mocks are `vi.fn()`, not `jest.fn()`.

In this project, `src/main.ts` creates the app and listens on `PORT` (3000 by default), `src/app.module.ts` is the root module that imports the others, and `AppController` and `AppService` are samples. Unit tests sit beside the code as `*.spec.ts` and the e2e test is in `test/`; Vitest runs them (`npm test`, `npm run test:e2e`, and `npm run test:integration` for the specs against PostgreSQL). `npm run typecheck` and `npm run lint` must stay clean.

When a task says how to test, follow it. When it says nothing, cover the behaviour you change with focused tests rather than adding broad e2e suites.

## CI

`.github/workflows/ci.yml` runs on every push to `develop`/`main` and every pull request, on the Node in `.nvmrc`:

- `verify`: `npm run lint`, `format:check`, `typecheck`, `npm test`, `test:e2e`, `build` (and a non-blocking `npm audit --omit=dev`). No services.
- `integration`: PostgreSQL 18 and Redis 8 as services, `npm run db:migrate` on a database that has never seen the migrations, then `npm run test:integration`.

Run the same before pushing. Before merging a pull request, both jobs pass (`gh pr checks <number>`): a cancelled or pending check is not a pass.

## Configuration and the database

Environment variables are validated once, at boot, by the Zod schema in `src/config/env.ts` (`ConfigModule.forRoot({ validationSchema })`), which reads `.env` (never committed; `.env.example` lists the variables) and then the environment. Read them through `ConfigService<Env, true>` with `get(key, { infer: true })`. A new variable is a field of that schema, not a `process.env` read at the call site.

PostgreSQL 18, through `@nestjs/drizzle` with `drizzle-orm` 1.0 (still the `rc` tag; `drizzle-kit` matches it) over one `pg` pool (`src/database/database.module.ts`). The pool connects on the first query, so the app boots with the database down and `/health/readiness` answers 503 until it is back (`/health/liveness` checks nothing). `app.enableShutdownHooks()` in `main.ts` is what lets `@nestjs/drizzle` end the pool on SIGTERM.

- **Tables** are `appSchema.table(...)` in `*.table.ts` files under `src/`, all in the `app` PostgreSQL schema, never `public`. `drizzle.config.ts` reads exactly those files and only that schema (`schemaFilter`).
- **Queries** live in repositories. Inject the database with `@InjectDrizzle() db: Database` (`src/database/database.ts`), or extend `BasePgRepository` (`src/database/base-pg.repository.ts`) for CRUD, `findPage` (OFFSET paging that always ends the sort on the id, with LIKE-escaped search and a caller sort taken only from an allow-list) and `transaction` with `afterCommit`. Inside a transaction pass `tx` to every call: `this.db` is another pooled connection, outside it.
- **Constraints, not pre-checks**: insert, and map `isUniqueViolation` (23505) to 409 and `isForeignKeyViolation` (23503) to 400 (`src/database/pg-errors.ts`). Drizzle wraps the pg error, which these read through `cause`.
- **Migrations**: after a schema change, `npm run db:generate -- --name=<what changed>`, read the generated `drizzle/<timestamp>_<name>/migration.sql`, and commit it. `npm run db:migrate` applies them in development; `npm run db:push` syncs a throwaway dev database without a migration. In production, `npm run db:migrate:prod` (`dist/migrate.js`, no drizzle-kit needed) is a release step run once before the new version starts, never at boot, where several instances would race. Ship `drizzle/` next to `dist/`.

## The cache

`@nestjs/cache-manager` with `cache-manager` 7, as the NestJS caching docs set it up: `CacheModule.registerAsync({ isGlobal: true })` in `AppModule`, its options from `cacheOptionsFor` (`src/cache/cache-options.ts`), over ONE store: Redis through Keyv (`@keyv/redis`, `REDIS_URL`, standalone). There is no in-memory tier: a `del` would then clear only this instance's copy. Keys are `CACHE_NAMESPACE::<key>`; the client connects on the first cache operation.

- **Inject `@Inject(CACHE_MANAGER) cache: Cache`** (both from `@nestjs/cache-manager`). Cache-aside is `cache.wrap(key, load, ttlMs)`: concurrent misses on one instance share one `load`. After every COMMITTED write that changes what an entry says, `cache.del(key)` / `cache.mdel(keys)` (after the transaction, e.g. from `afterCommit`). **TTLs are milliseconds**; `CACHE_TTL_MS` is the default, and never 0.
- **An outage never fails a request, and never says so**: while Redis is down or partitioned, a read is a miss (the source answers), and a `set` or `del` is skipped but resolves as done. Each operation waits at most `CACHE_OPERATION_TIMEOUT_MS`; the failures are logged at most once per 5s. So a lost `del` is only ever ended by the TTL: cache only what may be stale for one TTL, and keep that TTL short. Readiness does not check Redis, since the app serves without it.
- `preventStaleWrapWrites` stops a `wrap()` that loaded before a `del` from writing its old value back, on this instance only. Another instance's can; the TTL bounds it.
- Values are JSON in Redis: a `Date` comes back as a string, a class instance as a plain object. Never cache a credential, nor anything per user under a key that does not name the user.
- **`CacheInterceptor`** caches GET responses keyed by URL. Never on a route that answers per user or per record unless `trackBy()` puts the user in the key, nor on a route using `@Res()`.
- Shutdown: `@nestjs/cache-manager` disconnects the store in `onApplicationShutdown`; `boundDisconnect` gives that 1s before destroying the socket, since Redis's QUIT never returns during a partition.

Tests: `npm test` (unit) excludes `*.integration.spec.ts`, which `npm run test:integration` runs one file at a time against a real PostgreSQL and Redis: `DATABASE_URL`, `REDIS_URL` and `CACHE_NAMESPACE` from the environment or `.env.test.local` (gitignored), a database of its own, since the specs create and drop schemas. `npm run test:e2e` needs neither: its config supplies placeholder `DATABASE_URL` and `REDIS_URL`, which the lazy pool and cache store never dial.

## Authentication and roles

`@nestjs/authentication` + `@nestjs/authorization` (`src/auth/`, `src/users/`): HS256 access tokens signed with `JWT_SECRET` (≥ 32 bytes, no JWKS), `JWT_ACCESS_TTL` (15m), and rotating refresh tokens stored in `app.refresh_tokens` by `DrizzleRefreshTokenStore`. `AuthenticationModule` is imported before `AuthorizationModule` in `AppModule` (the app refuses to start otherwise).

- **Every route is closed by default.** No token is a 401; a signed-in user on a route that declares no check is a 403. Open a route with `@Public()` (sign-up, sign-in, refresh, sign-out, `/`, `/health/*`); a route any signed-in user may call takes `@Can.Anyone()`; everything else takes `@Can(Policy, 'ability')`.
- **Roles**: one per user, ranked `member` < `editor` < `admin` (`src/users/roles.ts`). A policy compares with `hasAtLeast(user, role)`, never `user.role === …`. The convention for the genealogy modules: reading is `member`, writing is `editor`, user administration (`UserPolicy.manage`, `/users`) is `admin`.
- **The user, its role and its status are loaded from the database on every request** (`JwtAuth.validate`), never read from claims: a role change applies to tokens already issued, and a disabled account is shut out at once. Refresh tokens are revoked on disable and on a password change; an access token lives until it expires.
- **The first account to sign up becomes an `active` admin**; every later one is a `pending` member. On a fresh deployment, sign up before exposing `/auth/sign-up`. `register` counts users under `pg_advisory_xact_lock(hashtext('users:admins'))`, which `changeRole` and `setStatus` take too: **the system never has zero active admins** (409).
- **A `pending` account signs in and holds tokens, and reaches only `@AllowPending()` routes** (`/auth/me`, the password change; the `@Public()` ones need no user). Every other route answers 403 with `errorCode: 'ACCOUNT_PENDING'`, from `PendingAccountGuard` (`src/auth/pending-account.guard.ts`), a global guard imported between `ThrottlingModule` and `AuthorizationModule` — so a genealogy route added later is closed to it without anyone remembering. It reads `request.user`, as the authorization guard does: `AuthenticationContext` holds no user yet while guards run. `hasAtLeast` also answers false for any account not `active`, a second line for a check made outside a route. `mayHoldSession` (`users.table.ts`) is the one rule for who signs in and keeps a session: not `disabled`.
- **Approval** is `/pending-accounts` (`UserPolicy.review`, editor+): `GET` lists them oldest first, `POST :id/approve { role? }` makes one `active` (`member` by default; a role above `member` is an admin's to grant, `UserPolicy.grant`, checked with `AuthorizationService.authorize`), `POST :id/reject` makes it `disabled` and revokes its refresh tokens under the session lock. Both are a conditional UPDATE `WHERE status = 'pending'`: the second of two reviewers, and any account not pending, get a 409. Its own resource, not `/users/…`: an editor reviews registrations but administers no account. An administrator cannot set `pending` by hand (`SETTABLE_STATUSES`); `PATCH /users/:id/status` to `active` approves as `member`.
- **`password_hash` leaves the database only through `UsersRepository.findCredentials` / `findCredentialsById`**: every other method projects `USER_COLUMNS`, and responses are built by `toUserResponse`. `CredentialsService.verify` checks a hash even for an unknown email, so an unknown email and a wrong password take as long and answer the same 401.
- **A session is issued and ended under `session:<userId>`** (`advisoryXactLock`, `sessionLockKey` in `src/database/pg-locks.ts`). A sign-in checks the password, then under the lock re-reads the hash and status and issues only if neither changed; a password change (a conditional UPDATE on the hash it proved, 409 otherwise) and a disable write AND `revokeAll` under it, before committing. Otherwise a sign-in proven against the old password could save its token after the revocation. Anything new that issues or ends a user's tokens takes the same lock. The refresh-token store has its own per-user and per-family locks, so a refresh in flight cannot save a token a revocation missed; the store runs on the caller's transaction when it is opened with `withAmbientTransaction` (`src/database/ambient-transaction.ts`), so a transaction that calls `TokenService` takes no second pooled connection: wrap every such transaction in it, or `DB_POOL_MAX` of them at once wait on each other until the pool's checkout timeout.
- Validation: `StandardSchemaValidationPipe` is an `APP_PIPE`, so `@Body({ schema })`, `@Query({ schema })` and `@Param('id', { schema })` validate with Zod.
- Tests: override `PasswordHasher` with `new PasswordHasher({ logN: 10 })` (the default costs ~0.3 s a hash); get tokens by signing in, or with `TokenService.issue(userId, { method: 'password' })`. `test/auth.integration.spec.ts` holds the races (the first admin, the last admin, two reviewers, a rejection meeting a sign-in) on real PostgreSQL; its `account()` helper approves in SQL, `pending()` does not; the store runs the package's contract suite.

## People and revisions

The domain's words are in [GLOSSARY.md](./GLOSSARY.md), its decisions in [docs/adr/](./docs/adr/); read both before changing the model. One instance records one clan ([ADR-0001](./docs/adr/0001-one-instance-records-one-clan.md)).

- **`/people`** (`src/people/`, `PersonPolicy`): members read, editors write (`POST`, `PATCH /:id` for the person's own fields, `PUT /:id/names` for the whole set of names), admins delete (soft, `deleted_at`) and restore (`POST /:id/restore`, 409 when not deleted). A deleted person is a 404 to every read and write but an admin's `?deleted=true` listing and its history.
- **Whereabouts** (`address`, `contact`, `SENSITIVE_FIELDS`): a member never reads them while the person lives (`PersonPolicy.readSensitive`) — in a person, a listing, or a revision's `before`/`after`. They are LEFT OUT, never nulled (`withoutSensitive`): null would say nothing is recorded. A field of the same kind added later goes in `SENSITIVE_FIELDS`.
- **Names**: `value` is the name without the surname; exactly one `isPrimary` (the schema's refine, and a partial unique index); `fullName` is surname + primary name. Search (`PeopleRepository.nameMatches`) matches any name with or without the surname, and Hán characters; it is not accent-insensitive yet.
- **Every write leaves a revision in its own transaction** ([ADR-0002](./docs/adr/0002-history-is-one-append-only-revisions-table.md)): `PeopleService.change` locks the row (`SELECT … FOR UPDATE`), reads `before`, writes, reads `after`, and calls `Revisions.record(tx, …)` — which takes the transaction as a required parameter. A write that changes nothing records nothing. The snapshot is `toPersonSnapshot`, the editor's view without timestamps. `app.revisions` is append-only by trigger (UPDATE/DELETE raise; TRUNCATE is allowed for tests). The actor and the request id (`@RequestId()`, pino-http's `X-Request-Id`) come from the controller as a `ChangeContext`.
- **The tree's shape** (`src/tree/`, in `PeopleModule`): `/unions` (a couple or a lone parent; `order` ranks `partner_a`'s unions; a recorded partner is never replaced; a union with children is not deleted), `PUT/DELETE /unions/:id/children/:personId` (`birth` at most once per person — a partial unique index — `adopted`, `step`), the shortcuts `POST /people/:id/children` and `/spouses`, and `GET /people/:id/ancestors|descendants?depth=` (≤ 10; descendants bring their partners; a deleted person is neither shown nor passed through).
- **Every structural write takes `TREE_STRUCTURE_LOCK`** (`pg-locks.ts`) before any row lock, refuses a cycle (`TreeRepository.wouldCycle`, a recursive CTE over both partners), and ends with `TreeGenerations.recompute` on the same transaction (`TreeService.structural`). A PATCH of a person's `generation` or `lineage` is structural too (`PeopleService.update`). Anything new that links people goes through `structural`.
- **Generations are computed** ([ADR-0003](./docs/adr/0003-generation-is-computed-from-the-tree.md), `computeGenerations`, a pure function with its own spec): member parent + 1 by birth or adoption, a spouse = their member partner, anyone else a root whose stored value was set by hand; a hand-set generation anywhere but a root is a 409 (`assertRoot`). Each person a recompute moves gets its own revision. A new child's or spouse's lineage is suggested once (`suggestChildLineage`, `suggestPartnerLineage`) when the body names none.
- Unions have revisions (`entity: 'union'`, `toUnionSnapshot`), readable at `/unions/:id/history` after the union is gone.
- `users.person_id` (`ON DELETE SET NULL`) is reserved: nothing reads or writes it yet.
- Tests: `test/people.integration.spec.ts` and `test/tree.integration.spec.ts` (the cycle check, the lock under two links that together close a loop, generations moving), real PostgreSQL, accounts made in SQL and tokens from `TokenService.issue`. It holds the race that the row lock settles (two changes at once chain their revisions) and that a failed revision rolls its change back.

## Events and dates

- `src/events/`, in `PeopleModule`: `GET/POST /people/:id/events` (birth, death, burial), `GET/POST /unions/:id/events` (marriage, divorce), `GET/PATCH/DELETE /events/:id`, `GET /events/:id/history` (revisions of entity `event`, kept after a delete), `GET /anniversaries?from&to`.
- **A date is kept as recorded** ([ADR-0004](./docs/adr/0004-a-date-is-kept-as-recorded.md)): calendar, year, month?, day?, leap month, qualifier, yearTo. Every rule on it is in `event-date.ts`, pure and unit-tested: `dateProblem` (ranges — lunar 1000–2199, solar to next year — a day or leap month that does not exist), `sortKeyOf` (the Julian day of the earliest day meant; ordering only, never in a response), `isExactlyBefore`, `deathLunarDay` and `anniversariesBetween` (the giỗ). Lunar conversions go through `lunar-date-ts` at UTC+7 (`VIETNAM_UTC_OFFSET`), and nowhere else.
- **An event write locks its owner's row** — the person's (the lock every person write takes) or the union's — then the event, and records its revision on the same transaction; no tree lock, since no generation moves. The lock is what makes the death-before-birth check (400, both dates exact days only) and the one-birth/one-death check hold under concurrent writes; a partial unique index backs the latter.
- **A death marks the person dead** (`PeopleService.markDeadIn`, a person revision on the same request); deleting the death leaves them dead, and `PATCH /people/:id { isLiving: true }` is a 409 while a death is recorded. A union with events is not deleted (409), as one with children is not.
- **A living person's birth is shown to a member by its year** (`withoutBirthDay`, by `PersonPolicy.readSensitive`), in a list, a read and the event's history alike.
- Tests: `src/events/event-date.spec.ts`; `test/events.integration.spec.ts` (the races the owner lock settles, the redaction, the giỗ window).

## Branches

- `src/branches/`, in `PeopleModule`: `GET /branches` (a tree: each branch with its founder, `parentId`, `memberCount` and the `branches` nested in it, siblings by `order` then name), `GET /branches/:id`, `POST` / `PATCH` (name, order, notes — the founder is fixed) / `DELETE /branches/:id`, `GET /branches/:id/history` (revisions of entity `branch`). `GET /people?branch=` keeps a branch's people, sub-branches included; `GET /people/:id` carries `branchId`, the innermost branch or null.
- **Membership is computed, never stored** ([ADR-0005](./docs/adr/0005-branch-membership-is-computed.md)): `computeMembership` (`branch-membership.ts`, pure, its own spec) over the whole loaded tree. A deleted person is walked through, as generations are, but counted and listed nowhere.
- **A founder is a lineage member in the tree** (400), founds one branch (409, unique index), and while the branch stands cannot be deleted or moved out of the lineage (409, `PeopleService`). Founding takes the founder's row lock, the lock those person writes take, so neither can slip past the other.
- Tests: `src/branches/branch-membership.spec.ts`; `test/branches.integration.spec.ts` (nesting, the filter and `branchId`, the founder rules, a branch founded as its founder is deleted).

## Rate limits

`@nestjs/throttler` (`src/throttling/`), its counts in Redis (`RedisThrottlerStorage`, keys `<CACHE_NAMESPACE>:throttle:*`, a SHA-256 of route and tracker: no address or email), so every instance shares one count. `ThrottlingModule` is imported between `AuthenticationModule` and `AuthorizationModule`: its guard runs after the user is set, which a per-user limit needs.

- **Throttlers** (`THROTTLERS`, `throttles.ts`): `default`, 100 a minute per IP and route, everywhere; `auth`, 20 per IP and route per 15 minutes, only on `@AuthThrottle()` routes (sign-in 30); `account`, 10 per account and route per 15 minutes, on `@AuthThrottle({ perAccount })` — sign-in by email AND IP (by email alone, anyone could lock its owner out), the password change by the signed-in user. An address is counted as the package counts it (`normalizeIp`): an IPv6 one by its /64, which one client holds whole. A new route that checks a credential or creates something takes `@AuthThrottle`.
- 429 with `Retry-After` (seconds), which `AppThrottlerGuard` adds: a named throttler sets only `Retry-After-<name>`.
- **Fails open**: while Redis is down, partitioned (`rejectInFlight` lets the timeout reach a command already sent) or slower than `CACHE_OPERATION_TIMEOUT_MS`, requests pass uncounted, with a warning at most every 5s. The limits do not hold during an outage; sign-in does.
- `/health/*` is `@SkipThrottle()`: an orchestrator answered 429 would take a healthy instance out.
- **`TRUST_PROXY`**: behind a proxy, set it (a hop count, or the proxy's addresses) or every client has the proxy's IP and shares its limit. Never wider than the proxies you run: a client could then pick its own `X-Forwarded-For` and escape every limit.
- Tests: the counts outlive a test; `test/auth.integration.spec.ts` deletes the `throttle` keys in `beforeEach`.

## Security headers, CSRF and CORS

Nest 12's built-ins, no helmet or cors package: `setupSecurity` (`src/security/security.ts`, called from `main.ts` right after the config is read, before Swagger and `listen`) calls `useSecurityHeaders`, `enableCsrfProtection` and `enableCors`. They share one request hook, so 404s, errors and a CSRF 403 get the headers too. `useSecurityHeaders` throws once the app has started or when called twice: an e2e spec calls `setupSecurity` before `app.init()`, once.

- **Headers**: helmet 8's defaults (CSP, HSTS, nosniff, `X-Frame-Options`, COOP/CORP, no `X-Powered-By`). Outside production the CSP drops `upgrade-insecure-requests`, which breaks Swagger UI over plain http. A route needing another header sets it with `@Header()`; never turn a header off globally for one route.
- **CSRF** (Fetch Metadata, not tokens): a POST/PUT/PATCH/DELETE a browser marks cross-site — `Sec-Fetch-Site` other than `same-origin`/`none`, else an `Origin` whose host is not `Host` — is a 403, before body parsing and guards. GET/HEAD/OPTIONS always pass, so **a GET must never change state**. A caller sending neither header (curl, a service) passes: the API authenticates by bearer token, which a browser never attaches on its own. Behind a proxy that rewrites `Host`, an older browser without `Sec-Fetch-Site` gets a 403: keep the proxy passing the original `Host`.
- **`CORS_ORIGINS`** (env, `scheme://host[:port]`, comma-separated, validated): each origin is allowed by CORS AND put in the CSRF `trustedOrigins` — Nest does not trust CORS origins on its own, and a cross-origin frontend needs both. Unset: no `enableCors` at all (its default would be `*`). No `credentials`: there is no cookie to send. `Retry-After` is exposed so a frontend can read a 429's.
- Tests: `test/security.e2e-spec.ts`. A CSRF case POSTs to a route that does not exist: refused is 403, let through is the 404.

## Logs

pino, through `nestjs-pino` (`src/logging/`): `LoggingModule` builds the logger and mounts pino-http on every route; `main.ts` installs it with `app.useLogger(app.get(Logger))`, and `bufferLogs` holds the boot's earlier lines until then. JSON per line at `info` in production, `pino-pretty` at `debug` in development, `silent` under test; `LOG_LEVEL` and `LOG_FORMAT` override (`pretty` needs the devDependency, so never in a production image). A config error at boot is still printed by Nest's default logger: there is no valid config to build pino from.

- **Log through `new Logger(MyClass.name)`** (from `@nestjs/common`), never `console`: it writes through pino, with `context` and, inside a request, its `req.id`. **Structured fields go FIRST**: `this.logger.log({ personId }, 'Person created')`. nestjs-pino reads the LAST argument as the context, so `log('Person created', { personId })` loses the object. Errors: `this.logger.error('Could not …', error.stack)`, or the `Error` itself first.
- **Every log call is sanitized** (`src/logging/log-sanitizer.ts`): every argument, through pino's `hooks.logMethod`, and every binding of `child()` / nestjs-pino's `assign()`, sanitized as live objects before pino serializes them: `pinoHttpFor` builds the root logger itself and wraps its `child` (`withSanitizedChildren`), which every descendant inherits. A key in `REDACTED_KEYS` is masked at any depth, whatever its case or separators (`DATABASE_URL` is `databaseUrl`); an error keeps only its message, stack, a string `code` and its cause — so Drizzle's `params` and a pg error's `detail` (both carry row values) never reach a line, a failed query's message being rebuilt from its SQL — and any string loses a `params:` section and everything after it. It does not know which other fields are personal: never interpolate personal data into a message, and add a credential-like key to `REDACTED_KEYS`.
- **Access log**: one line per answered request, `GET /people 200`, with `req: { id, method, path }`, `res: { statusCode }` and `responseTime`; 5xx `error`, 4xx `warn`. The path is logged WITHOUT its query string, and no header or body is logged. `/health/*` is left out.
- **Request id**: a UUID made per request, on every line of it (`req.id`) and on its response (`X-Request-Id`). An inbound `X-Request-Id` is not adopted.

## OpenAPI

`@nestjs/swagger`, as the NestJS docs set it up: `setupOpenApi` (`src/openapi/openapi.ts`, called from `main.ts` before `listen`) mounts Swagger UI at `/docs`, the document at `/docs-json` and `/docs-yaml`, built by a document factory on first request. `SwaggerModule.setup` serves outside Nest's router, so no guard protects those paths: they are served everywhere but production, unless `OPENAPI_ENABLED` says otherwise.

- **The CLI plugin is on** (`nest-cli.json`, `introspectComments`): a handler's JSDoc becomes its operation. The first paragraph is the `summary`, so keep it one short line; the explanation goes under `@remarks` (the `description`); `@throws {404} …` documents a response. DTO classes in `*.dto.ts` get their `@ApiProperty()` from their types.
- **Zod schemas document themselves**: a Zod 4 schema in `@Body({ schema })` or `@Query({ schema })` appears in the document, types, limits, `required` and `default` included, with no decorator (Standard JSON Schema). Name the request DTO type from the schema (`z.infer`), not as a second class.
- Tag each controller (`@ApiTags('people')`); declare responses the handler can give besides its 200 (`@ApiNotFoundResponse()`, …). `@HealthCheck()` documents its own 200 and 503.
- The plugin runs in `nest build` / `nest start` only, not under Vitest: a spec sees the decorators, never the comment-derived summaries.

## Production data: NestJS Observe

This app's production telemetry - traces, errors, logs and metrics - goes to [NestJS Observe](https://observe.nestjs.com). Until `ObserveModule` is registered in `src/app.module.ts`, nothing is sent: `npx @nestjs/observe link` sets it up in one step - it installs `@nestjs/observe`, wires it into the app, and writes the key pair (`OBSERVE_APP_KEY`, `OBSERVE_APP_SECRET`) to `.env`.

When a task depends on how the app behaves in production - an error users hit, a slow endpoint, a failing job, whether a release made things worse - work from that data, not from the code alone:

- The Observe MCP server answers those questions directly: errors with their traces and logs, slow operations, jobs, and what a release changed (`find_regressions`, `diff_release`). It is included on the Pro plan and above. In Claude Code: `claude mcp add observe --transport http https://observe-api.nestjs.com/mcp`, and the client opens a browser to approve. Other clients: https://www.observe.nestjs.com/documentation/mcp
- Without it, the user can open the request or error in the Observe dashboard and click **Copy agent prompt**, which hands over that page's trace, stack and logs as text.
