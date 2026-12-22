import { Logger, type OnApplicationShutdown } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { createClient } from '@redis/client';
import type { Env } from '../config/env.js';
import { warnAtMostEvery } from '../cache/cache-options.js';

/** Not exported by the package's index. */
type ThrottlerStorageRecord = Awaited<
  ReturnType<ThrottlerStorage['increment']>
>;

export type ThrottlerStorageEnv = Pick<
  Env,
  'REDIS_URL' | 'CACHE_NAMESPACE' | 'CACHE_OPERATION_TIMEOUT_MS'
>;

/**
 * One fixed window per key, counted and blocked in one round trip, as the
 * package's in-memory storage counts: the hit that passes `limit` blocks the
 * key for `blockDuration`, and a block that ends starts a new window.
 *
 * KEYS[1] hits, KEYS[2] block. ARGV ttl ms, limit, blockDuration ms.
 * Answers { hits, ms to the window's end, blocked 0|1, ms to the block's end }.
 */
const INCREMENT = `
local limit = tonumber(ARGV[2])
local blockMs = redis.call('PTTL', KEYS[2])
if blockMs > 0 then
  return { limit + 1, blockMs, 1, blockMs }
end
local hits = redis.call('INCR', KEYS[1])
local ttlMs = redis.call('PTTL', KEYS[1])
if ttlMs < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttlMs = tonumber(ARGV[1])
end
local blockDuration = tonumber(ARGV[3])
if hits > limit then
  if blockDuration <= 0 then
    return { hits, ttlMs, 1, ttlMs }
  end
  redis.call('SET', KEYS[2], '1', 'PX', blockDuration)
  redis.call('DEL', KEYS[1])
  return { hits, blockDuration, 1, blockDuration }
end
return { hits, ttlMs, 0, 0 }
`;

const WARN_INTERVAL_MS = 5000;

/**
 * `@nestjs/throttler`'s counts in Redis, so every instance shares them: with
 * the default in-memory storage, N instances would allow N times the limit.
 *
 * **Fails open.** A Redis that is down, or does not answer within
 * `CACHE_OPERATION_TIMEOUT_MS`, lets the request through uncounted and logs a
 * warning at most every 5 seconds: a rate limiter that refused while Redis was
 * down would turn a Redis outage into an outage of sign-in. The price is that
 * the limits do not hold during one.
 *
 * Keys are `<CACHE_NAMESPACE>:throttle:{<key>}:hits|block`; the package's key is
 * already a SHA-256 of the route and tracker, so no address or email is stored.
 * The client connects on the first request, not at boot.
 */
export class RedisThrottlerStorage
  implements ThrottlerStorage, OnApplicationShutdown
{
  private readonly client;
  private connecting?: Promise<unknown>;
  private readonly warn: (error: unknown) => void;

  constructor(
    private readonly env: ThrottlerStorageEnv,
    logger: Pick<Logger, 'warn'> = new Logger('RateLimit'),
  ) {
    this.warn = warnAtMostEvery(
      logger,
      WARN_INTERVAL_MS,
      Date.now,
      'Rate-limit store failed, letting requests through',
    );
    this.client = createClient({
      url: env.REDIS_URL,
      // Offline, a command fails at once rather than waiting in a queue.
      disableOfflineQueue: true,
      // `rejectInFlight`: without it the timeout spares a command already
      // written, so a Redis that stops answering on an open connection
      // (a partition) would hold every limited request.
      commandOptions: {
        timeout: env.CACHE_OPERATION_TIMEOUT_MS,
        rejectInFlight: true,
      },
      socket: {
        connectTimeout: Math.max(env.CACHE_OPERATION_TIMEOUT_MS, 1000),
      },
    });
    // node-redis emits `error` on every failed (re)connect; unheard, it
    // would end the process.
    this.client.on('error', this.warn);
  }

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
  ): Promise<ThrottlerStorageRecord> {
    try {
      await this.ready();
      const base = `${this.env.CACHE_NAMESPACE}:throttle:{${key}}`;
      const [hits, expireMs, blocked, blockMs] = (await this.client.eval(
        INCREMENT,
        {
          keys: [`${base}:hits`, `${base}:block`],
          arguments: [String(ttl), String(limit), String(blockDuration)],
        },
      )) as [number, number, number, number];
      return {
        totalHits: hits,
        timeToExpire: seconds(expireMs),
        isBlocked: blocked === 1,
        timeToBlockExpire: seconds(blockMs),
      };
    } catch (error) {
      this.warn(error);
      return {
        totalHits: 0,
        timeToExpire: seconds(ttl),
        isBlocked: false,
        timeToBlockExpire: 0,
      };
    }
  }

  /** Destroys the socket: there is nothing to flush, and QUIT would wait on a partition. */
  onApplicationShutdown(): void {
    if (this.client.isOpen) this.client.destroy();
  }

  /**
   * Connects on first use, waiting at most the operation timeout. Once a
   * connection has been asked for, a client that is not ready is
   * reconnecting on its own, and the request goes through without waiting.
   */
  private async ready(): Promise<void> {
    if (this.client.isReady) return;
    if (this.connecting) throw new Error('Redis is not connected');
    this.connecting = this.client.connect().catch((error: unknown) => {
      this.connecting = undefined;
      throw error;
    });
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.connecting,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Redis is not connected')),
            this.env.CACHE_OPERATION_TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}

const seconds = (ms: number) => Math.max(0, Math.ceil(ms / 1000));
