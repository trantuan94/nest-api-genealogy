# One instance records one clan

A deployment holds the tree of a single clan: there is no tenant, clan or tree id on any table, every Person belongs to the one tree, and every Account's Role applies to all of it. Hosting many clans would put a scope column on every row and in every query and permission check, for a need nobody has: a clan that wants its own tree runs its own instance. Going multi-clan later means adding that column everywhere and backfilling it, so this is decided now rather than left open.

## Consequences

- An editor can change any Person; there is no per-branch editing right. Branches (chi), when they come, describe the tree and do not partition permissions.
- Sources, citations and GEDCOM exchange are deferred; free-text `notes` carries what they would.
