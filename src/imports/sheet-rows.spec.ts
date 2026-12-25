import { headerOf, type ColumnKey } from './sheet-columns.js';
import { describeEvents, readSheetRows } from './sheet-rows.js';
import type { Cell } from './workbook.js';

const NOW = new Date('2026-12-25T00:00:00Z');

/** One row under a header of its columns. */
const read = (row: Partial<Record<ColumnKey, Cell>>) => {
  const full = { code: 'A1', surname: 'Nguyễn', name: 'Văn An', ...row };
  const keys = Object.keys(full) as ColumnKey[];
  return readSheetRows([keys.map(headerOf), Object.values(full)], NOW);
};

const notes = (list: { column: string | null; message: string }[]) =>
  list.map(({ column, message }) => [column, message]);

describe('readSheetRows', () => {
  it('reads every column of a person', () => {
    const { people, errors, warnings } = read({
      code: 7,
      gender: 'NỮ',
      generation: 3,
      hometown: ' Hà Tĩnh ',
      taboo: 'Phúc An',
      han: '文安',
      father: 'A2',
      relation: 'Nuôi',
      birthOrder: '2',
      birth: new Date(Date.UTC(1890, 2, 15)),
      birthPlace: 'Huế',
      death: '1960',
    });
    expect({ errors, warnings }).toEqual({ errors: [], warnings: [] });
    expect(people).toMatchObject([
      {
        row: 2,
        code: '7',
        surname: 'Nguyễn',
        gender: 'female',
        generation: 3,
        hometown: 'Hà Tĩnh',
        isLiving: false,
        father: 'A2',
        mother: null,
        relation: 'adopted',
        birthOrder: 2,
        birth: { place: 'Huế' },
        names: [
          { kind: 'birth', value: 'Văn An', hanValue: '文安', isPrimary: true },
          { kind: 'taboo', value: 'Phúc An', isPrimary: false },
        ],
      },
    ]);
    expect(describeEvents(people[0]!)).toEqual({
      birth: 'ngày 15 tháng 3 năm 1890 dương lịch',
      death: 'năm 1960 dương lịch',
      burial: null,
    });
  });

  it('takes headers in any order and case, composed or not, and skips blank rows', () => {
    const { people, errors } = readSheetRows(
      [
        ['TÊN '.normalize('NFD'), 'mã', null, 'Họ', 'Khác'],
        [null, ' ', null, null, null],
        ['An', 'A1', null, 'Lê', 'bỏ qua'],
      ],
      NOW,
    );
    expect(errors).toEqual([]);
    expect(people).toMatchObject([{ row: 3, code: 'A1', surname: 'Lê' }]);
  });

  it('refuses a header it does not know, twice or missing, before any row', () => {
    const { people, errors } = readSheetRows(
      [['Mã', 'Mã', 'Tuổi', 'Tên'], ['A1']],
      NOW,
    );
    expect(people).toEqual([]);
    expect(errors.map((error) => error.message)).toEqual([
      'Cột "Mã" có hai lần',
      'Không có cột nào tên là "Tuổi"',
      'Thiếu cột "Họ"',
    ]);
  });

  it('refuses more people than one import takes', () => {
    const row = ['A1', 'Lê', 'An'];
    const rows = [['Mã', 'Họ', 'Tên'], ...Array<Cell[]>(5001).fill(row)];
    expect(readSheetRows(rows, NOW).errors).toMatchObject([
      { message: expect.stringContaining('5001 người mới') },
    ]);
    // People already in the tree add nothing: an export of them all is read.
    const known = Array.from({ length: 5001 }, (_, i) => [`P${i}`, 'Lê', 'An']);
    expect(
      readSheetRows([['Mã', 'Họ', 'Tên'], ...known, row], NOW),
    ).toMatchObject({ errors: [], people: [{ code: 'A1' }] });
  });

  it('lists every problem of a row, by its column', () => {
    expect(
      notes(
        read({
          name: null,
          gender: 'Trai',
          generation: 0,
          hometown: true,
          contact: 'x'.repeat(501),
          relation: 'đẻ',
          spouseOrder: 1,
          birth: '32/1/1900',
        }).errors,
      ),
    ).toEqual(
      expect.arrayContaining([
        ['Tên', 'Bắt buộc phải ghi'],
        ['Giới tính', 'Chỉ nhận: nam, nữ, không rõ'],
        ['Đời', 'Phải là một số từ 1 đến 200'],
        ['Quê quán', expect.stringContaining('không phải chữ')],
        ['Liên hệ', 'Dài quá 500 ký tự'],
        ['Loại con', 'Chỉ ghi khi có Cha hoặc Mẹ'],
        ['Vợ thứ', 'Chỉ ghi khi có "Vợ/chồng của"'],
        ['Sinh', 'Không có ngày này trong dương lịch'],
      ]),
    );
  });

  it('does not call a cell it could not read blank', () => {
    const { people, errors } = read({
      father: true,
      birthOrder: 1,
      spouseOf: true,
      spouseOrder: 1,
    });
    expect(errors.map(({ column }) => column)).toEqual(['Cha', 'Vợ/chồng của']);
    expect(people[0]!.misread).toEqual(new Set(['father', 'spouseOf']));
  });

  it.each<[Partial<Record<ColumnKey, Cell>>, boolean]>([
    [{}, true],
    [{ dead: 'không' }, true],
    [{ dead: 'X' }, false],
    [{ death: '1960' }, false],
    [{ burialPlace: 'Đồng Lăng' }, false],
  ])('tells whether %o lives', (row, isLiving) => {
    expect(read(row).people).toMatchObject([{ isLiving }]);
  });

  it('refuses someone living who has died', () => {
    expect(notes(read({ dead: 'không', death: '1960' }).errors)).toEqual([
      ['Đã mất', expect.stringContaining('còn sống')],
    ]);
  });

  it('keeps a place without a date in the notes, and says so', () => {
    const { people, warnings } = read({
      notes: 'Theo gia phả cũ',
      burialPlace: 'Đồng Lăng',
    });
    expect(people).toMatchObject([
      { notes: 'Theo gia phả cũ\nNơi an táng: Đồng Lăng', burial: null },
    ]);
    expect(notes(warnings)).toEqual([
      ['Nơi an táng', expect.stringContaining('Ghi chú')],
    ]);
  });
});
