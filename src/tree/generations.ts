import type { Gender, Lineage } from '../people/people.table.js';
import { type ChildRelation, LINE_RELATIONS } from './unions.table.js';

export interface TreePerson {
  id: string;
  lineage: Lineage;
  gender: Gender;
  /** As stored: a root's is set by hand, everyone else's is computed. */
  generation: number | null;
}

export interface TreeUnion {
  id: string;
  partnerAId: string;
  partnerBId: string | null;
}

export interface TreeChild {
  unionId: string;
  childId: string;
  relation: ChildRelation;
}

export interface Tree {
  people: TreePerson[];
  unions: TreeUnion[];
  children: TreeChild[];
}

export interface Generations {
  /** Each person's generation, as the tree makes it. */
  generationOf: Map<string, number | null>;
  /** The people whose generation is set by hand: nothing in the tree decides it. */
  roots: Set<string>;
}

const partnersOf = (union: TreeUnion): string[] =>
  union.partnerBId ? [union.partnerAId, union.partnerBId] : [union.partnerAId];

/**
 * The generation (đời) of everyone in the tree (ADR-0003):
 *
 * - a child of a lineage member, by birth or adoption, is one after that
 *   parent (the earliest, should both parents be members) — a daughter's
 *   child too, though `out` of the lineage;
 * - a spouse is the generation of their member partner;
 * - anyone else is a ROOT, whose generation is the one stored, set by hand
 *   (null when nobody set it).
 *
 * The tree has no cycle (`TreeRepository.wouldCycle` refuses one); a cycle
 * in the input is broken rather than followed, so this always ends.
 */
export const computeGenerations = (tree: Tree): Generations => {
  const people = new Map(tree.people.map((person) => [person.id, person]));
  const unions = new Map(tree.unions.map((union) => [union.id, union]));
  const isMember = (id: string) => people.get(id)?.lineage === 'member';

  const lineParents = new Map<string, string[]>();
  for (const child of tree.children) {
    if (!LINE_RELATIONS.includes(child.relation)) continue;
    const union = unions.get(child.unionId);
    if (!union) continue;
    const parents = lineParents.get(child.childId) ?? [];
    parents.push(...partnersOf(union).filter(isMember));
    lineParents.set(child.childId, parents);
  }
  const memberPartners = new Map<string, string[]>();
  for (const union of tree.unions) {
    const [a, b] = partnersOf(union);
    if (!b) continue;
    for (const [self, other] of [
      [a!, b],
      [b, a!],
    ] as const) {
      if (!isMember(other)) continue;
      memberPartners.set(self, [...(memberPartners.get(self) ?? []), other]);
    }
  }

  const roots = new Set<string>();
  const generationOf = new Map<string, number | null>();
  const visiting = new Set<string>();
  const earliest = (values: (number | null)[]) => {
    const known = values.filter((value): value is number => value !== null);
    return known.length > 0 ? Math.min(...known) : null;
  };

  const generation = (id: string): number | null => {
    if (generationOf.has(id)) return generationOf.get(id)!;
    if (visiting.has(id)) return null;
    visiting.add(id);
    const person = people.get(id)!;
    const parents = lineParents.get(id) ?? [];
    const partners =
      person.lineage === 'spouse' ? (memberPartners.get(id) ?? []) : [];
    let value: number | null;
    if (parents.length > 0) {
      const parent = earliest(parents.map(generation));
      value = parent === null ? null : parent + 1;
    } else if (partners.length > 0) {
      value = earliest(partners.map(generation));
    } else {
      roots.add(id);
      value = person.generation;
    }
    visiting.delete(id);
    generationOf.set(id, value);
    return value;
  };

  for (const person of tree.people) generation(person.id);
  return { generationOf, roots };
};

/**
 * The lineage a new child is given when the editor names none (ADR-0003):
 * a member if its father is one, or if a member adopts it; `out` otherwise
 * (a daughter's child, a stepchild).
 */
export const suggestChildLineage = (
  parents: Pick<TreePerson, 'lineage' | 'gender'>[],
  relation: ChildRelation,
): Lineage => {
  const members = parents.filter((parent) => parent.lineage === 'member');
  if (relation === 'step' || members.length === 0) return 'out';
  if (relation === 'adopted') return 'member';
  return members.some((parent) => parent.gender === 'male') ? 'member' : 'out';
};

/** The lineage a new partner is given: `spouse` of a member, `out` otherwise. */
export const suggestPartnerLineage = (
  partner: Pick<TreePerson, 'lineage'>,
): Lineage => (partner.lineage === 'member' ? 'spouse' : 'out');
