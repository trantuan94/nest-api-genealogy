import { AsyncLocalStorage } from 'node:async_hooks';
import type { DrizzleTx } from './database.js';

const storage = new AsyncLocalStorage<DrizzleTx>();

/**
 * Runs `fn` with `tx` as the ambient transaction, for code that cannot be
 * handed it: `@nestjs/authentication`'s `TokenService` calls the refresh-token
 * store with no transaction parameter. Without this, the store would check out
 * a second pooled connection while the caller holds one (and a lock), and
 * `DB_POOL_MAX` such callers at once would wait on each other until the pool's
 * checkout timeout failed them all.
 */
export const withAmbientTransaction = <T>(
  tx: DrizzleTx,
  fn: () => Promise<T>,
): Promise<T> => storage.run(tx, fn);

/** The transaction `withAmbientTransaction` opened around this call, if any. */
export const ambientTransaction = (): DrizzleTx | undefined =>
  storage.getStore();
