import type { Gender } from '../people/people.table.js';
import { parentsIn } from './parents.js';
import type { ChildRelation } from './unions.table.js';

const person = (id: string, gender: Gender) => ({ id, gender });
const union = (id: string, partnerAId: string, partnerBId: string | null) => ({
  id,
  partnerAId,
  partnerBId,
});
const link = (unionId: string, relation: ChildRelation = 'birth') => ({
  unionId,
  childId: 'child',
  relation,
  birthOrder: null,
});

describe('parentsIn', () => {
  it.each<[Gender, Gender, string | undefined, string | undefined, boolean]>([
    ['male', 'female', 'a', 'b', false],
    ['female', 'male', 'b', 'a', false],
    ['unknown', 'male', 'b', 'a', false],
    ['unknown', 'female', 'a', 'b', false],
    ['female', 'unknown', 'b', 'a', false],
    ['unknown', 'unknown', 'a', 'b', true],
    ['female', 'female', undefined, 'a', false],
  ])(
    'of a %s and a %s, tells the father from the mother',
    (a, b, father, mother, isFatherUnsure) => {
      const [pair, ...others] = parentsIn({
        people: [person('a', a), person('b', b)],
        unions: [union('u', 'a', 'b')],
        children: [link('u')],
      })('child');
      expect(others).toEqual([]);
      expect({
        father: pair!.father?.id,
        mother: pair!.mother?.id,
        isFatherUnsure: pair!.isFatherUnsure,
      }).toEqual({ father, mother, isFatherUnsure });
      expect(pair!.parents).toHaveLength(2);
      if (father) expect(pair!.parents[0]!.id).toBe(father);
    },
  );

  it.each<[Gender, 'father' | 'mother']>([
    ['male', 'father'],
    ['unknown', 'father'],
    ['female', 'mother'],
  ])('takes a lone parent, %s, for the %s', (gender, role) => {
    const [pair] = parentsIn({
      people: [person('a', gender)],
      unions: [union('u', 'a', null)],
      children: [link('u')],
    })('child');
    expect(pair).toMatchObject({
      [role]: { id: 'a' },
      parents: [{ id: 'a' }],
      isFatherUnsure: false,
    });
  });

  it('puts birth before adoption before step, then as recorded', () => {
    const children = [
      link('u1', 'step'),
      link('u4', 'adopted'),
      link('u2', 'adopted'),
      link('u3'),
    ];
    for (const given of [children, children.toReversed()]) {
      const pairs = parentsIn({
        people: ['a', 'b', 'c', 'd'].map((id) => person(id, 'male')),
        unions: [
          union('u1', 'a', null),
          union('u2', 'b', null),
          union('u3', 'c', null),
          union('u4', 'd', null),
        ],
        children: given,
      })('child');
      expect(pairs.map(({ father }) => father!.id)).toEqual([
        'c',
        'b',
        'd',
        'a',
      ]);
    }
  });

  it('names only the people given, and nobody for who has no parents', () => {
    const parentsOf = parentsIn({
      people: [person('b', 'female')],
      unions: [union('u1', 'a', 'b'), union('u2', 'a', null)],
      children: [link('u1'), link('u2', 'adopted')],
    });
    expect(parentsOf('child')).toMatchObject([
      { father: undefined, mother: { id: 'b' }, parents: [{ id: 'b' }] },
    ]);
    expect(parentsOf('b')).toEqual([]);
  });
});
