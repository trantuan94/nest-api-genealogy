import { sql } from 'drizzle-orm';
import { boolean, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { appSchema } from '../database/app-schema.js';
import { ROLES } from './roles.js';

export const userRole = appSchema.enum('user_role', ROLES);

/**
 * - `pending`: registered, not yet approved. Signs in, reads its own account
 *   and changes its password; every other route answers 403 `ACCOUNT_PENDING`.
 * - `active`: approved.
 * - `disabled`: signs in no more (a rejected registration ends here too).
 *
 * `pending` is last because Postgres appends a new enum value.
 */
export const USER_STATUSES = ['active', 'disabled', 'pending'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

/** What an administrator may set by hand: an account never goes BACK to `pending`. */
export const SETTABLE_STATUSES = ['active', 'disabled'] as const;

/** The statuses that may sign in and hold tokens. */
export const mayHoldSession = (status: UserStatus): boolean =>
  status !== 'disabled';
export const userStatus = appSchema.enum('user_status', USER_STATUSES);

/**
 * An account. `email` is stored trimmed and lowercased (`normalizeEmail`), so
 * the plain unique constraint is case-insensitive. `password_hash` never
 * leaves `UsersRepository` except through `findCredentials`.
 */
export const users = appSchema.table('users', {
  id: uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`),
  email: text('email').notNull().unique('users_email_unique'),
  passwordHash: text('password_hash').notNull(),
  displayName: varchar('display_name', { length: 100 }).notNull(),
  role: userRole('role').notNull().default('member'),
  status: userStatus('status').notNull().default('active'),
  /** The account asked for giỗ reminders by email; off until it does. */
  remindersEnabled: boolean('reminders_enabled').notNull().default(false),
  /**
   * When the password last changed, null until it does. An access token
   * carries it once set, and one that carries another, or none, is then
   * refused (`JwtAuth`).
   */
  passwordChangedAt: timestamp('password_changed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
