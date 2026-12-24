import type { Gender } from '../people/people.table.js';
import type { ChildRelation } from '../tree/unions.table.js';
import {
  type KinBirth,
  type KinTree,
  MAX_CHAINS_PER_ANCESTOR,
  UNRELATED,
  compareBirths,
  kinshipBetween,
} from './kinship.js';

/**
 * A clan of four generations, each person's id their name:
 *
 *   Tổ + Bà
 *   ├─ Cả (1) + Dâu ─── An (1) + Mai ── Em
 *   │                └─ Bình (2, female)
 *   ├─ Hai (2, female) + Rể ── Cường
 *   └─ Ba (3) + Thím ── Dũng
 *        + Lẽ (vợ lẽ) ── Phúc
 *
 * Mai is the daughter of Sui; Thím is Ba's first wife, Lẽ his second;
 * Cường has a son, Nhỏ; Dũng a wife, Vân.
 */
const tree = (): KinTree => {
  const people: KinTree['people'] = [];
  const unions: KinTree['unions'] = [];
  const children: KinTree['children'] = [];
  const person = (id: string, gender: Gender) =>
    people.push({ id, gender, birth: null });
  const union = (
    id: string,
    a: string,
    b: string | null,
    kids: [string, number | null, ChildRelation?][],
    order = 1,
  ) => {
    unions.push({ id, partnerAId: a, partnerBId: b, order });
    for (const [childId, birthOrder, relation = 'birth'] of kids) {
      children.push({ unionId: id, childId, relation, birthOrder });
    }
  };
  for (const id of ['Tổ', 'Cả', 'Ba', 'An', 'Em', 'Rể', 'Cường', 'Dũng']) {
    person(id, 'male');
  }
  for (const id of ['Bà', 'Hai', 'Dâu', 'Bình', 'Mai', 'Thím', 'Lẽ']) {
    person(id, 'female');
  }
  person('Phúc', 'male');
  person('Sui', 'male');
  person('Nhỏ', 'male');
  person('Vân', 'female');
  union('u-to', 'Tổ', 'Bà', [
    ['Cả', 1],
    ['Hai', 2],
    ['Ba', 3],
  ]);
  union('u-ca', 'Cả', 'Dâu', [
    ['An', 1],
    ['Bình', 2],
  ]);
  union('u-hai', 'Rể', 'Hai', [['Cường', null]]);
  union('u-ba', 'Ba', 'Thím', [['Dũng', null]]);
  union('u-ba-le', 'Ba', 'Lẽ', [['Phúc', null]], 2);
  union('u-an', 'An', 'Mai', [['Em', null]]);
  union('u-sui', 'Sui', null, [['Mai', null]]);
  union('u-cuong', 'Cường', null, [['Nhỏ', null]]);
  union('u-dung', 'Dũng', 'Vân', []);
  return { people, unions, children };
};

const between = (a: string, b: string, given = tree()) =>
  kinshipBetween(given, a, b);

const personIn = (given: KinTree, id: string) =>
  given.people.find((p) => p.id === id)!;

describe('kinshipBetween', () => {
  describe('by blood', () => {
    it.each([
      // a, b, what a calls b, what b calls a, generationDelta
      ['An', 'Cả', 'bố', 'con', 1],
      ['An', 'Dâu', 'mẹ', 'con', 1],
      ['An', 'Tổ', 'ông nội', 'cháu nội', 2],
      ['Cường', 'Tổ', 'ông ngoại', 'cháu ngoại', 2],
      ['Cường', 'Bà', 'bà ngoại', 'cháu ngoại', 2],
      ['Em', 'Tổ', 'cụ nội', 'chắt', 3],
      ['Tổ', 'Em', 'chắt', 'cụ nội', -3],
      ['An', 'Bình', 'em', 'anh', 0],
      ['Bình', 'An', 'anh', 'em', 0],
      ['Cả', 'Hai', 'em', 'anh', 0],
      ['Hai', 'Cả', 'anh', 'em', 0],
      // vai vế: a parent's older sibling is bác, whatever side and gender
      ['Cường', 'Cả', 'bác', 'cháu', 1],
      ['Dũng', 'Hai', 'bác', 'cháu', 1],
      // the father's younger siblings: chú, cô
      ['An', 'Ba', 'chú', 'cháu', 1],
      ['An', 'Hai', 'cô', 'cháu', 1],
      // the mother's younger brother: cậu
      ['Cường', 'Ba', 'cậu', 'cháu', 1],
      // cousins by the seniority of the line, not of age
      ['An', 'Dũng', 'em họ', 'anh họ', 0],
      ['Dũng', 'An', 'anh họ', 'em họ', 0],
      ['Cường', 'An', 'anh họ', 'em họ', 0],
      ['Dũng', 'Bình', 'chị họ', 'em họ', 0],
      // a grandparent's younger brother, and a parent's cousin
      ['Em', 'Ba', 'ông chú', 'cháu', 2],
      // through the mother: ông cậu; the senior line: ông bác
      ['Nhỏ', 'Ba', 'ông cậu', 'cháu', 2],
      ['Nhỏ', 'Cả', 'ông bác', 'cháu', 2],
      ['Em', 'Dũng', 'chú họ', 'cháu họ', 1],
      ['Dũng', 'Em', 'cháu họ', 'chú họ', -1],
    ] as const)(
      '%s calls %s "%s", and is called "%s"',
      (a, b, term, reciprocal, delta) => {
        expect(between(a, b)).toMatchObject({
          term,
          reciprocalTerm: reciprocal,
          ambiguous: false,
          generationDelta: delta,
        });
      },
    );

    it('walks the path from a to b, and says it in words from b', () => {
      expect(between('An', 'Ba')).toMatchObject({
        path: [
          { personId: 'An', relation: 'self' },
          { personId: 'Cả', relation: 'parent' },
          { personId: 'Tổ', relation: 'parent' },
          { personId: 'Ba', relation: 'child' },
        ],
        description: 'con trai của bố của bố',
        otherPaths: [],
      });
      // Full siblings meet at their parents: no second path through Tổ.
      expect(between('An', 'Bình')).toMatchObject({
        description: 'con gái của bố',
        otherPaths: [],
      });
    });

    it("ranks a second wife's children after the first wife's, and says they are half-siblings", () => {
      expect(between('Dũng', 'Phúc')).toMatchObject({
        term: 'em',
        reciprocalTerm: 'anh',
        description: 'con trai của bố (cùng cha khác mẹ)',
      });
    });

    it('ranks siblings by exact birth years before the rank of their mothers', () => {
      const given = tree();
      const born = (year: number): KinBirth => ({
        calendar: 'solar',
        year,
        month: null,
        day: null,
        qualifier: 'exact',
        sortKey: year,
      });
      personIn(given, 'Dũng').birth = born(1990);
      personIn(given, 'Phúc').birth = born(1985);
      expect(between('Dũng', 'Phúc', given)).toMatchObject({
        term: 'anh',
        reciprocalTerm: 'em',
      });
    });

    it('ranks by birth order before birth dates', () => {
      const given = tree();
      const born = (year: number): KinBirth => ({
        calendar: 'solar',
        year,
        month: null,
        day: null,
        qualifier: 'exact',
        sortKey: year,
      });
      // Recorded second, born first: the order recorded wins.
      personIn(given, 'An').birth = born(1990);
      personIn(given, 'Bình').birth = born(1985);
      expect(between('An', 'Bình', given)).toMatchObject({ term: 'em' });
    });

    it('keeps siblings full when their mother is deleted, and compares no unions of two husbands', () => {
      const deleted = tree();
      deleted.people = deleted.people.filter((p) => p.id !== 'Dâu');
      expect(between('An', 'Bình', deleted)).toMatchObject({
        term: 'em',
        description: 'con gái của bố',
      });

      // Hai's second husband takes her as his second wife: her children
      // by two husbands have no rank between them but their births.
      const remarried = tree();
      remarried.people.push(
        { id: 'Dượng', gender: 'male', birth: null },
        { id: 'Lan', gender: 'female', birth: null },
      );
      remarried.unions.push({
        id: 'u-hai-2',
        partnerAId: 'Dượng',
        partnerBId: 'Hai',
        order: 2,
      });
      remarried.children.push({
        unionId: 'u-hai-2',
        childId: 'Lan',
        relation: 'birth',
        birthOrder: null,
      });
      expect(between('Cường', 'Lan', remarried)).toMatchObject({
        term: 'chị/em',
        ambiguous: true,
        description: 'con gái của mẹ (cùng mẹ khác cha)',
      });
    });

    it('gives the combined form when seniority is unknown, or a gender', () => {
      const given = tree();
      for (const row of given.children) row.birthOrder = null;
      expect(between('An', 'Bình', given)).toMatchObject({
        term: 'chị/em',
        reciprocalTerm: 'anh/em',
        ambiguous: true,
      });
      expect(between('An', 'Ba', given)).toMatchObject({
        term: 'bác/chú',
        ambiguous: true,
      });
      expect(between('Cường', 'Ba', given)).toMatchObject({
        term: 'bác/cậu',
      });

      const unknown = tree();
      personIn(unknown, 'Bình').gender = 'unknown';
      expect(between('Dũng', 'Bình', unknown)).toMatchObject({
        term: 'anh họ/chị họ',
        ambiguous: true,
      });
      expect(between('Cả', 'Bình', unknown)).toMatchObject({
        term: 'con',
        reciprocalTerm: 'bố',
        description: 'con',
      });
    });

    it('counts an adoption as birth, and says so in the path', () => {
      const given = tree();
      given.people.push({ id: 'Nuôi', gender: 'male', birth: null });
      given.children.push({
        unionId: 'u-ba',
        childId: 'Nuôi',
        relation: 'adopted',
        birthOrder: null,
      });
      expect(between('An', 'Nuôi', given)).toMatchObject({
        term: 'em họ',
        description: 'con trai nuôi của con trai của bố của bố (bên nội)',
      });
      expect(between('Nuôi', 'Ba', given)).toMatchObject({
        term: 'bố',
        path: [
          { personId: 'Nuôi', relation: 'self' },
          { personId: 'Ba', relation: 'parent', adopted: true },
        ],
      });
    });

    it('says on which side a cousin is, and no side for nearer kin', () => {
      expect(between('An', 'Dũng')!.description).toBe(
        'con trai của con trai của bố của bố (bên nội)',
      );
      expect(between('Cường', 'An')!.description).toBe(
        'con trai của con trai của bố của mẹ (bên ngoại)',
      );
      expect(between('An', 'Ba')!.description).toBe('con trai của bố của bố');
      expect(between('Em', 'Cường')!.description).not.toContain('bên');
    });

    it('lists the other paths: a child born to one union and adopted by another', () => {
      const given = tree();
      given.children.push({
        unionId: 'u-ba',
        childId: 'Cường',
        relation: 'adopted',
        birthOrder: null,
      });
      const kinship = between('An', 'Cường', given)!;
      expect(kinship.otherPaths).toHaveLength(1);
      expect(
        [kinship, kinship.otherPaths[0]!].map((each) => [
          each.term,
          each.description,
        ]),
      ).toEqual(
        expect.arrayContaining([
          ['em họ', 'con trai của con gái của bố của bố (bên nội)'],
          ['em họ', 'con trai nuôi của con trai của bố của bố (bên nội)'],
        ]),
      );
    });

    it('keeps a birth path an adoption makes longer as another path', () => {
      const given = tree();
      // Cường, Hai's son, adopted by Cả: An's brother, and his cousin by birth.
      given.children.push({
        unionId: 'u-ca',
        childId: 'Cường',
        relation: 'adopted',
        birthOrder: null,
      });
      const kinship = between('An', 'Cường', given)!;
      expect(kinship).toMatchObject({
        term: 'anh/em',
        description: 'con trai nuôi của bố',
      });
      expect(kinship.otherPaths.map((each) => each.term)).toContain('em họ');
    });

    it('stops naming past four generations up on either side, keeping the path', () => {
      const given = tree();
      given.people.push(
        { id: 'Chắt', gender: 'male', birth: null },
        { id: 'Chút', gender: 'male', birth: null },
      );
      given.unions.push(
        { id: 'u-em', partnerAId: 'Em', partnerBId: null, order: 1 },
        { id: 'u-chat', partnerAId: 'Chắt', partnerBId: null, order: 1 },
      );
      given.children.push(
        {
          unionId: 'u-em',
          childId: 'Chắt',
          relation: 'birth',
          birthOrder: null,
        },
        {
          unionId: 'u-chat',
          childId: 'Chút',
          relation: 'birth',
          birthOrder: null,
        },
      );
      const far = between('Chút', 'Dũng', given)!;
      expect(far).toMatchObject({
        term: null,
        reciprocalTerm: null,
        generationDelta: 3,
      });
      expect(far.path).toHaveLength(8);
      expect(between('Chắt', 'Dũng', given)).toMatchObject({
        term: 'ông chú họ',
      });
      // A direct ancestor is named at any depth.
      expect(between('Chút', 'Tổ', given)).toMatchObject({
        term: 'tổ đời thứ 5',
        reciprocalTerm: 'chít',
      });
      given.people.push({ id: 'Chít', gender: 'male', birth: null });
      given.unions.push({
        id: 'u-chut',
        partnerAId: 'Chút',
        partnerBId: null,
        order: 1,
      });
      given.children.push({
        unionId: 'u-chut',
        childId: 'Chít',
        relation: 'birth',
        birthOrder: null,
      });
      expect(between('Chít', 'Tổ', given)).toMatchObject({
        term: 'tổ đời thứ 6',
        reciprocalTerm: 'cháu đời thứ 6',
      });
      expect(between('Chắt', 'Tổ', given)).toMatchObject({
        term: 'kỵ',
        reciprocalTerm: 'chút',
      });
    });
  });

  describe('by marriage', () => {
    it.each([
      ['An', 'Mai', 'vợ', 'chồng'],
      ['Mai', 'Cả', 'bố chồng', 'con dâu'],
      ['Mai', 'Dâu', 'mẹ chồng', 'con dâu'],
      ['Rể', 'Tổ', 'bố vợ', 'con rể'],
      ['Cả', 'Mai', 'con dâu', 'bố chồng'],
      // the spouse's siblings
      ['Mai', 'Bình', 'em chồng', 'chị dâu'],
      ['Bình', 'Mai', 'chị dâu', 'em chồng'],
      ['Rể', 'Cả', 'anh vợ', 'em rể'],
      ['Rể', 'Ba', 'em vợ', 'anh rể'],
      ['Ba', 'Rể', 'anh rể', 'em vợ'],
      // the spouse's relatives, called as the spouse calls them
      ['Mai', 'Ba', 'chú', 'cháu dâu'],
      ['Mai', 'Dũng', 'em họ', 'chị dâu họ'],
      ['Mai', 'Tổ', 'ông nội', 'cháu dâu'],
      // the spouses of one's elders and juniors
      ['An', 'Thím', 'thím', 'cháu'],
      ['Cường', 'Thím', 'mợ', 'cháu'],
      ['An', 'Rể', 'chú', 'cháu'],
      ['Dũng', 'Dâu', 'bác', 'cháu'],
      ['Ba', 'Mai', 'cháu dâu', 'chú'],
      ['An', 'Vân', 'em dâu họ', 'anh họ'],
      ['Tổ', 'Rể', 'con rể', 'bố vợ'],
      // a step relation, its direct terms only
      ['Dũng', 'Lẽ', 'mẹ kế', 'con riêng'],
      ['Lẽ', 'Dũng', 'con riêng', 'mẹ kế'],
      // the parents of a child's spouse
      ['Cả', 'Sui', 'thông gia', 'thông gia'],
    ] as const)(
      '%s calls %s "%s", and is called "%s"',
      (a, b, term, reciprocal) => {
        expect(between(a, b)).toMatchObject({
          term,
          reciprocalTerm: reciprocal,
        });
      },
    );

    it("names a mother's later husband bố dượng", () => {
      const given = tree();
      given.people.push({ id: 'Dượng', gender: 'male', birth: null });
      given.unions.push({
        id: 'u-hai-2',
        partnerAId: 'Dượng',
        partnerBId: 'Hai',
        order: 1,
      });
      // Recorded as his stepchild too: still no line between them.
      given.children.push({
        unionId: 'u-hai-2',
        childId: 'Cường',
        relation: 'step',
        birthOrder: null,
      });
      expect(between('Cường', 'Dượng', given)).toMatchObject({
        term: 'bố dượng',
        reciprocalTerm: 'con riêng',
        generationDelta: 1,
        description: 'chồng của mẹ',
      });
    });

    it('names no one past one marriage, nor past a step relation, yet gives the path', () => {
      // Rể's wife's nephew's wife: two marriages.
      expect(between('Rể', 'Mai')).toEqual({
        term: null,
        reciprocalTerm: null,
        ambiguous: false,
        generationDelta: -1,
        path: [
          { personId: 'Rể', relation: 'self' },
          { personId: 'Hai', relation: 'spouse' },
          { personId: 'Tổ', relation: 'parent' },
          { personId: 'Cả', relation: 'child' },
          { personId: 'An', relation: 'child' },
          { personId: 'Mai', relation: 'spouse' },
        ],
        description: 'vợ của con trai của con trai của bố của vợ',
        otherPaths: [],
      });
      const given = tree();
      given.people.push({ id: 'Con Dũng', gender: 'male', birth: null });
      given.unions.push({
        id: 'u-dung',
        partnerAId: 'Dũng',
        partnerBId: null,
        order: 1,
      });
      given.children.push({
        unionId: 'u-dung',
        childId: 'Con Dũng',
        relation: 'birth',
        birthOrder: null,
      });
      expect(between('Lẽ', 'Con Dũng', given)).toMatchObject({
        term: null,
        reciprocalTerm: null,
      });
    });

    it('puts blood first, and keeps the marriage as another path', () => {
      const given = tree();
      given.unions.push({
        id: 'u-cousins',
        partnerAId: 'Cường',
        partnerBId: 'Bình',
        order: 1,
      });
      const cousins = between('Cường', 'Bình', given)!;
      expect(cousins.term).toBe('chị họ');
      expect(cousins.otherPaths).toEqual([
        expect.objectContaining({ term: 'vợ', reciprocalTerm: 'chồng' }),
      ]);
      // A blood path of four steps still ranks before a marriage of three.
      const uncle = between('Cường', 'Cả', given)!;
      expect(uncle.term).toBe('bác');
      expect(uncle.otherPaths.map((each) => each.term)).toContain('bố vợ');
    });

    it("never calls a couple's own child a step child", () => {
      expect(between('Cả', 'An')).toMatchObject({
        term: 'con',
        otherPaths: [],
      });
      expect(between('Dâu', 'An')!.otherPaths).toEqual([]);
      expect(between('An', 'Cả')!.otherPaths).toEqual([]);
    });

    it('never goes through a person twice', () => {
      // Cường marries his cousin Bình, and has a son by a second wife: the
      // way through Bình comes back down through Cường himself.
      const given = tree();
      given.people.push(
        { id: 'Hai Vợ', gender: 'female', birth: null },
        { id: 'Con', gender: 'male', birth: null },
      );
      given.unions.push(
        { id: 'u-cousins', partnerAId: 'Cường', partnerBId: 'Bình', order: 1 },
        { id: 'u-second', partnerAId: 'Cường', partnerBId: 'Hai Vợ', order: 2 },
      );
      given.children.push({
        unionId: 'u-second',
        childId: 'Con',
        relation: 'birth',
        birthOrder: null,
      });
      expect(between('Cường', 'Con', given)).toMatchObject({
        term: 'con',
        otherPaths: [],
      });
    });
  });

  it('finds nothing between a person and themself, unknown people, or strangers', () => {
    expect(between('An', 'An')).toBe(UNRELATED);
    expect(between('An', 'nobody')).toBe(UNRELATED);
    const given = tree();
    given.people.push({ id: 'Lạ', gender: 'male', birth: null });
    expect(between('An', 'Lạ', given)).toBe(UNRELATED);
    // Cả has a married son, but Lạ is not his wife's parent.
    expect(between('Cả', 'Lạ', given)).toBe(UNRELATED);
  });

  it('keeps a parent and child when the other parent is deleted, whichever it is', () => {
    for (const [gone, left, term] of [
      ['Cả', 'Dâu', 'mẹ'],
      ['Dâu', 'Cả', 'bố'],
    ] as const) {
      const deleted = tree();
      deleted.people = deleted.people.filter((p) => p.id !== gone);
      expect(between('An', left, deleted)).toMatchObject({ term });
      expect(between('An', 'Bình', deleted)).toMatchObject({ term: 'em' });
    }
  });

  it('passes through nobody missing from the tree: a deleted person', () => {
    const given = tree();
    given.people = given.people.filter((p) => p.id !== 'Cả');
    expect(between('An', 'Tổ', given)).toBe(UNRELATED);
  });
});

describe('a tree folded on itself', () => {
  /**
   * Forty generations of a brother and sister whose children marry each
   * other: every person reaches the first couple by 2^n chains. Unbounded,
   * the walk would never end.
   */
  const ladder = (generations: number): KinTree => {
    const tree: KinTree = { people: [], unions: [], children: [] };
    for (let g = 0; g <= generations; g++) {
      tree.people.push(
        { id: `m${g}`, gender: 'male', birth: null },
        { id: `f${g}`, gender: 'female', birth: null },
      );
      tree.unions.push({
        id: `u${g}`,
        partnerAId: `m${g}`,
        partnerBId: `f${g}`,
        order: 1,
      });
      if (g > 0) {
        for (const [childId, birthOrder] of [
          [`m${g}`, 1],
          [`f${g}`, 2],
        ] as const) {
          tree.children.push({
            unionId: `u${g - 1}`,
            childId,
            relation: 'birth',
            birthOrder,
          });
        }
      }
    }
    return tree;
  };

  it('answers at once, with the shortest paths', () => {
    const started = performance.now();
    const found = kinshipBetween(ladder(40), 'm40', 'm38');
    expect(performance.now() - started).toBeLessThan(1000);
    expect(found).toMatchObject({ term: 'ông nội', generationDelta: 2 });
    expect(found!.path).toHaveLength(3);
    expect(found!.otherPaths.length).toBeLessThan(MAX_CHAINS_PER_ANCESTOR);
  });
});

describe('compareBirths', () => {
  const date = (
    year: number,
    day: number | null,
    extra: Partial<KinBirth> = {},
  ): KinBirth => ({
    calendar: 'solar',
    year,
    month: day === null ? null : 1,
    day,
    qualifier: 'exact',
    sortKey: year * 1000 + (day ?? 0),
    ...extra,
  });

  it('tells two exact days apart, and two exact years of one calendar', () => {
    expect(compareBirths(date(1990, 5), date(1990, 3))).toBe(1);
    expect(compareBirths(date(1990, 3), date(1990, 5))).toBe(-1);
    expect(compareBirths(date(1990, null), date(1988, null))).toBe(1);
  });

  it('cannot tell a year from a day of it, years of two calendars, approximate dates, or twins', () => {
    expect(compareBirths(date(1990, null), date(1990, 5))).toBe(0);
    expect(
      compareBirths(date(1990, null), date(1989, null, { calendar: 'lunar' })),
    ).toBe(0);
    expect(
      compareBirths(date(1990, 5), date(1980, 5, { qualifier: 'about' })),
    ).toBe(0);
    expect(compareBirths(date(1990, 5), date(1990, 5))).toBe(0);
    expect(compareBirths(null, date(1990, 5))).toBe(0);
  });
});
