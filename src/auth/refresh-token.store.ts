import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type RefreshTokenRecord,
  type RefreshTokenStore,
} from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNull, lt } from 'drizzle-orm';
import { ambientTransaction } from '../database/ambient-transaction.js';
import type { Database, Executor } from '../database/database.js';
import { advisoryXactLock } from '../database/pg-locks.js';
import { refreshTokens } from './refresh-tokens.table.js';

/**
 * `@nestjs/authentication`'s refresh tokens in PostgreSQL (`app.refresh_tokens`),
 * so they survive a restart, are shared by every instance, and can be
 * revoked. Held to the package's own contract suite in
 * `refresh-token.store.integration.spec.ts`.
 *
 * A revocation is an UPDATE of the rows that exist when it runs, so a token
 * inserted by a save still in flight would escape it. A save therefore takes
 * the user's and the family's lock and checks for a revocation under them,
 * and each revocation takes the lock of what it revokes: whichever commits
 * second sees the other.
 *
 * Every method runs on the ambient transaction when there is one
 * (`withAmbientTransaction`): a sign-in or a revocation calls `TokenService`
 * while holding a pooled connection and the session lock, and must not wait
 * for a second connection. Its writes then commit, or roll back, with the
 * caller's.
 */
@Injectable()
export class DrizzleRefreshTokenStore implements RefreshTokenStore {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ refreshTokens: this });
  }

  private get executor(): Executor {
    return ambientTransaction() ?? this.db;
  }

  async getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined> {
    const [row] = await this.executor
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.id, id))
      .limit(1);
    if (!row) return undefined;
    return {
      id: row.id,
      familyId: row.familyId,
      userId: row.userId,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      familyExpiresAt: row.familyExpiresAt,
      ...(row.usedAt ? { usedAt: row.usedAt } : {}),
      ...(row.claims ? { claims: row.claims } : {}),
    };
  }

  /**
   * Inserts the token and drops the families that could no longer be
   * refreshed when it was issued, so the table stays bounded. A token saved into a family
   * already revoked is saved revoked: the revocation covers it.
   */
  async saveRefreshToken(record: RefreshTokenRecord): Promise<void> {
    await this.executor.transaction(async (tx) => {
      // Always user, then family: the only order anything takes both in.
      await advisoryXactLock(tx, userLockKey(record.userId));
      await advisoryXactLock(tx, familyLockKey(record.familyId));
      const [revoked] = await tx
        .select({ id: refreshTokens.id })
        .from(refreshTokens)
        .where(
          and(
            eq(refreshTokens.familyId, record.familyId),
            eq(refreshTokens.revoked, true),
          ),
        )
        .limit(1);
      await tx.insert(refreshTokens).values({
        id: record.id,
        familyId: record.familyId,
        userId: record.userId,
        createdAt: record.createdAt,
        expiresAt: record.expiresAt,
        familyExpiresAt: record.familyExpiresAt,
        usedAt: record.usedAt ?? null,
        claims: record.claims ?? null,
        revoked: !!revoked,
      });
      // By the token's own clock (`TokenService`'s), not this process's.
      await tx
        .delete(refreshTokens)
        .where(lt(refreshTokens.familyExpiresAt, record.createdAt));
    });
  }

  /**
   * One conditional write: of several concurrent calls on one token, exactly
   * one sets `used_at` and gets `true`; the others are a reuse.
   */
  async markRefreshTokenUsed(id: string, at: Date): Promise<boolean> {
    const rows = await this.executor
      .update(refreshTokens)
      .set({ usedAt: at })
      .where(and(eq(refreshTokens.id, id), isNull(refreshTokens.usedAt)))
      .returning({ id: refreshTokens.id });
    return rows.length === 1;
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    await this.executor.transaction(async (tx) => {
      await advisoryXactLock(tx, familyLockKey(familyId));
      await tx
        .update(refreshTokens)
        .set({ revoked: true })
        .where(eq(refreshTokens.familyId, familyId));
    });
  }

  async isRefreshTokenFamilyRevoked(familyId: string): Promise<boolean> {
    const [row] = await this.executor
      .select({ id: refreshTokens.id })
      .from(refreshTokens)
      .where(
        and(
          eq(refreshTokens.familyId, familyId),
          eq(refreshTokens.revoked, true),
        ),
      )
      .limit(1);
    return !!row;
  }

  async revokeUserRefreshTokens(userId: string): Promise<void> {
    await this.executor.transaction(async (tx) => {
      await advisoryXactLock(tx, userLockKey(userId));
      await tx
        .update(refreshTokens)
        .set({ revoked: true })
        .where(eq(refreshTokens.userId, userId));
    });
  }
}

// The store's own keys, not `sessionLockKey`: a refresh takes them with no
// session lock held, so the store cannot rely on its callers' locks.
const userLockKey = (userId: string) => `refresh-tokens:user:${userId}`;
const familyLockKey = (familyId: string) => `refresh-tokens:family:${familyId}`;
