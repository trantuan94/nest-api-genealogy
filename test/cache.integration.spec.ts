import { CACHE_MANAGER, type Cache } from '@nestjs/cache-manager';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createCache } from 'cache-manager';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { createClient } from '@keyv/redis';
import { AppModule } from '../src/app.module.js';
import { cacheOptionsFor } from '../src/cache/cache-options.js';

/**
 * `CACHE_MANAGER`, as the application registers it, against a real Redis
 * (`REDIS_URL`, see `vitest.config.integration.ts`).
 */
describe('Cache (integration)', () => {
  const namespace = process.env.CACHE_NAMESPACE ?? 'genealogy';
  let app: INestApplication;
  let cache: Cache;
  /** A client of our own, to see the keys as Redis holds them. */
  const raw = createClient({ url: process.env.REDIS_URL });

  beforeAll(async () => {
    await raw.connect();
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    cache = app.get<Cache>(CACHE_MANAGER);
  });

  afterEach(async () => {
    const keys = await raw.keys(`${namespace}::it:*`);
    if (keys.length > 0) await raw.del(keys);
  });

  afterAll(async () => {
    await app?.close();
    await raw.close();
  });

  it('stores JSON under the namespace, with a TTL in milliseconds', async () => {
    const person = { id: 'p1', names: ['An', 'Bình'] };
    await cache.set('it:person:p1', person, 120_000);

    const ttl = await raw.pTTL(`${namespace}::it:person:p1`);
    expect(ttl).toBeGreaterThan(110_000);
    expect(ttl).toBeLessThanOrEqual(120_000);
    expect(await cache.get('it:person:p1')).toEqual(person);
  });

  it('applies the configured default TTL when a call names none', async () => {
    await cache.set('it:default', 1);
    const ttl = await raw.pTTL(`${namespace}::it:default`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(Number(process.env.CACHE_TTL_MS ?? 60_000));
  });

  it('wrap loads once for concurrent misses, then answers from Redis until del', async () => {
    let loads = 0;
    const load = async () => {
      loads += 1;
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { loads };
    };

    const answers = await Promise.all(
      Array.from({ length: 5 }, () => cache.wrap('it:tree', load, 60_000)),
    );
    expect(answers).toEqual(Array.from({ length: 5 }, () => ({ loads: 1 })));
    expect(await cache.wrap('it:tree', load, 60_000)).toEqual({ loads: 1 });

    await cache.del('it:tree');
    expect(await cache.wrap('it:tree', load, 60_000)).toEqual({ loads: 2 });
  });

  it('does not write back what a del removed while a wrap was loading', async () => {
    let release!: () => void;
    const loading = cache.wrap(
      'it:stale',
      () => new Promise<string>((resolve) => (release = () => resolve('old'))),
      60_000,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    await cache.del('it:stale');
    release();

    expect(await loading).toBe('old');
    expect(await raw.exists(`${namespace}::it:stale`)).toBe(0);
  });

  it('answers from the source, promptly, while Redis is unreachable', async () => {
    const warn = vi.fn();
    const offline = cacheOptionsFor(
      {
        REDIS_URL: 'redis://127.0.0.1:1',
        CACHE_NAMESPACE: namespace,
        CACHE_TTL_MS: 60_000,
        CACHE_OPERATION_TIMEOUT_MS: 250,
      },
      { warn },
    );
    const unreachable = createCache({
      stores: offline.stores as never,
      ttl: offline.ttl,
    });
    const started = Date.now();

    await expect(unreachable.get('it:k')).resolves.toBeUndefined();
    await expect(
      unreachable.wrap('it:k', () => Promise.resolve('from source')),
    ).resolves.toBe('from source');

    expect(Date.now() - started).toBeLessThan(3000);
    expect(warn).toHaveBeenCalled();
    await unreachable.disconnect();
  });

  it('bounds a Redis that stops answering mid-connection (a partition)', async () => {
    const proxy = await silenceableProxyTo(new URL(process.env.REDIS_URL!));
    const warn = vi.fn();
    const options = cacheOptionsFor(
      {
        REDIS_URL: proxy.url,
        CACHE_NAMESPACE: namespace,
        CACHE_TTL_MS: 60_000,
        CACHE_OPERATION_TIMEOUT_MS: 250,
      },
      { warn },
    );
    const partitioned = createCache({
      stores: options.stores as never,
      ttl: options.ttl,
    });
    try {
      await partitioned.set('it:partition', 'cached');
      expect(await partitioned.get('it:partition')).toBe('cached');

      proxy.silence();
      const started = Date.now();
      await expect(partitioned.get('it:partition')).resolves.toBeUndefined();
      expect(Date.now() - started).toBeLessThan(1000);
      expect(warn).toHaveBeenCalled();

      // What SIGTERM runs, through `@nestjs/cache-manager`: bounded too.
      const closing = Date.now();
      await partitioned.disconnect();
      expect(Date.now() - closing).toBeLessThan(2000);
      // The socket itself is gone, not merely abandoned.
      await vi.waitFor(() => expect(proxy.openClients()).toBe(0), {
        timeout: 500,
      });
    } finally {
      proxy.close();
    }
  });

  it('disconnects the store when the application closes', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const other = moduleRef.createNestApplication();
    await other.init();
    const otherCache = other.get<Cache>(CACHE_MANAGER);
    await otherCache.set('it:closing', 1, 1000);
    const client = (
      otherCache.stores[0]!.store as { client: { isOpen: boolean } }
    ).client;
    expect(client.isOpen).toBe(true);

    await other.close();

    expect(client.isOpen).toBe(false);
  });
});

/**
 * A TCP proxy to Redis whose replies can be swallowed: the connection stays
 * open and every command goes unanswered, as in a network partition (a
 * refused connection fails fast on its own).
 */
async function silenceableProxyTo(target: URL) {
  let silenced = false;
  const sockets = new Set<Socket>();
  const clients = new Set<Socket>();
  const server = createServer((client) => {
    clients.add(client);
    client.on('close', () => clients.delete(client));
    const upstream = connect(Number(target.port || 6379), target.hostname);
    sockets.add(client).add(upstream);
    client.pipe(upstream);
    upstream.on('data', (chunk: Buffer) => {
      if (!silenced) client.write(chunk);
    });
    const end = () => {
      client.destroy();
      upstream.destroy();
    };
    client.on('error', end).on('close', end);
    upstream.on('error', end).on('close', end);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const url = new URL(target);
  url.hostname = '127.0.0.1';
  url.port = String(port);
  return {
    url: url.toString(),
    silence: () => {
      silenced = true;
    },
    openClients: () => clients.size,
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}
