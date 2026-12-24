import type { EmailTokenPurpose } from '@nestjs/authentication';
import { index, text, timestamp } from 'drizzle-orm/pg-core';
import { appSchema } from '../database/app-schema.js';

const at = (name: string) =>
  timestamp(name, { withTimezone: true, mode: 'date' });

/**
 * `@nestjs/authentication`'s emailed tokens (`DrizzleEmailTokenStore`): the
 * links that reset a password. `id` is the token's SHA-256, never the token.
 * `user_id` is text with no foreign key, as in `refresh_tokens`; a row lives
 * until it is used or expires.
 */
export const emailTokens = appSchema.table(
  'email_tokens',
  {
    id: text('id').primaryKey(),
    purpose: text('purpose').$type<EmailTokenPurpose>().notNull(),
    userId: text('user_id').notNull(),
    email: text('email').notNull(),
    fingerprint: text('fingerprint'),
    createdAt: at('created_at').notNull(),
    expiresAt: at('expires_at').notNull(),
  },
  (table) => [
    index('email_tokens_user_id_idx').on(table.userId),
    index('email_tokens_expires_at_idx').on(table.expiresAt),
  ],
);
