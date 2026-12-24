import type { KinTree } from '../kinship/kinship.js';
import type { ChildRelation } from '../tree/unions.table.js';
import { reminderCircles } from './reminder-circle.js';

const person = (id: string) => ({
  id,
  gender: 'unknown' as const,
  birth: null,
});
const union = (id: string, a: string, b: string | null) => ({
  id,
  partnerAId: a,
  partnerBId: b,
  order: 1,
});
const child = (
  unionId: string,
  childId: string,
  relation: ChildRelation = 'birth',
) => ({ unionId, childId, relation, birthOrder: null });

/**
 * tổ + bà → con (+ dâu) → cháu (+ rể) → chắt; also under tổ + bà: nuôi
 * (adopted) and riêng (a stepchild). Tổ and em are children of cụ, dâu of
 * thông gia.
 */
const tree: KinTree = {
  people: [
    'cụ',
    'tổ',
    'em',
    'bà',
    'con',
    'dâu',
    'cháu',
    'rể',
    'chắt',
    'nuôi',
    'riêng',
    'thông gia',
  ].map(person),
  unions: [
    union('u0', 'cụ', null),
    union('u1', 'tổ', 'bà'),
    union('u2', 'con', 'dâu'),
    union('u3', 'rể', 'cháu'),
    union('u4', 'thông gia', null),
  ],
  children: [
    child('u0', 'tổ'),
    child('u0', 'em'),
    child('u1', 'con'),
    child('u1', 'nuôi', 'adopted'),
    child('u1', 'riêng', 'step'),
    child('u2', 'cháu'),
    child('u3', 'chắt'),
    child('u4', 'dâu'),
  ],
};

const circle = (of: string, max: number, on = tree) =>
  [...reminderCircles(on, max)(of)].sort();
const sorted = (...ids: string[]) => ids.sort();

describe('reminderCircles', () => {
  it('holds the spouse, the descendants and their spouses, and no one else', () => {
    expect(circle('tổ', 5)).toEqual(
      sorted('bà', 'con', 'nuôi', 'dâu', 'cháu', 'rể', 'chắt'),
    );
  });

  it('stops maxGenerations below, a dâu or rể counted as their spouse', () => {
    expect(circle('tổ', 1)).toEqual(sorted('bà', 'con', 'nuôi', 'dâu'));
    expect(circle('tổ', 2)).toEqual(
      sorted('bà', 'con', 'nuôi', 'dâu', 'cháu', 'rể'),
    );
  });

  it('reaches a daughter and her husband for her own parents’ giỗ', () => {
    expect(circle('thông gia', 1)).toEqual(sorted('dâu', 'con'));
  });

  it('neither reminds a deleted person nor passes through them', () => {
    const without = {
      ...tree,
      people: tree.people.filter(({ id }) => id !== 'con'),
    };
    expect(circle('tổ', 5, without)).toEqual(sorted('bà', 'nuôi'));
  });

  it('reaches the children of one whose spouse is deleted', () => {
    const without = {
      ...tree,
      people: tree.people.filter(({ id }) => id !== 'tổ'),
    };
    expect(circle('bà', 1, without)).toEqual(sorted('con', 'nuôi', 'dâu'));
  });

  it('ends on a line folded on itself', () => {
    const folded: KinTree = {
      people: ['a', 'b'].map(person),
      unions: [union('u1', 'a', null), union('u2', 'b', null)],
      children: [child('u1', 'b'), child('u2', 'a')],
    };
    expect(circle('a', 200, folded)).toEqual(['b']);
  });
});
