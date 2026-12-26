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
import { searchWordsOf } from './name-search.js';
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
   * A person one of whose names holds every word of `term`, in any order:
   * at the start of a word of the surname and the name ("nguyen an" and
   * "ng" are Nguyễn Văn An; "an" is not Trần), or anywhere in its Hán
   * characters. A word typed without marks matches with any accents, one
   * typed with them (đ included) only as written (`searchWordsOf`,
   * ADR-0012). Or the one whose code `term` is (`P12`). Case-insensitive,
   * `%` and `_` literal.
   */
  matches(term: string): SQL {
    const number = personNumberOf(term);
    // A space before the name, so `% word%` finds a word where one begins.
    const fullName = sql`concat_ws(' ', '', ${people.surname}, ${personNames.value})`;
    const words = searchWordsOf(term).map(({ text, exact }) => {
      const escaped = escapeLikePattern(text);
      const startsWord = `% ${escaped}%`;
      const inName = exact
        ? sql`${fullName} ilike ${startsWord}`
        : sql`app.fold(${fullName}) like ${startsWord}`;
      // Hán characters are written without spaces: anywhere in them.
      return sql`(${inName} or ${personNames.hanValue} ilike ${`%${escaped}%`})`;
    });
    const byName = exists(
      this.db
        .select({ one: sql`1` })
        .from(personNames)
        .where(and(eq(personNames.personId, people.id), ...words)),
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
