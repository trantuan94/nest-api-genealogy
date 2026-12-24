import { buildGraph, type KinTree } from '../kinship/kinship.js';

/**
 * Who is reminded of a person's giỗ (GLOSSARY.md → *Giỗ reminder*,
 * ADR-0007): the person's spouses, their descendants by birth or adoption
 * down to `maxGenerations` below them, and those descendants' spouses — a dâu
 * or rể stands as far as the one they married. Never a stepchild, nor a
 * collateral relative. Pure, over the live tree: a deleted person is neither
 * reminded nor passed through.
 */
export const reminderCircles = (tree: KinTree, maxGenerations: number) => {
  const { children, spouses } = buildGraph(tree);

  return (deceasedId: string): Set<string> => {
    const line = new Set([deceasedId]);
    let generation = [deceasedId];
    for (let depth = 1; depth <= maxGenerations && generation.length; depth++) {
      generation = [
        ...new Set(generation.flatMap((id) => children.get(id) ?? [])),
      ];
      for (const id of generation) line.add(id);
    }
    const circle = new Set(
      [...line].flatMap((id) => [id, ...(spouses.get(id) ?? [])]),
    );
    circle.delete(deceasedId);
    return circle;
  };
};
