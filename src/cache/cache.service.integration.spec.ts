import { Redis } from 'ioredis';
import { redisOptionsFor } from '../redis/redis-options.js';
import { CacheService } from './cache.service.js';

/**
 * The service against a real Redis (`REDIS_URL`, see
 * `vitest.config.integration.ts`): the keys carry both prefixes, the TTL is
 * set, and an unreachable Redis is answered promptly, not after retries.
 */
describe('CacheService (integration)', () => {
  const prefix = `it-cache-${process.pid}:`;
  let redis: Redis;
  /** No prefix: sees, and cleans up, the full key names. */
  let raw: Redis;
  let cache: CacheService;

  beforeAll(() => {
    redis = new Redis(
      process.env.REDIS_URL!,
      redisOptionsFor({ REDIS_KEY_PREFIX: prefix }),
    );
    raw = new Redis(process.env.REDIS_URL!);
    cache = new CacheService(redis);
  });

  afterEach(async () => {
    const keys = await raw.keys(`${prefix}*`);
    if (keys.length > 0) await raw.del(...keys);
  });

  afterAll(async () => {
    await Promise.all([redis.quit(), raw.quit()]);
  });

  it('stores JSON under the service and cache prefixes, with the TTL', async () => {
    const value = { id: 'p1', names: ['An', 'Bình'] };
    await cache.through('person:p1', () => Promise.resolve(value), {
      ttlSeconds: 120,
      onOutage: 'fail',
    });

    expect(await raw.keys(`${prefix}*`)).toEqual([`${prefix}cache:person:p1`]);
    const ttl = await raw.ttl(`${prefix}cache:person:p1`);
    expect(ttl).toBeGreaterThan(110);
    expect(ttl).toBeLessThanOrEqual(120);
    await expect(
      cache.through('person:p1', () => Promise.resolve('reloaded'), {
        ttlSeconds: 120,
        onOutage: 'fail',
      }),
    ).resolves.toEqual(value);
  });

  it('evicts every key named', async () => {
    const entry = { ttlSeconds: 60, onOutage: 'fail' } as const;
    await cache.through('a', () => Promise.resolve(1), entry);
    await cache.through('b', () => Promise.resolve(2), entry);

    await cache.evict(['a', 'b'], 'fail');

    expect(await raw.keys(`${prefix}*`)).toEqual([]);
  });

  it('bypasses an unreachable Redis within its connect timeout', async () => {
    const unreachable = new Redis(
      'redis://127.0.0.1:1',
      redisOptionsFor({ REDIS_KEY_PREFIX: prefix }),
    );
    const offline = new CacheService(unreachable);
    const started = Date.now();
    try {
      await expect(
        offline.through('k', () => Promise.resolve('from source'), {
          ttlSeconds: 60,
          onOutage: 'bypass',
        }),
      ).resolves.toBe('from source');
      expect(Date.now() - started).toBeLessThan(5000);
    } finally {
      unreachable.disconnect();
    }
  });
});
