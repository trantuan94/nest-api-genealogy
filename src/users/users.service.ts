import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import type {
  PaginatedResult,
  Pagination,
  SortOrder,
} from '../database/base-pg.repository.js';
import type { DrizzleTx } from '../database/database.js';
import { isUniqueViolation } from '../database/pg-errors.js';
import { withAmbientTransaction } from '../database/ambient-transaction.js';
import { advisoryXactLock, sessionLockKey } from '../database/pg-locks.js';
import { PeopleService, type PersonToLink } from '../people/people.service.js';
import type { Role } from './roles.js';
import { normalizeEmail, type User } from './user.js';
import { UsersRepository } from './users.repository.js';
import { users, type UserStatus } from './users.table.js';

export interface Registration {
  email: string;
  password: string;
  displayName: string;
}

export interface UserListQuery extends Pagination {
  searchKey?: string;
  role?: Role;
  status?: UserStatus;
  sortBy?: string;
  order?: SortOrder;
}

/**
 * Taken, in the transaction, by every write that decides who is an admin:
 * a registration (is it the first account?) and a change of role or status
 * (is it the last active admin?). They read a count and write on it, so
 * without one lock two of them could each see the other's state as it was.
 */
const ADMINS_LOCK = sql`select pg_advisory_xact_lock(hashtext('users:admins'))`;

@Injectable()
export class UsersService {
  constructor(
    private readonly users: UsersRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokens: TokenService,
    private readonly people: PeopleService,
  ) {}

  /**
   * A new account: a `pending` member awaiting approval, or an `active`
   * admin when it is the first one there is (nobody could approve it). A
   * taken email is a 409.
   */
  async register({
    email,
    password,
    displayName,
  }: Registration): Promise<User> {
    // Hashed before the transaction: ~0.3 s, which the lock must not span.
    const passwordHash = await this.passwordHasher.hash(password);
    try {
      return await this.users.transaction(async (tx) => {
        await tx.execute(ADMINS_LOCK);
        const isFirst = (await this.users.count(undefined, tx)) === 0;
        return this.users.insert(
          {
            email: normalizeEmail(email),
            passwordHash,
            displayName: displayName.trim(),
            role: isFirst ? 'admin' : 'member',
            status: isFirst ? 'active' : 'pending',
          },
          tx,
        );
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('This email is already registered');
      }
      throw error;
    }
  }

  async findById(id: string): Promise<User | undefined> {
    return this.users.findById(id);
  }

  async get(id: string): Promise<User> {
    const user = await this.users.findById(id);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  /**
   * Turns the account's giỗ reminders on or off. Nothing else depends on
   * the value read before: last writer wins, and an unknown account is a
   * no-op, as an old unsubscribe link of a deleted account must be.
   */
  async setReminders(id: string, enabled: boolean): Promise<void> {
    await this.users.updateById(id, { remindersEnabled: enabled });
  }

  list(query: UserListQuery): Promise<PaginatedResult<User>> {
    const filters: SQL[] = [];
    if (query.role) filters.push(eq(users.role, query.role));
    if (query.status) filters.push(eq(users.status, query.status));
    return this.users.findPage(
      {
        where: filters.length ? and(...filters) : undefined,
        search: {
          term: query.searchKey,
          columns: [users.email, users.displayName],
        },
        sort: {
          default: { column: users.createdAt, direction: 'desc' },
          by: query.sortBy,
          order: query.order,
          allowed: {
            createdAt: users.createdAt,
            email: users.email,
            displayName: users.displayName,
          },
        },
      },
      query,
    );
  }

  /** The registrations awaiting approval, oldest first. */
  listPending(query: Pagination & { searchKey?: string }) {
    return this.users.findPage(
      {
        where: eq(users.status, 'pending'),
        search: {
          term: query.searchKey,
          columns: [users.email, users.displayName],
        },
        sort: { default: { column: users.createdAt, direction: 'asc' } },
      },
      query,
    );
  }

  /**
   * Makes a `pending` account `active` with `role`. Written only while the
   * account is still pending, so two reviewers deciding at once cannot both
   * win: the second gets a 409, as does any account not awaiting approval.
   * Who may grant `role` is the caller's to check (`UserPolicy.grant`).
   *
   * With `link`, the account is also linked to that person, on the same
   * transaction: a person who cannot be linked leaves the account pending.
   */
  async approve(id: string, role: Role, link?: PersonToLink): Promise<User> {
    return this.users.transaction(async (tx) => {
      const [approved] = await this.users.update(
        and(eq(users.id, id), eq(users.status, 'pending'))!,
        { status: 'active', role },
        tx,
      );
      if (!approved) return this.notPending(id, tx);
      if (link) await this.people.linkIn(tx, { ...link, accountId: id });
      return approved;
    });
  }

  /**
   * Makes a `pending` account `disabled` and ends its refresh tokens: a
   * pending account may have signed in. Under the session lock, as
   * `setStatus`, so a sign-in cannot save a token after the revocation.
   */
  async reject(id: string): Promise<User> {
    return this.users.transaction((tx) =>
      withAmbientTransaction(tx, async () => {
        await advisoryXactLock(tx, sessionLockKey(id));
        const [rejected] = await this.users.update(
          and(eq(users.id, id), eq(users.status, 'pending'))!,
          { status: 'disabled' },
          tx,
        );
        if (!rejected) return this.notPending(id, tx);
        await this.tokens.revokeAll(id);
        return rejected;
      }),
    );
  }

  /** 404 for no such account, 409 for one that is not pending. */
  private async notPending(id: string, tx?: DrizzleTx): Promise<never> {
    await this.lockedTarget(id, tx);
    throw new ConflictException('This account is not awaiting approval');
  }

  /** 409 when it would leave no active admin. */
  async changeRole(id: string, role: Role): Promise<User> {
    return this.users.transaction(async (tx) => {
      await tx.execute(ADMINS_LOCK);
      const user = await this.lockedTarget(id, tx);
      if (role !== 'admin') await this.assertNotLastAdmin(user, tx);
      return (await this.users.updateById(id, { role }, tx))!;
    });
  }

  /**
   * 409 when it would leave no active admin. Disabling also ends every
   * refresh token of the account; its access tokens are refused at once,
   * since every request loads the account (`JwtAuth`).
   */
  async setStatus(id: string, status: UserStatus): Promise<User> {
    return this.users.transaction((tx) =>
      withAmbientTransaction(tx, async () => {
        // Admins first, then the session: the only order both are taken in.
        await tx.execute(ADMINS_LOCK);
        await advisoryXactLock(tx, sessionLockKey(id));
        const user = await this.lockedTarget(id, tx);
        if (status !== 'active') await this.assertNotLastAdmin(user, tx);
        const updated = (await this.users.updateById(id, { status }, tx))!;
        // On this transaction, under the session lock: the revocation commits
        // with the status, and a failure rolls both back. A sign-in waiting on
        // the lock then reads `disabled`, and one that held it first has saved
        // the token this revokes.
        if (status !== 'active') await this.tokens.revokeAll(id);
        return updated;
      }),
    );
  }

  private async lockedTarget(id: string, tx?: DrizzleTx): Promise<User> {
    const user = await this.users.findById(id, tx);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  private async assertNotLastAdmin(user: User, tx: DrizzleTx): Promise<void> {
    if (user.role !== 'admin' || user.status !== 'active') return;
    if ((await this.users.countOtherActiveAdmins(user.id, tx)) === 0) {
      throw new ConflictException(
        'This is the last active admin: promote another account first',
      );
    }
  }
}
