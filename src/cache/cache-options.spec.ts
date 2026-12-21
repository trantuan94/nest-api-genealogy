import { cacheOptionsFor, warnAtMostEvery } from './cache-options.js';

describe('cacheOptionsFor', () => {
  const env = {
    REDIS_URL: 'redis://127.0.0.1:1',
    CACHE_NAMESPACE: 'genealogy',
    CACHE_TTL_MS: 30_000,
    CACHE_OPERATION_TIMEOUT_MS: 250,
  };

  it('is one Redis store, under the namespace, with the TTL in milliseconds', async () => {
    const options = cacheOptionsFor(env, { warn: () => {} });

    expect(options.ttl).toBe(30_000);
    expect(options.preventStaleWrapWrites).toBe(true);
    expect(options.stores).toHaveLength(1);
    const [store] = options.stores as {
      namespace?: string;
      disconnect(): Promise<void>;
    }[];
    expect(store?.namespace).toBe('genealogy');
    await store?.disconnect();
  });

  it('listens for the store’s errors, so a lost connection cannot end the process', async () => {
    const warn = vi.fn();
    const options = cacheOptionsFor(env, { warn });
    const [store] = options.stores as {
      emit(event: string, error: Error): boolean;
      disconnect(): Promise<void>;
    }[];

    expect(() => store?.emit('error', new Error('ECONNREFUSED'))).not.toThrow();
    expect(warn).toHaveBeenCalledWith(
      'Cache store failed, answering from the source: ECONNREFUSED',
    );
    await store?.disconnect();
  });
});

describe('warnAtMostEvery', () => {
  it('warns once per interval and counts what it held back', () => {
    let now = 0;
    const warn = vi.fn();
    const onError = warnAtMostEvery({ warn }, 5000, () => now);

    onError(new Error('first'));
    now = 1000;
    onError(new Error('second'));
    onError('third');
    now = 5000;
    onError(new Error('fourth'));

    expect(warn.mock.calls).toEqual([
      ['Cache store failed, answering from the source: first'],
      [
        'Cache store failed, answering from the source: fourth (2 more since the last warning)',
      ],
    ]);
  });
});
