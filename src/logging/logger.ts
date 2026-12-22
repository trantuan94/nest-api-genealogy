import { ConsoleLogger, filterLogLevels } from '@nestjs/common';
import type { Env } from '../config/env.js';

export type LoggingEnv = Pick<Env, 'NODE_ENV' | 'LOG_LEVEL' | 'LOG_FORMAT'>;

/**
 * Masked wherever they appear in a structured param or a logged object,
 * at any depth, whatever their case. A STRING message is never masked: pass
 * values as params (`logger.log('Signed in', { userId })`), never interpolate
 * one that could be a secret.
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

export const loggerOptionsFor = (env: LoggingEnv) => {
  const production = env.NODE_ENV === 'production';
  const level = env.LOG_LEVEL ?? (production ? 'log' : 'debug');
  const json = (env.LOG_FORMAT ?? (production ? 'json' : 'text')) === 'json';
  return {
    json,
    logLevels: filterLogLevels(`>=${level}`),
    redact: REDACTED_KEYS,
    prefix: 'Genealogy',
  };
};

/**
 * The application's logger, the built-in `ConsoleLogger` as the NestJS docs
 * configure it: JSON to stdout (errors to stderr) in production, readable
 * text elsewhere. `main.ts` installs it with `app.useLogger`, after the
 * config is validated; `bufferLogs` holds the lines written before then.
 */
export const loggerFor = (env: LoggingEnv): ConsoleLogger =>
  new ConsoleLogger(loggerOptionsFor(env));
