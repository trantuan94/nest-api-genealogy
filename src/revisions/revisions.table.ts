import { sql } from 'drizzle-orm';
import { index, jsonb, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { appSchema } from '../database/app-schema.js';

export const REVISION_ACTIONS = [
  'create',
  'update',
  'delete',
  'restore',
] as const;
export type RevisionAction = (typeof REVISION_ACTIONS)[number];
export const revisionAction = appSchema.enum(
  'revision_action',
  REVISION_ACTIONS,
);

/** What a revision is about. A union of literals: each is a key for the life of the table. */
export const REVISION_ENTITIES = [
  'person',
  'union',
  'event',
  'branch',
] as const;
export type RevisionEntity = (typeof REVISION_ENTITIES)[number];

/**
 * One change to the genealogy, written in the transaction that made it.
 * Append-only: a trigger (migration `revisions_append_only`) refuses every
 * UPDATE and DELETE. `before` / `after` are the entity as the API shows it
 * to an editor; `actor_id` has no foreign key, so a revision outlives its
 * author.
 */
export const revisions = appSchema.table(
  'revisions',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    entityType: text('entity_type').$type<RevisionEntity>().notNull(),
    entityId: uuid('entity_id').notNull(),
    action: revisionAction('action').notNull(),
    actorId: uuid('actor_id'),
    requestId: text('request_id'),
    before: jsonb('before').$type<Record<string, unknown>>(),
    after: jsonb('after').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('revisions_entity_idx').on(
      table.entityType,
      table.entityId,
      table.id,
    ),
  ],
);
