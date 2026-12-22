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
 * - **A string is scrubbed of a `params:` section**, wherever it appears: a
 *   message copied out of a failed query carries it too.
 *
 * `req` and `res` at the top of a line are pino-http's, left to its
 * serializers, which keep only id, method, path and status.
 */

export const REDACTED_KEYS = [
  'password',
  'passwordHash',
  'secret',
  'token',
  'accessToken',
  'refreshToken',
  'apiKey',
  'authorization',
  'cookie',
  'set-cookie',
  'databaseUrl',
  'redisUrl',
];

export const CENSOR = '[REDACTED]';

const REDACTED = new Set(REDACTED_KEYS.map((key) => key.toLowerCase()));
const MAX_DEPTH = 8;
const LEFT_TO_SERIALIZERS = new Set(['req', 'res']);

/** `params: <values>` up to the stack's first frame, or the end. */
const PARAMS_SECTION = /\nparams: [\s\S]*?(?=\n\s+at |$)/g;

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
  Object.assign(safe, {
    message: scrubText(error.message),
    ...(error.stack === undefined ? {} : { stack: scrubText(error.stack) }),
    ...(typeof code === 'string' ? { code } : {}),
    ...(cause === undefined ? {} : { cause: sanitize(cause, depth + 1, seen) }),
  });
  return safe;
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
      copy[key] = REDACTED.has(key.toLowerCase())
        ? CENSOR
        : sanitize(item, depth + 1, seen);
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
      : REDACTED.has(key.toLowerCase())
        ? CENSOR
        : sanitize(item, 1, seen);
  }
  return copy;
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
      : index === 0 && arg !== null && typeof arg === 'object'
        ? sanitizeMergingObject(arg)
        : arg,
  );
  method.apply(this, sanitized);
}
