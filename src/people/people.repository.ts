import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import {
  BasePgRepository,
  escapeLikePattern,
} from '../database/base-pg.repository.js';
import type { DrizzleTx } from '../database/database.js';
import type { PersonName, PersonRow } from './person.js';
import { personNumberOf } from './person-code.js';
import { people, personNames } from './people.table.js';

/** Whether a person is in the tree, or deleted and awaiting an admin. */
export type Presence = 'live' | 'deleted';

export const presenceIs = (presence: Presence): SQL =>
  presence === 'live' ? isNull(people.deletedAt) : isNotNull(people.deletedAt);

@Injectable()
export class PeopleRepository extends BasePgRepository<typeof people> {
  protected readonly table = people;
  protected readonly idColumn = people.id;

  /**
   * A person matching `term` by any of its names, with or without the
   * surname ("Nguyễn Văn An", "Văn An", "An"), or by a name's Hán
   * characters; or the one whose code it is (`P12`). Case-insensitive, `%`
   * and `_` literal.
   */
  matches(term: string): SQL {
    const pattern = `%${escapeLikePattern(term)}%`;
    const number = personNumberOf(term);
    const byName = exists(
      this.db
        .select({ one: sql`1` })
        .from(personNames)
        .where(
          and(
            eq(personNames.personId, people.id),
            sql`(concat_ws(' ', ${people.surname}, ${personNames.value}) ilike ${pattern}
              or ${personNames.hanValue} ilike ${pattern})`,
          ),
        ),
    );
    return number === undefined
      ? byName
      : or(byName, eq(people.number, number))!;
  }

  /**
   * The person, its row locked until `tx` ends: every write reads the
   * `before` of its revision here, so two writes cannot both record the same
   * state as their `before`.
   */
  async lock(
    id: string,
    presence: Presence,
    tx: DrizzleTx,
  ): Promise<PersonRow | undefined> {
    const [row] = await tx
      .select()
      .from(people)
      .where(and(eq(people.id, id), presenceIs(presence)))
      .for('update');
    return row;
  }

  /**
   * The person linked to `accountId`, if any. Never a deleted one: deleting
   * a person unlinks it.
   */
  findLinked(accountId: string): Promise<PersonRow | undefined> {
    return this.findOne(eq(people.accountId, accountId));
  }

  /**
   * The person linked to `accountId`, its row locked until `tx` ends: an
   * account's own change reads, under the lock, that it still is. Never a
   * deleted one: deleting a person unlinks it.
   */
  async lockLinked(
    accountId: string,
    tx: DrizzleTx,
  ): Promise<PersonRow | undefined> {
    const [row] = await tx
      .select()
      .from(people)
      .where(eq(people.accountId, accountId))
      .for('update');
    return row;
  }

  /** The names of each person, in their recorded order. */
  async namesOf(
    personIds: string[],
    tx?: DrizzleTx,
  ): Promise<Map<string, PersonName[]>> {
    const byPerson = new Map<string, PersonName[]>(
      personIds.map((id) => [id, []]),
    );
    if (personIds.length === 0) return byPerson;
    const rows = await this.executor(tx)
      .select({
        personId: personNames.personId,
        kind: personNames.kind,
        value: personNames.value,
        hanValue: personNames.hanValue,
        isPrimary: personNames.isPrimary,
      })
      .from(personNames)
      .where(inArray(personNames.personId, personIds))
      .orderBy(asc(personNames.personId), asc(personNames.position));
    for (const { personId, ...name } of rows)
      byPerson.get(personId)?.push(name);
    return byPerson;
  }

  /** Replaces the person's names with `names`, in that order. */
  async replaceNames(
    personId: string,
    names: PersonName[],
    tx: DrizzleTx,
  ): Promise<void> {
    await tx.delete(personNames).where(eq(personNames.personId, personId));
    await tx
      .insert(personNames)
      .values(names.map((name, position) => ({ ...name, personId, position })));
  }
}
