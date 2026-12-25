# A spreadsheet only adds people, all of it or none

A clan arrives with its records in a spreadsheet or in a book someone types into one. An admin sends that file and its people join the tree: one sheet, one row a person, related to each other by codes the file makes up, and to people already recorded by theirs (`P12`). An import never changes anyone already recorded, writes everything or nothing, and can be undone whole while nothing it made has been touched.

What the file does not say is not guessed. A cell that cannot be read is an error naming its row; what is likely a slip is a warning, and is recorded as written. A dry run answers both, and how each date was understood, before anything is written.

The export writes the same sheet, so that a clan can add rows to its own tree and send it back: the rows of people already recorded are skipped, with a warning where one was edited, since an admin who corrected a date there would otherwise believe it saved. It is not a backup. What a row has no column for (a second adoption, a third burial) is written in a column to be read, and is never read back.

## Considered options

- **Updating people from the file as well**: a file edited for a month would silently overwrite what editors changed meanwhile, and an empty cell could mean "erase" or "I did not fill this in".
- **Importing the good rows and reporting the rest**: the children of a refused row would arrive without a father, and sending the corrected file again would add everyone else twice.
- **GEDCOM**: it has no place for a generation, a leap lunar month, a tên húy or a first and second wife, and the clans we know keep spreadsheets. Deferred, not refused.
- **Several sheets (people, marriages, events)**: closer to the database, and harder to fill in by hand than one row a person.
- **Undoing by restoring the tree as it was**: it would take back other people's work too. Undoing whatever is still untouched, person by person, would leave a tree nobody has described.

## Consequences

- Two people with the same full name, father and birth year are refused as likely duplicates until the admin confirms them. A name alone is never enough: too many are shared.
- Any change to an imported person ends the undo for the whole import, even one the system made, such as a generation moving because an ancestor's was corrected. Imports that build on each other are undone newest first.
- Undoing deletes people as deleting them one by one does: they keep their codes and their history, an admin may restore one, and sending the file again gives new codes.
- A place written without a date goes to the person's notes, with a warning, since an event needs at least a year.
- The file is not kept. The import remembers its name, who sent it, and what it made.
