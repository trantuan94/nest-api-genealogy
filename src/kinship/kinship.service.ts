import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { events } from '../events/events.table.js';
import { presenceIs } from '../people/people.repository.js';
import { PeopleService } from '../people/people.service.js';
import { PersonPolicy } from '../people/person.policy.js';
import { people } from '../people/people.table.js';
import type { User } from '../users/user.js';
import { unionChildren, unions } from '../tree/unions.table.js';
import {
  type KinBirth,
  type KinTree,
  type Kinship,
  kinshipBetween,
} from './kinship.js';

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

/** A birth as a reader who may not see its day sees it (`withoutBirthDay`). */
const yearOnly = (birth: KinBirth | null): KinBirth | null =>
  birth && { ...birth, month: null, day: null };

/**
 * What two people of the tree call each other (`kinshipBetween`), over the
 * live tree: a deleted person is neither an end (404) nor passed through.
 * Seniority is decided only from what the reader may see of a birth — the
 * year alone for a living person, unless `PersonPolicy.readSensitive` —
 * or "anh" against "em" would tell which of two same-year siblings was born
 * first.
 */
@Injectable()
export class KinshipService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly people: PeopleService,
    private readonly policy: PersonPolicy,
  ) {}

  /** 400 for one person twice, 404 unless both are live. */
  async between(a: string, b: string, reader: User): Promise<Kinship> {
    if (a === b) {
      throw new BadRequestException('A person has no kinship with themself');
    }
    await Promise.all([this.people.get(a), this.people.get(b)]);
    return kinshipBetween(await this.load(reader), a, b) ?? UNRELATED;
  }

  private async load(reader: User): Promise<KinTree> {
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
    const birthOf = new Map(
      births.map(({ personId, ...birth }) => [personId!, birth]),
    );
    return {
      people: persons.map(({ isLiving, ...person }) => {
        const birth = birthOf.get(person.id) ?? null;
        return {
          ...person,
          birth: this.policy.readSensitive(reader, { isLiving })
            ? birth
            : yearOnly(birth),
        };
      }),
      unions: allUnions,
      children,
    };
  }
}
