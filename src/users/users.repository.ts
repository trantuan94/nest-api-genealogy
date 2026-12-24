import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, ne, type SQL } from 'drizzle-orm';
import {
  BasePgRepository,
  type OrderBy,
} from '../database/base-pg.repository.js';
import type { DrizzleTx } from '../database/database.js';
import type { User } from './user.js';
import { users } from './users.table.js';

/** Every column but `password_hash`: what a query of this repository returns. */
export const USER_COLUMNS = {
  id: users.id,
  email: users.email,
  displayName: users.displayName,
  role: users.role,
  status: users.status,
  remindersEnabled: users.remindersEnabled,
  passwordChangedAt: users.passwordChangedAt,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
};

/**
 * The accounts. Every read and every `RETURNING` projects `USER_COLUMNS`, so
 * the password hash leaves this class only through `findCredentials`: it
 * cannot reach a response or a log by way of a row someone returned whole.
 * The base class's reads and writes are overridden to that end.
 */
@Injectable()
export class UsersRepository extends BasePgRepository<
  typeof users,
  User,
  typeof users.$inferInsert
> {
  protected readonly table = users;
  protected readonly idColumn = users.id;

  /** The account and its hash, for checking a password and nothing else. */
  async findCredentials(
    email: string,
  ): Promise<{ user: User; passwordHash: string } | undefined> {
    const [row] = await this.db
      .select({ ...USER_COLUMNS, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (!row) return undefined;
    const { passwordHash, ...user } = row;
    return { user, passwordHash };
  }

  /** The same, by id, optionally inside a transaction. */
  async findCredentialsById(
    id: string,
    tx?: DrizzleTx,
  ): Promise<{ user: User; passwordHash: string } | undefined> {
    const [row] = await this.executor(tx)
      .select({ ...USER_COLUMNS, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    if (!row) return undefined;
    const { passwordHash, ...user } = row;
    return { user, passwordHash };
  }

  async countOtherActiveAdmins(
    exceptId: string,
    tx: DrizzleTx,
  ): Promise<number> {
    return this.count(
      and(
        eq(users.role, 'admin'),
        eq(users.status, 'active'),
        ne(users.id, exceptId),
      ),
      tx,
    );
  }

  override async findOne(
    where: SQL,
    tx?: DrizzleTx,
  ): Promise<User | undefined> {
    const [row] = await this.executor(tx)
      .select(USER_COLUMNS)
      .from(users)
      .where(where)
      .limit(1);
    return row;
  }

  override async find(
    where?: SQL,
    options: {
      orderBy?: OrderBy[];
      limit?: number;
      offset?: number;
      tx?: DrizzleTx;
    } = {},
  ): Promise<User[]> {
    let query = this.executor(options.tx)
      .select(USER_COLUMNS)
      .from(users)
      .where(where)
      .$dynamic();
    if (options.orderBy?.length) {
      query = query.orderBy(
        ...options.orderBy.map(({ column, direction }) =>
          direction === 'desc' ? desc(column) : asc(column),
        ),
      );
    }
    if (options.limit !== undefined) query = query.limit(options.limit);
    if (options.offset !== undefined) query = query.offset(options.offset);
    return query;
  }

  override async insert(
    values: typeof users.$inferInsert,
    tx?: DrizzleTx,
  ): Promise<User> {
    const [row] = await this.executor(tx)
      .insert(users)
      .values(values)
      .returning(USER_COLUMNS);
    return row!;
  }

  override async insertMany(
    values: (typeof users.$inferInsert)[],
    tx?: DrizzleTx,
  ): Promise<User[]> {
    if (values.length === 0) return [];
    return this.executor(tx)
      .insert(users)
      .values(values)
      .returning(USER_COLUMNS);
  }

  override async update(
    where: SQL,
    changes: Partial<typeof users.$inferInsert>,
    tx?: DrizzleTx,
  ): Promise<User[]> {
    return this.executor(tx)
      .update(users)
      .set(changes)
      .where(where)
      .returning(USER_COLUMNS);
  }

  override async delete(where: SQL, tx?: DrizzleTx): Promise<User[]> {
    return this.executor(tx).delete(users).where(where).returning(USER_COLUMNS);
  }
}
