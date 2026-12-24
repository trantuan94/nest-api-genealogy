import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { events } from '../events/events.table.js';
import { presenceIs } from '../people/people.repository.js';
import { PeopleService } from '../people/people.service.js';
import { people } from '../people/people.table.js';
import { unionChildren, unions } from '../tree/unions.table.js';
import { type KinTree, type Kinship, kinshipBetween } from './kinship.js';

/** Two people the tree does not connect, within one marriage. */
export const UNRELATED: Kinship = {
  term: null,
  reciprocalTerm: null,
  ambiguous: false,
  generationDelta: 0,
  path: [],
  description: '',
  otherPaths: [],
};

/**
 * What two people of the tree call each other (`kinshipBetween`), over the
 * live tree: a deleted person is neither an end (404) nor passed through.
 */
@Injectable()
export class KinshipService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly people: PeopleService,
  ) {}

  /** 400 for one person twice, 404 unless both are live. */
  async between(a: string, b: string): Promise<Kinship> {
    if (a === b) {
      throw new BadRequestException('A person has no kinship with themself');
    }
    await Promise.all([this.people.get(a), this.people.get(b)]);
    return kinshipBetween(await this.load(), a, b) ?? UNRELATED;
  }

  private async load(): Promise<KinTree> {
    const [persons, allUnions, children, births] = await Promise.all([
      this.db
        .select({ id: people.id, gender: people.gender })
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
    const birthOf = new Map(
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
