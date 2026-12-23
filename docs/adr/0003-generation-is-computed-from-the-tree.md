# A generation is computed from the tree; only a root's is set by hand

A Person's generation (đời) is stored, so lists filter and sort by it in plain SQL, but the server computes it after every change to the tree's shape, under one advisory lock (`tree:structure`), and records a revision for each Person it moves. A child of a lineage member, by birth or adoption, is that parent's generation plus one, the earliest if both parents are members, so a daughter's child is counted though `out` of the lineage; a spouse is their member partner's generation; anyone else is a root, whose generation is the one an editor set, or none. Editing a generation by hand is refused anywhere but on a root, since the tree would contradict it on the next change.

## Considered options

- **Editors type every generation**: the way paper genealogies are kept, but a correction at the top would need every descendant retyped, and the numbers drift from the tree silently.
- **Compute on read** (a recursive query per listing): always right with nothing stored, but every list, filter and sort would pay a walk of the tree, and filtering by generation could not use an index.

## Consequences

- The lineage the server suggests for a new child or spouse (a member's son or adoptee is a member, a daughter's child or a stepchild is `out`, a member's partner is a `spouse`) is applied once, at creation, and never rewritten; changing a lineage later is an edit like any other, and recomputes generations because it changes who counts as a member parent.
- Every structural write reads the whole tree to recompute. That is fine for one clan's thousands of people; a far larger tree would recompute only the changed subtree.
- A cycle would make generations undefined, so every write that links people refuses one (a recursive query over ancestors) under the same lock.
