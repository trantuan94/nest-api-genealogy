import { Injectable } from '@nestjs/common';
import { eq, isNotNull } from 'drizzle-orm';
import { BasePgRepository } from '../database/base-pg.repository.js';
import type { DrizzleTx } from '../database/database.js';
import { people } from '../people/people.table.js';
import { type BranchRow, branches } from './branches.table.js';

@Injectable()
export class BranchesRepository extends BasePgRepository<typeof branches> {
  protected readonly table = branches;
  protected readonly idColumn = branches.id;

  all(tx?: DrizzleTx): Promise<BranchRow[]> {
    return this.executor(tx).select().from(branches);
  }

  /** The branch, its row locked until `tx` ends. */
  async lock(id: string, tx: DrizzleTx): Promise<BranchRow | undefined> {
    const [row] = await tx
      .select()
      .from(branches)
      .where(eq(branches.id, id))
      .for('update');
    return row;
  }

  async foundedBy(
    personId: string,
    tx?: DrizzleTx,
  ): Promise<BranchRow | undefined> {
    const [row] = await this.executor(tx)
      .select()
      .from(branches)
      .where(eq(branches.founderId, personId));
    return row;
  }

  /** The people taken out of the tree: in no branch's count or list. */
  async deletedPeople(tx: DrizzleTx): Promise<Set<string>> {
    const rows = await tx
      .select({ id: people.id })
      .from(people)
      .where(isNotNull(people.deletedAt));
    return new Set(rows.map((row) => row.id));
  }
}
