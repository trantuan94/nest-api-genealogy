import { sql } from 'drizzle-orm';
import { date, index, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { appSchema } from '../database/app-schema.js';
import { people } from '../people/people.table.js';
import { users } from '../users/users.table.js';

/**
 * Each giỗ an account was reminded of: one row per account, deceased person
 * and day the giỗ falls on (`occurs_on`, solar), so no giỗ is reminded
 * twice. Nothing writes it yet: the daily job will insert a row to CLAIM a
 * reminder before the mail goes out — the unique constraint decides which
 * instance sends — delete it if the send fails, and set `sent_at` once it
 * went. Keyed on the day rather
 * than the year: a lunar date can fall twice in one solar year.
 */
export const reminderDeliveries = appSchema.table(
  'reminder_deliveries',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    accountId: uuid('account_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    personId: uuid('person_id')
      .notNull()
      .references(() => people.id, { onDelete: 'cascade' }),
    occursOn: date('occurs_on').notNull(),
    claimedAt: timestamp('claimed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (table) => [
    unique('reminder_deliveries_once').on(
      table.accountId,
      table.personId,
      table.occursOn,
    ),
    index('reminder_deliveries_person_idx').on(table.personId),
  ],
);
