import { isDeepStrictEqual } from 'node:util';
import { readDateText } from '../events/date-text.js';
import { personNumberOf } from '../people/person-code.js';
import { MAX_GENERATION } from '../people/people.table.js';
import { MAX_BIRTH_ORDER, MAX_UNION_ORDER } from '../tree/unions.table.js';
import {
  type ColumnKey,
  DEAD_WORDS,
  GENDER_WORDS,
  normalized,
  RELATION_WORDS,
  type Words,
} from './sheet-columns.js';

/** The highest number each column of numbers takes; the lowest is 1. */
export const MAX_COUNT = {
  generation: MAX_GENERATION,
  birthOrder: MAX_BIRTH_ORDER,
  spouseOrder: MAX_UNION_ORDER,
} as const satisfies Partial<Record<ColumnKey, number>>;

export type CountColumn = keyof typeof MAX_COUNT;

/** The number a cell says, or undefined for anything else. */
export const readCount = (
  key: CountColumn,
  text: string,
): number | undefined => {
  const value = /^\d{1,4}$/.test(text) ? Number(text) : 0;
  return value >= 1 && value <= MAX_COUNT[key] ? value : undefined;
};

/** What a cell's word stands for, or undefined for a word not known. */
export const readWord = <T>(words: Words<T>, text: string): T | undefined =>
  words.read.get(normalized(text));

/** A cell's text but for its spacing and how its letters are composed. */
const spaced = (text: string) =>
  text.normalize('NFC').trim().replace(/\s+/g, ' ');

/** What a filled cell says, or undefined when it cannot be read. */
type Meaning = (text: string, now: Date) => unknown;

const asText: Meaning = (text) => text;
const asCode: Meaning = personNumberOf;
const asDate: Meaning = (text, now) => readDateText(text, now).date;
const asCount =
  (key: CountColumn): Meaning =>
  (text) =>
    readCount(key, text);
const asWord =
  <T>(words: Words<T>): Meaning =>
  (text) =>
    text === '' ? words.blank : readWord(words, text);

const MEANINGS: Record<ColumnKey, Meaning> = {
  code: asCode,
  surname: asText,
  name: asText,
  gender: asWord(GENDER_WORDS),
  generation: asCount('generation'),
  dead: asWord(DEAD_WORDS),
  hometown: asText,
  bio: asText,
  notes: asText,
  address: asText,
  contact: asText,
  taboo: asText,
  courtesy: asText,
  pen: asText,
  posthumous: asText,
  religious: asText,
  han: asText,
  father: asCode,
  mother: asCode,
  relation: asWord(RELATION_WORDS),
  birthOrder: asCount('birthOrder'),
  spouseOf: asCode,
  spouseOrder: asCount('spouseOrder'),
  birth: asDate,
  birthPlace: asText,
  death: asDate,
  deathPlace: asText,
  burial: asDate,
  burialPlace: asText,
};

/**
 * Whether two cells of a column say the same, however each is written: "nam"
 * is "Nam", 15/03/1990 is 15/3/1990. Free text is the same only letter for
 * letter, and a cell that cannot be read is the same as no other.
 */
export const isSameCell = (
  key: ColumnKey,
  a: string,
  b: string,
  now: Date,
): boolean => {
  const [one, other] = [spaced(a), spaced(b)];
  if (one === other) return true;
  const meaning = MEANINGS[key](one, now);
  return (
    meaning !== undefined &&
    isDeepStrictEqual(meaning, MEANINGS[key](other, now))
  );
};
