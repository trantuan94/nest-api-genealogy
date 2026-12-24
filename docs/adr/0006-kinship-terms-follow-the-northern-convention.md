# Kinship terms follow the Northern convention, computed from the tree

What one person calls another is computed on every request from the tree, by one convention: the Northern (Hà Nội) one, with *vai vế*. A collateral relative's term follows the seniority of the line, not age — a parent's older sibling is bác on either side, a younger one chú or cô on the father's, cậu or dì on the mother's; the children of the senior line are anh and chị to the junior line's whatever their ages. Seniority among a couple's children is their birth order, then their recorded births, then the first wife's children before a later wife's; where none tells, the answer is the combined form (`bác/chú`) marked `ambiguous`, never a guess.

## Considered options

- **Terms stored on each relationship**, entered by editors: every pair of people is a relationship, so nothing could be stored for most of them, and a child added would leave every stored term around it stale.
- **A term per region, chosen by the reader** (Northern, Central, Southern): the words differ (bác/chú/cô vs. bác/chú/o, cậu/dì vs. cậu/dì/dượng…) and so do the rules of seniority. One convention, the clan's, is what the family asked for; a second would be a parameter of the same function.
- **Seniority by age alone**: simpler, and wrong for a Northern family — a younger son of the elder brother is still anh to the elder son of the younger.

## Consequences

- Words are given only where the convention has them: up to four generations above either person for blood kin (a direct ancestor at any depth), through one marriage (plus thông gia), and a step relation's direct terms. Past that the response keeps the path and the generation difference with a null term, rather than inventing a word.
- Adoption counts as birth, as it does for generations (ADR-0003); a stepchild is not of the line.
- The function is pure and table-tested; a disputed term is a row in that table, changed in one place.
- Each request loads the live tree, as branch membership does (ADR-0005).
