/**
 * The SQLSTATE of a failed query. Drizzle wraps the driver's error in its own
 * (`DrizzleQueryError`, with the pg error as `cause`), so the chain is walked.
 */
export const pgErrorCode = (error: unknown): string | undefined => {
  for (let current = error, depth = 0; current && depth < 3; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
};

/**
 * 23505. A uniqueness rule is a real constraint: insert, and map this to a
 * 409. A lookup first lets two concurrent requests both pass it.
 */
export const isUniqueViolation = (error: unknown): boolean =>
  pgErrorCode(error) === '23505';

/** 23503: the referenced row does not exist (or a referencing row still does). */
export const isForeignKeyViolation = (error: unknown): boolean =>
  pgErrorCode(error) === '23503';
