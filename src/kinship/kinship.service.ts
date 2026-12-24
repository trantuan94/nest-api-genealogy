import { BadRequestException, Injectable } from '@nestjs/common';
import { PeopleService } from '../people/people.service.js';
import { PersonPolicy } from '../people/person.policy.js';
import type { User } from '../users/user.js';
import { type KinBirth, type Kinship, kinshipBetween } from './kinship.js';
import { KinshipRepository } from './kinship.repository.js';

/** Two people the tree does not connect at all. */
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
    private readonly trees: KinshipRepository,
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

  private async load(reader: User) {
    const tree = await this.trees.loadLiveTree();
    return {
      ...tree,
      people: tree.people.map(({ isLiving, ...person }) => ({
        ...person,
        birth: this.policy.readSensitive(reader, { isLiving })
          ? person.birth
          : yearOnly(person.birth),
      })),
    };
  }
}
