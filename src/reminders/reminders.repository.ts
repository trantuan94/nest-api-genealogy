import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray, isNull, lt, type SQL, sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { presenceIs } from '../people/people.repository.js';
import { people } from '../people/people.table.js';
import type { User } from '../users/user.js';
import { USER_COLUMNS } from '../users/users.repository.js';
import { users } from '../users/users.table.js';
import { reminderDeliveries } from './reminder-deliveries.table.js';

/** An account that asked for reminders, and the person of the tree it is. */
export type Recipient = User & { personId: string };

/** One giỗ of one person: the day it falls on, `YYYY-MM-DD`. */
export interface DueGio {
  personId: string;
  occursOn: string;
}

/**
 * How long a claim holds without its mail having gone: far longer than a
 * send takes, retries included. Older, its process died, and the next run
 * takes it over.
 */
const STALE_CLAIM = sql`interval '1 hour'`;

/** Who asked to be reminded, and what each was reminded of. */
@Injectable()
export class RemindersRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Active accounts that opted in and are a live, living person of the tree. */
  recipients(): Promise<Recipient[]> {
    return this.wanting();
  }

  /** The account as it stands now; undefined once it no longer wants a mail. */
  async recipient(accountId: string): Promise<Recipient | undefined> {
    return (await this.wanting(eq(users.id, accountId)))[0];
  }

  private wanting(which?: SQL): Promise<Recipient[]> {
    return this.db
      .select({ ...USER_COLUMNS, personId: people.id })
      .from(users)
      .innerJoin(people, eq(people.accountId, users.id))
      .where(
        and(
          eq(users.remindersEnabled, true),
          eq(users.status, 'active'),
          eq(people.isLiving, true),
          presenceIs('live'),
          which,
        ),
      )
      .orderBy(asc(users.id));
  }

  /**
   * Claims the giỗ nobody has reminded this account of: the ones returned
   * are the caller's to send, and no other instance's. Leaves out what was
   * sent, and what another run claimed less than an hour ago.
   */
  async claim(
    accountId: string,
    due: DueGio[],
  ): Promise<(DueGio & { id: string })[]> {
    if (due.length === 0) return [];
    return this.db
      .insert(reminderDeliveries)
      .values(due.map((gio) => ({ accountId, ...gio })))
      .onConflictDoUpdate({
        target: [
          reminderDeliveries.accountId,
          reminderDeliveries.personId,
          reminderDeliveries.occursOn,
        ],
        set: { claimedAt: sql`now()` },
        setWhere: and(
          isNull(reminderDeliveries.sentAt),
          lt(reminderDeliveries.claimedAt, sql`now() - ${STALE_CLAIM}`),
        ),
      })
      .returning({
        id: reminderDeliveries.id,
        personId: reminderDeliveries.personId,
        occursOn: reminderDeliveries.occursOn,
      });
  }

  async markSent(ids: string[]): Promise<void> {
    await this.db
      .update(reminderDeliveries)
      .set({ sentAt: sql`now()` })
      .where(inArray(reminderDeliveries.id, ids));
  }

  /** Gives claims back after a failed send, for the next run to take. */
  async release(ids: string[]): Promise<void> {
    await this.db
      .delete(reminderDeliveries)
      .where(
        and(
          inArray(reminderDeliveries.id, ids),
          isNull(reminderDeliveries.sentAt),
        ),
      );
  }
}
