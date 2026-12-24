import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type EmailTokenPurpose,
  type EmailTokenRecord,
  type EmailTokenStore,
} from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, lte, sql } from 'drizzle-orm';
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
   * Whether a token just saved is within the account's `max` live ones; one
   * that is not is dropped. A token for a password since replaced is dead, and
   * must not keep the owner from a link that works. Under a lock, so concurrent
   * requests cannot each see room, nor each make way for the other.
   */
  async keepWithin(
    max: number,
    userId: string,
    token: string,
    purpose: EmailTokenPurpose,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await advisoryXactLock(tx, `email-tokens:user:${userId}`);
      const [saved] = await tx
        .select({ fingerprint: emailTokens.fingerprint })
        .from(emailTokens)
        .where(eq(emailTokens.id, idOf(token)));
      const live = await tx.$count(
        emailTokens,
        and(
          eq(emailTokens.userId, userId),
          eq(emailTokens.purpose, purpose),
          sql`${emailTokens.fingerprint} is not distinct from ${saved?.fingerprint ?? null}`,
        ),
      );
      if (live <= max) return true;
      await tx.delete(emailTokens).where(eq(emailTokens.id, idOf(token)));
      return false;
    });
  }
}

/** The id `@nestjs/authentication` stores a token under. */
const idOf = (token: string) =>
  createHash('sha256').update(token).digest('base64url');
