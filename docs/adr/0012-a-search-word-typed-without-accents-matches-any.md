# A search word typed without accents matches any

Searching people (`GET /people?searchKey=`) takes each word of the term on its own. A word typed without marks matches a name whatever its accents: "nguyen" finds Nguyễn, "dang" finds Đặng. A word typed with any mark, đ included, matches only as written: "Lân" finds Lân but not Lan or Lấn, and "Đang" does not find Đặng. Every word must begin a word of one of the person's names (surname and name together), in any order, or appear anywhere in that name's Hán characters, which are written without spaces: "ng" finds Nguyễn, "an" finds Văn An but not Trần. Two words found in two different names do not make a match. Case never matters. A term that is a code (`P12`) still finds that person.

Accents come off in one place, `app.fold(text)`, a SQL function: decompose, drop the combining marks, đ to d, then lowercase. Names (`surname`, `value`, `han_value`) are kept in NFC, so a word matched as written finds a name whatever keyboard typed it.

## Considered options

- **Accents ignored everywhere**: Vietnamese names differ by a tone alone (Lan, Lân; Hà, Hạ; Thanh, Thành), and whoever types the tone knows which one they mean. Folding everything would answer "Hà" with every Hạ too.
- **Marks matched letter by letter, a missing one meaning any** ("Nguyên" finding Nguyễn): a vowel with no tone mark is also a tone, the level one, so a fully written "Lân" could not ask for Lân alone.
- **The `unaccent` extension**: its function is not IMMUTABLE, so it cannot be indexed without a wrapper, and it adds an extension to install wherever the database runs. Folding is four built-in functions.
- **A folded column filled by the application**: every write of a name would have to remember it, and the surname is on `people` while the name is on `person_names`, so a generated column cannot hold the two.
- **A word matched anywhere in the name**: once accents come off, a short word turns up inside others ("an" in Trần, Lan, Thanh), and the people sought drown among those who are not. Someone typing a name types the start of its words.
- **Ranking by how well a person matches**: the search stays a filter over the list's own order. One clan's names, filtered word by word, leave few enough people to read.

## Consequences

- The end of a word alone finds nothing: "uyen" is not Nguyễn.
- There is no index: a search reads every name, which for one clan (an import stops at 5,000 people) takes milliseconds. If it ever stops being enough, `pg_trgm` over `app.fold` is the way on.
- The names recorded before were rewritten in NFC by the migration that brought this, with no revision: the encoding of a name is not its content, and it reads the same. A revision written before may hold a name in another form than the row now does.
- Only people are searched this way. Accounts (`/users`, `/pending-accounts`) and the import's check for likely duplicates still match accents exactly.
