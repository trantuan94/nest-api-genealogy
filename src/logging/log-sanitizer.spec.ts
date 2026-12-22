import { Writable } from 'node:stream';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { Logger, PinoLogger } from 'nestjs-pino';
import { CENSOR, scrubText } from './log-sanitizer.js';
import { pinoHttpOptionsFor } from './pino-options.js';

/**
 * Through the application's own path: nestjs-pino's `Logger` over pino with
 * `pinoHttpOptionsFor`'s options. Every call ends with its context, as
 * `new Logger(X.name)` appends it — nestjs-pino reads the LAST param as the
 * context. One logger for the file — nestjs-pino keeps
 * its root logger module-wide.
 */
const lines: Record<string, any>[] = [];
const stream = new Writable({
  write(chunk: Buffer, _encoding, done) {
    lines.push(JSON.parse(chunk.toString()) as Record<string, any>);
    done();
  },
});
const logger = new Logger(
  new PinoLogger({
    pinoHttp: [pinoHttpOptionsFor({ NODE_ENV: 'production' }), stream],
  }),
  {},
);

/** A unique violation as pg reports it, `detail` echoing the row. */
const uniqueViolation = (): Error =>
  Object.assign(new Error('duplicate key value violates unique constraint'), {
    code: '23505',
    detail: 'Key (email)=(an@example.com) already exists.',
    table: 'people',
  });

const failedQuery = () =>
  new DrizzleQueryError(
    'insert into "people" ("name", "email") values ($1, $2)',
    ['Nguyễn Văn An', 'an@example.com'],
    uniqueViolation(),
  );

const lastLine = (): string => JSON.stringify(lines.at(-1));

describe('log sanitizing', () => {
  beforeEach(() => {
    lines.length = 0;
  });

  it("keeps a failed query's values out of what Nest's exception filter logs", () => {
    // Nest 12's BaseExceptionFilter: `logger.error(exception)` through a
    // `Logger('ExceptionsHandler')`, which appends its context.
    logger.error(failedQuery(), 'ExceptionsHandler');

    expect(lines).toHaveLength(1);
    expect(lastLine()).not.toContain('an@example.com');
    expect(lastLine()).not.toContain('Nguyễn Văn An');
    expect(lines[0]).toMatchObject({
      level: 50,
      msg: expect.stringContaining('Failed query: insert into "people"'),
      err: {
        type: 'DrizzleQueryError',
        message: expect.stringContaining(
          `params: ${CENSOR}: duplicate key value violates unique constraint`,
        ),
        stack: expect.stringContaining(`params: ${CENSOR}`),
      },
    });
    expect(Object.keys(lines[0]!.err).sort()).toEqual([
      'message',
      'stack',
      'type',
    ]);
    expect(lastLine()).not.toContain('already exists');
  });

  it("keeps a database error's code, and not its detail", () => {
    logger.error(uniqueViolation(), 'ExceptionsHandler');

    expect(lines[0]!.err).toMatchObject({ type: 'Error', code: '23505' });
    expect(lines[0]!.err).not.toHaveProperty('detail');
    expect(lines[0]!.err).not.toHaveProperty('table');
  });

  it('leaves the logged error itself untouched', () => {
    const error = failedQuery();

    logger.error(error, 'ExceptionsHandler');

    expect(error.params).toEqual(['Nguyễn Văn An', 'an@example.com']);
    expect(error.message).toContain('an@example.com');
  });

  it('sanitizes an error passed as a field, and a message copied from one', () => {
    const error = failedQuery();

    logger.error({ personId: 'p-1', err: error }, error.message, 'People');

    expect(lastLine()).not.toContain('an@example.com');
    expect(lines[0]).toMatchObject({ personId: 'p-1' });
  });

  it('masks a credential by its key, at any depth, whatever its case', () => {
    logger.log(
      {
        Password: 'p1',
        user: { profile: { accessToken: 't1', name: 'An' } },
        config: { DATABASE_URL: 'kept', databaseUrl: 'postgres://u:pw@h/db' },
        headers: [{ Authorization: 'Bearer x', 'Set-Cookie': 's=1' }],
      },
      'signing in',
      'Auth',
    );

    expect(lines[0]).toMatchObject({
      msg: 'signing in',
      Password: CENSOR,
      user: { profile: { accessToken: CENSOR, name: 'An' } },
      config: { databaseUrl: CENSOR },
      headers: [{ Authorization: CENSOR, 'Set-Cookie': CENSOR }],
    });
  });

  it('logs a cycle and a deep object without failing', () => {
    const node: Record<string, unknown> = { name: 'root' };
    node.self = node;
    let deep: Record<string, unknown> = { secret: 's' };
    for (let i = 0; i < 20; i += 1) deep = { child: deep };

    logger.log({ node, deep }, 'shapes', 'Test');

    expect(lines[0]).toMatchObject({
      node: { name: 'root', self: '[Circular]' },
    });
    expect(lastLine()).toContain('[Truncated]');
    expect(lastLine()).not.toContain('"secret":"s"');
  });
});

describe('scrubText', () => {
  it('cuts a params section up to the first stack frame, multi-line values included', () => {
    const stack =
      'Error: Failed query: select $1\nparams: line one\nline two\n    at run (db.js:1:1)';

    expect(scrubText(stack)).toBe(
      `Error: Failed query: select $1\nparams: ${CENSOR}\n    at run (db.js:1:1)`,
    );
  });

  it('leaves a string with no params section alone', () => {
    expect(scrubText('Person p-1 not found')).toBe('Person p-1 not found');
  });
});
