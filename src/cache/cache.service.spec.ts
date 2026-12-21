import { Logger } from '@nestjs/common';
import type { RedisClient } from '../redis/redis.module.js';
import { CacheService } from './cache.service.js';

/** The three commands the service uses, over a Map, with an outage switch. */
class FakeRedis {
  readonly store = new Map<string, { value: string; ttl: number }>();
  down = false;

  get(key: string) {
    return this.answer(() => this.store.get(key)?.value ?? null);
  }

  set(key: string, value: string, _ex: 'EX', ttl: number) {
    return this.answer(() => {
      this.store.set(key, { value, ttl });
      return 'OK';
    });
  }

  del(...keys: string[]) {
    return this.answer(
      () => keys.filter((key) => this.store.delete(key)).length,
    );
  }

  asClient(): RedisClient {
    return this as unknown as RedisClient;
  }

  private answer<T>(result: () => T): Promise<T> {
    return this.down
      ? Promise.reject(new Error('Connection is closed.'))
      : Promise.resolve(result());
  }
}

const setup = () => {
  const redis = new FakeRedis();
  const cache = new CacheService(redis.asClient());
  let loads = 0;
  const load = (value: unknown) => () => {
    loads += 1;
    return Promise.resolve(value);
  };
  return { redis, cache, load, loads: () => loads };
};

const bypass = { ttlSeconds: 60, onOutage: 'bypass' } as const;
const fail = { ttlSeconds: 60, onOutage: 'fail' } as const;

describe('CacheService', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads once, then answers from the store until evicted', async () => {
    const { cache, load, loads } = setup();
    expect(await cache.through('k', load({ n: 1 }), fail)).toEqual({ n: 1 });
    expect(await cache.through('k', load({ n: 2 }), fail)).toEqual({ n: 1 });
    expect(loads()).toBe(1);
    await cache.evict(['k'], 'fail');
    expect(await cache.through('k', load({ n: 3 }), fail)).toEqual({ n: 3 });
  });

  it('stores under its own prefix, with the entry’s TTL', async () => {
    const { redis, cache, load } = setup();
    await cache.through('person:1', load({ id: 1 }), {
      ttlSeconds: 300,
      onOutage: 'fail',
    });
    expect(redis.store.get('cache:person:1')).toEqual({
      value: '{"id":1}',
      ttl: 300,
    });
  });

  it('stores a falsy value as an answer, and never stores undefined', async () => {
    const { cache, load, loads } = setup();
    await cache.through('zero', load(0), fail);
    expect(await cache.through('zero', load(9), fail)).toBe(0);
    await cache.through('null', load(null), fail);
    expect(await cache.through('null', load(9), fail)).toBeNull();
    await cache.through('none', load(undefined), fail);
    expect(await cache.through('none', load('later'), fail)).toBe('later');
    expect(loads()).toBe(4);
  });

  it('evicts several keys, and nothing for none', async () => {
    const { redis, cache, load } = setup();
    await cache.through('a', load(1), fail);
    await cache.through('b', load(2), fail);
    await cache.evict(['a', 'b'], 'fail');
    expect(redis.store.size).toBe(0);
    redis.down = true;
    await expect(cache.evict([], 'fail')).resolves.toBeUndefined();
  });

  it('does not cache a load that fails', async () => {
    const { redis, cache } = setup();
    await expect(
      cache.through('k', () => Promise.reject(new Error('db down')), fail),
    ).rejects.toThrow('db down');
    expect(redis.store.size).toBe(0);
  });

  describe('when Redis is down', () => {
    it('bypass: every read loads from the source, every eviction is skipped', async () => {
      const { redis, cache, load, loads } = setup();
      redis.down = true;
      expect(await cache.through('k', load(1), bypass)).toBe(1);
      expect(await cache.through('k', load(2), bypass)).toBe(2);
      expect(loads()).toBe(2);
      await expect(cache.evict(['k'], 'bypass')).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledWith(
        'Cache: could not evict k, bypassed: Connection is closed.',
      );
    });

    it('fail: the read and the eviction reject, and nothing is loaded', async () => {
      const { redis, cache, load, loads } = setup();
      redis.down = true;
      await expect(cache.through('k', load(1), fail)).rejects.toThrow(
        'Connection is closed.',
      );
      await expect(cache.evict(['k'], 'fail')).rejects.toThrow(
        'Connection is closed.',
      );
      expect(loads()).toBe(0);
    });

    it('a store that fails after the read: bypass answers the load, fail rejects', async () => {
      const goingDown = (redis: FakeRedis) => () => {
        redis.down = true;
        return Promise.resolve('fresh');
      };
      const one = setup();
      expect(await one.cache.through('a', goingDown(one.redis), bypass)).toBe(
        'fresh',
      );
      const other = setup();
      await expect(
        other.cache.through('b', goingDown(other.redis), fail),
      ).rejects.toThrow('Connection is closed.');
    });
  });
});
