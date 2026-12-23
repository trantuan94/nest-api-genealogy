import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { and, eq, inArray, type SQL } from 'drizzle-orm';
import type {
  PaginatedResult,
  Pagination,
  SortOrder,
} from '../database/base-pg.repository.js';
import type { DrizzleTx } from '../database/database.js';
import { advisoryXactLock, TREE_STRUCTURE_LOCK } from '../database/pg-locks.js';
import { BranchesRepository } from '../branches/branches.repository.js';
import { EventsRepository } from '../events/events.repository.js';
import { type ChangeContext, Revisions } from '../revisions/revisions.js';
import { TreeGenerations } from '../tree/tree-generations.js';
import type { Revision } from '../revisions/revisions.js';
import {
  PeopleRepository,
  type Presence,
  presenceIs,
} from './people.repository.js';
import type {
  CreatePerson,
  PersonNamesInput,
  UpdatePerson,
} from './people.schemas.js';
import { type Lineage, people } from './people.table.js';
import type { Person, PersonName, PersonRow } from './person.js';
import { toPersonSnapshot } from './person-response.js';

export interface PeopleQuery extends Pagination {
  searchKey?: string;
  generation?: number;
  lineage?: Lineage;
  presence: Presence;
  /** Only these people: a branch's. */
  ids?: string[];
  sortBy?: string;
  order?: SortOrder;
}

const NOT_FOUND = 'Person not found';

const namesFrom = (input: PersonNamesInput): PersonName[] =>
  input.map(({ kind, value, hanValue, isPrimary }) => ({
    kind,
    value,
    hanValue: hanValue ?? null,
    isPrimary,
  }));

/**
 * The people of the tree. Every write locks the person's row, reads its
 * `before`, writes, and records a revision on the same transaction: a change
 * and its history commit together, and two writes to one person take turns.
 */
@Injectable()
export class PeopleService {
  constructor(
    private readonly people: PeopleRepository,
    private readonly revisions: Revisions,
    private readonly generations: TreeGenerations,
    private readonly events: EventsRepository,
    private readonly branches: BranchesRepository,
  ) {}

  async list(query: PeopleQuery): Promise<PaginatedResult<Person>> {
    const filters: (SQL | undefined)[] = [presenceIs(query.presence)];
    if (query.generation !== undefined) {
      filters.push(eq(people.generation, query.generation));
    }
    if (query.lineage) filters.push(eq(people.lineage, query.lineage));
    if (query.ids) filters.push(inArray(people.id, query.ids));
    const term = query.searchKey?.trim();
    if (term) filters.push(this.people.nameMatches(term));
    const page = await this.people.findPage(
      {
        where: and(...filters),
        sort: {
          default: { column: people.generation, direction: 'asc' },
          by: query.sortBy,
          order: query.order,
          allowed: {
            generation: people.generation,
            surname: people.surname,
            createdAt: people.createdAt,
          },
        },
      },
      query,
    );
    return { ...page, data: await this.withNames(page.data) };
  }

  /** The live people among `ids`, with their names; the deleted are left out. */
  async findLive(ids: string[]): Promise<Person[]> {
    if (ids.length === 0) return [];
    const rows = await this.people.find(
      and(inArray(people.id, ids), presenceIs('live')),
    );
    return this.withNames(rows);
  }

  async get(id: string, presence: Presence | 'any' = 'live'): Promise<Person> {
    const row = await this.people.findOne(
      presence === 'any'
        ? eq(people.id, id)
        : and(eq(people.id, id), presenceIs(presence))!,
    );
    if (!row) throw new NotFoundException(NOT_FOUND);
    const [person] = await this.withNames([row]);
    return person!;
  }

  create(input: CreatePerson, context: ChangeContext): Promise<Person> {
    return this.people.transaction((tx) => this.createIn(tx, input, context));
  }

  /** A new person and its `create` revision, on the caller's transaction. */
  async createIn(
    tx: DrizzleTx,
    input: CreatePerson,
    context: ChangeContext,
  ): Promise<Person> {
    const { names, ...fields } = input;
    const row = await this.people.insert(fields, tx);
    await this.people.replaceNames(row.id, namesFrom(names), tx);
    const created = await this.read(row, tx);
    await this.revisions.record(
      tx,
      {
        entity: 'person',
        entityId: row.id,
        action: 'create',
        before: null,
        after: toPersonSnapshot(created),
      },
      context,
    );
    return created;
  }

  /**
   * A generation or a lineage is the tree's shape: changing one takes
   * `TREE_STRUCTURE_LOCK` and recomputes the generations below. A generation
   * is set by hand only on a root (409 otherwise, ADR-0003).
   */
  update(
    id: string,
    patch: UpdatePerson,
    context: ChangeContext,
  ): Promise<Person> {
    const structural =
      patch.generation !== undefined || patch.lineage !== undefined;
    return this.change(
      id,
      'live',
      'update',
      context,
      async (tx) => {
        if (patch.generation !== undefined) {
          await this.generations.assertRoot(tx, id);
        }
        // Under the person's lock, which every event write takes too.
        if (
          patch.lineage !== undefined &&
          patch.lineage !== 'member' &&
          (await this.branches.foundedBy(id, tx))
        ) {
          throw new ConflictException(
            'This person founded a branch: delete it first',
          );
        }
        if (
          patch.isLiving === true &&
          (await this.events.findOfPerson(id, 'death', tx))
        ) {
          throw new ConflictException(
            'This person has a death recorded: delete it first',
          );
        }
        await this.people.updateById(id, patch, tx);
      },
      { structural },
    );
  }

  replaceNames(
    id: string,
    names: PersonNamesInput,
    context: ChangeContext,
  ): Promise<Person> {
    return this.change(id, 'live', 'update', context, async (tx) => {
      await this.people.replaceNames(id, namesFrom(names), tx);
    });
  }

  /**
   * Marks the person dead, with its revision, on the caller's transaction:
   * recording a death does. Nothing when it already is.
   */
  async markDeadIn(
    tx: DrizzleTx,
    id: string,
    context: ChangeContext,
  ): Promise<void> {
    await this.changeIn(tx, id, 'live', 'update', context, async () => {
      await this.people.updateById(id, { isLiving: false }, tx);
    });
  }

  /** Soft: the row stays, out of every read but an admin's. */
  async remove(id: string, context: ChangeContext): Promise<void> {
    await this.change(id, 'live', 'delete', context, async (tx) => {
      // Under the person's lock, which founding a branch takes too.
      if (await this.branches.foundedBy(id, tx)) {
        throw new ConflictException(
          'This person founded a branch: delete it first',
        );
      }
      await this.people.updateById(id, { deletedAt: new Date() }, tx);
    });
  }

  /** 404 for no such person, 409 for one that is not deleted. */
  async restore(id: string, context: ChangeContext): Promise<Person> {
    try {
      return await this.change(
        id,
        'deleted',
        'restore',
        context,
        async (tx) => {
          await this.people.updateById(id, { deletedAt: null }, tx);
        },
      );
    } catch (error) {
      if (error instanceof NotFoundException && (await this.exists(id))) {
        throw new ConflictException('This person is not deleted');
      }
      throw error;
    }
  }

  /** The person's revisions, newest first; 404 unless it is `presence`. */
  async history(
    id: string,
    presence: Presence | 'any',
    pagination: Pagination,
  ): Promise<{ person: Person; page: PaginatedResult<Revision> }> {
    return {
      person: await this.get(id, presence),
      page: await this.revisions.historyOf('person', id, pagination),
    };
  }

  /**
   * Locks the person (404 unless it is `presence`), applies `write`, and
   * records the revision from the states read before and after, on one
   * transaction. A write that changes nothing records nothing.
   */
  private change(
    id: string,
    presence: Presence,
    action: 'update' | 'delete' | 'restore',
    context: ChangeContext,
    write: (tx: DrizzleTx) => Promise<void>,
    { structural = false } = {},
  ): Promise<Person> {
    return this.people.transaction(async (tx) => {
      // The tree first, then the row: the order every structural write uses.
      if (structural) await advisoryXactLock(tx, TREE_STRUCTURE_LOCK);
      const current = await this.changeIn(
        tx,
        id,
        presence,
        action,
        context,
        write,
      );
      if (!structural) return current;
      await this.generations.recompute(tx, context);
      return this.read((await this.people.findById(id, tx))!, tx);
    });
  }

  /** `change`'s lock, write and revision, on the caller's transaction. */
  private async changeIn(
    tx: DrizzleTx,
    id: string,
    presence: Presence,
    action: 'update' | 'delete' | 'restore',
    context: ChangeContext,
    write: (tx: DrizzleTx) => Promise<void>,
  ): Promise<Person> {
    const locked = await this.people.lock(id, presence, tx);
    if (!locked) throw new NotFoundException(NOT_FOUND);
    const before = toPersonSnapshot(await this.read(locked, tx));
    await write(tx);
    const current = await this.read((await this.people.findById(id, tx))!, tx);
    const after = toPersonSnapshot(current);
    if (action === 'update' && isDeepStrictEqual(before, after)) return current;
    await this.revisions.record(
      tx,
      {
        entity: 'person',
        entityId: id,
        action,
        before,
        after: action === 'delete' ? null : after,
      },
      context,
    );
    return current;
  }

  private async read(row: PersonRow, tx: DrizzleTx): Promise<Person> {
    const names = await this.people.namesOf([row.id], tx);
    return { ...row, names: names.get(row.id) ?? [] };
  }

  private async withNames(rows: PersonRow[]): Promise<Person[]> {
    const names = await this.people.namesOf(rows.map((row) => row.id));
    return rows.map((row) => ({ ...row, names: names.get(row.id) ?? [] }));
  }

  private exists(id: string): Promise<boolean> {
    return this.people.exists(eq(people.id, id));
  }
}
