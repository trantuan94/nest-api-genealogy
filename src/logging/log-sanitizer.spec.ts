import { Writable } from 'node:stream';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { Logger, PinoLogger } from 'nestjs-pino';
import { CENSOR, scrubText } from './log-sanitizer.js';
import { pinoHttpFor } from './pino-options.js';

/**
 * Through the application's own path: nestjs-pino's `Logger` over pino with
 * `pinoHttpFor`'s options and root logger. Every call ends with its context, as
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
    pinoHttp: pinoHttpFor({ NODE_ENV: 'production' }, stream),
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
        config: {
          DATABASE_URL: 'postgres://u:pw@h/db',
          redis_url: 'redis://:pw@h',
          databaseUrl: 'postgres://u:pw@h/db',
          JWT_SECRET: 's1',
          REMINDERS_SECRET: 's2',
          MAIL_PASSWORD: 'p2',
        },
        transport: { auth: { user: 'giapha', pass: 'p2' } },
        headers: [
          { Authorization: 'Bearer x', 'Set-Cookie': 's=1', 'x-api-key': 'k' },
        ],
      },
      'signing in',
      'Auth',
    );

    expect(lines[0]).toMatchObject({
      msg: 'signing in',
      Password: CENSOR,
      user: { profile: { accessToken: CENSOR, name: 'An' } },
      config: {
        DATABASE_URL: CENSOR,
        redis_url: CENSOR,
        databaseUrl: CENSOR,
        JWT_SECRET: CENSOR,
        REMINDERS_SECRET: CENSOR,
        MAIL_PASSWORD: CENSOR,
      },
      transport: { auth: { user: 'giapha', pass: CENSOR } },
      headers: [
        { Authorization: CENSOR, 'Set-Cookie': CENSOR, 'x-api-key': CENSOR },
      ],
    });
  });

  it("does not let a value end the params section: a failed query's message is rebuilt", () => {
    const error = new DrizzleQueryError(
      'select * from "people" where "name" = $1',
      ['x\n    at fake (frame.js:1:1)\nan@example.com'],
    );

    logger.error(error, 'ExceptionsHandler');

    expect(lastLine()).not.toContain('an@example.com');
    expect(lastLine()).not.toContain('frame.js');
    expect(lines[0]!.err.message).toBe(
      `Failed query: select * from "people" where "name" = $1\nparams: ${CENSOR}`,
    );
    expect(lines[0]!.err.stack).toMatch(
      /^DrizzleQueryError: Failed query: [^\n]*\nparams: \[REDACTED\]\n\s+at /,
    );
  });

  it('sanitizes objects passed for the format string, %o and %j', () => {
    logger.log(
      'shown: %o %j',
      { token: 't1', name: 'An' },
      { nested: { password: 'p1' } },
      'Test',
    );

    expect(lastLine()).not.toContain('t1');
    expect(lastLine()).not.toContain('p1');
    expect(lines[0]!.msg).toContain('An');
  });

  it('sanitizes what child() binds, which no log call carries', () => {
    PinoLogger.root
      .child({ apiKey: 'k1', session: { refreshToken: 'r1' }, tenant: 't-1' })
      .info('bound');

    expect(lines[0]).toMatchObject({
      apiKey: CENSOR,
      session: { refreshToken: CENSOR },
      tenant: 't-1',
    });
  });

  it('reduces an error bound by child(), under err or any other key', () => {
    PinoLogger.root
      .child({ err: failedQuery(), error: failedQuery() })
      .child({ nested: { cause: uniqueViolation() } })
      .info('bound errors');

    expect(lastLine()).not.toContain('an@example.com');
    expect(lastLine()).not.toContain('Nguyễn Văn An');
    expect(lastLine()).not.toContain('already exists');
    expect(lines[0]).toMatchObject({
      err: { type: 'DrizzleQueryError' },
      nested: { cause: { code: '23505' } },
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
  it('cuts a params section and everything after it', () => {
    const stack =
      'Error: Failed query: select $1\nparams: one\n    at fake (x.js:1:1)\nsecret';

    expect(scrubText(stack)).toBe(
      `Error: Failed query: select $1\nparams: ${CENSOR}`,
    );
  });

  it('leaves a string with no params section alone', () => {
    expect(scrubText('Person p-1 not found')).toBe('Person p-1 not found');
  });
});
