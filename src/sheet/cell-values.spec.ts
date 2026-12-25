import { isSameCell } from './cell-values.js';
import { type ColumnKey, SHEET_COLUMNS } from './sheet-columns.js';

const NOW = new Date('2026-12-25T00:00:00Z');
const isSame = (key: ColumnKey, a: string, b: string) => {
  const same = isSameCell(key, a, b, NOW);
  expect(isSameCell(key, b, a, NOW)).toBe(same);
  return same;
};

describe('isSameCell', () => {
  it.each<[ColumnKey, string, string]>([
    ['name', 'Văn  An ', 'Văn An'],
    ['name', 'Văn An'.normalize('NFD'), 'Văn An'],
    ['gender', 'nam', 'Nam'],
    ['gender', '', 'Không rõ'],
    ['relation', 'NUÔI', 'Nuôi'],
    ['relation', '', 'Đẻ'],
    ['dead', 'có', 'x'],
    ['dead', 'Còn sống', ''],
    ['generation', '03', '3'],
    ['birthOrder', '02', '2'],
    ['spouseOrder', '01', '1'],
    ['code', 'p12', 'P12'],
    ['father', 'p12', 'P12'],
    ['mother', 'p12', 'P12'],
    ['spouseOf', 'p12', 'P12'],
    ['birth', '15/03/1990', '15/3/1990'],
    ['death', '10/02 Nhuận/1890 âm lịch', '10/2 nhuận/1890 âm'],
    ['burial', 'Khoảng 1890', 'khoảng 1890'],
  ])('of %s: "%s" is "%s"', (key, a, b) => {
    expect(isSame(key, a, b)).toBe(true);
  });

  it.each<[ColumnKey, string, string]>([
    ['name', 'văn an', 'Văn An'],
    ['notes', 'x', 'X'],
    ['hometown', '', 'Huế'],
    ['gender', '', 'Nam'],
    ['relation', '', 'Nuôi'],
    ['dead', '', 'x'],
    ['dead', 'không', 'x'],
    ['generation', '', '3'],
    ['generation', '3', '4'],
    ['father', 'P1', 'P12'],
    ['father', '', 'P12'],
    ['birth', '', '1990'],
    ['birth', '3/1990', '15/3/1990'],
    ['birth', '15/3/1990 âm', '15/3/1990'],
    // What cannot be read says nothing, so not what a blank or another says.
    ['gender', 'trai', 'Không rõ'],
    ['generation', 'ba', ''],
    ['generation', '900', '999'],
    ['father', 'ông Cả', ''],
    ['birth', '31/2/1990', '32/2/1990'],
  ])('of %s: "%s" is not "%s"', (key, a, b) => {
    expect(isSame(key, a, b)).toBe(false);
  });

  it('takes any cell for the same as itself, read or not', () => {
    for (const { key } of SHEET_COLUMNS) {
      expect(isSame(key, '??', ' ??')).toBe(true);
      expect(isSame(key, '', ' ')).toBe(true);
    }
  });
});
