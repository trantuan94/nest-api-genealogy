import { resemblesPersonCode } from '../people/person-code.js';
import {
  describeDate,
  readDateCell,
  readDateText,
} from '../events/date-text.js';
import type { RecordedDate } from '../events/event-date.js';
import {
  type Gender,
  MAX_GENERATION,
  type NameKind,
} from '../people/people.table.js';
import { type ChildRelation, MAX_UNION_ORDER } from '../tree/unions.table.js';
import {
  type ColumnKey,
  DATE_COLUMNS,
  DEAD_WORDS,
  GENDER_WORDS,
  headerOf,
  NAME_COLUMNS,
  normalized,
  OTHER_HEADER,
  RELATION_WORDS,
  SHEET_COLUMNS,
} from './sheet-columns.js';
import { type Cell, MAX_PEOPLE } from './workbook.js';

/** Something to correct, or to look at, in one row of the sheet. */
export interface RowNote {
  /** As Excel numbers it: the header is row 1. */
  row: number;
  code: string | null;
  /** The header of the column it is about. */
  column: string | null;
  message: string;
}

export interface SheetEvent {
  date: RecordedDate;
  place: string | null;
}

/** One row as read, no code looked up yet. */
export interface SheetPerson {
  row: number;
  /** The columns whose cell is wrong: here they say what a blank one would. */
  misread: ReadonlySet<ColumnKey>;
  code: string;
  surname: string;
  names: {
    kind: NameKind;
    value: string;
    hanValue: string | null;
    isPrimary: boolean;
  }[];
  gender: Gender;
  generation: number | null;
  isLiving: boolean;
  hometown: string | null;
  bio: string | null;
  notes: string | null;
  address: string | null;
  contact: string | null;
  father: string | null;
  mother: string | null;
  relation: ChildRelation;
  birthOrder: number | null;
  spouseOf: string | null;
  spouseOrder: number | null;
  birth: SheetEvent | null;
  death: SheetEvent | null;
  burial: SheetEvent | null;
}

/** A row of someone already in the tree: nothing of it is imported. */
export interface RecordedRow {
  row: number;
  code: string;
  /** What each of the sheet's columns says, blank ones included. */
  written: Partial<Record<ColumnKey, string>>;
}

export interface SheetReading {
  people: SheetPerson[];
  recorded: RecordedRow[];
  errors: RowNote[];
  warnings: RowNote[];
}

const MAX_LENGTH: Partial<Record<ColumnKey, number>> = {
  code: 20,
  surname: 50,
  name: 100,
  taboo: 100,
  courtesy: 100,
  pen: 100,
  posthumous: 100,
  religious: 100,
  han: 100,
  hometown: 200,
  bio: 5000,
  notes: 5000,
  address: 500,
  contact: 500,
  birthPlace: 200,
  deathPlace: 200,
  burialPlace: 200,
};

const MAX_BIRTH_ORDER = 50;

const isBlank = (cell: Cell | undefined) =>
  cell === null ||
  cell === undefined ||
  (typeof cell === 'string' && cell.trim() === '');

/** The cell's text, a day Excel made of it written as the export would. */
const writtenIn = (cell: Cell | undefined): string => {
  if (cell === null || cell === undefined) return '';
  if (!(cell instanceof Date)) return String(cell);
  return [
    cell.getUTCDate(),
    cell.getUTCMonth() + 1,
    cell.getUTCFullYear(),
  ].join('/');
};

/** Where each column stands, from the header row; the problems it has. */
const readHeader = (header: Cell[]) => {
  const at = new Map<ColumnKey, number>();
  const problems: string[] = [];
  const known = new Map<string, ColumnKey>(
    SHEET_COLUMNS.map(({ key, header: text }) => [normalized(text), key]),
  );
  for (const [index, cell] of header.entries()) {
    if (isBlank(cell)) continue;
    const text = String(cell);
    const key = known.get(normalized(text));
    if (normalized(text) === normalized(OTHER_HEADER)) continue;
    if (!key) problems.push(`Không có cột nào tên là "${text.trim()}"`);
    else if (at.has(key)) problems.push(`Cột "${text.trim()}" có hai lần`);
    else at.set(key, index);
  }
  for (const column of SHEET_COLUMNS) {
    if ('required' in column && !at.has(column.key)) {
      problems.push(`Thiếu cột "${column.header}"`);
    }
  }
  return { at, problems };
};

/** One row's cells by column, and the problems found reading them. */
class RowReader {
  constructor(
    private readonly cells: Cell[],
    private readonly at: Map<ColumnKey, number>,
    private readonly now: Date,
    private readonly fail: (key: ColumnKey, message: string) => void,
  ) {}

  private cell(key: ColumnKey): Cell {
    const index = this.at.get(key);
    const cell = index === undefined ? null : (this.cells[index] ?? null);
    return isBlank(cell) ? null : cell;
  }

  text(key: ColumnKey): string | null {
    const cell = this.cell(key);
    if (cell === null) return null;
    if (cell instanceof Date || typeof cell === 'boolean') {
      this.fail(
        key,
        'Ô này không phải chữ: đổi định dạng ô sang Văn bản (Text) rồi nhập lại',
      );
      return null;
    }
    const text = String(cell).normalize('NFC').trim();
    const max = MAX_LENGTH[key];
    if (max !== undefined && text.length > max) {
      this.fail(key, `Dài quá ${max} ký tự`);
      return null;
    }
    return text;
  }

  required(key: ColumnKey): string {
    const text = this.text(key);
    if (this.cell(key) === null) this.fail(key, 'Bắt buộc phải ghi');
    return text ?? '';
  }

  word<T>(key: ColumnKey, words: Record<string, T>): T | null {
    const text = this.text(key);
    if (text === null) return null;
    const word = normalized(text);
    if (Object.hasOwn(words, word)) return words[word]!;
    this.fail(key, `Chỉ nhận: ${Object.keys(words).join(', ')}`);
    return null;
  }

  count(key: ColumnKey, max: number): number | null {
    const text = this.text(key);
    if (text === null) return null;
    const value = /^\d{1,4}$/.test(text) ? Number(text) : 0;
    if (value >= 1 && value <= max) return value;
    this.fail(key, `Phải là một số từ 1 đến ${max}`);
    return null;
  }

  date(key: (typeof DATE_COLUMNS)[number]): RecordedDate | null {
    const cell = this.cell(key);
    if (cell === null) return null;
    const text = cell instanceof Date ? null : this.text(key);
    if (text === null && !(cell instanceof Date)) return null;
    const { date, problem } =
      cell instanceof Date
        ? readDateCell(cell, this.now)
        : readDateText(text!, this.now);
    if (problem !== undefined) this.fail(key, problem);
    return date ?? null;
  }

  has(key: ColumnKey): boolean {
    return this.cell(key) !== null;
  }
}

const PLACES = [
  ['birth', 'birthPlace'],
  ['death', 'deathPlace'],
  ['burial', 'burialPlace'],
] as const;

const readRow = (
  read: RowReader,
  row: number,
  fail: (key: ColumnKey, message: string) => void,
  warn: (key: ColumnKey, message: string) => void,
): Omit<SheetPerson, 'misread'> => {
  const code = read.required('code');
  const given = read.required('name');
  const han = read.text('han');
  const names: SheetPerson['names'] = [
    { kind: 'birth', value: given, hanValue: han, isPrimary: true },
  ];
  for (const kind of NAME_COLUMNS) {
    const value = read.text(kind);
    if (value !== null) {
      names.push({ kind, value, hanValue: null, isPrimary: false });
    }
  }

  // An event needs a date; a place alone is kept, as a note.
  const kept: string[] = [];
  const events: Record<'birth' | 'death' | 'burial', SheetEvent | null> = {
    birth: null,
    death: null,
    burial: null,
  };
  for (const [key, placeKey] of PLACES) {
    const date = read.date(key);
    const place = read.text(placeKey);
    if (date) events[key] = { date, place };
    else if (place !== null && !read.has(key)) {
      kept.push(`${headerOf(placeKey)}: ${place}`);
      warn(
        placeKey,
        `Có nơi mà không có ngày ở cột "${headerOf(key)}": nơi này được ghi vào Ghi chú`,
      );
    }
  }
  const notes = [read.text('notes'), ...kept].filter((note) => note !== null);
  if (kept.length > 0 && notes.join('\n').length > MAX_LENGTH.notes!) {
    fail('notes', `Dài quá ${MAX_LENGTH.notes} ký tự khi ghi thêm nơi chốn`);
  }

  const dead = read.word('dead', DEAD_WORDS);
  const died =
    read.has('death') ||
    read.has('deathPlace') ||
    read.has('burial') ||
    read.has('burialPlace');
  if (dead === false && died) {
    fail('dead', 'Ghi là còn sống nhưng lại có ngày hoặc nơi mất, an táng');
  }

  const father = read.text('father');
  const mother = read.text('mother');
  const relation = read.word('relation', RELATION_WORDS);
  const birthOrder = read.count('birthOrder', MAX_BIRTH_ORDER);
  const spouseOf = read.text('spouseOf');
  const spouseOrder = read.count('spouseOrder', MAX_UNION_ORDER);
  if (!read.has('father') && !read.has('mother')) {
    for (const key of ['relation', 'birthOrder'] as const) {
      if (read.has(key)) fail(key, 'Chỉ ghi khi có Cha hoặc Mẹ');
    }
  }
  if (!read.has('spouseOf') && read.has('spouseOrder')) {
    fail('spouseOrder', 'Chỉ ghi khi có "Vợ/chồng của"');
  }

  return {
    row,
    code,
    surname: read.required('surname'),
    names,
    gender: read.word('gender', GENDER_WORDS) ?? 'unknown',
    generation: read.count('generation', MAX_GENERATION),
    isLiving: !(dead ?? false) && !died,
    hometown: read.text('hometown'),
    bio: read.text('bio'),
    notes: notes.length > 0 ? notes.join('\n') : null,
    address: read.text('address'),
    contact: read.text('contact'),
    father,
    mother,
    relation: relation ?? 'birth',
    birthOrder,
    spouseOf,
    spouseOrder,
    ...events,
  };
};

/** Reads the sheet's cells into people; every problem, not only the first. */
export const readSheetRows = (rows: Cell[][], now: Date): SheetReading => {
  const errors: RowNote[] = [];
  const warnings: RowNote[] = [];
  const { at, problems } = readHeader(rows[0] ?? []);
  if (problems.length > 0) {
    return {
      people: [],
      recorded: [],
      errors: problems.map((message) => ({
        row: 1,
        code: null,
        column: null,
        message,
      })),
      warnings,
    };
  }
  const filled = rows
    .map((cells, index) => ({ cells, row: index + 1 }))
    .slice(1)
    .filter(({ cells }) => cells.some((cell) => !isBlank(cell)));
  const codeOf = (cells: Cell[]) => {
    const cell = cells[at.get('code')!];
    return isBlank(cell) ? null : String(cell).trim();
  };
  const added = filled.filter(
    ({ cells }) => !resemblesPersonCode(codeOf(cells) ?? ''),
  );
  if (filled.length === 0 || added.length > MAX_PEOPLE) {
    const message =
      filled.length === 0
        ? 'File không có dòng nào'
        : `File có ${added.length} người mới, tối đa ${MAX_PEOPLE}: hãy chia thành nhiều file`;
    return {
      people: [],
      recorded: [],
      errors: [{ row: 1, code: null, column: null, message }],
      warnings,
    };
  }
  const people = added.map(({ cells, row }) => {
    const code = codeOf(cells);
    const noteIn = (notes: RowNote[]) => (key: ColumnKey, message: string) => {
      notes.push({ row, code, column: headerOf(key), message });
    };
    const misread = new Set<ColumnKey>();
    const fail = (key: ColumnKey, message: string) => {
      noteIn(errors)(key, message);
      misread.add(key);
    };
    const person = readRow(
      new RowReader(cells, at, now, fail),
      row,
      fail,
      noteIn(warnings),
    );
    return { ...person, misread };
  });
  const recorded = filled.flatMap(({ cells, row }) => {
    const code = codeOf(cells);
    if (code === null || !resemblesPersonCode(code)) return [];
    const written = Object.fromEntries(
      [...at].map(([key, index]) => [key, writtenIn(cells[index])]),
    );
    return [{ row, code, written }];
  });
  return { people, recorded, errors, warnings };
};

/** The dates of a row as they were understood, for a dry run to show. */
export const describeEvents = (person: SheetPerson) => ({
  birth: person.birth && describeDate(person.birth.date),
  death: person.death && describeDate(person.death.date),
  burial: person.burial && describeDate(person.burial.date),
});
