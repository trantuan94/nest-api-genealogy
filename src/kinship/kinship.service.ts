import { BadRequestException, Injectable } from '@nestjs/common';
import { PeopleService } from '../people/people.service.js';
import { PersonPolicy } from '../people/person.policy.js';
import type { User } from '../users/user.js';
import { withoutDayParts } from '../events/event-date.js';
import { type Kinship, kinshipBetween, type KinTree } from './kinship.js';
import { KinshipRepository, type LiveTree } from './kinship.repository.js';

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
    return kinshipBetween(this.seenBy(reader, await this.loadTree()), a, b);
  }

  /** The live tree, to read once for many readers: each gets `seenBy`. */
  loadTree(): Promise<LiveTree> {
    return this.trees.loadLiveTree();
  }

  /** The tree with only what `reader` may see of each birth. */
  seenBy(reader: User, tree: LiveTree): KinTree {
    return {
      ...tree,
      people: tree.people.map(({ isLiving, ...person }) => ({
        ...person,
        birth: this.policy.readSensitive(reader, { isLiving })
          ? person.birth
          : person.birth && withoutDayParts(person.birth),
      })),
    };
  }
}
