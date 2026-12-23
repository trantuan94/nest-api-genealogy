# History is one append-only table of revisions, written in the changing transaction

Every change to a Person writes one row of `app.revisions` in the same transaction as the change: who, which request, and the Person as an editor sees it through the API before and after (no timestamps), so a change and its history commit together or not at all, and the row lock taken to read `before` makes concurrent changes take turns, each `before` being the previous `after`. A trigger refuses UPDATE and DELETE on the table; a write that changes nothing records nothing.

## Considered options

- **Database triggers per table** (row images of `people`, `person_names`, …): no application code to forget, but a change spanning several tables (a Person and its names) becomes several unrelated rows, in column names, with no actor or request; reading it back as "what changed for this Person" means reassembling them.
- **Event sourcing**: the history would be the source of truth, at the cost of projections for every read. The tree is read far more than written and needs plain SQL (recursive ancestor queries), so the current state stays in ordinary tables.
- **Snapshots in API shape, not diffs**: storing the whole Person costs more space than a diff, but each entry reads on its own and a restore has the full state to hand. The shape is the editor's view, so a reader without the right to see Whereabouts is shown each snapshot with them removed.

## Consequences

- Version 1 restores only a deleted Person; rolling a Person back to an earlier revision is not offered yet, though the snapshots allow it.
- A new entity with history adds a member to `REVISION_ENTITIES`, which is a value in stored rows for the life of the table.
