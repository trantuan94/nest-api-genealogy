import { sql } from 'drizzle-orm';
import {
  check,
  index,
  primaryKey,
  smallint,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { appSchema } from '../database/app-schema.js';
import { people } from '../people/people.table.js';

/** How a child belongs to a union (GLOSSARY.md → *Child*). */
export const CHILD_RELATIONS = ['birth', 'adopted', 'step'] as const;
export type ChildRelation = (typeof CHILD_RELATIONS)[number];
export const childRelation = appSchema.enum('child_relation', CHILD_RELATIONS);

/** The relations a generation is counted through: a stepchild is not of the line. */
export const LINE_RELATIONS: readonly ChildRelation[] = ['birth', 'adopted'];

export const MAX_UNION_ORDER = 20;
/** The database checks the same (`between 1 and 50`). */
export const MAX_BIRTH_ORDER = 50;

/**
 * A couple, or a parent whose partner is not recorded (`partner_b_id` null).
 * `order` ranks the unions of `partner_a`: 1 for the first wife (vợ cả), 2
 * for the next (vợ lẽ). People are never hard-deleted, so the foreign keys
 * restrict: a soft-deleted person keeps its unions.
 */
export const unions = appSchema.table(
  'unions',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    partnerAId: uuid('partner_a_id')
      .notNull()
      .references(() => people.id, { onDelete: 'restrict' }),
    partnerBId: uuid('partner_b_id').references(() => people.id, {
      onDelete: 'restrict',
    }),
    order: smallint('order').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check(
      'unions_distinct_partners',
      sql`${table.partnerAId} <> ${table.partnerBId}`,
    ),
    check('unions_order_range', sql`${table.order} between 1 and 20`),
    index('unions_partner_a_idx').on(table.partnerAId),
    index('unions_partner_b_idx').on(table.partnerBId),
    // One union per couple, whichever way round they were entered.
    uniqueIndex('unions_couple_unique')
      .on(
        sql`least(${table.partnerAId}, ${table.partnerBId})`,
        sql`greatest(${table.partnerAId}, ${table.partnerBId})`,
      )
      .where(sql`${table.partnerBId} is not null`),
  ],
);

/**
 * A child of a union. A person has at most one union they were born to
 * (`union_children_one_birth_idx`), and may also be adopted into or be a
 * stepchild of others.
 */
export const unionChildren = appSchema.table(
  'union_children',
  {
    unionId: uuid('union_id')
      .notNull()
      .references(() => unions.id, { onDelete: 'cascade' }),
    childId: uuid('child_id')
      .notNull()
      .references(() => people.id, { onDelete: 'restrict' }),
    relation: childRelation('relation').notNull().default('birth'),
    birthOrder: smallint('birth_order'),
  },
  (table) => [
    primaryKey({ columns: [table.unionId, table.childId] }),
    index('union_children_child_idx').on(table.childId),
    uniqueIndex('union_children_one_birth_idx')
      .on(table.childId)
      .where(sql`${table.relation} = 'birth'`),
    check(
      'union_children_birth_order_range',
      sql`${table.birthOrder} between 1 and 50`,
    ),
  ],
);
