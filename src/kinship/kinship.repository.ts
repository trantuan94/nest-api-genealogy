import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { events } from '../events/events.table.js';
import { presenceIs } from '../people/people.repository.js';
import { people } from '../people/people.table.js';
import { unionChildren, unions } from '../tree/unions.table.js';
import type { KinBirth, KinPerson, KinTree } from './kinship.js';

/** A live person as kinship reads it: who may see its birth day depends on `isLiving`. */
export type KinRow = KinPerson & { isLiving: boolean };

export type LiveTree = Omit<KinTree, 'people'> & { people: KinRow[] };

/** The live tree `kinshipBetween` works on, read in one go. */
@Injectable()
export class KinshipRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Live people with their recorded birth, every union and child link. */
  async loadLiveTree(): Promise<LiveTree> {
    const [persons, allUnions, children, births] = await Promise.all([
      this.db
        .select({
          id: people.id,
          gender: people.gender,
          isLiving: people.isLiving,
        })
        .from(people)
        .where(presenceIs('live')),
      this.db
        .select({
          id: unions.id,
          partnerAId: unions.partnerAId,
          partnerBId: unions.partnerBId,
          order: unions.order,
        })
        .from(unions),
      this.db
        .select({
          unionId: unionChildren.unionId,
          childId: unionChildren.childId,
          relation: unionChildren.relation,
          birthOrder: unionChildren.birthOrder,
        })
        .from(unionChildren),
      this.db
        .select({
          personId: events.personId,
          calendar: events.calendar,
          year: events.year,
          month: events.month,
          day: events.day,
          qualifier: events.qualifier,
          sortKey: events.sortKey,
        })
        .from(events)
        .where(and(eq(events.kind, 'birth'), isNotNull(events.personId))),
    ]);
    const birthOf = new Map<string, KinBirth>(
      births.map(({ personId, ...birth }) => [personId!, birth]),
    );
    return {
      people: persons.map((person) => ({
        ...person,
        birth: birthOf.get(person.id) ?? null,
      })),
      unions: allUnions,
      children,
    };
  }
}
