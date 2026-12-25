import { sql } from 'drizzle-orm';
import { jsonb, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { appSchema } from '../database/app-schema.js';
import type { ChildLink, UnionShape } from './import-plan.js';

/** What an import wrote: what an undo looks for, unchanged, and takes away. */
export interface ImportedItems {
  personIds: string[];
  unions: UnionShape[];
  eventIds: string[];
  children: ChildLink[];
}

/**
 * A file of people added to the tree at once. The file itself is not kept.
 * `actor_id` and `undone_by` have no foreign key, as a revision's.
 */
export const imports = appSchema.table('imports', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  fileName: varchar('file_name', { length: 255 }).notNull(),
  actorId: uuid('actor_id').notNull(),
  created: jsonb('created').$type<ImportedItems>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  undoneAt: timestamp('undone_at', { withTimezone: true }),
  undoneBy: uuid('undone_by'),
});
