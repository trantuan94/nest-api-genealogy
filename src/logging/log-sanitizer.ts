import type { Bindings, ChildLoggerOptions, Logger } from 'pino';

/**
 * What a log line may carry, applied to every call of the logger (pino's
 * `hooks.logMethod`, inherited by every child), before pino merges or
 * serializes anything:
 *
 * - **A credential is masked by its KEY**, at any depth and whatever its
 *   case: `{ user: { profile: { Password } } }` too. pino's own `redact`
 *   works by path, so a key one level deeper than its paths went out in
 *   clear.
 * - **An error is reduced to an allowlist** — message, stack, a string
 *   `code` and its `cause`, the same way down; pino's serializer names it. Drizzle's `DrizzleQueryError`
 *   carries the query's `params` as a field AND inside its message and stack
 *   (`Failed query: …\nparams: …`), and a pg error's `detail` echoes row
 *   values (`Key (email)=(…) already exists`); none of them is logged.
 * - **A string loses a `params:` section and all after it**: a message
 *   copied out of a failed query carries one too.
 * - **Every argument, and every binding** (`child()`, nestjs-pino's
 *   `assign()`, through `withSanitizedChildren`), goes through the same
 *   rules.
 *
 * `req` and `res` at the top of a line are pino-http's, left to its
 * serializers, which keep only id, method, path and status.
 */

export const REDACTED_KEYS = [
  'password',
  'pass',
  'passwordHash',
  'mailPassword',
  'secret',
  'jwtSecret',
  'remindersSecret',
  'token',
  'accessToken',
  'refreshToken',
  'apiKey',
  'xApiKey',
  'authorization',
  'cookie',
  'set-cookie',
  'databaseUrl',
  'redisUrl',
];

export const CENSOR = '[REDACTED]';

/** `DATABASE_URL`, `database-url` and `databaseUrl` are one key. */
const normalized = (key: string): string =>
  key.toLowerCase().replace(/[-_.\s]/g, '');
const REDACTED = new Set(REDACTED_KEYS.map(normalized));
const isRedacted = (key: string): boolean => REDACTED.has(normalized(key));
const MAX_DEPTH = 8;
const LEFT_TO_SERIALIZERS = new Set(['req', 'res']);

/**
 * A string carrying a `params:` section loses everything from it to the end:
 * the values are the caller's, so no text after them can be trusted to mark
 * where they stop.
 */
const PARAMS_SECTION = /\nparams: [\s\S]*$/;

export const scrubText = (text: string): string =>
  text.replace(PARAMS_SECTION, `\nparams: ${CENSOR}`);

type Seen = WeakSet<object>;

/**
 * The same error, with only the allowed fields: an object of its PROTOTYPE,
 * so it is still an `Error` to pino (which takes the line's `msg` from it)
 * and to its serializer (which names it by its constructor, and folds the
 * causes' messages and stacks into its own). A field set by a constructor —
 * Drizzle's `params`, pg's `detail` — is an own property, so not carried.
 */
const safeError = (error: Error, depth: number, seen: Seen): Error => {
  const code = (error as { code?: unknown }).code;
  const cause = (error as { cause?: unknown }).cause;
  const safe = Object.create(Object.getPrototypeOf(error) as object) as Error;
  const { message, stack } = safeText(error);
  Object.assign(safe, {
    message,
    ...(stack === undefined ? {} : { stack }),
    ...(typeof code === 'string' ? { code } : {}),
    ...(cause === undefined ? {} : { cause: sanitize(cause, depth + 1, seen) }),
  });
  return safe;
};

/**
 * A failed query's message is REBUILT from its SQL (`query`, placeholders
 * only), and its stack keeps the frames after the original message — never
 * cut by searching the values for a delimiter. Any other error's text is
 * scrubbed.
 */
const safeText = (error: Error): { message: string; stack?: string } => {
  const { query, params } = error as { query?: unknown; params?: unknown };
  if (typeof query !== 'string' || params === undefined) {
    return {
      message: scrubText(error.message),
      ...(error.stack === undefined ? {} : { stack: scrubText(error.stack) }),
    };
  }
  const message = `Failed query: ${query}\nparams: ${CENSOR}`;
  const at = error.stack?.indexOf(error.message) ?? -1;
  const frames =
    error.stack !== undefined && at >= 0
      ? error.stack.slice(at + error.message.length)
      : '';
  return { message, stack: `${error.name}: ${message}${frames}` };
};

const sanitize = (value: unknown, depth: number, seen: Seen): unknown => {
  if (typeof value === 'string') return scrubText(value);
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value;
  if (depth > MAX_DEPTH) return '[Truncated]';
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  try {
    if (value instanceof Error) return safeError(value, depth, seen);
    if (Array.isArray(value)) {
      return value.map((item) => sanitize(item, depth + 1, seen));
    }
    const copy: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      copy[key] = isRedacted(key) ? CENSOR : sanitize(item, depth + 1, seen);
    }
    return copy;
  } finally {
    seen.delete(value);
  }
};

/** The merging object a log call passes first: an `Error`, or fields. */
export const sanitizeMergingObject = (
  value: object,
): Record<string, unknown> => {
  const seen: Seen = new WeakSet();
  if (value instanceof Error) return { err: safeError(value, 0, seen) };
  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    copy[key] = LEFT_TO_SERIALIZERS.has(key)
      ? item
      : isRedacted(key)
        ? CENSOR
        : sanitize(item, 1, seen);
  }
  return copy;
};

/**
 * The root logger, with its `child()` sanitizing what it binds — pino-http's
 * per-request child and nestjs-pino's `assign()` included — which no log call
 * carries, so the hook never sees. Sanitized as the live objects, before pino
 * serializes them; pino's `formatters.bindings` does not reach a child. Every
 * descendant inherits the method from the root.
 */
export const withSanitizedChildren = <L extends Logger>(root: L): L => {
  // Read off the object to be called with `this` below, never bound.
  const unsanitized = Reflect.get(root, 'child') as unknown as (
    this: unknown,
    bindings: Bindings,
    options?: ChildLoggerOptions,
  ) => unknown;
  Object.defineProperty(root, 'child', {
    configurable: true,
    writable: true,
    value: function child(
      this: L,
      bindings: Bindings,
      options?: ChildLoggerOptions,
    ) {
      return unsanitized.call(
        this,
        bindings !== null && typeof bindings === 'object'
          ? sanitizeMergingObject(bindings)
          : bindings,
        options,
      );
    },
  });
  return root;
};

/** pino's `hooks.logMethod`: every argument of every log call, sanitized. */
export function sanitizeLogCall(
  this: unknown,
  args: unknown[],
  method: (...args: unknown[]) => void,
): void {
  const sanitized = args.map((arg, index) =>
    typeof arg === 'string'
      ? scrubText(arg)
      : arg === null || typeof arg !== 'object'
        ? arg
        : index === 0
          ? sanitizeMergingObject(arg)
          : sanitize(arg, 0, new WeakSet()),
  );
  method.apply(this, sanitized);
}
