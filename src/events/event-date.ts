import {
  convertLunar2Solar,
  getCANCHIOfYear,
  getLeapMonthOfLunarYear,
  jdFromDate,
  jdToDate,
  LunarDate,
} from 'lunar-date-ts';
import type { Calendar, Qualifier } from './events.table.js';

/** Lunar dates are Vietnam's: every conversion is at UTC+7. */
export const VIETNAM_UTC_OFFSET = 7;

/** The years the lunar conversion is trusted for. */
export const LUNAR_YEAR_MIN = 1000;
export const LUNAR_YEAR_MAX = 2199;
export const SOLAR_YEAR_MIN = 1;

/**
 * A date as it was recorded (GLOSSARY.md → *Recorded date*): its calendar,
 * as precise as known — a year, a month of it, or a day — and how sure.
 * The record is the truth; anything converted from it is derived.
 */
export interface RecordedDate {
  calendar: Calendar;
  year: number;
  month: number | null;
  day: number | null;
  isLeapMonth: boolean;
  qualifier: Qualifier;
  yearTo: number | null;
}

/** The parts of a date that tell its day, beyond the year. */
const DAY_PARTS = ['month', 'day', 'isLeapMonth'] as const;
type DayPart = (typeof DAY_PARTS)[number];

/**
 * A date with its day left out, the year kept: what a reader who may not
 * see a living person's sensitive fields sees of a birth. Left out, not
 * nulled, as `withoutHidden` does.
 */
export const withoutDayParts = <T extends object>(
  date: T,
): Omit<T, DayPart> => {
  const year = { ...date } as Record<string, unknown>;
  for (const part of DAY_PARTS) delete year[part];
  return year as Omit<T, DayPart>;
};

export interface SolarDay {
  year: number;
  month: number;
  day: number;
}

/** Today's date in Vietnam. */
export const todayInVietnam = (now: Date): SolarDay => {
  const shifted = new Date(now.getTime() + VIETNAM_UTC_OFFSET * 3_600_000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
};

export const julianDayOf = ({ year, month, day }: SolarDay): number =>
  jdFromDate(day, month, year);

export const solarDayOf = (julianDay: number): SolarDay => {
  const { day, month, year } = jdToDate(julianDay);
  return { year, month, day };
};

const pad = (value: number, width: number) =>
  String(value).padStart(width, '0');

export const isoOf = ({ year, month, day }: SolarDay): string =>
  `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;

/** A solar day that exists: in the Julian calendar before 15 October 1582. */
const isSolarDay = (day: SolarDay): boolean => {
  const back = solarDayOf(julianDayOf(day));
  return (
    back.year === day.year && back.month === day.month && back.day === day.day
  );
};

/**
 * Why `date` cannot be recorded, or `undefined`. A solar year may be at
 * most next year; a lunar one is within the years the conversion is
 * trusted for. A day, or a leap month, must exist in its year.
 */
export const dateProblem = (
  date: RecordedDate,
  now: Date,
): string | undefined => {
  const lunar = date.calendar === 'lunar';
  const [min, max] = lunar
    ? [LUNAR_YEAR_MIN, LUNAR_YEAR_MAX]
    : [SOLAR_YEAR_MIN, todayInVietnam(now).year + 1];
  for (const year of [date.year, date.yearTo]) {
    if (year !== null && (year < min || year > max)) {
      return `A ${date.calendar} year must be between ${min} and ${max}`;
    }
  }
  if ((date.yearTo !== null) !== (date.qualifier === 'between')) {
    return 'yearTo is given exactly when the qualifier is "between"';
  }
  if (date.yearTo !== null && date.yearTo <= date.year) {
    return 'yearTo must be after year';
  }
  if (date.day !== null && date.month === null) return 'A day needs a month';
  if (date.isLeapMonth && (!lunar || date.month === null)) {
    return 'Only a lunar month can be a leap month';
  }
  if (date.month === null) return undefined;
  if (date.day === null) {
    if (
      date.isLeapMonth &&
      getLeapMonthOfLunarYear(date.year, VIETNAM_UTC_OFFSET) !== date.month
    ) {
      return `Lunar year ${date.year} has no leap month ${date.month}`;
    }
    return undefined;
  }
  const exists = lunar
    ? LunarDate.isValid(
        date.day,
        date.month,
        date.year,
        date.isLeapMonth,
        VIETNAM_UTC_OFFSET,
      )
    : isSolarDay({ year: date.year, month: date.month, day: date.day });
  return exists ? undefined : 'This day does not exist';
};

/** The solar day a lunar one falls on, at UTC+7. */
const solarOfLunar = (
  day: number,
  month: number,
  year: number,
  isLeapMonth: boolean,
): SolarDay => {
  const solar = convertLunar2Solar(
    day,
    month,
    year,
    isLeapMonth,
    VIETNAM_UTC_OFFSET,
  );
  return { year: solar.year, month: solar.month, day: solar.day };
};

/**
 * The Julian day of the earliest day `date` can mean — the first of its
 * year or month when that is all it says — so events order across
 * calendars and precisions. Only for a date `dateProblem` accepts.
 */
export const sortKeyOf = (date: RecordedDate): number => {
  const day = date.day ?? 1;
  const month = date.month ?? 1;
  return julianDayOf(
    date.calendar === 'lunar'
      ? solarOfLunar(day, month, date.year, date.isLeapMonth)
      : { year: date.year, month, day },
  );
};

const isExactDay = (date: RecordedDate) =>
  date.qualifier === 'exact' && date.day !== null;

/** Both dates are known to the day, and `later` falls before `earlier`. */
export const isExactlyBefore = (
  later: RecordedDate,
  earlier: RecordedDate,
): boolean =>
  isExactDay(later) &&
  isExactDay(earlier) &&
  sortKeyOf(later) < sortKeyOf(earlier);

export interface LunarDay {
  year: number;
  month: number;
  day: number;
}

/**
 * The lunar day a death is remembered on, or `undefined` when its date is
 * not known to the day. A solar date is converted; a leap month counts as
 * its regular month (the giỗ is kept in the regular one).
 */
export const deathLunarDay = (date: RecordedDate): LunarDay | undefined => {
  if (!isExactDay(date) || date.month === null || date.day === null) {
    return undefined;
  }
  if (date.calendar === 'lunar') {
    return { year: date.year, month: date.month, day: date.day };
  }
  const lunar = LunarDate.fromSolarDate(
    date.day,
    date.month,
    date.year,
    VIETNAM_UTC_OFFSET,
  );
  return {
    year: lunar.getFullLunarYear(),
    month: lunar.getLunarMonth(),
    day: lunar.getLunarDay(),
  };
};

export interface DeathAnniversary {
  /** The solar day it falls on. */
  date: SolarDay;
  /** The lunar day kept: the 29th where the month has no 30th. */
  lunar: LunarDay;
  yearsSince: number;
}

/**
 * The giỗ of a death on `death` that fall between two Julian days,
 * inclusive: one a lunar year, from the year after the death, on the same
 * day of the regular month — the 29th where that month has no 30th.
 */
export const anniversariesBetween = (
  death: LunarDay,
  fromJulianDay: number,
  toJulianDay: number,
): DeathAnniversary[] => {
  // A lunar year starts in the solar one's January or February, so the
  // window's first days can belong to the lunar year before.
  const first = Math.max(solarDayOf(fromJulianDay).year - 1, death.year + 1);
  const last = Math.min(solarDayOf(toJulianDay).year, LUNAR_YEAR_MAX);
  const found: DeathAnniversary[] = [];
  for (let year = first; year <= last; year++) {
    const day =
      death.day === 30 &&
      !LunarDate.isValid(30, death.month, year, false, VIETNAM_UTC_OFFSET)
        ? 29
        : death.day;
    const date = solarOfLunar(day, death.month, year, false);
    const julianDay = julianDayOf(date);
    if (julianDay < fromJulianDay || julianDay > toJulianDay) continue;
    found.push({
      date,
      lunar: { year, month: death.month, day },
      yearsSince: year - death.year,
    });
  }
  return found;
};

/** The can chi of a lunar year: "Giáp Thìn". */
export const canChiOfYear = (lunarYear: number): string =>
  getCANCHIOfYear(lunarYear);
