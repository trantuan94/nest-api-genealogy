import { sql } from 'drizzle-orm';
import type { DrizzleTx } from './database.js';

/**
 * A transaction-scoped advisory lock on `key`, released at COMMIT or ROLLBACK.
 * For a check-then-write whose rows may not exist yet, so a row lock has
 * nothing to hold. The key names what it serializes (`session:<userId>`).
 */
export async function advisoryXactLock(
  tx: DrizzleTx,
  key: string,
): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
}

/**
 * Serializes everything that issues or ends a user's sessions against what
 * the issue was granted on: a sign-in re-checks the password and status
 * under it, and a password change or a disable writes and revokes under it.
 */
export const sessionLockKey = (userId: string) => `session:${userId}`;

/**
 * Taken by every write that changes the tree's shape (a union, a child link,
 * a root's generation, a lineage): each checks for a cycle and recomputes
 * generations from a read of the whole structure, which two of them at once
 * would each read without the other's change.
 */
export const TREE_STRUCTURE_LOCK = 'tree:structure';
