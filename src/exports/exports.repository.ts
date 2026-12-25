import { InjectDrizzle } from '@nestjs/drizzle';
import { Injectable } from '@nestjs/common';
import { asc, isNotNull, isNull } from 'drizzle-orm';
import { type BranchRow, branches } from '../branches/branches.table.js';
import type { Database, DrizzleTx } from '../database/database.js';
import { events } from '../events/events.table.js';
import type { PersonName } from '../people/person.js';
import { people, personNames } from '../people/people.table.js';
import type { TreePerson } from '../tree/generations.js';
import { unionChildren, unions } from '../tree/unions.table.js';
import type { ExportTree } from '../sheet/export-tree.js';

/** The whole tree, read in a statement a table. */
@Injectable()
export class ExportsRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Runs `read` on the tree as it stands at one moment. */
  snapshot<T>(read: (tx: DrizzleTx) => Promise<T>): Promise<T> {
    return this.db.transaction(read, {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
  }

  async loadTree(tx: DrizzleTx): Promise<ExportTree> {
    const rows = await tx.select().from(people).where(isNull(people.deletedAt));
    const namesOf = new Map<string, PersonName[]>(
      rows.map((person) => [person.id, []]),
    );
    const names = await tx
      .select({
        personId: personNames.personId,
        kind: personNames.kind,
        value: personNames.value,
        hanValue: personNames.hanValue,
        isPrimary: personNames.isPrimary,
      })
      .from(personNames)
      .orderBy(asc(personNames.position));
    for (const { personId, ...name } of names)
      namesOf.get(personId)?.push(name);
    return {
      people: rows.map((person) => ({
        ...person,
        names: namesOf.get(person.id)!,
      })),
      unions: await tx
        .select()
        .from(unions)
        .orderBy(asc(unions.order), asc(unions.id)),
      children: await tx
        .select()
        .from(unionChildren)
        .orderBy(asc(unionChildren.unionId)),
      events: await tx
        .select()
        .from(events)
        .orderBy(asc(events.sortKey), asc(events.id)),
    };
  }

  /** The deleted, whom a branch's line still passes through. */
  deletedPeople(tx: DrizzleTx): Promise<TreePerson[]> {
    return tx.select().from(people).where(isNotNull(people.deletedAt));
  }

  loadBranches(tx: DrizzleTx): Promise<BranchRow[]> {
    return tx.select().from(branches);
  }
}
