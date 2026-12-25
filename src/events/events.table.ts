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
import { people } from '../people/people.table.js';
import { unions } from '../tree/unions.table.js';

/** The most characters the place of an event holds. */
export const MAX_PLACE_LENGTH = 200;

/** What happened to a person. */
export const PERSON_EVENT_KINDS = ['birth', 'death', 'burial'] as const;
/** What happened to a union. */
export const UNION_EVENT_KINDS = ['marriage', 'divorce'] as const;
export const EVENT_KINDS = [
  ...PERSON_EVENT_KINDS,
  ...UNION_EVENT_KINDS,
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export type PersonEventKind = (typeof PERSON_EVENT_KINDS)[number];
export type UnionEventKind = (typeof UNION_EVENT_KINDS)[number];
export const eventKind = appSchema.enum('event_kind', EVENT_KINDS);

/** The calendar a date was recorded in (GLOSSARY.md → *Recorded date*). */
export const CALENDARS = ['solar', 'lunar'] as const;
export type Calendar = (typeof CALENDARS)[number];
export const eventCalendar = appSchema.enum('event_calendar', CALENDARS);

/** How sure the record is of its date. */
export const QUALIFIERS = [
  'exact',
  'about',
  'before',
  'after',
  'between',
] as const;
export type Qualifier = (typeof QUALIFIERS)[number];
export const eventQualifier = appSchema.enum('event_qualifier', QUALIFIERS);

/**
 * Something that happened to one person (birth, death, burial) or one union
 * (marriage, divorce), with its date as it was recorded: in its calendar, to
 * the precision known. `sort_key` is the server's — the Julian day of the
 * earliest day the date can mean — and orders events across calendars.
 */
export const events = appSchema.table(
  'events',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    personId: uuid('person_id').references(() => people.id, {
      onDelete: 'restrict',
    }),
    unionId: uuid('union_id').references(() => unions.id, {
      onDelete: 'restrict',
    }),
    kind: eventKind('kind').notNull(),
    calendar: eventCalendar('calendar').notNull(),
    year: smallint('year').notNull(),
    month: smallint('month'),
    day: smallint('day'),
    isLeapMonth: boolean('is_leap_month').notNull().default(false),
    qualifier: eventQualifier('qualifier').notNull().default('exact'),
    yearTo: smallint('year_to'),
    sortKey: integer('sort_key').notNull(),
    place: varchar('place', { length: MAX_PLACE_LENGTH }),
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
    check(
      'events_one_owner',
      sql`num_nonnulls(${table.personId}, ${table.unionId}) = 1`,
    ),
    check(
      'events_kind_fits_owner',
      sql`(${table.personId} is not null) = (${table.kind} in ('birth', 'death', 'burial'))`,
    ),
    check('events_month_range', sql`${table.month} between 1 and 12`),
    check(
      'events_day_needs_month',
      sql`${table.day} is null or (${table.month} is not null and ${table.day} between 1 and 31)`,
    ),
    check(
      'events_leap_month_is_lunar',
      sql`not ${table.isLeapMonth} or (${table.calendar} = 'lunar' and ${table.month} is not null)`,
    ),
    check(
      'events_year_to_iff_between',
      sql`(${table.yearTo} is not null) = (${table.qualifier} = 'between') and (${table.yearTo} is null or ${table.yearTo} > ${table.year})`,
    ),
    index('events_person_id_idx').on(table.personId),
    index('events_union_id_idx').on(table.unionId),
    uniqueIndex('events_one_birth_death_idx')
      .on(table.personId, table.kind)
      .where(sql`${table.kind} in ('birth', 'death')`),
    uniqueIndex('events_one_per_union_idx')
      .on(table.unionId, table.kind)
      .where(sql`${table.unionId} is not null`),
  ],
);
