import {
  computeGenerations,
  suggestChildLineage,
  suggestPartnerLineage,
  type Tree,
  type TreePerson,
} from './generations.js';

const person = (
  id: string,
  lineage: TreePerson['lineage'] = 'member',
  gender: TreePerson['gender'] = 'male',
  generation: number | null = null,
): TreePerson => ({ id, lineage, gender, generation });

describe('computeGenerations', () => {
  // Founder (gen 1, by hand) + wife; son and daughter; the son's wife and
  // child; the daughter's husband (another clan) and child.
  const tree: Tree = {
    people: [
      person('founder', 'member', 'male', 1),
      person('wife', 'spouse', 'female'),
      person('son'),
      person('daughter', 'member', 'female'),
      person('son-wife', 'spouse', 'female'),
      person('grandson'),
      person('daughter-husband', 'out', 'male', 9),
      person('daughter-child', 'out'),
      person('stepchild', 'out'),
    ],
    unions: [
      { id: 'u1', partnerAId: 'founder', partnerBId: 'wife' },
      { id: 'u2', partnerAId: 'son', partnerBId: 'son-wife' },
      { id: 'u3', partnerAId: 'daughter-husband', partnerBId: 'daughter' },
    ],
    children: [
      { unionId: 'u1', childId: 'son', relation: 'birth' },
      { unionId: 'u1', childId: 'daughter', relation: 'birth' },
      { unionId: 'u2', childId: 'grandson', relation: 'birth' },
      { unionId: 'u3', childId: 'daughter-child', relation: 'birth' },
      { unionId: 'u2', childId: 'stepchild', relation: 'step' },
    ],
  };
  const { generationOf, roots } = computeGenerations(tree);

  it('counts a member parent plus one, down the line', () => {
    expect(generationOf.get('son')).toBe(2);
    expect(generationOf.get('daughter')).toBe(2);
    expect(generationOf.get('grandson')).toBe(3);
  });

  it("counts a daughter's child, though out of the lineage", () => {
    expect(generationOf.get('daughter-child')).toBe(3);
  });

  it('gives a spouse the generation of their member partner', () => {
    expect(generationOf.get('wife')).toBe(1);
    expect(generationOf.get('son-wife')).toBe(2);
  });

  it('keeps the hand-set generation of a root, and only of a root', () => {
    expect(generationOf.get('founder')).toBe(1);
    expect(generationOf.get('daughter-husband')).toBe(9);
    expect([...roots].sort()).toEqual(
      ['daughter-husband', 'founder', 'stepchild'].sort(),
    );
  });

  it('counts no generation through a stepchild link', () => {
    expect(generationOf.get('stepchild')).toBeNull();
  });

  it('counts through adoption, and from the earliest of two member parents', () => {
    const { generationOf: adopted } = computeGenerations({
      people: [
        person('a', 'member', 'male', 4),
        person('b', 'member', 'female', 7),
        person('c'),
      ],
      unions: [{ id: 'u', partnerAId: 'a', partnerBId: 'b' }],
      children: [{ unionId: 'u', childId: 'c', relation: 'adopted' }],
    });
    expect(adopted.get('c')).toBe(5);
  });

  it('leaves a child of a member with no generation without one', () => {
    const { generationOf: unknown } = computeGenerations({
      people: [person('a'), person('c')],
      unions: [{ id: 'u', partnerAId: 'a', partnerBId: null }],
      children: [{ unionId: 'u', childId: 'c', relation: 'birth' }],
    });
    expect(unknown.get('c')).toBeNull();
  });

  it('ends on a cycle instead of following it', () => {
    const { generationOf: looped } = computeGenerations({
      people: [person('a'), person('b')],
      unions: [
        { id: 'u1', partnerAId: 'a', partnerBId: null },
        { id: 'u2', partnerAId: 'b', partnerBId: null },
      ],
      children: [
        { unionId: 'u1', childId: 'b', relation: 'birth' },
        { unionId: 'u2', childId: 'a', relation: 'birth' },
      ],
    });
    expect(looped.get('a')).toBeNull();
  });
});

describe('suggestChildLineage', () => {
  const father = { lineage: 'member', gender: 'male' } as const;
  const mother = { lineage: 'member', gender: 'female' } as const;
  const outsider = { lineage: 'out', gender: 'male' } as const;

  it.each([
    ['a member father', [father], 'birth', 'member'],
    ['only a member mother', [outsider, mother], 'birth', 'out'],
    ['adoption by a member mother', [mother], 'adopted', 'member'],
    ['a stepchild of a member', [father], 'step', 'out'],
    ['no member parent', [outsider], 'birth', 'out'],
  ] as const)('suggests for %s', (_, parents, relation, expected) => {
    expect(suggestChildLineage([...parents], relation)).toBe(expected);
  });

  it('suggests spouse for a partner of a member, out otherwise', () => {
    expect(suggestPartnerLineage({ lineage: 'member' })).toBe('spouse');
    expect(suggestPartnerLineage({ lineage: 'out' })).toBe('out');
  });
});
