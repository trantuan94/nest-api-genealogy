import { ConflictException, Injectable } from '@nestjs/common';
import { asc, inArray } from 'drizzle-orm';
import type { DrizzleTx } from '../database/database.js';
import { advisoryXactLock, TREE_STRUCTURE_LOCK } from '../database/pg-locks.js';
import { PeopleRepository } from '../people/people.repository.js';
import { MAX_GENERATION, people } from '../people/people.table.js';
import { personHistory } from '../people/person-response.js';
import { type ChangeContext, Revisions } from '../revisions/revisions.js';
import type { RevisionEntry } from '../revisions/revision-entry.js';
import { computeGenerations } from './generations.js';
import { TreeRepository } from './tree.repository.js';

/**
 * The one way to change the tree's shape: a union, a child link, a root's
 * generation, a lineage. It keeps every stored generation equal to what the
 * tree makes it (ADR-0003).
 */
@Injectable()
export class TreeStructure {
  constructor(
    private readonly tree: TreeRepository,
    private readonly people: PeopleRepository,
    private readonly revisions: Revisions,
  ) {}

  /**
   * `work` under `TREE_STRUCTURE_LOCK`, then the generations made right, on
   * one transaction. It opens the transaction itself, so the tree is locked
   * before any row `work` locks: every change takes them in that order.
   */
  change<T>(
    context: ChangeContext,
    work: (tx: DrizzleTx) => Promise<T>,
  ): Promise<T> {
    return this.people.transaction(async (tx) => {
      await advisoryXactLock(tx, TREE_STRUCTURE_LOCK);
      const result = await work(tx);
      await this.recompute(tx, context);
      return result;
    });
  }

  /** 409 unless `personId` is a root: only a root's generation is set by hand. */
  async assertRoot(tx: DrizzleTx, personId: string): Promise<void> {
    const { roots } = computeGenerations(await this.tree.load(tx));
    if (!roots.has(personId)) {
      throw new ConflictException(
        'This generation follows from the parents or the partner: change those instead',
      );
    }
  }

  /**
   * Each person whose generation moves gets a revision of its own, so its
   * history stays a chain.
   */
  private async recompute(
    tx: DrizzleTx,
    context: ChangeContext,
  ): Promise<void> {
    const tree = await this.tree.load(tx);
    const { generationOf } = computeGenerations(tree);
    const moved = tree.people.filter(
      (person) => generationOf.get(person.id) !== person.generation,
    );
    if (moved.length === 0) return;
    const ids = moved.map((person) => person.id);
    // Locked before anything of theirs is read, names included: someone else
    // may be changing them, and `before` is what that change leaves.
    const rows = await tx
      .select()
      .from(people)
      .where(inArray(people.id, ids))
      .orderBy(asc(people.id))
      .for('update');
    const names = await this.people.namesOf(ids, tx);
    const entries: RevisionEntry[] = [];
    for (const row of rows) {
      const { id } = row;
      const generation = generationOf.get(id) ?? null;
      if (generation !== null && generation > MAX_GENERATION) {
        throw new ConflictException(
          `This would put someone past generation ${MAX_GENERATION}`,
        );
      }
      const before = { ...row, names: names.get(id) ?? [] };
      await this.people.updateById(id, { generation }, tx);
      entries.push(personHistory.updated(before, { ...before, generation }));
    }
    await this.revisions.record(tx, entries, context);
  }
}
