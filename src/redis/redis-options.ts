import type { RedisOptions } from 'ioredis';
import type { Env } from '../config/env.js';

export const CONNECTION_NAME = 'nest-api-genealogy';

/**
 * - `lazyConnect`: nothing connects while the module graph is built; the
 *   first command does. Building the application (a spec, a script) opens no
 *   socket.
 * - `maxRetriesPerRequest: 1`: during an outage a command fails within one
 *   reconnect attempt instead of queueing for 20, so a cache read that
 *   bypasses does so promptly, not after seconds on every request.
 */
export const redisOptionsFor = (
  env: Pick<Env, 'REDIS_KEY_PREFIX'>,
): RedisOptions => ({
  keyPrefix: env.REDIS_KEY_PREFIX,
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  connectTimeout: 5000,
  connectionName: CONNECTION_NAME,
});
