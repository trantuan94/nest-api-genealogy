import { describe, expect, it } from 'vitest';
import {
  anniversariesBetween,
  canChiOfYear,
  dateProblem,
  deathLunarDay,
  isExactlyBefore,
  isoOf,
  julianDayOf,
  type RecordedDate,
  sortKeyOf,
  todayInVietnam,
} from './event-date.js';

const NOW = new Date('2026-12-23T03:00:00Z');

const solar = (
  year: number,
  month: number | null = null,
  day: number | null = null,
  extra: Partial<RecordedDate> = {},
): RecordedDate => ({
  calendar: 'solar',
  year,
  month,
  day,
  isLeapMonth: false,
  qualifier: 'exact',
  yearTo: null,
  ...extra,
});

const lunar = (
  year: number,
  month: number | null = null,
  day: number | null = null,
  extra: Partial<RecordedDate> = {},
): RecordedDate => ({
  ...solar(year, month, day, extra),
  calendar: 'lunar',
  ...extra,
});

const jd = (iso: string) => {
  const [year, month, day] = iso.split('-').map(Number);
  return julianDayOf({ year: year!, month: month!, day: day! });
};

describe('todayInVietnam', () => {
  it('is already tomorrow at 17:00 UTC', () => {
    expect(todayInVietnam(new Date('2026-12-31T17:30:00Z'))).toEqual({
      year: 2027,
      month: 1,
      day: 1,
    });
  });
});

describe('dateProblem', () => {
  it.each([
    ['a year alone', solar(1890)],
    ['next year', solar(2027, 1, 1)],
    ['29 February of a leap year', solar(2024, 2, 29)],
    ['29 February 1500, Julian', solar(1500, 2, 29)],
    ['the first lunar year trusted', lunar(1000)],
    ['the last lunar year trusted', lunar(2199, 12, 1)],
    ['a leap month the year has', lunar(2033, 11, null, { isLeapMonth: true })],
    ['a leap day the year has', lunar(2023, 2, 29, { isLeapMonth: true })],
    ['a 30th the month has', lunar(2020, 2, 30)],
    [
      'between two years',
      solar(1890, null, null, { qualifier: 'between', yearTo: 1895 }),
    ],
  ])('accepts %s', (_, date) => {
    expect(dateProblem(date, NOW)).toBeUndefined();
  });

  it.each([
    ['two years ahead', solar(2028), 'between 1 and 2027'],
    ['a lunar year before 1000', lunar(999), 'between 1000 and 2199'],
    ['a lunar year after 2199', lunar(2200), 'between 1000 and 2199'],
    [
      'a yearTo out of range',
      lunar(2190, null, null, { qualifier: 'between', yearTo: 2200 }),
      'between',
    ],
    ['29 February of a common year', solar(2023, 2, 29), 'does not exist'],
    ['a day the 1582 reform skipped', solar(1582, 10, 10), 'does not exist'],
    ['a 30th the lunar month lacks', lunar(2025, 2, 30), 'does not exist'],
    [
      'a 30th the leap month lacks',
      lunar(2023, 2, 30, { isLeapMonth: true }),
      'does not exist',
    ],
    [
      'a leap month the year lacks',
      lunar(2034, 11, null, { isLeapMonth: true }),
      'no leap month',
    ],
    [
      'a leap day in a year without that leap month',
      lunar(2034, 11, 1, { isLeapMonth: true }),
      'does not exist',
    ],
    [
      'a solar leap month',
      solar(2020, 4, null, { isLeapMonth: true }),
      'lunar month',
    ],
    [
      'a leap month with no month',
      lunar(2020, null, null, { isLeapMonth: true }),
      'lunar month',
    ],
    ['a day with no month', solar(2020, null, 5), 'needs a month'],
    [
      '"between" without yearTo',
      solar(1890, null, null, { qualifier: 'between' }),
      'yearTo',
    ],
    [
      'yearTo without "between"',
      solar(1890, null, null, { yearTo: 1895 }),
      'yearTo',
    ],
    [
      'yearTo not after year',
      solar(1890, null, null, { qualifier: 'between', yearTo: 1890 }),
      'after year',
    ],
  ])('refuses %s', (_, date, message) => {
    expect(dateProblem(date, NOW)).toContain(message);
  });
});

describe('sortKeyOf', () => {
  it('is the Julian day of an exact solar date', () => {
    expect(sortKeyOf(solar(2000, 1, 1))).toBe(2451545);
  });

  it('is the first day of a year or month given alone', () => {
    expect(sortKeyOf(solar(2000))).toBe(2451545);
    expect(sortKeyOf(solar(2000, 3))).toBe(jd('2000-03-01'));
  });

  it('converts a lunar date: Tết 2024 was 10 February', () => {
    expect(sortKeyOf(lunar(2024, 1, 1))).toBe(jd('2024-02-10'));
    expect(sortKeyOf(lunar(2024))).toBe(jd('2024-02-10'));
  });

  it('tells a leap month from the regular one', () => {
    expect(sortKeyOf(lunar(2023, 2, 1, { isLeapMonth: true }))).toBeGreaterThan(
      sortKeyOf(lunar(2023, 2, 30)),
    );
  });
});

describe('isExactlyBefore', () => {
  it('is true only when both are exact days and in that order', () => {
    expect(isExactlyBefore(solar(1990, 5, 1), solar(1990, 5, 2))).toBe(true);
    expect(isExactlyBefore(solar(1990, 5, 2), solar(1990, 5, 1))).toBe(false);
    expect(isExactlyBefore(solar(1990, 5, 1), solar(1990, 5, 1))).toBe(false);
  });

  it('is false for anything less than an exact day', () => {
    expect(isExactlyBefore(solar(1980, 5), solar(1990, 5, 2))).toBe(false);
    expect(
      isExactlyBefore(
        solar(1980, 5, 1, { qualifier: 'about' }),
        solar(1990, 5, 2),
      ),
    ).toBe(false);
  });

  it('compares across calendars', () => {
    // 1/1 lunar 2024 is 10 February 2024.
    expect(isExactlyBefore(lunar(2024, 1, 1), solar(2024, 2, 11))).toBe(true);
    expect(isExactlyBefore(lunar(2024, 1, 1), solar(2024, 2, 10))).toBe(false);
  });
});

describe('deathLunarDay', () => {
  it('is the recorded lunar day', () => {
    expect(deathLunarDay(lunar(2000, 3, 10))).toEqual({
      year: 2000,
      month: 3,
      day: 10,
    });
  });

  it('converts a solar day', () => {
    expect(deathLunarDay(solar(2026, 12, 23))).toEqual({
      year: 2026,
      month: 11,
      day: 15,
    });
  });

  it('keeps a leap month as its regular month', () => {
    expect(deathLunarDay(lunar(2020, 4, 15, { isLeapMonth: true }))).toEqual({
      year: 2020,
      month: 4,
      day: 15,
    });
  });

  it.each([
    ['a month alone', lunar(2000, 3)],
    ['a year alone', solar(2000)],
    ['an approximate day', lunar(2000, 3, 10, { qualifier: 'about' })],
  ])('has none for %s', (_, date) => {
    expect(deathLunarDay(date)).toBeUndefined();
  });
});

describe('anniversariesBetween', () => {
  it('falls on the same lunar day each year', () => {
    expect(
      anniversariesBetween(
        { year: 2000, month: 3, day: 10 },
        jd('2026-01-01'),
        jd('2026-12-31'),
      ),
    ).toEqual([
      {
        date: { year: 2026, month: 4, day: 26 },
        lunar: { year: 2026, month: 3, day: 10 },
        yearsSince: 26,
      },
    ]);
  });

  it('keeps a 30th on the 29th where the month has none', () => {
    const death = { year: 2020, month: 2, day: 30 };
    const found = anniversariesBetween(
      death,
      jd('2022-01-01'),
      jd('2023-12-31'),
    );
    expect(found.map((a) => [isoOf(a.date), a.lunar.day])).toEqual([
      ['2022-03-31', 29],
      ['2023-03-21', 30],
    ]);
  });

  it('keeps a leap-month death in the regular month', () => {
    const death = deathLunarDay(lunar(2020, 4, 15, { isLeapMonth: true }))!;
    expect(
      anniversariesBetween(death, jd('2021-01-01'), jd('2021-12-31')).map((a) =>
        isoOf(a.date),
      ),
    ).toEqual(['2021-05-26']);
  });

  it('finds the previous lunar year in the first weeks of a solar one', () => {
    // 20/12 lunar 2025 is 7 February 2026.
    expect(
      anniversariesBetween(
        { year: 2010, month: 12, day: 20 },
        jd('2026-01-01'),
        jd('2026-03-01'),
      ),
    ).toEqual([
      {
        date: { year: 2026, month: 2, day: 7 },
        lunar: { year: 2025, month: 12, day: 20 },
        yearsSince: 15,
      },
    ]);
  });

  it('has none in the year of the death, nor outside the window', () => {
    const death = { year: 2026, month: 3, day: 10 };
    expect(
      anniversariesBetween(death, jd('2026-01-01'), jd('2026-12-31')),
    ).toEqual([]);
    expect(
      anniversariesBetween(
        { year: 2000, month: 3, day: 10 },
        jd('2026-04-27'),
        jd('2026-12-31'),
      ),
    ).toEqual([]);
  });

  it('includes both ends of the window', () => {
    const death = { year: 2000, month: 3, day: 10 };
    expect(
      anniversariesBetween(death, jd('2026-04-26'), jd('2026-04-26')),
    ).toHaveLength(1);
  });
});

describe('canChiOfYear', () => {
  it('names the year', () => {
    expect(canChiOfYear(2024)).toBe('Giáp Thìn');
  });
});
