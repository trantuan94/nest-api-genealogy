# Genealogy

The record of one Vietnamese clan: its people, how they are related, and who may read and change what is recorded.

## The tree

**Clan** (_dòng họ_):
The one family this service records, traced through its founder's male line.
_Avoid_: lineage, family, tree (as a synonym)

**Person**:
Anyone recorded in the Clan's tree, living or dead, of the Clan or married into it.
_Avoid_: member (that is an account's role), individual, relative

**Code** (_mã số_):
The short name a Person is known by on paper and in files, such as P12: given once, never changed, and never given to another Person.
_Avoid_: id, number

**Lineage**:
How a Person stands to the Clan: _member_ (of its line), _spouse_ (married into it), or _out_ (descended from it through a daughter, so of another clan's line).
_Avoid_: bloodline, side

**Generation** (_đời_):
A Person's place in the Clan's line, counting its founder as the first.
_Avoid_: level, depth

**Root**:
A Person with no parent of the Clan's line and no member partner they married into it through; their Generation is the one an editor gives them, or none.

**Union**:
A couple, or a parent whose partner is not recorded, as the parents of children. A Person with several Unions has them in order: the first wife (vợ cả), then the next (vợ lẽ).
_Avoid_: marriage, family, couple (as the record)

**Child**:
A Person's place in a Union as its child: by _birth_ (at most one Union per Person), _adopted_, or _step_ (a partner's child from elsewhere, not of the Union's line).

**Parents** (_cha mẹ_):
The couple, or the lone parent, of a Union someone is a Child of. The father is the man of the two, or else the one whose gender is not recorded; where neither's is, the one entered first. With several, those by birth come first, then the adoptive, then the step parents, each in the order recorded.
_Avoid_: guardians

**Name**:
One of the names a Person is known by, of a kind: _birth_ (tên khai sinh), _common_ (tên thường gọi), _taboo_ (tên húy), _courtesy_ (tên tự), _pen_ (tên hiệu), _posthumous_ (tên thụy), _religious_ (pháp danh). Recorded without the surname, and with its Hán characters when they are known.

**Primary name**:
The one Name a Person is shown by; with the surname, their full name.

**Whereabouts**:
A Person's address and contact details. A living Person's are seen by editors only.
_Avoid_: private data, PII

**Branch** (_chi_):
The part of the Clan descended from one founder: the founder, the lineage members of their line and those members' spouses. A Branch inside another's line is a sub-branch of it; a Person belongs to the innermost Branch holding them.
_Avoid_: family, house

**Event**:
Something that happened to a Person (birth, death, burial) or to a Union (marriage, divorce), with the date it happened and where. A Person has at most one birth and one death; a Union one marriage and one divorce.

**Recorded date**:
A date as the family wrote it down: solar or lunar (perhaps a leap month), to a year, a month or a day, and how sure — exactly, about, before, after, or between two years.
_Avoid_: timestamp, converted date

**Giỗ** (_death anniversary_):
The day a Person's death is remembered each year: the lunar day they died, in the regular month even if they died in a leap one, on the 29th when the month has no 30th. Only a death known to the day has one.

**Giỗ reminder** (_nhắc giỗ_):
A mail telling an Account of the Giỗ coming in the next days, each named by its Kinship term. Sent only to an Account that asked for it, as the living Person it is linked to, and only of the Giỗ of those they would be expected to honour: their spouse, their ancestors by birth or adoption within a set number of Generations, and their spouse's. Each Giỗ is reminded of once.
_Avoid_: notification, alert

**Kinship term** (_xưng hô_):
What one Person calls another, by the Northern convention: bố, ông nội, bác, chú, cô, cậu, dì, anh họ, con dâu, thông gia… Named only up to four Generations above either Person, for blood kin, and through one marriage; past that the two are still related, without a word for it. An adoption counts as birth; a step relation has its direct terms only.
_Avoid_: relationship, title

**Vai vế**:
The seniority of a line: a collateral relative's Kinship term follows whose line is senior, not who is older. The children of a couple rank by their birth order, then their births, then the first wife's before a later wife's; the descendants of the senior one are anh and chị, and its elders bác, to the junior line's.
_Avoid_: age, rank

**Deleted person**:
A Person taken out of the tree but kept, with their history, until an admin restores them.

**Revision**:
One recorded change to a Person, a Union, an Event or a Branch: who made it, when, and the thing as it stood before and after.
_Avoid_: audit entry, log, version

**Sheet** (_bảng tính_):
The tree as a table, a row a Person and a column a fact: what an Export writes and an Import reads.
_Avoid_: template (that is the blank one), workbook

**Import** (_lượt nhập_):
One spreadsheet's people added to the tree together by an admin, with their Unions and Events. It changes no Person already recorded, and is undone whole or not at all, only while nothing it added has been changed since.
_Avoid_: upload, sync

**Export** (_xuất_):
The tree as it stands, written to a file for someone to keep, print or add rows to. An Import made of it adds only the rows of new people.
_Avoid_: backup, dump

**Book** (_sách gia phả_):
The tree told by Generation for the whole Clan to print and keep, ending with the calendar of giỗ and an index of names. Of the living it gives only name, gender, birth year and family.
_Avoid_: report, printout

## Accounts

**Account**:
Someone who signs in. An Account is not a Person, though it may be linked to the Person it is (Linked account).
_Avoid_: user (in prose), member

**Role**:
What an Account may do, each including the one before: _member_ reads the tree and its Book, _editor_ also changes it, exports it and approves registrations, _admin_ also deletes, restores, imports and undoes Imports, and administers Accounts.

**Pending account**:
An Account that has registered and awaits approval; it may sign in but read nothing of the tree.

**Approval**:
An editor or admin admitting a Pending account, with the Role it starts with. Its opposite is a rejection, which disables the Account.

**Linked account**:
The Account that is a given Person, and that Person: at most one each way, set by an editor or on Approval. Only a living Person is linked; one who dies stays linked, and a Deleted person is not. Linking and unlinking are changes to the Person, in its history.

**Password reset**:
Setting a new password without the old one, by a link mailed to the Account's address. It signs the Account out everywhere, and approves nothing: a Pending account stays pending. Whoever runs the server can set one too, for an owner who has lost the mailbox.

**Own person**:
The Person an Account is linked to, as that Account sees it: it may change its Whereabouts, hometown and bio without an editor, and nothing else of it.
