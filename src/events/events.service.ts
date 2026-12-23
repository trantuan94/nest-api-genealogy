import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import type {
  PaginatedResult,
  Pagination,
} from '../database/base-pg.repository.js';
import type { DrizzleTx } from '../database/database.js';
import { isUniqueViolation } from '../database/pg-errors.js';
import { PeopleRepository } from '../people/people.repository.js';
import { PeopleService } from '../people/people.service.js';
import type { Person } from '../people/person.js';
import {
  type ChangeContext,
  type Revision,
  Revisions,
} from '../revisions/revisions.js';
import { TreeRepository } from '../tree/tree.repository.js';
import { isExactlyBefore, type RecordedDate, sortKeyOf } from './event-date.js';
import { dateOf, toEventSnapshot } from './event-response.js';
import {
  type EventOwner,
  type EventRow,
  EventsRepository,
} from './events.repository.js';
import type { CreateEvent, UpdateEvent } from './events.schemas.js';
import { type EventKind, PERSON_EVENT_KINDS } from './events.table.js';

const NOT_FOUND = 'Event not found';

const isPersonKind = (kind: EventKind) =>
  (PERSON_EVENT_KINDS as readonly string[]).includes(kind);

const ownerOf = (event: EventRow): EventOwner =>
  event.personId ? { personId: event.personId } : { unionId: event.unionId! };

const dateColumns = (date: RecordedDate) => ({
  ...date,
  sortKey: sortKeyOf(date),
});

/**
 * The events of people and unions. Every write locks the owner's row first
 * — the person's, which a person write also takes, or the union's — then
 * writes and records a revision on the same transaction. An event changes
 * no generation, so it takes no tree lock. Recording a death marks the
 * person dead; deleting it does not bring them back (ADR-0004).
 */
@Injectable()
export class EventsService {
  constructor(
    private readonly events: EventsRepository,
    private readonly people: PeopleRepository,
    private readonly peopleService: PeopleService,
    private readonly tree: TreeRepository,
    private readonly revisions: Revisions,
  ) {}

  /** A person in the tree (404 otherwise) and its events, oldest first. */
  async ofPerson(
    personId: string,
  ): Promise<{ person: Person; events: EventRow[] }> {
    const person = await this.peopleService.get(personId);
    return { person, events: await this.events.listOf({ personId }) };
  }

  /** A union's events, oldest first; 404 for no such union. */
  async ofUnion(unionId: string): Promise<EventRow[]> {
    if (!(await this.tree.findUnion(unionId))) {
      throw new NotFoundException('Union not found');
    }
    return this.events.listOf({ unionId });
  }

  /** The event, and its person when it has one; 404 when that is deleted. */
  async get(id: string): Promise<{ event: EventRow; person?: Person }> {
    const event = await this.events.findById(id);
    if (!event) throw new NotFoundException(NOT_FOUND);
    if (!event.personId) return { event };
    const [person] = await this.peopleService.findLive([event.personId]);
    if (!person) throw new NotFoundException(NOT_FOUND);
    return { event, person };
  }

  /**
   * Records an event on its owner. 400 for a kind the owner cannot have
   * and for a death before the birth (both known to the day); 409 for a
   * second birth, death, marriage or divorce.
   */
  create(
    owner: EventOwner,
    input: CreateEvent,
    context: ChangeContext,
  ): Promise<EventRow> {
    const onPerson = 'personId' in owner;
    if (onPerson !== isPersonKind(input.kind)) {
      throw new BadRequestException(
        `A ${input.kind} is recorded on a ${onPerson ? 'union' : 'person'}`,
      );
    }
    return this.events.transaction(async (tx) => {
      await this.lockOwner(tx, owner);
      if ('personId' in owner) {
        await this.assertChronology(tx, owner.personId, input.kind, input.date);
      }
      if (
        input.kind !== 'burial' &&
        (await this.hasKind(tx, owner, input.kind))
      ) {
        throw new ConflictException(`A ${input.kind} is already recorded`);
      }
      let created: EventRow;
      try {
        created = await this.events.insert(
          {
            personId: 'personId' in owner ? owner.personId : null,
            unionId: 'unionId' in owner ? owner.unionId : null,
            kind: input.kind,
            ...dateColumns(input.date),
            place: input.place ?? null,
            notes: input.notes ?? null,
          },
          tx,
        );
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictException(`A ${input.kind} is already recorded`);
        }
        throw error;
      }
      await this.record(tx, 'create', null, created, context);
      if (created.kind === 'death') {
        await this.peopleService.markDeadIn(tx, created.personId!, context);
      }
      return created;
    });
  }

  /** A new date, place or notes. 400 for a death before the birth. */
  update(
    id: string,
    patch: UpdateEvent,
    context: ChangeContext,
  ): Promise<EventRow> {
    return this.change(id, async (tx, locked) => {
      if (patch.date && locked.personId) {
        await this.assertChronology(
          tx,
          locked.personId,
          locked.kind,
          patch.date,
        );
      }
      const updated = await this.events.updateById(
        id,
        {
          ...(patch.date ? dateColumns(patch.date) : {}),
          ...(patch.place !== undefined ? { place: patch.place ?? null } : {}),
          ...(patch.notes !== undefined ? { notes: patch.notes ?? null } : {}),
        },
        tx,
      );
      if (
        !isDeepStrictEqual(toEventSnapshot(locked), toEventSnapshot(updated!))
      ) {
        await this.record(tx, 'update', locked, updated!, context);
      }
      return updated!;
    });
  }

  /** Deletes the event. A death deleted leaves the person dead (ADR-0004). */
  async remove(id: string, context: ChangeContext): Promise<void> {
    await this.change(id, async (tx, locked) => {
      await this.events.deleteById(id, tx);
      await this.record(tx, 'delete', locked, null, context);
      return locked;
    });
  }

  /** The event's revisions, newest first; kept after it is deleted. */
  history(
    id: string,
    pagination: Pagination,
  ): Promise<PaginatedResult<Revision>> {
    return this.revisions.historyOf('event', id, pagination);
  }

  /**
   * Locks the owner, then the event — the order `create` takes — and hands
   * the locked event to `write`. 404 when either is gone.
   */
  private change(
    id: string,
    write: (tx: DrizzleTx, locked: EventRow) => Promise<EventRow>,
  ): Promise<EventRow> {
    return this.events.transaction(async (tx) => {
      const found = await this.events.findById(id, tx);
      if (!found) throw new NotFoundException(NOT_FOUND);
      await this.lockOwner(tx, ownerOf(found), NOT_FOUND);
      const locked = await this.events.lock(id, tx);
      if (!locked) throw new NotFoundException(NOT_FOUND);
      return write(tx, locked);
    });
  }

  private async lockOwner(
    tx: DrizzleTx,
    owner: EventOwner,
    notFound?: string,
  ): Promise<void> {
    const found =
      'personId' in owner
        ? await this.people.lock(owner.personId, 'live', tx)
        : await this.tree.lockUnion(owner.unionId, tx);
    if (!found) {
      throw new NotFoundException(
        notFound ??
          ('personId' in owner ? 'Person not found' : 'Union not found'),
      );
    }
  }

  private async hasKind(
    tx: DrizzleTx,
    owner: EventOwner,
    kind: EventKind,
  ): Promise<boolean> {
    const rows = await this.events.listOf(owner, tx);
    return rows.some((row) => row.kind === kind);
  }

  /** 400 when a death would fall before the birth, both known to the day. */
  private async assertChronology(
    tx: DrizzleTx,
    personId: string,
    kind: EventKind,
    date: RecordedDate,
  ): Promise<void> {
    if (kind !== 'birth' && kind !== 'death') return;
    const other = await this.events.findOfPerson(
      personId,
      kind === 'birth' ? 'death' : 'birth',
      tx,
    );
    if (!other) return;
    const [birth, death] =
      kind === 'birth' ? [date, dateOf(other)] : [dateOf(other), date];
    if (isExactlyBefore(death, birth)) {
      throw new BadRequestException('A death cannot be before the birth');
    }
  }

  private record(
    tx: DrizzleTx,
    action: 'create' | 'update' | 'delete',
    before: EventRow | null,
    after: EventRow | null,
    context: ChangeContext,
  ): Promise<void> {
    return this.revisions.record(
      tx,
      {
        entity: 'event',
        entityId: (after ?? before)!.id,
        action,
        before: before && toEventSnapshot(before),
        after: after && toEventSnapshot(after),
      },
      context,
    );
  }
}
