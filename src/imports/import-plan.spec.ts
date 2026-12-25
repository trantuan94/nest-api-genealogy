import {
  type ChildLink,
  type CurrentTree,
  type ImportPlan,
  planImport,
  type TreeMember,
} from './import-plan.js';
import type { ExportRow } from '../sheet/person-rows.js';
import { type ColumnKey, headerOf } from '../sheet/sheet-columns.js';
import { readSheetRows } from '../sheet/sheet-rows.js';

const NOW = new Date('2026-12-25T00:00:00Z');
const EMPTY: CurrentTree = { people: [], unions: [], children: [] };

type Row = Partial<Record<ColumnKey, string | number>>;

/** Reads and plans rows written as an editor would write them. */
const plan = (
  rows: Row[],
  tree: CurrentTree = EMPTY,
  exported?: Map<number, Row>,
  misread: ColumnKey[] = [],
) => {
  const keys = [
    ...new Set<ColumnKey>([
      'code',
      'surname',
      'name',
      ...rows.flatMap((row) => Object.keys(row) as ColumnKey[]),
    ]),
  ];
  const reading = readSheetRows(
    [
      keys.map(headerOf),
      ...rows.map((row) => {
        const full: Row = {
          surname: 'Nguyễn',
          name: `Văn ${row.code}`,
          ...row,
        };
        return keys.map((key) => full[key] ?? null);
      }),
    ],
    NOW,
  );
  expect(reading.errors.map(({ column }) => column)).toEqual(
    misread.map(headerOf),
  );
  let next = 0;
  return planImport({
    rows: reading.people,
    recorded: reading.recorded,
    exported: exported as Map<number, Partial<ExportRow>>,
    tree,
    newId: () => `new-${next++}`,
    now: NOW,
  });
};

/** The same, of a file whose cells of `misread` cannot be read, row by row. */
const planMisread = (rows: Row[], ...misread: ColumnKey[]) =>
  plan(rows, EMPTY, undefined, misread);

const member = (fields: Partial<TreeMember> & { number: number }) => ({
  id: `p${fields.number}`,
  fullName: `Nguyễn Văn ${fields.number}`,
  gender: 'male' as const,
  lineage: 'member' as const,
  generation: null,
  isDeleted: false,
  birthYear: null,
  ...fields,
});

const places = (result: ImportPlan) =>
  Object.fromEntries(
    result.people.map(({ sheet, lineage, generation }) => [
      sheet.code,
      [lineage, generation],
    ]),
  );

/** The plan's unions and children by code, whatever ids they were given. */
const families = (result: ImportPlan) => {
  const codes = new Map(result.people.map(({ id, sheet }) => [id, sheet.code]));
  const nameOf = (id: string | null) => id && (codes.get(id) ?? id);
  return result.unions.map((union) => ({
    partners: [nameOf(union.partnerAId), nameOf(union.partnerBId)],
    order: union.order,
    children: result.children
      .filter((child) => child.unionId === union.id)
      .map((child) => nameOf(child.childId)),
  }));
};

const messages = (notes: ImportPlan['errors']) =>
  notes.map((note) => [note.row, note.column, note.message]);

describe('planImport', () => {
  it('makes one union a couple, named by the spouse, the parents or both', () => {
    const result = plan([
      { code: 'A1', gender: 'Nam', generation: 1 },
      { code: 'A2', gender: 'Nữ', spouseOf: 'a1' },
      { code: 'A3', father: 'A1', mother: 'A2', birthOrder: 1 },
      { code: 'A4', father: 'A1', mother: 'A5', birthOrder: 1 },
      { code: 'A5', gender: 'Nữ' },
    ]);
    expect(result.errors).toEqual([]);
    expect(families(result)).toEqual([
      { partners: ['A1', 'A2'], order: 1, children: ['A3'] },
      { partners: ['A1', 'A5'], order: 2, children: ['A4'] },
    ]);
    expect(places(result)).toEqual({
      A1: ['member', 1],
      A2: ['spouse', 1],
      A3: ['member', 2],
      A4: ['member', 2],
      A5: ['spouse', 1],
    });
  });

  it('ranks wives as written, and the rest by the ranks left', () => {
    const result = plan([
      { code: 'A1', generation: 1 },
      { code: 'A2', spouseOf: 'A1' },
      { code: 'A3', spouseOf: 'A1', spouseOrder: 1 },
      { code: 'A4', spouseOf: 'A1' },
    ]);
    expect(
      families(result).map(({ partners, order }) => [partners[1], order]),
    ).toEqual([
      ['A2', 2],
      ['A3', 1],
      ['A4', 3],
    ]);
  });

  it('leaves the mother unknown, and says so when the father has a wife', () => {
    const result = plan([
      { code: 'A1', gender: 'Nam', generation: 1 },
      { code: 'A2', father: 'A1', birthOrder: 1 },
      { code: 'A3', father: 'A1', birthOrder: 2 },
      { code: 'A4', spouseOf: 'A1' },
    ]);
    expect(families(result)).toContainEqual({
      partners: ['A1', null],
      order: 1,
      children: ['A2', 'A3'],
    });
    expect(result.warnings.map(({ row, column }) => [row, column])).toEqual([
      [3, 'Mẹ'],
      [4, 'Mẹ'],
    ]);
  });

  it("puts a daughter's husband and children outside the clan", () => {
    const result = plan([
      { code: 'A1', gender: 'Nam', generation: 3 },
      { code: 'A2', gender: 'Nữ', father: 'A1' },
      { code: 'A3', gender: 'Nam', spouseOf: 'A2' },
      { code: 'A4', father: 'A3', mother: 'A2' },
      // Named only by the child, beside a mother who has a place.
      { code: 'A5', gender: 'Nữ', father: 'A1' },
      { code: 'A6', gender: 'Nam' },
      { code: 'A7', father: 'A6', mother: 'A5' },
    ]);
    expect(places(result)).toMatchObject({
      A3: ['spouse', 4],
      A4: ['out', 5],
      A6: ['spouse', 4],
      A7: ['out', 5],
    });
  });

  it("puts a wife's own parents outside the clan", () => {
    const result = plan([
      { code: 'A1', gender: 'Nam', generation: 1 },
      { code: 'A2', spouseOf: 'A1', father: 'A3' },
      { code: 'A3', gender: 'Nam' },
    ]);
    expect(places(result)).toMatchObject({
      A2: ['spouse', 1],
      A3: ['out', null],
    });
  });

  it('keeps an adopted child in the line, and a stepchild out of it', () => {
    const result = plan([
      { code: 'A1', gender: 'Nam', generation: 1 },
      { code: 'A2', father: 'A1', relation: 'Nuôi', birthOrder: 1 },
      { code: 'A3', father: 'A1', relation: 'riêng', birthOrder: 2 },
    ]);
    expect(places(result)).toMatchObject({
      A2: ['member', 2],
      A3: ['out', null],
    });
    expect(result.children.map((child) => child.relation)).toEqual([
      'adopted',
      'step',
    ]);
  });

  it('links to people of the tree by their code, using the unions they have', () => {
    const tree: CurrentTree = {
      people: [
        member({ number: 1, generation: 4 }),
        member({ number: 2, gender: 'female', lineage: 'spouse' }),
      ],
      unions: [{ id: 'u1', partnerAId: 'p1', partnerBId: 'p2', order: 1 }],
      children: [],
    };
    const result = plan(
      [
        { code: 'A1', father: 'P1', mother: 'p2' },
        { code: 'A2', spouseOf: 'P1' },
        { code: 'P2', name: 'Bỏ qua', notes: '' },
        { code: 'p1', name: 'Văn  1', notes: '' },
      ],
      tree,
      new Map([
        [1, { surname: 'Nguyễn', name: 'Văn 1', birth: '1900' }],
        [2, { surname: 'Nguyễn', name: 'Văn 2', notes: 'Cũ' }],
      ]),
    );
    expect(result.errors).toEqual([]);
    expect(result.children).toMatchObject([{ unionId: 'u1' }]);
    expect(families(result)).toEqual([
      { partners: ['p1', 'A2'], order: 2, children: [] },
    ]);
    expect(places(result)).toEqual({ A1: ['member', 5], A2: ['spouse', 4] });
    expect(result.linkedTo).toEqual(['p1', 'p2']);
    expect(result.warnings).toMatchObject([
      { row: 4, message: expect.stringContaining('(Tên, Ghi chú)') },
    ]);
  });

  it('takes a row of the tree for unedited when only its writing differs', () => {
    const tree = { ...EMPTY, people: [member({ number: 1 })] };
    const known = new Map([
      [
        1,
        { surname: 'Nguyễn', name: 'Văn 1', gender: 'Nam', birth: '5/3/1890' },
      ],
    ]);
    const row = {
      code: 'P1',
      name: 'Văn 1',
      gender: 'nam',
      birth: '05/03/1890',
    };
    const warningsOf = (edits: Row) =>
      plan([{ ...row, ...edits }], tree, known).warnings;
    expect(warningsOf({ relation: 'Đẻ' })).toEqual([]);
    expect(
      warningsOf({ name: 'văn 1', gender: '', birth: '5/3/1890 âm' }),
    ).toMatchObject([
      { message: expect.stringContaining('(Tên, Giới tính, Sinh)') },
    ]);
  });

  it('refuses codes that lead nowhere, all of them at once', () => {
    const tree = {
      ...EMPTY,
      people: [
        member({ number: 1, isDeleted: true }),
        member({ number: 2, gender: 'female' }),
      ],
    };
    const result = plan(
      [
        { code: 'A1', father: 'X9', mother: 'P7' },
        { code: 'a1' },
        { code: 'A2', father: 'P1' },
        { code: 'A3', father: 'P2' },
        { code: 'A4', father: 'A4' },
        { code: 'A5', father: 'A1', mother: 'A1' },
        { code: 'P05' },
      ],
      tree,
    );
    expect(messages(result.errors)).toEqual([
      [2, 'Cha', expect.stringContaining('X9')],
      [2, 'Mẹ', expect.stringContaining('P7')],
      [3, 'Mã', expect.stringContaining('dòng 2')],
      [4, 'Cha', expect.stringContaining('đã bị xoá')],
      [5, 'Cha', expect.stringContaining('là nữ')],
      [6, 'Cha', expect.stringContaining('chính người này')],
      [7, 'Mẹ', expect.stringContaining('cùng một người')],
      [8, 'Mã', expect.stringContaining('chưa đúng cách ghi')],
    ]);
  });

  it('skips the row of someone deleted since the export was made', () => {
    const result = plan([{ code: 'P1' }, { code: 'A1', generation: 1 }], {
      ...EMPTY,
      people: [member({ number: 1, isDeleted: true })],
    });
    expect(result.errors).toEqual([]);
    expect(messages(result.warnings)).toEqual([
      [2, 'Mã', expect.stringContaining('đã bị xoá')],
    ]);
    expect(result.people).toHaveLength(1);
  });

  it('tells every error at once, and none that only comes of another', () => {
    const result = plan([
      { code: 'A1', father: 'ZZ', generation: 4 },
      { code: 'A2', birth: '1/1/1900', death: '1/1/1890', generation: 1 },
      { code: 'A3', gender: 'Nam', generation: 1 },
      { code: 'A4', father: 'A3', generation: 5, birthOrder: 1 },
      // Its mother is missing, not unknown; its generation, not absent.
      { code: 'A5', father: 'A3', mother: 'ZZ' },
      { code: 'A6', gender: 'Nam', mother: 'ZZ' },
      { code: 'A7', father: 'A6', generation: 3 },
      { code: 'A8', gender: 'Nữ', spouseOf: 'A3' },
    ]);
    expect(messages(result.errors)).toEqual([
      [2, 'Cha', expect.stringContaining('ZZ')],
      [3, 'Mất', 'Mất trước khi sinh'],
      [5, 'Đời', expect.stringContaining('đời 2')],
      [6, 'Mẹ', expect.stringContaining('ZZ')],
      [7, 'Mẹ', expect.stringContaining('ZZ')],
    ]);
    expect(result.warnings).toEqual([]);
    expect(result.people).toHaveLength(8);
  });

  it('names those in a loop, not who descends from them, and each loop once', () => {
    const { errors, people } = plan([
      { code: 'A1', father: 'A2' },
      { code: 'A2', father: 'A3' },
      { code: 'A3', father: 'A2', mother: 'A4' },
      { code: 'A4', gender: 'Nữ' },
      { code: 'B1', father: 'B2' },
      { code: 'B2', father: 'B1', birth: '1900', death: '1890' },
    ]);
    expect(messages(errors)).toEqual([
      [3, null, expect.stringContaining('qua dòng 4:')],
      [6, null, expect.stringContaining('qua dòng 7:')],
    ]);
    expect(people).toHaveLength(6);
  });

  it('names everyone of two loops that share people', () => {
    const { errors } = plan([
      { code: 'A', father: 'B', mother: 'C' },
      { code: 'B', father: 'A' },
      { code: 'C', father: 'B' },
      { code: 'D', father: 'A', generation: 9 },
    ]);
    expect(messages(errors)).toEqual([
      [2, null, expect.stringContaining('qua dòng 3, 4:')],
    ]);
  });

  it('tells a wrong generation whatever cell elsewhere is misread', () => {
    const { errors, warnings } = planMisread(
      [
        { code: 'A1', gender: 'Nam' },
        { code: 'A2', father: 'A1', generation: 5 },
        { code: 'B1', generation: 3, birth: 'zz' },
        // Nor does a link that is wrong hide it, where it leads elsewhere.
        { code: 'C1', father: 'ZZ' },
      ],
      'birth',
    );
    expect(messages(errors)).toEqual([
      [3, 'Đời', expect.stringContaining('chưa có đời')],
      [5, 'Cha', expect.stringContaining('ZZ')],
    ]);
    expect(warnings).toEqual([]);
  });

  it('tells no generation that hangs on a wrong cell', () => {
    const { errors } = planMisread(
      [
        { code: 'A1', gender: 'Nam', generation: 1 },
        // `riênggg` may be a stepchild, whose generation is their own.
        { code: 'A2', father: 'A1', relation: 'riênggg', generation: 7 },
        { code: 'B1', gender: 'Nam', generation: 'zz' },
        { code: 'B2', gender: 'Nam', father: 'B1' },
        { code: 'B3', father: 'B2', generation: 4 },
        // The father it cannot name would have placed the mother.
        { code: 'C1', gender: 'Nữ' },
        { code: 'C2', father: 'ZZ', mother: 'C1' },
        { code: 'C3', mother: 'C1', generation: 4 },
      ],
      'relation',
      'generation',
    );
    expect(messages(errors)).toEqual([
      [8, 'Cha', expect.stringContaining('ZZ')],
    ]);
  });

  it('tells a generation one parent gives, though the other is not placed', () => {
    const { errors } = plan([
      { code: 'A1', gender: 'Nam', generation: 1 },
      { code: 'A2', gender: 'Nữ', spouseOf: 'A1', father: 'ZZ' },
      { code: 'A3', father: 'A1', mother: 'A2', generation: 4 },
    ]);
    expect(messages(errors)).toEqual([
      [3, 'Cha', expect.stringContaining('ZZ')],
      [4, 'Đời', expect.stringContaining('đời 2')],
    ]);
  });

  it('checks the rows whose code is repeated or blank like any other', () => {
    const { errors } = planMisread(
      [
        { code: 'A1', gender: 'Nam', generation: 1 },
        {
          code: 'A1',
          gender: 'Nữ',
          birth: '1/1/1900',
          death: '1/1/1890',
        },
        { code: '', father: 'ZZ' },
        // Either A1: whether she is the mother cannot be told.
        { code: 'A2', mother: 'A1', generation: 6 },
      ],
      'code',
    );
    expect(messages(errors)).toEqual([
      [3, 'Mã', expect.stringContaining('dòng 2')],
      [3, 'Mất', 'Mất trước khi sinh'],
      [4, 'Cha', expect.stringContaining('ZZ')],
    ]);
  });

  it('does not call a misread cell blank, and warns of the rest', () => {
    const { warnings } = planMisread(
      [
        { code: 'A1', gender: 'Nm', generation: 1, birth: 'zz' },
        { code: 'A2', gender: 'Nam', father: 'A1' },
        { code: 'A3', father: 'A2' },
        { code: 'A4', generation: 1, birth: '1900', dead: 'zz' },
        { code: 'A5', generation: 1, birth: '1901' },
        { code: 'A6' },
      ],
      'birth',
      'gender',
      'dead',
    );
    expect(messages(warnings)).toEqual([
      [6, 'Đã mất', expect.stringContaining('1901')],
      [7, null, expect.stringContaining('chưa xếp đời')],
    ]);
  });

  it('tells nothing of a loop but the loop', () => {
    const { errors, warnings } = plan([
      { code: 'A1', gender: 'Nam' },
      { code: 'A2', gender: 'Nam', father: 'A1', mother: 'A3' },
      { code: 'A3', gender: 'Nữ', father: 'A2' },
      { code: 'A4', mother: 'A3', generation: 5 },
    ]);
    expect(messages(errors)).toEqual([
      [3, null, expect.stringContaining('qua dòng 4:')],
    ]);
    expect(messages(warnings)).toEqual([
      [2, 'Đã mất', expect.stringContaining('Đã có cháu')],
    ]);
  });

  it('follows a line of thousands, and a loop of as many', () => {
    const line = (last: Row) => [
      ...Array.from({ length: 4999 }, (_, index) => ({
        code: `A${index}`,
        father: `A${index + 1}`,
      })),
      { code: 'A4999', ...last },
    ];
    expect(plan(line({})).errors).toEqual([]);
    expect(plan(line({ father: 'A0' })).errors).toHaveLength(1);
  });

  it('refuses a loop of ancestors, and a couple written twice', () => {
    expect(
      messages(
        plan([
          { code: 'A1', father: 'A3' },
          { code: 'A2', father: 'A1' },
          { code: 'A3', father: 'A2' },
        ]).errors,
      ),
    ).toEqual([[2, null, expect.stringContaining('tổ tiên của chính mình')]]);
    expect(
      messages(
        plan([
          { code: 'A1', spouseOf: 'A2' },
          { code: 'A2', spouseOf: 'A1' },
        ]).errors,
      ),
    ).toEqual([[3, 'Vợ/chồng của', expect.stringContaining('Dòng 2')]]);
  });

  it('refuses a generation the parents contradict, and a death before birth', () => {
    const result = plan([
      { code: 'A1', gender: 'Nam', generation: 1 },
      { code: 'A2', father: 'A1', generation: 2, birthOrder: 1 },
      { code: 'A3', father: 'A1', generation: 3, birthOrder: 2 },
      { code: 'A4', generation: 1, birth: '2/1/1900', death: '1/1/1900' },
    ]);
    expect(messages(result.errors)).toEqual([
      [4, 'Đời', expect.stringContaining('đời 2')],
      [5, 'Mất', 'Mất trước khi sinh'],
    ]);
  });

  it('warns of what is likely a slip, and records it as written', () => {
    const result = plan([
      { code: 'A1', generation: 1 },
      { code: 'A2', gender: 'Nam', father: 'A1', birthOrder: 1 },
      { code: 'A3', father: 'A1', birthOrder: 1 },
      { code: 'A4', father: 'A1' },
      { code: 'A5', father: 'A2', birth: '1920' },
      { code: 'A6' },
    ]);
    expect(result.errors).toEqual([]);
    expect(messages(result.warnings)).toEqual([
      [2, 'Giới tính', expect.stringContaining('nam, vì là cha')],
      [2, 'Đã mất', expect.stringContaining('Đã có cháu')],
      [3, 'Con thứ', expect.stringContaining('hai người con thứ 1')],
      [4, 'Con thứ', expect.stringContaining('hai người con thứ 1')],
      [5, 'Con thứ', expect.stringContaining('3 con, 1 người')],
      [6, 'Đã mất', expect.stringContaining('1920')],
      [7, null, expect.stringContaining('chưa xếp đời')],
    ]);
    expect(result.people[0]!.gender).toBe('male');
    expect(result.people.every(({ sheet }) => sheet.isLiving)).toBe(true);
    expect(places(result)['A6']).toEqual(['member', null]);
  });

  it('finds the same name, father and birth year, in the tree and the file', () => {
    const tree: CurrentTree = {
      people: [
        member({ number: 1, fullName: 'Nguyễn Văn A1' }),
        member({ number: 2, fullName: 'Nguyễn Văn An', birthYear: 1950 }),
        member({ number: 3, fullName: 'Trần Thị B' }),
      ],
      unions: [{ id: 'u1', partnerAId: 'p1', partnerBId: null, order: 1 }],
      children: [
        { unionId: 'u1', childId: 'p2', relation: 'birth', birthOrder: 1 },
      ],
    };
    const son = { father: 'A1', name: 'Văn An' };
    const result = plan(
      [
        { code: 'A1', gender: 'Nam', generation: 1 },
        { code: 'A2', ...son, birth: '1950', birthOrder: 1 },
        { code: 'A3', ...son, birth: '1951', birthOrder: 2 },
        { code: 'A4', ...son, birth: '5/1951', birthOrder: 3 },
        // A name alone says nothing: too many share one.
        { code: 'A5', surname: 'Trần', name: 'Thị B', spouseOf: 'A2' },
      ],
      tree,
    );
    expect(result.duplicates).toEqual([
      {
        row: 3,
        code: 'A2',
        fullName: 'Nguyễn Văn An',
        sameAs: 'P2',
        sameAsRow: null,
      },
      {
        row: 5,
        code: 'A4',
        fullName: 'Nguyễn Văn An',
        sameAs: 'A3',
        sameAsRow: 4,
      },
    ]);
  });

  it('finds the child of a father whose gender was never recorded', () => {
    const son = { number: 2, fullName: 'Nguyễn Văn An' };
    const duplicatesWith = (partnerBId: string | null) =>
      plan([{ code: 'A1', name: 'Văn An', father: 'P1' }], {
        people: [
          member({ number: 1, gender: 'unknown' }),
          member(son),
          member({ number: 3, gender: 'female', fullName: 'Trần Thị B' }),
        ],
        unions: [{ id: 'u1', partnerAId: 'p1', partnerBId, order: 1 }],
        children: [
          { unionId: 'u1', childId: 'p2', relation: 'birth', birthOrder: 1 },
        ],
      }).duplicates;
    expect(duplicatesWith(null)).toMatchObject([{ sameAs: 'P2' }]);
    expect(duplicatesWith('p3')).toMatchObject([{ sameAs: 'P2' }]);
  });

  it('finds the child of either parent when neither has a gender', () => {
    const result = plan(
      [
        { code: 'A1', name: 'Văn An', father: 'P1', birthOrder: 1 },
        { code: 'A2', name: 'Văn An', father: 'P3', birthOrder: 1 },
      ],
      {
        people: [
          member({ number: 1, gender: 'unknown' }),
          member({ number: 2, fullName: 'Nguyễn Văn An' }),
          member({ number: 3, gender: 'unknown' }),
        ],
        unions: [{ id: 'u1', partnerAId: 'p1', partnerBId: 'p3', order: 1 }],
        children: [
          { unionId: 'u1', childId: 'p2', relation: 'birth', birthOrder: 1 },
        ],
      },
    );
    expect(result.duplicates).toMatchObject([
      { row: 2, sameAs: 'P2' },
      { row: 3, sameAs: 'P2' },
    ]);
  });

  it.each<[ChildLink['relation'], ChildLink['relation'], string[]]>([
    ['birth', 'adopted', ['P1', 'P2']],
    ['adopted', 'birth', ['P1', 'P2']],
    ['birth', 'step', ['P1']],
    ['step', 'birth', ['P2']],
    ['step', 'step', ['P1', 'P2']],
  ])(
    'finds the child of any father in the line, or else of a step one, by %s of one and %s of another',
    (first, second, found) => {
      const links = (['u1', 'u2'] as const).map((unionId, index) => ({
        unionId,
        childId: 'p3',
        relation: [first, second][index]!,
        birthOrder: 1,
      }));
      for (const children of [links, links.toReversed()]) {
        const matched = ['P1', 'P2'].filter(
          (father) =>
            plan([{ code: 'A1', name: 'Văn An', father }], {
              people: [
                member({ number: 1 }),
                member({ number: 2 }),
                member({ number: 3, fullName: 'Nguyễn Văn An' }),
              ],
              unions: [
                { id: 'u1', partnerAId: 'p1', partnerBId: null, order: 1 },
                { id: 'u2', partnerAId: 'p2', partnerBId: null, order: 1 },
              ],
              children,
            }).duplicates.length > 0,
        );
        expect(matched).toEqual(found);
      }
    },
  );

  it('compares nobody by a name or a year that was misread', () => {
    const { duplicates } = planMisread(
      [
        { code: 'A1', name: 'Văn An', father: 'A3', birthOrder: 1 },
        { code: 'A2', name: 'Văn An', father: 'A3', birth: 'zz' },
        { code: 'A3', generation: 1 },
        { code: 'A4', name: '', generation: 1, birth: '1950' },
        { code: 'A5', name: '', generation: 1, birth: '1950' },
      ],
      'birth',
      'name',
      'name',
    );
    expect(duplicates).toEqual([]);
  });

  it('compares nobody with a deleted person: an import undone is sent again', () => {
    const row = { code: 'A1', name: 'Văn An', birth: '1950', generation: 1 };
    const known = member({
      number: 1,
      fullName: 'Nguyễn Văn An',
      birthYear: 1950,
    });
    const duplicates = (isDeleted: boolean) =>
      plan([row], { ...EMPTY, people: [{ ...known, isDeleted }] }).duplicates;
    expect(duplicates(false)).toHaveLength(1);
    expect(duplicates(true)).toEqual([]);
  });
});
