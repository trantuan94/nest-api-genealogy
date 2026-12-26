/**
 * One word of a name search (ADR-0012). An `exact` word is matched as
 * written, case aside; any other is matched against the name with its
 * accents taken off (`app.fold`), and is already lowercase.
 */
export interface SearchWord {
  text: string;
  exact: boolean;
}

/** Any character outside ASCII: a tone, a vowel mark, đ, a Hán character. */
const WRITTEN_WITH_ACCENTS = /\P{ASCII}/u;

/**
 * The words of a search term: "nguyen văn" is `nguyen` folded and `văn` as
 * written. Whoever types a mark means it; whoever types none means any.
 */
export const searchWordsOf = (term: string): SearchWord[] =>
  term
    .normalize('NFC')
    .split(/\s+/)
    .filter((word) => word !== '')
    .map((word) =>
      WRITTEN_WITH_ACCENTS.test(word)
        ? { text: word, exact: true }
        : { text: word.toLowerCase(), exact: false },
    );
