import { Inject, Injectable, Logger } from '@nestjs/common';
import { REDIS_CLIENT, type RedisClient } from '../redis/redis.module.js';

const KEY_PREFIX = 'cache:';

/**
 * What a call does when Redis is unreachable. It is stated at every call,
 * because it is a decision about the DATA, not the store:
 *
 * - `bypass`: the read goes to its source and the eviction is skipped, logged
 *   as a warning. Right for a value that may be stale for one TTL.
 * - `fail`: the error propagates and the request fails. Right where an entry
 *   left behind by a missed eviction would be wrong for longer than anyone
 *   accepts.
 *
 * Neither falls back to process memory: an eviction reaches every replica
 * only because the store is SHARED.
 */
export type CacheOutage = 'bypass' | 'fail';

export interface CacheEntry {
  /** A backstop, not the invalidation: evict on every write that changes the value. */
  ttlSeconds: number;
  onOutage: CacheOutage;
}

/**
 * Cache-aside over the shared Redis. Values are JSON, so a `Date` comes back
 * as a string: cache plain data.
 *
 * - `through(key, load, entry)` answers the cached value, or loads, stores
 *   and answers it.
 * - `evict(keys, onOutage)` after a COMMITTED write that changes what an
 *   entry says.
 *
 * A read that loaded before a write committed can store the old value after
 * that write evicted; the TTL bounds how long. Never cache a credential, or
 * anything for which that window is not acceptable.
 */
@Injectable()
export class CacheService {
  private readonly logger = new Logger(CacheService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: RedisClient) {}

  async through<T>(
    key: string,
    load: () => Promise<T>,
    { ttlSeconds, onOutage }: CacheEntry,
  ): Promise<T> {
    let raw: string | null;
    try {
      raw = await this.redis.get(KEY_PREFIX + key);
    } catch (error) {
      // The store is down: storing would fail too, so the load is all there is.
      this.outage(error, onOutage, `read ${key}`);
      return load();
    }
    if (raw !== null) return JSON.parse(raw) as T;
    const value = await load();
    // `undefined` has no JSON form; it is answered, never stored.
    if (value === undefined) return value;
    try {
      await this.redis.set(
        KEY_PREFIX + key,
        JSON.stringify(value),
        'EX',
        ttlSeconds,
      );
    } catch (error) {
      this.outage(error, onOutage, `store ${key}`);
    }
    return value;
  }

  async evict(keys: string[], onOutage: CacheOutage): Promise<void> {
    if (keys.length === 0) return;
    try {
      await this.redis.del(...keys.map((key) => KEY_PREFIX + key));
    } catch (error) {
      this.outage(error, onOutage, `evict ${keys.join(', ')}`);
    }
  }

  private outage(error: unknown, onOutage: CacheOutage, what: string): void {
    if (onOutage === 'fail') throw error;
    const reason = error instanceof Error ? error.message : String(error);
    this.logger.warn(`Cache: could not ${what}, bypassed: ${reason}`);
  }
}
