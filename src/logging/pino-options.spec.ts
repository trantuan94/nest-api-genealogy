import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { Writable } from 'node:stream';
import { pinoHttp } from 'pino-http';
import request from 'supertest';
import {
  type LoggingEnv,
  pinoHttpFor,
  pinoHttpOptionsFor,
  REQUEST_ID_HEADER,
} from './pino-options.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** pino-http with these options in front of `handle`, its lines collected. */
const serverWith = (
  handle: (
    req: IncomingMessage & { log: { info: (...args: unknown[]) => void } },
    res: ServerResponse,
  ) => void,
  env: LoggingEnv = { NODE_ENV: 'production' },
) => {
  const lines: Record<string, any>[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(JSON.parse(chunk.toString()) as Record<string, any>);
      done();
    },
  });
  const middleware = pinoHttp(pinoHttpFor(env, stream));
  const server = createServer((req, res) => {
    middleware(req, res);
    handle(req as never, res);
  });
  return { server, lines };
};

const answer =
  (status: number) =>
  (_req: unknown, res: ServerResponse): void => {
    res.statusCode = status;
    res.end('ok');
  };

describe('pinoHttpOptionsFor', () => {
  it('logs one line per request: method, path without its query, status; no header', async () => {
    const { server, lines } = serverWith(answer(200));

    await request(server)
      .get('/people?email=a@b.c')
      .set('Authorization', 'Bearer secret')
      .set('Cookie', 'sid=secret')
      .expect(200);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 30,
      msg: 'GET /people 200',
      req: { method: 'GET', path: '/people' },
      res: { statusCode: 200 },
    });
    expect(Object.keys(lines[0]!.req as object).sort()).toEqual([
      'id',
      'method',
      'path',
    ]);
    expect(JSON.stringify(lines)).not.toContain('secret');
    expect(JSON.stringify(lines)).not.toContain('a@b.c');
  });

  it('logs a 4xx as warn and a 5xx as error', async () => {
    const notFound = serverWith(answer(404));
    await request(notFound.server).get('/x').expect(404);
    const failed = serverWith(answer(503));
    await request(failed.server).post('/x').expect(503);

    expect(notFound.lines[0]).toMatchObject({ level: 40, msg: 'GET /x 404' });
    expect(failed.lines[0]).toMatchObject({ level: 50, msg: 'POST /x 503' });
  });

  it('gives each request its own id, on its lines and its response, and ignores the inbound one', async () => {
    const { server, lines } = serverWith(answer(200));

    const first = await request(server)
      .get('/')
      .set(REQUEST_ID_HEADER, 'chosen-by-caller');
    const second = await request(server).get('/');

    const id = first.headers[REQUEST_ID_HEADER] as string;
    expect(id).toMatch(UUID);
    expect(id).not.toBe(second.headers[REQUEST_ID_HEADER]);
    expect(lines[0]?.req.id).toBe(id);
  });

  it('masks credentials in what a request logs', async () => {
    const { server, lines } = serverWith((req, res) => {
      req.log.info(
        { password: 'p1', user: { token: 't1', name: 'An' } },
        'signing in',
      );
      answer(200)(req, res);
    });

    await request(server).get('/').expect(200);

    expect(lines[0]).toMatchObject({
      msg: 'signing in',
      password: '[REDACTED]',
      user: { token: '[REDACTED]', name: 'An' },
    });
  });

  it('does not log the health probes', async () => {
    const { server, lines } = serverWith(answer(503));

    await request(server).get('/health/readiness').expect(503);

    expect(lines).toEqual([]);
  });

  it.each([
    [{ NODE_ENV: 'production' }, 'info', false],
    [{ NODE_ENV: 'development' }, 'debug', true],
    [{ NODE_ENV: 'test' }, 'silent', false],
    [
      { NODE_ENV: 'production', LOG_LEVEL: 'warn', LOG_FORMAT: 'pretty' },
      'warn',
      true,
    ],
    [{ NODE_ENV: 'development', LOG_FORMAT: 'json' }, 'debug', false],
  ] as const)('%o: level %s, pretty %s', (env, level, pretty) => {
    const options = pinoHttpOptionsFor(env);
    expect(options.level).toBe(level);
    expect('transport' in options).toBe(pretty);
  });
});
