import { describe, expect, it } from 'vitest';
import type { Lineage } from '../people/people.table.js';
import type { Tree } from '../tree/generations.js';
import type { ChildRelation } from '../tree/unions.table.js';
import { computeMembership } from './branch-membership.js';

const person = (id: string, lineage: Lineage) => ({
  id,
  lineage,
  gender: 'unknown' as const,
  generation: null,
});
const union = (id: string, partnerAId: string, partnerBId: string | null) => ({
  id,
  partnerAId,
  partnerBId,
});
const child = (
  unionId: string,
  childId: string,
  relation: ChildRelation = 'birth',
) => ({ unionId, childId, relation });

/**
 * Founder R and wife W: son S, daughter D, adopted son A, stepchild T.
 * S and wife SW: grandson G. D and husband H (another clan): child DC.
 */
const tree: Tree = {
  people: [
    person('R', 'member'),
    person('W', 'spouse'),
    person('S', 'member'),
    person('D', 'member'),
    person('A', 'member'),
    person('T', 'out'),
    person('SW', 'spouse'),
    person('G', 'member'),
    person('H', 'spouse'),
    person('DC', 'out'),
    person('X', 'member'),
  ],
  unions: [
    union('u1', 'R', 'W'),
    union('u2', 'S', 'SW'),
    union('u3', 'H', 'D'),
  ],
  children: [
    child('u1', 'S'),
    child('u1', 'D'),
    child('u1', 'A', 'adopted'),
    child('u1', 'T', 'step'),
    child('u2', 'G'),
    child('u3', 'DC'),
  ],
};

const sorted = (set: Set<string> | undefined) => [...(set ?? [])].sort();

describe('computeMembership', () => {
  it("holds the founder's line and their spouses, never the `out`", () => {
    const { membersOf } = computeMembership(tree, [
      { id: 'chi', founderId: 'R' },
    ]);
    expect(sorted(membersOf.get('chi'))).toEqual(
      ['A', 'D', 'G', 'H', 'R', 'S', 'SW', 'W'].sort(),
    );
  });

  it('nests a branch founded inside another, and puts each person in the innermost', () => {
    const { membersOf, parentOf, branchOf } = computeMembership(tree, [
      { id: 'top', founderId: 'R' },
      { id: 'son', founderId: 'S' },
      { id: 'grandson', founderId: 'G' },
      { id: 'other', founderId: 'X' },
    ]);
    expect(parentOf).toEqual(
      new Map([
        ['top', null],
        ['son', 'top'],
        ['grandson', 'son'],
        ['other', null],
      ]),
    );
    // A parent's members include its sub-branches'.
    expect(sorted(membersOf.get('son'))).toEqual(['G', 'S', 'SW']);
    expect(branchOf.get('G')).toBe('grandson');
    expect(branchOf.get('SW')).toBe('son');
    expect(branchOf.get('W')).toBe('top');
    expect(branchOf.get('X')).toBe('other');
    expect(branchOf.has('DC')).toBe(false);
    expect(branchOf.has('T')).toBe(false);
  });

  it('holds nobody for a founder who is not a lineage member', () => {
    const { membersOf } = computeMembership(tree, [
      { id: 'chi', founderId: 'H' },
    ]);
    expect(membersOf.get('chi')!.size).toBe(0);
  });

  it('does not follow a step relation, even to a member', () => {
    const stepMember: Tree = {
      ...tree,
      people: [...tree.people, person('SM', 'member')],
      children: [...tree.children, child('u2', 'SM', 'step')],
    };
    const { branchOf } = computeMembership(stepMember, [
      { id: 'chi', founderId: 'R' },
    ]);
    expect(branchOf.has('SM')).toBe(false);
  });

  it('follows the line through an adoption', () => {
    const adopted: Tree = {
      ...tree,
      people: [...tree.people, person('AC', 'member')],
      unions: [...tree.unions, union('u4', 'A', null)],
      children: [...tree.children, child('u4', 'AC')],
    };
    const { branchOf } = computeMembership(adopted, [
      { id: 'chi', founderId: 'R' },
    ]);
    expect(branchOf.get('AC')).toBe('chi');
  });
});
