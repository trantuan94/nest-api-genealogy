import type { RecordedDate } from '../events/event-date.js';
import {
  describeDate,
  readDateCell,
  readDateText,
  writeDateText,
} from './date-text.js';

const NOW = new Date('2026-12-25T00:00:00Z');
const date = (fields: Partial<RecordedDate>): RecordedDate => ({
  calendar: 'solar',
  year: 1890,
  month: null,
  day: null,
  isLeapMonth: false,
  qualifier: 'exact',
  yearTo: null,
  ...fields,
});

describe('readDateText', () => {
  it.each<[string, Partial<RecordedDate>]>([
    ['1890', {}],
    ['3/1890', { month: 3 }],
    ['15/3/1890', { month: 3, day: 15 }],
    [' 15 / 03 / 1890 ', { month: 3, day: 15 }],
    ['15/3/1890 âm', { calendar: 'lunar', month: 3, day: 15 }],
    ['15/3/1890 Âm lịch', { calendar: 'lunar', month: 3, day: 15 }],
    ['15/3/1890 dương', { month: 3, day: 15 }],
    ['1890 âm', { calendar: 'lunar' }],
    [
      '10/2 nhuận/1890 âm',
      { calendar: 'lunar', month: 2, day: 10, isLeapMonth: true },
    ],
    ['2 nhuận/1890 âm', { calendar: 'lunar', month: 2, isLeapMonth: true }],
    ['khoảng 1890', { qualifier: 'about' }],
    ['Trước 1890', { qualifier: 'before' }],
    ['sau 3/1890', { qualifier: 'after', month: 3 }],
    ['1890-1895', { qualifier: 'between', yearTo: 1895 }],
    [
      '1890 - 1895 âm',
      { calendar: 'lunar', qualifier: 'between', yearTo: 1895 },
    ],
  ])('reads %s', (text, fields) => {
    expect(readDateText(text, NOW)).toEqual({ date: date(fields) });
  });

  it('reads letters typed as base and marks, as some keyboards send them', () => {
    expect(readDateText('1890 âm'.normalize('NFD'), NOW)).toEqual({
      date: date({ calendar: 'lunar' }),
    });
  });

  it.each([
    ['15/3/90', /Không hiểu/],
    ['Canh Dần', /Không hiểu/],
    ['khoảng 1890-1895', /Không hiểu/],
    ['1890-03-15', /Không hiểu/],
    ['3/15/1890', /Tháng phải từ 1 đến 12/],
    ['31/2/1890', /Không có ngày này trong dương lịch/],
    ['31/3/1890 âm', /Không có ngày này trong âm lịch/],
    ['15/3 nhuận/1890', /ghi thêm "âm"/],
    ['3 nhuận/1890 âm', /không nhuận tháng 3/],
    ['1895-1890', /lớn hơn/],
    ['2030', /từ 1 đến 2027/],
    ['900 âm', /từ 1000 đến 2199/],
  ])('refuses %s', (text, problem) => {
    expect(readDateText(text, NOW).problem).toMatch(problem);
  });
});

describe('readDateCell', () => {
  it('is a solar day', () => {
    expect(readDateCell(new Date(Date.UTC(1990, 1, 3)), NOW)).toEqual({
      date: date({ year: 1990, month: 2, day: 3 }),
    });
  });
});

describe('describeDate', () => {
  it.each([
    ['15/3/1890', 'ngày 15 tháng 3 năm 1890 dương lịch'],
    ['10/2 nhuận/1890 âm', 'ngày 10 tháng 2 nhuận năm 1890 âm lịch'],
    ['khoảng 1890', 'khoảng năm 1890 dương lịch'],
    ['1890-1895 âm', 'từ năm 1890 đến năm 1895 âm lịch'],
  ])('spells out %s', (text, words) => {
    expect(describeDate(readDateText(text, NOW).date!)).toBe(words);
  });

  it.each([
    '1890',
    '3/1890',
    '15/3/1890',
    '15/3/1890 âm',
    '10/2 nhuận/1890 âm',
    '2 nhuận/1890 âm',
    'khoảng 1890',
    'trước 3/1890',
    'sau 1890 âm',
    '1890-1895',
    '1890-1895 âm',
    '1/2/050',
  ])('writes %s as it reads it', (text) => {
    expect(writeDateText(readDateText(text, NOW).date!)).toBe(text);
  });

  it('tells how to write a date by examples it can read itself', () => {
    const { problem } = readDateText('gì đó', NOW) as { problem: string };
    const examples = [...problem.matchAll(/"([^"]+)"/g)].map(
      ([, text]) => text!,
    );
    expect(examples).toHaveLength(5);
    for (const text of examples) {
      expect(readDateText(text, NOW)).toHaveProperty('date');
    }
  });
});
