# Every person has a permanent code

Each person has a short code, `P12`, beside the uuid the API uses. It is written in spreadsheets and in the printed book, so it is given once, by a sequence, and never changed or given to anyone else, not even after the person is deleted.

## Considered options

- **The uuid alone**: nobody can type or read one out from a sheet of paper, and a spreadsheet's father column needs something a person can write.
- **A code that says where someone stands** (`5.3.2`: generation, branch, order): it changes whenever the tree is corrected, and a book already printed would then point at the wrong person.
- **A code each editor chooses**: two people typing at once would choose the same one, and a mistake could never be put right without breaking the paper that cites it.
- **Numbers without gaps**: they need a lock on every insert, for a tidiness nobody relies on.

## Consequences

- The people recorded before codes existed are numbered in the order they were created.
- Gaps are normal: a refused insert, or an import undone, uses numbers up.
- In an imported file `P` and a number always means someone already recorded; a new person needs a code of another shape.
- Copying the clan to another instance must copy the numbers too, or printed codes stop matching.
