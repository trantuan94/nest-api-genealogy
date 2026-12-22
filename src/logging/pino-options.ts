import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { type DestinationStream, pino } from 'pino';
import type { Options } from 'pino-http';
import type { Env } from '../config/env.js';
import { sanitizeLogCall, withSanitizedChildren } from './log-sanitizer.js';

export type LoggingEnv = Pick<Env, 'NODE_ENV' | 'LOG_LEVEL' | 'LOG_FORMAT'>;

export const REQUEST_ID_HEADER = 'x-request-id';

/** Probes call these every few seconds; a line each would bury the rest. */
const QUIET_PREFIXES = ['/health/'];

const pathOf = (url: string | undefined): string =>
  (url ?? '').split('?')[0] ?? '';

/**
 * pino-http's options, which `nestjs-pino` turns into the application's
 * logger and its per-request middleware:
 *
 * - **One line per answered request**, `<METHOD> <path> <status>`, with
 *   `req` and `res` reduced to id, method, path and status: the query string
 *   can carry personal data, and headers carry credentials. A 5xx (or a
 *   thrown error) is `error`, a 4xx `warn`, the rest `info`. `/health/*` is
 *   not logged.
 * - **Credentials and query values never reach a line**: see
 *   `log-sanitizer.ts`.
 * - **A request id** on every line of a request (`req.id`) and on its
 *   response (`X-Request-Id`): a UUID made here. An inbound `X-Request-Id` is
 *   NOT adopted: a caller could otherwise collide their requests with
 *   someone else's in the logs.
 */
export const pinoHttpOptionsFor = (
  env: LoggingEnv,
): Options<IncomingMessage, ServerResponse> => {
  const level =
    env.LOG_LEVEL ??
    (env.NODE_ENV === 'production'
      ? 'info'
      : env.NODE_ENV === 'test'
        ? 'silent'
        : 'debug');
  const format =
    env.LOG_FORMAT ?? (env.NODE_ENV === 'development' ? 'pretty' : 'json');
  return {
    level,
    hooks: { logMethod: sanitizeLogCall },
    genReqId: (_req, res) => {
      const id = randomUUID();
      res.setHeader(REQUEST_ID_HEADER, id);
      return id;
    },
    serializers: {
      req: (req: { id: unknown; method: string; url: string }) => ({
        id: req.id,
        method: req.method,
        path: pathOf(req.url),
      }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    },
    customLogLevel: (_req, res, error) =>
      error || res.statusCode >= 500
        ? 'error'
        : res.statusCode >= 400
          ? 'warn'
          : 'info',
    customSuccessMessage: (req, res) =>
      `${req.method} ${pathOf(req.url)} ${res.statusCode}`,
    customErrorMessage: (req, res) =>
      `${req.method} ${pathOf(req.url)} ${res.statusCode}`,
    autoLogging: {
      ignore: (req) =>
        QUIET_PREFIXES.some((prefix) => pathOf(req.url).startsWith(prefix)),
    },
    ...(format === 'pretty'
      ? { transport: { target: 'pino-pretty', options: { singleLine: true } } }
      : {}),
  };
};

/**
 * What `LoggingModule` hands nestjs-pino: these options, and the root logger
 * built from them by us rather than by pino-http, so that its `child()`
 * sanitizes what it binds (`withSanitizedChildren`). `destination` is for
 * tests; the application writes to stdout.
 */
export const pinoHttpFor = (
  env: LoggingEnv,
  destination?: DestinationStream,
): Options<IncomingMessage, ServerResponse> => {
  const options = pinoHttpOptionsFor(env);
  return {
    ...options,
    logger: withSanitizedChildren(pino(options, destination as never)),
  };
};
