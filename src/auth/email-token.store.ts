import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type EmailTokenPurpose,
  type EmailTokenRecord,
  type EmailTokenStore,
} from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, lte } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { advisoryXactLock } from '../database/pg-locks.js';
import { emailTokens } from './email-tokens.table.js';

/**
 * `@nestjs/authentication`'s emailed tokens in PostgreSQL
 * (`app.email_tokens`). Held to the package's own contract suite in
 * `email-token.store.integration.spec.ts`.
 */
@Injectable()
export class DrizzleEmailTokenStore implements EmailTokenStore {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ emailTokens: this });
  }

  async saveEmailToken(record: EmailTokenRecord): Promise<void> {
    await this.db.insert(emailTokens).values({
      ...record,
      fingerprint: record.fingerprint ?? null,
    });
    // By the token's own clock, not this process's.
    await this.db
      .delete(emailTokens)
      .where(lte(emailTokens.expiresAt, record.createdAt));
  }

  /** One statement: of several concurrent calls, exactly one gets the token. */
  async consumeEmailToken(
    id: string,
    purpose: EmailTokenPurpose,
  ): Promise<EmailTokenRecord | undefined> {
    const [row] = await this.db
      .delete(emailTokens)
      .where(and(eq(emailTokens.id, id), eq(emailTokens.purpose, purpose)))
      .returning();
    if (!row) return undefined;
    const { fingerprint, ...record } = row;
    return { ...record, ...(fingerprint === null ? {} : { fingerprint }) };
  }

  async deleteUserEmailTokens(
    userId: string,
    purpose: EmailTokenPurpose,
  ): Promise<void> {
    await this.db
      .delete(emailTokens)
      .where(
        and(eq(emailTokens.userId, userId), eq(emailTokens.purpose, purpose)),
      );
  }

  /** Forgets one token, by the token itself: its link never went out. */
  async discard(token: string): Promise<void> {
    await this.db.delete(emailTokens).where(eq(emailTokens.id, idOf(token)));
  }

  /**
   * Whether a token just saved is within the account's limits; one that is not
   * is dropped. `live` counts those for the current password: one a new
   * password has killed must not keep the owner from a link that works.
   * `total` counts the dead too, or changing the password over and over would
   * send mail without end. Under a lock, so concurrent requests cannot each
   * see room, nor each make way for the other.
   */
  async keepWithin(
    max: { live: number; total: number },
    userId: string,
    token: string,
    purpose: EmailTokenPurpose,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await advisoryXactLock(tx, `email-tokens:user:${userId}`);
      const kept = await tx
        .select({ id: emailTokens.id, fingerprint: emailTokens.fingerprint })
        .from(emailTokens)
        .where(
          and(eq(emailTokens.userId, userId), eq(emailTokens.purpose, purpose)),
        );
      const saved = kept.find(({ id }) => id === idOf(token));
      const live = kept.filter(
        ({ fingerprint }) => fingerprint === saved?.fingerprint,
      );
      if (live.length <= max.live && kept.length <= max.total) return true;
      await tx.delete(emailTokens).where(eq(emailTokens.id, idOf(token)));
      return false;
    });
  }
}

/** The id `@nestjs/authentication` stores a token under. */
const idOf = (token: string) =>
  createHash('sha256').update(token).digest('base64url');
