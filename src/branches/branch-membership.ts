import type { Tree } from '../tree/generations.js';
import { LINE_RELATIONS } from '../tree/unions.table.js';

export interface BranchFounding {
  id: string;
  founderId: string;
}

export interface Membership {
  /** Each branch's people: its founder's line and their spouses, sub-branches included. */
  membersOf: Map<string, Set<string>>;
  /** The branch each branch nests in, or null for a top-level one. */
  parentOf: Map<string, string | null>;
  /** The innermost branch each person belongs to; absent for none. */
  branchOf: Map<string, string>;
}

/**
 * Who belongs to each branch (GLOSSARY.md → *Branch*): the founder, every
 * lineage member descended from them through member parents — by birth or
 * adoption, the line generations follow (ADR-0003) — and the spouses of
 * those members. Nobody `out` belongs to one. A branch whose founder is
 * in another's is nested in the smallest such; a person belongs to the
 * innermost branch holding them.
 */
export const computeMembership = (
  tree: Tree,
  branches: BranchFounding[],
): Membership => {
  const lineageOf = new Map(tree.people.map((p) => [p.id, p.lineage]));
  const unionsOf = new Map<string, string[]>();
  const partnersOf = new Map<string, string[]>();
  for (const union of tree.unions) {
    const partners = [union.partnerAId, union.partnerBId].filter(
      (id): id is string => id !== null,
    );
    partnersOf.set(union.id, partners);
    for (const partner of partners) {
      unionsOf.set(partner, [...(unionsOf.get(partner) ?? []), union.id]);
    }
  }
  const lineChildrenOf = new Map<string, string[]>();
  for (const child of tree.children) {
    if (!(LINE_RELATIONS as readonly string[]).includes(child.relation))
      continue;
    lineChildrenOf.set(child.unionId, [
      ...(lineChildrenOf.get(child.unionId) ?? []),
      child.childId,
    ]);
  }

  const reach = (founderId: string): Set<string> => {
    const members = new Set<string>();
    if (lineageOf.get(founderId) !== 'member') return members;
    const queue = [founderId];
    members.add(founderId);
    while (queue.length > 0) {
      const member = queue.shift()!;
      for (const unionId of unionsOf.get(member) ?? []) {
        for (const partner of partnersOf.get(unionId) ?? []) {
          if (lineageOf.get(partner) === 'spouse') members.add(partner);
        }
        for (const child of lineChildrenOf.get(unionId) ?? []) {
          if (lineageOf.get(child) !== 'member' || members.has(child)) continue;
          members.add(child);
          queue.push(child);
        }
      }
    }
    return members;
  };

  const membersOf = new Map(branches.map((b) => [b.id, reach(b.founderId)]));
  // Innermost first: a nested branch holds fewer people than its parent.
  const bySize = [...branches].sort(
    (a, b) =>
      membersOf.get(a.id)!.size - membersOf.get(b.id)!.size ||
      a.id.localeCompare(b.id),
  );
  // A branch holding another's founder holds all of that branch, and its
  // own founder besides: so the smallest such is the one it nests in.
  const parentOf = new Map<string, string | null>();
  for (const branch of branches) {
    const parent = bySize.find(
      (other) =>
        other.id !== branch.id &&
        membersOf.get(other.id)!.has(branch.founderId),
    );
    parentOf.set(branch.id, parent?.id ?? null);
  }
  const branchOf = new Map<string, string>();
  for (const branch of bySize) {
    for (const person of membersOf.get(branch.id)!) {
      if (!branchOf.has(person)) branchOf.set(person, branch.id);
    }
  }
  return { membersOf, parentOf, branchOf };
};
