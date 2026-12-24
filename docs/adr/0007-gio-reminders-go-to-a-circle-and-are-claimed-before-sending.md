# Giỗ reminders go to a circle of kin, and are claimed before they are sent

Once a day, each account that asked for it gets one mail of the giỗ coming in the next days. Who is told of whose giỗ is computed from the tree: the deceased's spouses, their descendants by birth or adoption down to a set number of generations (`REMINDERS_MAX_GENERATIONS`, 5), and those descendants' spouses, each standing as far as the one they married. A reminder is recorded before its mail goes out, under a unique constraint on the account, the deceased and the day the giỗ falls on.

## Considered options

- **Every giỗ to everyone who asked**: in a clan of several hundred people that is a mail most weeks, mostly about people the reader never knew. The circle is those who would be expected at the table.
- **Each account choosing whom to follow**: precise, and a screen and a table more, for a list the tree already implies. It can be added on top of the circle.
- **Recording after the mail is sent**: two instances, or a restart, would both send. Claiming first lets the constraint decide, with no lock held while SMTP answers.
- **Keyed on the year**: a lunar day can fall twice in one solar year, and the second giỗ would go unmentioned. Keyed on the day, a corrected date of death brings a reminder of the new day, which is what the family needs to hear.

## Consequences

- A run looks at every giỗ from tomorrow to `REMINDERS_DAYS_AHEAD` (7) days on, not at one day: a run missed, or a mail refused, is made up for by the next. A failed send gives its claim back.
- A process that dies between the claim and the mail leaves a claim behind; after an hour the next run takes it over. If it died just after the server took the mail, that one mail goes out twice: preferred to a giỗ nobody was told of.
- A mail handed over to a server that then never answers is taken as sent, with a warning. Sent again it would arrive once for every try, day after day while the server stays slow; the price is that one lost at that very moment is not made up for. A connection dropped at that moment cannot be told from one dropped earlier, and is tried again.
- Siblings, nephews and nieces of the deceased are not reminded, nor a stepchild; nor is an account linked to no person of the tree.
- A divorce does not end the place of a dâu or rể in the circle, as it does not end their Kinship term (ADR-0006).
- The tree is loaded once a run and each recipient's kinship terms computed from it, from only what that account may see of a birth.
