/**
 * The groups in which everyone is an ancestor of everyone, themselves
 * included. Loops that share a person are one group: to name each would be
 * to name more loops than there are people. Kosaraju's algorithm, by hand
 * and not by recursion, since a file may hold a line of thousands.
 */
export const findLoops = (
  ids: string[],
  parentsOf: (id: string) => string[],
): string[][] => {
  const childrenOf = new Map<string, string[]>();
  for (const id of ids) {
    for (const parent of parentsOf(id)) {
      const children = childrenOf.get(parent) ?? [];
      children.push(id);
      childrenOf.set(parent, children);
    }
  }

  // Everyone, each after the ancestors first reached through them.
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const start of ids) {
    if (seen.has(start)) continue;
    seen.add(start);
    const path = [{ id: start, left: [...parentsOf(start)] }];
    while (path.length > 0) {
      const { id, left } = path.at(-1)!;
      const parent = left.pop();
      if (parent === undefined) {
        ordered.push(id);
        path.pop();
      } else if (!seen.has(parent)) {
        seen.add(parent);
        path.push({ id: parent, left: [...parentsOf(parent)] });
      }
    }
  }

  const loops: string[][] = [];
  const placed = new Set<string>();
  for (const start of ordered.reverse()) {
    if (placed.has(start)) continue;
    placed.add(start);
    const group = [start];
    // Grows as it is read.
    for (const id of group) {
      for (const child of childrenOf.get(id) ?? []) {
        if (placed.has(child)) continue;
        placed.add(child);
        group.push(child);
      }
    }
    if (group.length > 1) loops.push(group);
  }
  return loops;
};
