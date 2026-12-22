import { randomUUID } from 'node:crypto';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { silenceableProxyTo } from '../../test/support/silenceable-proxy.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';

/**
 * The storage on a real Redis (`REDIS_URL`, `vitest.config.integration.ts`),
 * and on one that refuses or never answers.
 */
describe('RedisThrottlerStorage (integration)', () => {
  const TIMEOUT_MS = 200;
  const envFor = (url = process.env.REDIS_URL!) => ({
    REDIS_URL: url,
    CACHE_NAMESPACE: `${process.env.CACHE_NAMESPACE}-${randomUUID()}`,
    CACHE_OPERATION_TIMEOUT_MS: TIMEOUT_MS,
  });
  const opened: RedisThrottlerStorage[] = [];
  const storageAt = (url?: string, warn = vi.fn()) => {
    const storage = new RedisThrottlerStorage(envFor(url), { warn });
    opened.push(storage);
    return { storage, warn };
  };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  afterEach(() => {
    for (const storage of opened.splice(0)) storage.onApplicationShutdown();
  });

  it('counts a window, and blocks from the hit past the limit', async () => {
    const { storage } = storageAt();
    const hit = () => storage.increment('k', 60_000, 2, 30_000);

    await expect(hit()).resolves.toMatchObject({
      totalHits: 1,
      isBlocked: false,
      timeToExpire: 60,
    });
    await expect(hit()).resolves.toMatchObject({
      totalHits: 2,
      isBlocked: false,
    });
    await expect(hit()).resolves.toMatchObject({
      isBlocked: true,
      timeToBlockExpire: 30,
    });
    await expect(hit()).resolves.toMatchObject({ isBlocked: true });
    // Another key is counted apart.
    await expect(
      storage.increment('other', 60_000, 2, 30_000),
    ).resolves.toMatchObject({ totalHits: 1, isBlocked: false });
  });

  it('starts a new window when the block ends, and when the window does', async () => {
    const { storage } = storageAt();
    const blocking = () => storage.increment('b', 60_000, 1, 150);
    await blocking();
    await expect(blocking()).resolves.toMatchObject({ isBlocked: true });
    await sleep(200);
    await expect(blocking()).resolves.toMatchObject({
      totalHits: 1,
      isBlocked: false,
    });

    const windowed = () => storage.increment('w', 150, 5, 1000);
    await windowed();
    await windowed();
    await sleep(200);
    await expect(windowed()).resolves.toMatchObject({ totalHits: 1 });
  });

  it('lets requests through, warning, while Redis refuses connections', async () => {
    const { storage, warn } = storageAt('redis://127.0.0.1:1');
    for (let i = 0; i < 3; i += 1) {
      const started = Date.now();
      await expect(
        storage.increment('k', 60_000, 1, 60_000),
      ).resolves.toMatchObject({ isBlocked: false, totalHits: 0 });
      expect(Date.now() - started).toBeLessThan(TIMEOUT_MS + 300);
    }
    expect(warn).toHaveBeenCalled();
    expect(warn.mock.calls[0]?.[0]).toMatch(
      /^Rate-limit store failed, letting requests through/,
    );
  });

  it('lets requests through within the timeout when Redis never answers', async () => {
    // Accepts the connection and says nothing: a partition, not a refusal.
    const sockets: Socket[] = [];
    const silent = createServer((socket) => sockets.push(socket));
    await new Promise<void>((resolve) =>
      silent.listen(0, '127.0.0.1', resolve),
    );
    const { port } = silent.address() as AddressInfo;
    try {
      const { storage } = storageAt(`redis://127.0.0.1:${port}`);
      for (let i = 0; i < 2; i += 1) {
        const started = Date.now();
        await expect(
          storage.increment('k', 60_000, 1, 60_000),
        ).resolves.toMatchObject({ isBlocked: false });
        expect(Date.now() - started).toBeLessThan(TIMEOUT_MS + 300);
      }
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => silent.close(resolve));
    }
  });

  it('lets requests through within the timeout when Redis stops answering on an open connection', async () => {
    const proxy = await silenceableProxyTo(new URL(process.env.REDIS_URL!));
    try {
      const { storage } = storageAt(proxy.url);
      const hit = () => storage.increment('k', 60_000, 5, 60_000);
      await expect(hit()).resolves.toMatchObject({ totalHits: 1 });

      // A partition: the connection stays open and nothing answers.
      proxy.silence();
      for (let i = 0; i < 2; i += 1) {
        const started = Date.now();
        await expect(hit()).resolves.toMatchObject({
          isBlocked: false,
          totalHits: 0,
        });
        expect(Date.now() - started).toBeLessThan(TIMEOUT_MS + 300);
      }
    } finally {
      proxy.close();
    }
  });
});
