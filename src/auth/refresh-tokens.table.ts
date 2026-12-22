import { boolean, index, jsonb, text, timestamp } from 'drizzle-orm/pg-core';
import { appSchema } from '../database/app-schema.js';

const at = (name: string) =>
  timestamp(name, { withTimezone: true, mode: 'date' });

/**
 * `@nestjs/authentication`'s refresh tokens (`DrizzleRefreshTokenStore`), as
 * its documentation lays the table out. `id` is the token's SHA-256, never the
 * token. `user_id` is text with no foreign key: the package's contract suite
 * uses ids of its own, and an account's tokens are revoked, not cascaded,
 * when it is disabled.
 */
export const refreshTokens = appSchema.table(
  'refresh_tokens',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id').notNull(),
    userId: text('user_id').notNull(),
    createdAt: at('created_at').notNull(),
    expiresAt: at('expires_at').notNull(),
    familyExpiresAt: at('family_expires_at').notNull(),
    usedAt: at('used_at'),
    // A family is revoked when any of its tokens is: that covers a successor
    // saved after the revocation.
    revoked: boolean('revoked').notNull().default(false),
    claims: jsonb('claims').$type<Record<string, unknown>>(),
  },
  (table) => [
    index('refresh_tokens_family_id_idx').on(table.familyId),
    index('refresh_tokens_user_id_idx').on(table.userId),
    index('refresh_tokens_family_expires_at_idx').on(table.familyExpiresAt),
  ],
);
