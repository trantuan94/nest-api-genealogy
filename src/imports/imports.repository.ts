import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { BasePgRepository } from '../database/base-pg.repository.js';
import { inBatches } from '../database/batches.js';
import type { DrizzleTx } from '../database/database.js';
import { sortKeyOf } from '../events/event-date.js';
import type { EventRow } from '../events/events.repository.js';
import { events } from '../events/events.table.js';
import type { Person, PersonRow } from '../people/person.js';
import { people, personNames } from '../people/people.table.js';
import type { RevisionEntity } from '../revisions/revisions.table.js';
import { revisions } from '../revisions/revisions.table.js';
import { unionChildren, unions } from '../tree/unions.table.js';
import { users } from '../users/users.table.js';
import type {
  ChildLink,
  CurrentTree,
  PlannedEvent,
  PlannedPerson,
  UnionShape,
} from './import-plan.js';
import { imports } from './imports.table.js';

export type ImportRow = typeof imports.$inferSelect;

const childLink = {
  unionId: unionChildren.unionId,
  childId: unionChildren.childId,
  relation: unionChildren.relation,
  birthOrder: unionChildren.birthOrder,
};

/**
 * The imports, and the bulk reads and writes one takes: a statement for a
 * thousand rows, where the people's own service takes several for each.
 */
@Injectable()
export class ImportsRepository extends BasePgRepository<typeof imports> {
  protected readonly table = imports;
  protected readonly idColumn = imports.id;

  /** Everyone in the tree, deleted people included: they keep their links. */
  async currentTree(tx?: DrizzleTx): Promise<CurrentTree> {
    const db = this.executor(tx);
    const rows = await db
      .select({
        id: people.id,
        number: people.number,
        surname: people.surname,
        name: personNames.value,
        gender: people.gender,
        lineage: people.lineage,
        generation: people.generation,
        deletedAt: people.deletedAt,
        birthYear: events.year,
      })
      .from(people)
      .leftJoin(
        personNames,
        and(eq(personNames.personId, people.id), personNames.isPrimary),
      )
      .leftJoin(
        events,
        and(eq(events.personId, people.id), eq(events.kind, 'birth')),
      );
    return {
      people: rows.map(({ surname, name, deletedAt, ...row }) => ({
        ...row,
        fullName: name === null ? surname : `${surname} ${name}`,
        isDeleted: deletedAt !== null,
      })),
      unions: await db
        .select({
          id: unions.id,
          partnerAId: unions.partnerAId,
          partnerBId: unions.partnerBId,
          order: unions.order,
        })
        .from(unions)
        .orderBy(asc(unions.order), asc(unions.id)),
      children: await db.select(childLink).from(unionChildren),
    };
  }

  /** `count` ids, in order: known before the rows are written. */
  async newIds(count: number, tx: DrizzleTx): Promise<string[]> {
    const { rows } = await tx.execute<{ id: string }>(
      sql`select uuidv7() as id from generate_series(1, ${count})`,
    );
    return rows.map((row) => row.id);
  }

  /** The live people among `ids`, their rows locked until `tx` ends. */
  lockPeople(ids: string[], tx: DrizzleTx): Promise<PersonRow[]> {
    return tx
      .select()
      .from(people)
      .where(and(inArray(people.id, ids), isNull(people.deletedAt)))
      .orderBy(asc(people.id))
      .for('update');
  }

  /** Adds the people and their names, numbered in the order given. */
  async insertPeople(
    planned: PlannedPerson[],
    tx: DrizzleTx,
  ): Promise<Person[]> {
    const added: Person[] = [];
    for (const batch of inBatches(planned)) {
      const rows = await tx
        .insert(people)
        .values(
          batch.map(({ id, sheet, gender, lineage, generation }) => ({
            id,
            surname: sheet.surname,
            gender,
            lineage,
            generation,
            isLiving: sheet.isLiving,
            hometown: sheet.hometown,
            bio: sheet.bio,
            notes: sheet.notes,
            address: sheet.address,
            contact: sheet.contact,
          })),
        )
        .returning();
      await tx.insert(personNames).values(
        batch.flatMap(({ id, sheet }) =>
          sheet.names.map((name, position) => ({
            ...name,
            personId: id,
            position,
          })),
        ),
      );
      const byId = new Map(rows.map((row) => [row.id, row]));
      added.push(
        ...batch.map(({ id, sheet }) => ({
          ...byId.get(id)!,
          names: sheet.names,
        })),
      );
    }
    return added;
  }

  async insertUnions(planned: UnionShape[], tx: DrizzleTx): Promise<void> {
    for (const batch of inBatches(planned)) {
      await tx.insert(unions).values(batch);
    }
  }

  async insertChildren(links: ChildLink[], tx: DrizzleTx): Promise<void> {
    for (const batch of inBatches(links)) {
      await tx.insert(unionChildren).values(batch);
    }
  }

  async insertEvents(
    planned: PlannedEvent[],
    tx: DrizzleTx,
  ): Promise<EventRow[]> {
    const added: EventRow[] = [];
    for (const batch of inBatches(planned)) {
      added.push(
        ...(await tx
          .insert(events)
          .values(
            batch.map(({ personId, kind, date, place }) => ({
              personId,
              kind,
              ...date,
              sortKey: sortKeyOf(date),
              place,
            })),
          )
          .returning()),
      );
    }
    return added;
  }

  /** The import, its row locked until `tx` ends. */
  async lock(id: string, tx: DrizzleTx): Promise<ImportRow | undefined> {
    const [row] = await tx
      .select()
      .from(imports)
      .where(eq(imports.id, id))
      .for('update');
    return row;
  }

  /** The unions named, and those `personIds` are partners in, rows locked. */
  lockUnionsOf(personIds: string[], unionIds: string[], tx: DrizzleTx) {
    return tx
      .select()
      .from(unions)
      .where(
        or(
          inArray(unions.id, unionIds),
          inArray(unions.partnerAId, personIds),
          inArray(unions.partnerBId, personIds),
        ),
      )
      .orderBy(asc(unions.id))
      .for('update');
  }

  /** The child links of these people, and those of these unions. */
  linksOf(
    personIds: string[],
    unionIds: string[],
    tx: DrizzleTx,
  ): Promise<ChildLink[]> {
    return tx
      .select(childLink)
      .from(unionChildren)
      .where(
        or(
          inArray(unionChildren.childId, personIds),
          inArray(unionChildren.unionId, unionIds),
        ),
      );
  }

  eventsOf(
    personIds: string[],
    unionIds: string[],
    tx: DrizzleTx,
  ): Promise<EventRow[]> {
    return tx
      .select()
      .from(events)
      .where(
        or(
          inArray(events.personId, personIds),
          inArray(events.unionId, unionIds),
        ),
      );
  }

  /** Those of `ids` whose history holds more than their creation. */
  async changedSince(
    entity: RevisionEntity,
    ids: string[],
    tx: DrizzleTx,
  ): Promise<Set<string>> {
    const rows = await tx
      .selectDistinct({ id: revisions.entityId })
      .from(revisions)
      .where(
        and(
          eq(revisions.entityType, entity),
          inArray(revisions.entityId, ids),
          ne(revisions.action, 'create'),
        ),
      );
    return new Set(rows.map((row) => row.id));
  }

  /**
   * Takes what an import made out of the tree: its events, its child links
   * and unions for good, its people softly.
   */
  async removeItems(
    items: { personIds: string[]; unionIds: string[]; eventIds: string[] },
    tx: DrizzleTx,
  ): Promise<void> {
    await tx.delete(events).where(inArray(events.id, items.eventIds));
    await tx
      .delete(unionChildren)
      .where(inArray(unionChildren.childId, items.personIds));
    await tx.delete(unions).where(inArray(unions.id, items.unionIds));
    await tx
      .update(people)
      .set({ deletedAt: new Date() })
      .where(inArray(people.id, items.personIds));
  }

  /** The accounts' names, for those still there. */
  async accountNames(ids: string[]): Promise<Map<string, string>> {
    const rows = await this.db
      .select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(inArray(users.id, ids));
    return new Map(rows.map((row) => [row.id, row.displayName]));
  }
}
