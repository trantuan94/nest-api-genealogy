import type { KinTree } from '../kinship/kinship.js';
import { LINE_RELATIONS } from '../tree/unions.table.js';

/**
 * Who is reminded of a person's giỗ (GLOSSARY.md → *Giỗ reminder*,
 * ADR-0007): the person's spouses, their descendants by birth or adoption
 * down to `maxGenerations` below them, and those descendants' spouses — a dâu
 * or rể stands as far as the one they married. Never a stepchild, nor a
 * collateral relative. Pure, over the live tree: a deleted person is neither
 * reminded nor passed through.
 */
export const reminderCircles = (tree: KinTree, maxGenerations: number) => {
  const live = new Set(tree.people.map((person) => person.id));
  const childrenOf = new Map<string, string[]>();
  const spousesOf = new Map<string, string[]>();
  const add = (map: Map<string, string[]>, key: string, value: string) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  const partners = new Map<string, string[]>();
  for (const union of tree.unions) {
    const both = [union.partnerAId, union.partnerBId].filter(
      (id): id is string => id !== null && live.has(id),
    );
    partners.set(union.id, both);
    const [a, b] = both;
    if (a && b) {
      add(spousesOf, a, b);
      add(spousesOf, b, a);
    }
  }
  for (const { unionId, childId, relation } of tree.children) {
    if (!live.has(childId) || !LINE_RELATIONS.includes(relation)) continue;
    for (const parent of partners.get(unionId) ?? []) {
      add(childrenOf, parent, childId);
    }
  }

  return (deceasedId: string): Set<string> => {
    const line = new Set([deceasedId]);
    let generation = [deceasedId];
    for (let depth = 1; depth <= maxGenerations && generation.length; depth++) {
      generation = [
        ...new Set(generation.flatMap((id) => childrenOf.get(id) ?? [])),
      ];
      for (const id of generation) line.add(id);
    }
    const circle = new Set(
      [...line].flatMap((id) => [id, ...(spousesOf.get(id) ?? [])]),
    );
    circle.delete(deceasedId);
    return circle;
  };
};
