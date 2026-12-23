import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { and, inArray, isNull } from 'drizzle-orm';
import type { DrizzleTx } from '../database/database.js';
import { isUniqueViolation } from '../database/pg-errors.js';
import { advisoryXactLock, TREE_STRUCTURE_LOCK } from '../database/pg-locks.js';
import { PeopleRepository } from '../people/people.repository.js';
import { PeopleService } from '../people/people.service.js';
import { people } from '../people/people.table.js';
import type { Person } from '../people/person.js';
import { type ChangeContext, Revisions } from '../revisions/revisions.js';
import type { RevisionAction } from '../revisions/revisions.table.js';
import { suggestChildLineage, suggestPartnerLineage } from './generations.js';
import { EventsRepository } from '../events/events.repository.js';
import { TreeGenerations } from './tree-generations.js';
import { TreeRepository, type Union } from './tree.repository.js';
import type {
  CreateUnion,
  NewChild,
  NewSpouse,
  PutChild,
  UpdateUnion,
} from './tree.schemas.js';

/** A union as its revisions store it, and as the API shows it. */
export const toUnionSnapshot = (union: Union) => ({
  id: union.id,
  partnerAId: union.partnerAId,
  partnerBId: union.partnerBId,
  order: union.order,
  children: union.children.map((child) => ({
    personId: child.personId,
    relation: child.relation,
    birthOrder: child.birthOrder,
  })),
});

const partnersOf = (union: Pick<Union, 'partnerAId' | 'partnerBId'>) =>
  union.partnerBId ? [union.partnerAId, union.partnerBId] : [union.partnerAId];

const UNION_NOT_FOUND = 'Union not found';

/**
 * The tree's shape: unions and their children. Every write takes
 * `TREE_STRUCTURE_LOCK`, refuses a cycle (`TreeRepository.wouldCycle`),
 * records the union's revision and recomputes the generations
 * (`TreeGenerations`), all on one transaction.
 */
@Injectable()
export class TreeService {
  constructor(
    private readonly tree: TreeRepository,
    private readonly peopleRows: PeopleRepository,
    private readonly people: PeopleService,
    private readonly generations: TreeGenerations,
    private readonly revisions: Revisions,
    private readonly events: EventsRepository,
  ) {}

  async getUnion(id: string): Promise<Union> {
    const union = await this.tree.findUnion(id);
    if (!union) throw new NotFoundException(UNION_NOT_FOUND);
    return union;
  }

  /** 409 when the couple already has a union. */
  async createUnion(input: CreateUnion, context: ChangeContext) {
    const id = await this.structural(context, async (tx) => {
      await this.assertLive(tx, partnersOf(input));
      const union = await this.insertUnion(tx, input);
      await this.recordUnion(tx, 'create', null, union, context);
      return union.id;
    });
    return this.getUnion(id);
  }

  /**
   * Changes the order, or records the partner a union lacked. 409 when it
   * already has one, or when the new partner is a descendant of its children.
   */
  async updateUnion(id: string, patch: UpdateUnion, context: ChangeContext) {
    await this.structural(context, async (tx) => {
      const union = await this.lockUnion(tx, id);
      if (patch.partnerBId !== undefined) {
        if (union.partnerBId !== null) {
          throw new ConflictException('This union already has two partners');
        }
        if (patch.partnerBId === union.partnerAId) {
          throw new BadRequestException('A union needs two different people');
        }
        await this.assertLive(tx, [patch.partnerBId]);
        await this.assertNoCycle(
          tx,
          [patch.partnerBId],
          union.children.map((child) => child.personId),
        );
      }
      try {
        await this.tree.updateUnion(id, patch, tx);
      } catch (error) {
        throw this.coupleTaken(error);
      }
      await this.recordUnion(
        tx,
        'update',
        union,
        await this.relock(tx, id),
        context,
      );
    });
    return this.getUnion(id);
  }

  /** 409 while it has children: unlink them first. */
  async deleteUnion(id: string, context: ChangeContext): Promise<void> {
    await this.structural(context, async (tx) => {
      const union = await this.lockUnion(tx, id);
      if (union.children.length > 0) {
        throw new ConflictException(
          'This union has children: unlink them first',
        );
      }
      // Under the union's lock, which every event write on it takes too.
      if ((await this.events.listOf({ unionId: id }, tx)).length > 0) {
        throw new ConflictException('This union has events: delete them first');
      }
      await this.tree.deleteUnion(id, tx);
      await this.recordUnion(tx, 'delete', union, null, context);
    });
  }

  /**
   * Makes `personId` a child of the union, or changes how. 409 for a cycle
   * (the person is a partner, or an ancestor of one) and for a second union
   * the person was born to.
   */
  async putChild(
    unionId: string,
    personId: string,
    input: PutChild,
    context: ChangeContext,
  ) {
    await this.structural(context, async (tx) => {
      const union = await this.lockUnion(tx, unionId);
      await this.assertLive(tx, [personId]);
      await this.assertNoCycle(tx, partnersOf(union), [personId]);
      await this.linkChild(tx, unionId, personId, input);
      await this.recordUnion(
        tx,
        'update',
        union,
        await this.relock(tx, unionId),
        context,
      );
    });
    return this.getUnion(unionId);
  }

  async removeChild(
    unionId: string,
    personId: string,
    context: ChangeContext,
  ): Promise<void> {
    await this.structural(context, async (tx) => {
      const union = await this.lockUnion(tx, unionId);
      if (!(await this.tree.removeChild(unionId, personId, tx))) {
        throw new NotFoundException('This person is not a child of the union');
      }
      await this.recordUnion(
        tx,
        'update',
        union,
        await this.relock(tx, unionId),
        context,
      );
    });
  }

  /**
   * A new person, as a child of `parentId`: of the union named, else of the
   * parent's only union, else of a new union of the parent alone. Its lineage
   * is suggested from the parents unless given (ADR-0003).
   */
  async addChild(
    parentId: string,
    input: NewChild,
    context: ChangeContext,
  ): Promise<{ person: Person; union: Union }> {
    const { unionId, relation, birthOrder, lineage, ...fields } = input;
    const ids = await this.structural(context, async (tx) => {
      const [parent] = await this.assertLive(tx, [parentId]);
      const union = await this.unionForChild(tx, parent!.id, unionId, context);
      const parents = await this.peopleRows.find(
        inArray(people.id, partnersOf(union)),
        { tx },
      );
      const child = await this.people.createIn(
        tx,
        {
          ...fields,
          lineage: lineage ?? suggestChildLineage(parents, relation),
        },
        context,
      );
      await this.linkChild(tx, union.id, child.id, { relation, birthOrder });
      await this.recordUnion(
        tx,
        'update',
        union,
        await this.relock(tx, union.id),
        context,
      );
      return { personId: child.id, unionId: union.id };
    });
    return {
      person: await this.people.get(ids.personId),
      union: await this.getUnion(ids.unionId),
    };
  }

  /** A new person, in a new union with `personId` (as its `partner_a`). */
  async addSpouse(
    personId: string,
    input: NewSpouse,
    context: ChangeContext,
  ): Promise<{ person: Person; union: Union }> {
    const { order, lineage, ...fields } = input;
    const ids = await this.structural(context, async (tx) => {
      const [partner] = await this.assertLive(tx, [personId]);
      const spouse = await this.people.createIn(
        tx,
        { ...fields, lineage: lineage ?? suggestPartnerLineage(partner!) },
        context,
      );
      const union = await this.insertUnion(tx, {
        partnerAId: personId,
        partnerBId: spouse.id,
        order,
      });
      await this.recordUnion(tx, 'create', null, union, context);
      return { personId: spouse.id, unionId: union.id };
    });
    return {
      person: await this.people.get(ids.personId),
      union: await this.getUnion(ids.unionId),
    };
  }

  /** The living tree around a live person (404 otherwise). */
  async graph(
    personId: string,
    direction: 'ancestors' | 'descendants',
    depth: number,
  ): Promise<{ people: Person[]; unions: Union[] }> {
    await this.people.get(personId);
    const { personIds, unions } = await this.tree.graph(
      personId,
      direction,
      depth,
    );
    return { people: await this.people.findLive(personIds), unions };
  }

  async historyOf(id: string, pagination: { page: number; limit: number }) {
    const page = await this.revisions.historyOf('union', id, pagination);
    if (page.total === 0) throw new NotFoundException(UNION_NOT_FOUND);
    return page;
  }

  /**
   * `work` under `TREE_STRUCTURE_LOCK`, then the generations recomputed, on
   * one transaction.
   */
  private structural<T>(
    context: ChangeContext,
    work: (tx: DrizzleTx) => Promise<T>,
  ): Promise<T> {
    return this.peopleRows.transaction(async (tx) => {
      await advisoryXactLock(tx, TREE_STRUCTURE_LOCK);
      const result = await work(tx);
      await this.generations.recompute(tx, context);
      return result;
    });
  }

  private async unionForChild(
    tx: DrizzleTx,
    parentId: string,
    unionId: string | undefined,
    context: ChangeContext,
  ): Promise<Union> {
    if (unionId) {
      const union = await this.lockUnion(tx, unionId);
      if (!partnersOf(union).includes(parentId)) {
        throw new BadRequestException(
          'The union named is not one of this person',
        );
      }
      return union;
    }
    const own = await this.tree.unionsOf(parentId, tx);
    if (own.length > 1) {
      throw new BadRequestException(
        'This person has several unions: name the one in `unionId`',
      );
    }
    if (own.length === 1) return this.lockUnion(tx, own[0]!.id);
    const created = await this.insertUnion(tx, {
      partnerAId: parentId,
      partnerBId: null,
      order: 1,
    });
    await this.recordUnion(tx, 'create', null, created, context);
    return created;
  }

  private async insertUnion(tx: DrizzleTx, input: CreateUnion): Promise<Union> {
    try {
      const row = await this.tree.insertUnion(input, tx);
      return { ...row, children: [] };
    } catch (error) {
      throw this.coupleTaken(error);
    }
  }

  private async linkChild(
    tx: DrizzleTx,
    unionId: string,
    personId: string,
    { relation, birthOrder }: PutChild,
  ): Promise<void> {
    try {
      await this.tree.putChild(unionId, { personId, relation, birthOrder }, tx);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'This person already has parents by birth: link them as adopted or a stepchild',
        );
      }
      throw error;
    }
  }

  private coupleTaken(error: unknown): unknown {
    return isUniqueViolation(error)
      ? new ConflictException('These two already have a union')
      : error;
  }

  private async assertNoCycle(
    tx: DrizzleTx,
    parentIds: string[],
    childIds: string[],
  ): Promise<void> {
    if (await this.tree.wouldCycle(tx, parentIds, childIds)) {
      throw new ConflictException('This would make someone their own ancestor');
    }
  }

  /** The live people `ids`, in that order; 404 when one is missing or deleted. */
  private async assertLive(tx: DrizzleTx, ids: string[]) {
    const rows = await this.peopleRows.find(
      and(inArray(people.id, ids), isNull(people.deletedAt)),
      { tx },
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    if (ids.some((id) => !byId.has(id))) {
      throw new NotFoundException('Person not found');
    }
    return ids.map((id) => byId.get(id)!);
  }

  private async lockUnion(tx: DrizzleTx, id: string): Promise<Union> {
    const union = await this.tree.lockUnion(id, tx);
    if (!union) throw new NotFoundException(UNION_NOT_FOUND);
    return union;
  }

  private async relock(tx: DrizzleTx, id: string): Promise<Union> {
    return (await this.tree.findUnion(id, tx))!;
  }

  private async recordUnion(
    tx: DrizzleTx,
    action: RevisionAction,
    before: Union | null,
    after: Union | null,
    context: ChangeContext,
  ): Promise<void> {
    const snapshots = {
      before: before && toUnionSnapshot(before),
      after: after && toUnionSnapshot(after),
    };
    if (
      action === 'update' &&
      isDeepStrictEqual(snapshots.before, snapshots.after)
    ) {
      return;
    }
    await this.revisions.record(
      tx,
      {
        entity: 'union',
        entityId: (before ?? after)!.id,
        action,
        ...snapshots,
      },
      context,
    );
  }
}
