import {
  isForeignKeyViolation,
  isUniqueViolation,
  pgErrorCode,
} from './pg-errors.js';

const pgError = (code: string) => Object.assign(new Error('pg'), { code });
/** What Drizzle throws: its own error, the driver's as `cause`. */
const wrapped = (cause: unknown) =>
  Object.assign(new Error('Failed query'), { cause });

describe('pg-errors', () => {
  it('reads the SQLSTATE from the driver error or through Drizzle’s wrapper', () => {
    expect(pgErrorCode(pgError('23505'))).toBe('23505');
    expect(pgErrorCode(wrapped(pgError('23503')))).toBe('23503');
  });

  it('ignores codes that are not a SQLSTATE', () => {
    expect(pgErrorCode(pgError('ECONNREFUSED'))).toBeUndefined();
    expect(pgErrorCode(wrapped(new Error('no code')))).toBeUndefined();
    expect(pgErrorCode(undefined)).toBeUndefined();
  });

  it('names a unique and a foreign-key violation', () => {
    expect(isUniqueViolation(wrapped(pgError('23505')))).toBe(true);
    expect(isUniqueViolation(wrapped(pgError('23503')))).toBe(false);
    expect(isForeignKeyViolation(wrapped(pgError('23503')))).toBe(true);
    expect(isForeignKeyViolation(wrapped(pgError('23505')))).toBe(false);
  });
});
