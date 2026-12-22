import type { CacheModuleOptions } from '@nestjs/cache-manager';
import { Logger } from '@nestjs/common';
import { createKeyv } from '@keyv/redis';
import type { Env } from '../config/env.js';

export type CacheEnv = Pick<
  Env,
  | 'REDIS_URL'
  | 'CACHE_NAMESPACE'
  | 'CACHE_TTL_MS'
  | 'CACHE_OPERATION_TIMEOUT_MS'
>;

const WARN_INTERVAL_MS = 5000;

/**
 * `CacheModule.registerAsync`'s options: one Redis store, through Keyv, as
 * the NestJS caching docs describe. No in-memory tier in front of it: a `del`
 * would then clear this instance's copy and leave every other instance's.
 *
 * While Redis is unreachable cache-manager never throws: a read is a miss,
 * and a write or a `del` is skipped yet answered as done. Every failure is
 * emitted as `error` instead, which is why the store MUST have a listener
 * (Keyv throws an `error` nobody listens for, ending the process); this one
 * logs at most one warning per 5 seconds.
 *
 * - `commandOptions.timeout` + `rejectInFlight`: a Redis that stops answering
 *   (a network partition, not a refused connection) would otherwise hold
 *   every cached request until it came back.
 * - `connectionTimeout`: the same bound on connecting.
 * - `preventStaleWrapWrites`: a `wrap()` that loaded before a `del` on this
 *   instance does not write its old value back after it. Another instance's
 *   `wrap()` still can; the TTL bounds that.
 * - A bounded `disconnect` (see `boundDisconnect`).
 */
export const cacheOptionsFor = (
  env: CacheEnv,
  logger: Pick<Logger, 'warn'> = new Logger('Cache'),
): CacheModuleOptions => {
  const store = createKeyv(
    {
      url: env.REDIS_URL,
      commandOptions: {
        timeout: env.CACHE_OPERATION_TIMEOUT_MS,
        rejectInFlight: true,
      },
    },
    {
      namespace: env.CACHE_NAMESPACE,
      connectionTimeout: Math.max(env.CACHE_OPERATION_TIMEOUT_MS, 1000),
    },
  );
  store.on('error', warnAtMostEvery(logger, WARN_INTERVAL_MS));
  boundDisconnect(store, DISCONNECT_TIMEOUT_MS);
  return {
    stores: [store],
    ttl: env.CACHE_TTL_MS,
    preventStaleWrapWrites: true,
  };
};

const DISCONNECT_TIMEOUT_MS = 1000;

type ClosableStore = {
  disconnect(): Promise<void>;
  store: unknown;
};

/**
 * `@nestjs/cache-manager` disconnects every store in `onApplicationShutdown`.
 * Keyv's graceful close (QUIT) waits for Redis to answer, and the command
 * timeout does not apply to it: during a partition SIGTERM would never end
 * the process. So the close gets `timeoutMs`, then the node-redis client
 * destroys the socket. Not the adapter's `disconnect(true)`: it skips a client
 * whose `isOpen` is false, which the graceful close has already set.
 */
export const boundDisconnect = (
  store: ClosableStore,
  timeoutMs: number,
): void => {
  const graceful = store.disconnect.bind(store);
  const adapter = store.store as { client: { destroy(): void } };
  store.disconnect = async () => {
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
    });
    try {
      const outcome = await Promise.race([
        graceful().then(() => 'closed' as const),
        timedOut,
      ]);
      if (outcome === 'timeout') {
        try {
          adapter.client.destroy();
        } catch {
          // Already destroyed: what the timeout was for has happened.
        }
      }
    } finally {
      clearTimeout(timer);
    }
  };
};

/**
 * One warning per interval, counting the ones it held back. The message
 * only, never the error object: a Redis error can carry the URL, password
 * included.
 */
export const warnAtMostEvery = (
  logger: Pick<Logger, 'warn'>,
  intervalMs: number,
  now: () => number = Date.now,
  what = 'Cache store failed, answering from the source',
) => {
  let last = -Infinity;
  let suppressed = 0;
  return (error: unknown): void => {
    const at = now();
    if (at - last < intervalMs) {
      suppressed += 1;
      return;
    }
    const reason = error instanceof Error ? error.message : String(error);
    const more =
      suppressed > 0 ? ` (${suppressed} more since the last warning)` : '';
    logger.warn(`${what}: ${reason}${more}`);
    last = at;
    suppressed = 0;
  };
};
