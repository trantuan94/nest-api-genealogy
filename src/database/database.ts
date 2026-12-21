import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';

/**
 * The injected database (`@InjectDrizzle()`): Drizzle over the process's one
 * pg pool, which is `$client`. Once tables have relations, pass them to
 * `drizzle()` in `DatabaseModule` and make this
 * `NodePgDatabase<typeof relations>`.
 */
export type Database = NodePgDatabase & { $client: Pool };

/** An open transaction, as `db.transaction` hands it to its callback. */
export type DrizzleTx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Anything a query can run on: the database, or an open transaction. */
export type Executor = Database | DrizzleTx;
