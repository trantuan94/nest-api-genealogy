import {
  dateProblem,
  LUNAR_YEAR_MAX,
  LUNAR_YEAR_MIN,
  type RecordedDate,
  todayInVietnam,
} from '../events/event-date.js';
import type { Qualifier } from '../events/events.table.js';
import { normalized } from './sheet-columns.js';

export type DateReading =
  { date: RecordedDate; problem?: never } | { problem: string; date?: never };

const QUALIFIER_WORDS: Record<string, Qualifier> = {
  khoảng: 'about',
  trước: 'before',
  sau: 'after',
};

const HOW_TO_WRITE =
  'Không hiểu ngày này. Cách ghi: 15/3/1890, 3/1890, 1890, "15/3/1890 âm", "15/3 nhuận/1890 âm", "khoảng 1890", "trước 1890", "sau 1890" hoặc 1890-1895';

const CALENDAR = /\s*(âm lịch|âm|dương lịch|dương)$/;
const QUALIFIER = /^(khoảng|trước|sau)\s+/;
const RANGE = /^(\d{3,4})\s*-\s*(\d{3,4})$/;
/** [day/][month[ nhuận]/]year: a year is written in full, never "90". */
const PARTS =
  /^(?:(?:(\d{1,2})\s*\/\s*)?(\d{1,2})(\s*nhuận)?\s*\/\s*)?(\d{3,4})$/;

/** Why `date` cannot be recorded, in the words of the person who typed it. */
const reasonFor = (date: RecordedDate, now: Date): string => {
  const lunar = date.calendar === 'lunar';
  const [min, max] = lunar
    ? [LUNAR_YEAR_MIN, LUNAR_YEAR_MAX]
    : [1, todayInVietnam(now).year + 1];
  if ([date.year, date.yearTo ?? date.year].some((y) => y < min || y > max)) {
    return `Năm ${lunar ? 'âm' : 'dương'} lịch phải từ ${min} đến ${max}`;
  }
  if (date.yearTo !== null) return 'Năm sau phải lớn hơn năm trước';
  if (date.isLeapMonth && !lunar) {
    return 'Tháng nhuận chỉ có trong âm lịch: ghi thêm "âm" ở cuối';
  }
  if (date.isLeapMonth && date.day === null) {
    return `Năm ${date.year} âm lịch không nhuận tháng ${date.month}`;
  }
  return `Không có ngày này trong ${lunar ? 'âm lịch' : 'dương lịch'}`;
};

/**
 * Reads a date as a family writes it: solar unless it says "âm", as precise
 * as it is written. Nothing is guessed: what does not fit is refused.
 */
export const readDateText = (text: string, now: Date): DateReading => {
  let rest = normalized(text);
  const calendar = CALENDAR.exec(rest)?.[1];
  rest = rest.replace(CALENDAR, '');
  const word = QUALIFIER.exec(rest)?.[1];
  rest = rest.replace(QUALIFIER, '');

  const base = {
    calendar: calendar?.startsWith('âm') ? 'lunar' : 'solar',
    month: null,
    day: null,
    isLeapMonth: false,
    qualifier: word ? QUALIFIER_WORDS[word]! : 'exact',
    yearTo: null,
  } as const satisfies Omit<RecordedDate, 'year'>;

  let date: RecordedDate;
  const range = word ? null : RANGE.exec(rest);
  if (range) {
    date = {
      ...base,
      year: Number(range[1]),
      yearTo: Number(range[2]),
      qualifier: 'between',
    };
  } else {
    const parts = PARTS.exec(rest);
    if (!parts) return { problem: HOW_TO_WRITE };
    const [, day, month, leap, year] = parts;
    date = {
      ...base,
      year: Number(year),
      month: month === undefined ? null : Number(month),
      day: day === undefined ? null : Number(day),
      isLeapMonth: leap !== undefined,
    };
  }
  if (date.month !== null && (date.month < 1 || date.month > 12)) {
    return { problem: 'Tháng phải từ 1 đến 12 (ghi ngày/tháng/năm)' };
  }
  return dateProblem(date, now) ? { problem: reasonFor(date, now) } : { date };
};

/** A cell Excel itself turned into a date: a solar day. */
export const readDateCell = (cell: Date, now: Date): DateReading => {
  const date: RecordedDate = {
    calendar: 'solar',
    year: cell.getUTCFullYear(),
    month: cell.getUTCMonth() + 1,
    day: cell.getUTCDate(),
    isLeapMonth: false,
    qualifier: 'exact',
    yearTo: null,
  };
  return dateProblem(date, now) ? { problem: reasonFor(date, now) } : { date };
};

const wordOf = (qualifier: Qualifier): string | undefined =>
  Object.entries(QUALIFIER_WORDS).find(([, q]) => q === qualifier)?.[0];

/**
 * The date as `readDateText` reads it back. The months of a range between two
 * years have no way to be written, and are left out.
 */
export const writeDateText = (date: RecordedDate): string => {
  // A year is written with three digits or more.
  const year = (value: number) => String(value).padStart(3, '0');
  const lunar = date.calendar === 'lunar' ? ' âm' : '';
  if (date.yearTo !== null) {
    return `${year(date.year)}-${year(date.yearTo)}${lunar}`;
  }
  const parts = [
    date.day,
    date.month === null
      ? null
      : `${date.month}${date.isLeapMonth ? ' nhuận' : ''}`,
    year(date.year),
  ].filter((part) => part !== null);
  const word = wordOf(date.qualifier);
  return `${word ? `${word} ` : ''}${parts.join('/')}${lunar}`;
};

/** How the date was understood, spelled out for the person checking it. */
export const describeDate = (date: RecordedDate): string => {
  const parts = [
    wordOf(date.qualifier),
    date.day === null ? undefined : `ngày ${date.day}`,
    date.month === null
      ? undefined
      : `tháng ${date.month}${date.isLeapMonth ? ' nhuận' : ''}`,
    date.yearTo === null
      ? `năm ${date.year}`
      : `từ năm ${date.year} đến năm ${date.yearTo}`,
    date.calendar === 'lunar' ? 'âm lịch' : 'dương lịch',
  ];
  return parts.filter((part) => part !== undefined).join(' ');
};
