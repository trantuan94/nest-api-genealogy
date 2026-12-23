# Who belongs to a branch is computed from the tree, never stored

A branch (chi) stores only what the family decides — its founder, its name, its order among its siblings — and the server computes on every read who belongs to it and which branch it nests in. A branch holds its founder, every lineage member descended from them through member parents by birth or adoption (the line generations follow, ADR-0003), and those members' spouses; nobody `out` belongs to one. A branch whose founder lies in another nests in the smallest such, and a person belongs to the innermost branch holding them.

## Considered options

- **A `branch_id` on each person**, set by editors: the paper way, but every child added, adoption recorded or lineage corrected would need its branch set too, and a forgotten one would sit in the wrong branch silently.
- **Store membership, recomputed after each structural write** (as generations are): fast to filter by SQL, but a second derived state to keep right under the tree lock, for a question asked far less than it is written — the tree of one clan is loaded in milliseconds.

## Consequences

- A change to the tree — a child added, a person deleted, a branch founded inside another — shows in every branch at once, with nothing to migrate.
- Each branch read loads the whole tree. At a far larger tree, the membership would be stored like generations are, behind the same lock.
- A founder anchors the branch: deleting them, or moving them out of the lineage, is refused while it stands. Their row lock — the one every person write takes — is what founding a branch takes too, so the two cannot cross.
