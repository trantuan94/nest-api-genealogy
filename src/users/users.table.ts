import { sql } from 'drizzle-orm';
import { text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { appSchema } from '../database/app-schema.js';
import { ROLES } from './roles.js';

export const userRole = appSchema.enum('user_role', ROLES);

export const USER_STATUSES = ['active', 'disabled'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];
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
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
