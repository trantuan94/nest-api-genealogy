import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { appSchema } from '../database/app-schema.js';
import { users } from '../users/users.table.js';

export const GENDERS = ['male', 'female', 'unknown'] as const;
export type Gender = (typeof GENDERS)[number];
export const personGender = appSchema.enum('person_gender', GENDERS);

/** How a person stands to the lineage (GLOSSARY.md → *Lineage*). */
export const LINEAGES = ['member', 'spouse', 'out'] as const;
export type Lineage = (typeof LINEAGES)[number];
export const personLineage = appSchema.enum('person_lineage', LINEAGES);

/** The kinds of name a person is known by (GLOSSARY.md → *Name*). */
export const NAME_KINDS = [
  'birth',
  'common',
  'taboo',
  'courtesy',
  'pen',
  'posthumous',
  'religious',
] as const;
export type NameKind = (typeof NAME_KINDS)[number];
export const personNameKind = appSchema.enum('person_name_kind', NAME_KINDS);

/** The highest generation number: far past any recorded lineage. */
export const MAX_GENERATION = 200;

/** The most characters each text of a person holds, its names included. */
export const PERSON_MAX_LENGTH = {
  surname: 50,
  name: 100,
  hometown: 200,
  bio: 5000,
  notes: 5000,
  address: 500,
  contact: 500,
} as const;

/**
 * A person of the family tree. `address` and `contact` are sensitive: a
 * member never reads them for a living person (`PersonPolicy`). A deleted
 * person keeps its row, with `deleted_at` set, until an admin restores it.
 *
 * `account_id` is the account this person is (*Linked account*): at most one
 * each way, by the unique constraint and by `users` having no column back.
 * Only a live, living person is linked; deleting one unlinks it.
 */
export const people = appSchema.table(
  'people',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    /**
     * What the person's code is made of (`personCodeOf`: `P12`): given by the
     * database, once, and never changed or given again.
     */
    number: integer('number')
      .notNull()
      .generatedAlwaysAsIdentity()
      .unique('people_number_unique'),
    surname: varchar('surname', {
      length: PERSON_MAX_LENGTH.surname,
    }).notNull(),
    gender: personGender('gender').notNull().default('unknown'),
    lineage: personLineage('lineage').notNull().default('member'),
    generation: smallint('generation'),
    isLiving: boolean('is_living').notNull().default(true),
    hometown: varchar('hometown', { length: PERSON_MAX_LENGTH.hometown }),
    bio: text('bio'),
    notes: text('notes'),
    address: varchar('address', { length: PERSON_MAX_LENGTH.address }),
    contact: varchar('contact', { length: PERSON_MAX_LENGTH.contact }),
    accountId: uuid('account_id')
      .unique('people_account_unique')
      .references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    check(
      'people_generation_range',
      sql`${table.generation} between 1 and 200`,
    ),
    index('people_generation_idx')
      .on(table.generation)
      .where(sql`${table.deletedAt} is null`),
  ],
);

/**
 * The names a person is known by. `value` is the name without the surname
 * ("Văn An"); `han_value` its Hán characters, when recorded. Exactly one is
 * primary: the one the person is shown by.
 */
export const personNames = appSchema.table(
  'person_names',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    personId: uuid('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    kind: personNameKind('kind').notNull(),
    value: varchar('value', { length: PERSON_MAX_LENGTH.name }).notNull(),
    hanValue: varchar('han_value', { length: PERSON_MAX_LENGTH.name }),
    isPrimary: boolean('is_primary').notNull().default(false),
    position: smallint('position').notNull(),
  },
  (table) => [
    index('person_names_person_id_idx').on(table.personId),
    uniqueIndex('person_names_one_primary_idx')
      .on(table.personId)
      .where(sql`${table.isPrimary}`),
  ],
);
