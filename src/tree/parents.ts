import type { Gender } from '../people/people.table.js';
import type { TreeChild, TreeUnion } from './generations.js';
import type { ChildRelation } from './unions.table.js';

/** The parents someone has by one union, and how they are its child. */
export interface ParentPair<P> {
  relation: ChildRelation;
  birthOrder: number | null;
  father?: P;
  mother?: P;
  /** Those of the two who are known, the father first. */
  parents: P[];
  /** Neither has a gender recorded: the father is only the first entered. */
  isFatherUnsure: boolean;
}

/** Those by birth first, a step parent last. */
const RELATION_RANK = { birth: 0, adopted: 1, step: 2 } as const;
/** Who may be the father, the likeliest first. */
const FATHER_RANK = { male: 0, unknown: 1, female: 2 } as const;

/**
 * Whose child each person is, for whoever names the parents: every pair,
 * those by birth first, then as they were recorded. A union's id tells that,
 * being a UUIDv7. Only the `people` given are named: leave the deleted out
 * and they are passed over, with a union that has nobody else.
 */
export const parentsIn = <P extends { id: string; gender: Gender }>(tree: {
  people: P[];
  unions: TreeUnion[];
  children: (TreeChild & { birthOrder: number | null })[];
}): ((childId: string) => ParentPair<P>[]) => {
  const people = new Map(tree.people.map((person) => [person.id, person]));
  const unions = new Map(tree.unions.map((union) => [union.id, union]));
  const linksOf = new Map<string, typeof tree.children>();
  for (const link of tree.children) {
    const links = linksOf.get(link.childId);
    if (links) links.push(link);
    else linksOf.set(link.childId, [link]);
  }

  return (childId) =>
    [...(linksOf.get(childId) ?? [])]
      .sort(
        (a, b) =>
          RELATION_RANK[a.relation] - RELATION_RANK[b.relation] ||
          (a.unionId < b.unionId ? -1 : 1),
      )
      .flatMap(({ unionId, relation, birthOrder }) => {
        const union = unions.get(unionId);
        const parents = [union?.partnerAId, union?.partnerBId]
          .flatMap((id) => (id && people.get(id)) || [])
          .sort((a, b) => FATHER_RANK[a.gender] - FATHER_RANK[b.gender]);
        if (parents.length === 0) return [];
        const father = parents.find(({ gender }) => gender !== 'female');
        return [
          {
            relation,
            birthOrder,
            father,
            mother: parents.find((parent) => parent !== father),
            parents,
            isFatherUnsure:
              parents.length === 2 &&
              parents.every(({ gender }) => gender === 'unknown'),
          },
        ];
      });
};
