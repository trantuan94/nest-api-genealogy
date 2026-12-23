import { Injectable } from '@nestjs/common';
import { and, asc, eq, type SQL } from 'drizzle-orm';
import { BasePgRepository } from '../database/base-pg.repository.js';
import type { DrizzleTx } from '../database/database.js';
import { events, type PersonEventKind } from './events.table.js';

export type EventRow = typeof events.$inferSelect;

/** Whose events: one person's, or one union's. */
export type EventOwner = { personId: string } | { unionId: string };

export const ownedBy = (owner: EventOwner): SQL =>
  'personId' in owner
    ? eq(events.personId, owner.personId)
    : eq(events.unionId, owner.unionId);

@Injectable()
export class EventsRepository extends BasePgRepository<typeof events> {
  protected readonly table = events;
  protected readonly idColumn = events.id;

  /** The owner's events, oldest first. */
  listOf(owner: EventOwner, tx?: DrizzleTx): Promise<EventRow[]> {
    return this.executor(tx)
      .select()
      .from(events)
      .where(ownedBy(owner))
      .orderBy(asc(events.sortKey), asc(events.id));
  }

  /** The event, its row locked until `tx` ends. */
  async lock(id: string, tx: DrizzleTx): Promise<EventRow | undefined> {
    const [row] = await tx
      .select()
      .from(events)
      .where(eq(events.id, id))
      .for('update');
    return row;
  }

  /** The person's birth or death, if recorded. */
  async findOfPerson(
    personId: string,
    kind: Extract<PersonEventKind, 'birth' | 'death'>,
    tx?: DrizzleTx,
  ): Promise<EventRow | undefined> {
    const [row] = await this.executor(tx)
      .select()
      .from(events)
      .where(and(eq(events.personId, personId), eq(events.kind, kind)));
    return row;
  }

  /** Every death recorded; whose are still in the tree is the caller's to ask. */
  deaths(): Promise<EventRow[]> {
    return this.db.select().from(events).where(eq(events.kind, 'death'));
  }
}
