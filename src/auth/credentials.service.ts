import { ConflictException, Injectable } from '@nestjs/common';
import {
  type IssuedTokens,
  PasswordHasher,
  TokenService,
} from '@nestjs/authentication';
import { and, eq, ne, type SQL } from 'drizzle-orm';
import { withAmbientTransaction } from '../database/ambient-transaction.js';
import { advisoryXactLock, sessionLockKey } from '../database/pg-locks.js';
import { PasswordNotices } from './password-notices.service.js';
import { passwordClaim } from './password-claim.js';
import { normalizeEmail, type User } from '../users/user.js';
import { UsersRepository } from '../users/users.repository.js';
import { mayHoldSession, users } from '../users/users.table.js';

/** A password checked against `passwordHash`, the hash stored at the time. */
export interface PasswordProven {
  user: User;
  passwordHash: string;
}

/**
 * Signing in and changing a password. Both decide on a read of the account
 * (its hash, its status) and then issue or revoke tokens, so each re-checks
 * that read under the session lock (`sessionLockKey`) before acting: a
 * sign-in proven against a password that a concurrent change has replaced
 * would otherwise get tokens AFTER that change revoked them all.
 */
@Injectable()
export class CredentialsService {
  constructor(
    private readonly users: UsersRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokens: TokenService,
    private readonly notices: PasswordNotices,
  ) {}

  /**
   * The account and the hash the password was checked against, or null. The
   * password is checked FIRST, against a dummy hash when there is no account,
   * so an unknown email takes as long as a wrong password; a disabled account
   * answers the same way. A `pending` one signs in: it may read its account
   * and change its password while it waits (`PendingAccountGuard`).
   */
  async verify(
    email: string,
    password: string,
  ): Promise<PasswordProven | null> {
    const found = await this.users.findCredentials(normalizeEmail(email));
    const valid = await this.passwordHasher.verify(
      password,
      found?.passwordHash,
    );
    if (!valid || !found || !mayHoldSession(found.user.status)) return null;
    return found;
  }

  /**
   * Tokens for the right password, or null. Issued under the session lock,
   * and only while the account still has the hash the password was proven
   * against and may still hold a session.
   */
  async signIn(email: string, password: string): Promise<IssuedTokens | null> {
    const proven = await this.verify(email, password);
    if (!proven) return null;
    // Hashed outside the lock: ~0.3 s, which it must not span.
    const rehashed = this.passwordHasher.needsRehash(proven.passwordHash)
      ? await this.passwordHasher.hash(password)
      : undefined;
    // The token is saved on this transaction (`withAmbientTransaction`), so
    // no second pooled connection is needed while the lock is held.
    return this.users.transaction((tx) =>
      withAmbientTransaction(tx, async () => {
        await advisoryXactLock(tx, sessionLockKey(proven.user.id));
        const current = await this.users.findCredentialsById(
          proven.user.id,
          tx,
        );
        if (
          current?.passwordHash !== proven.passwordHash ||
          !mayHoldSession(current.user.status)
        ) {
          return null;
        }
        if (rehashed) {
          await this.users.updateById(
            proven.user.id,
            { passwordHash: rehashed },
            tx,
          );
        }
        return this.tokens.issue(proven.user.id, {
          method: 'password',
          claims: passwordClaim(current.user),
        });
      }),
    );
  }

  /**
   * Replaces the password when `currentPassword` is right (false otherwise),
   * and ends every token of the account, under the session lock.
   * 409 when another change replaced the password since it was checked. The
   * account is told by mail, but not while it is `pending`: anyone can register
   * a stranger's address, and would mail them with every change.
   */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<boolean> {
    const found = await this.users.findCredentialsById(userId);
    if (
      !(await this.passwordHasher.verify(currentPassword, found?.passwordHash))
    ) {
      return false;
    }
    const provenHash = found!.passwordHash;
    const passwordHash = await this.passwordHasher.hash(newPassword);
    const user = await this.replace(
      userId,
      passwordHash,
      eq(users.passwordHash, provenHash),
    );
    if (user.status !== 'pending') this.notices.send(user);
    return true;
  }

  /**
   * Replaces a password without the old one — by a reset link, or by whoever
   * runs the server (`PasswordCommand`) — ends every token of the account and
   * tells it by mail. 409 when the account was disabled meanwhile.
   */
  async replacePassword(userId: string, passwordHash: string): Promise<void> {
    this.notices.send(
      await this.replace(userId, passwordHash, ne(users.status, 'disabled')),
    );
  }

  /** `provided`: what must still hold of the account, else 409. */
  private async replace(
    userId: string,
    passwordHash: string,
    provided: SQL,
  ): Promise<User> {
    return this.users.transaction((tx) =>
      withAmbientTransaction(tx, async () => {
        await advisoryXactLock(tx, sessionLockKey(userId));
        const [changed] = await this.users.update(
          and(eq(users.id, userId), provided)!,
          // Refuses every access token issued before (`JwtAuth`).
          { passwordHash, passwordChangedAt: new Date() },
          tx,
        );
        if (!changed) {
          throw new ConflictException(
            'The account was changed meanwhile: sign in again',
          );
        }
        // On this transaction, under the lock: the revocation commits with the
        // new hash. A sign-in waiting on the lock then reads the new hash and is
        // refused, and one that held the lock first has saved the token this
        // revokes.
        await this.tokens.revokeAll(userId);
        return changed;
      }),
    );
  }
}
