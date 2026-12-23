import { sql } from 'drizzle-orm';
import {
  check,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema } from '../database/app-schema.js';
import { people } from '../people/people.table.js';

export const MAX_BRANCH_ORDER = 50;

/**
 * A branch (chi) of the clan, named after the line its founder began. Who
 * belongs to it, and which branch it nests in, follow from the tree and are
 * never stored (ADR-0005). One branch a founder.
 */
export const branches = appSchema.table(
  'branches',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    founderId: uuid('founder_id')
      .notNull()
      .references(() => people.id, { onDelete: 'restrict' }),
    name: varchar('name', { length: 100 }).notNull(),
    order: smallint('order'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex('branches_founder_unique').on(table.founderId),
    check('branches_order_range', sql`${table.order} between 1 and 50`),
  ],
);

export type BranchRow = typeof branches.$inferSelect;
