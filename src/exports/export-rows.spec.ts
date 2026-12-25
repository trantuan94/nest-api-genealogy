import {
  type ExportEvent,
  exportMarriages,
  exportPeople,
  type ExportPerson,
  type ExportTree,
  type ExportUnion,
} from './export-rows.js';

const person = (
  number: number,
  fields: Partial<ExportPerson> = {},
): ExportPerson => ({
  id: `p${number}`,
  number,
  surname: 'Nguyễn',
  names: [
    { kind: 'birth', value: `Văn ${number}`, hanValue: null, isPrimary: true },
  ],
  gender: 'male',
  lineage: 'member',
  generation: null,
  isLiving: true,
  hometown: null,
  bio: null,
  notes: null,
  address: null,
  contact: null,
  ...fields,
});

const event = (
  kind: ExportEvent['kind'],
  fields: Partial<ExportEvent>,
): ExportEvent => ({
  personId: null,
  unionId: null,
  kind,
  calendar: 'solar',
  year: 1900,
  month: null,
  day: null,
  isLeapMonth: false,
  qualifier: 'exact',
  yearTo: null,
  place: null,
  notes: null,
  ...fields,
});

const union = (
  id: string,
  a: number,
  b: number | null,
  order = 1,
): ExportUnion => ({
  id,
  partnerAId: `p${a}`,
  partnerBId: b === null ? null : `p${b}`,
  order,
});

const tree = (fields: Partial<ExportTree>): ExportTree => ({
  people: [],
  unions: [],
  children: [],
  events: [],
  ...fields,
});

/** The rows by code, with the lines of "Khác" beside them. */
const exported = (from: Partial<ExportTree>) =>
  Object.fromEntries(
    exportPeople(tree(from)).map(({ row, other }) => [
      row.code,
      { ...row, other },
    ]),
  );

const child = (
  unionId: string,
  number: number,
  relation: 'birth' | 'adopted' | 'step' = 'birth',
) => ({ unionId, childId: `p${number}`, relation, birthOrder: 2 });

describe('exportPeople', () => {
  it('lists by generation, those with none last', () => {
    const people = [
      person(1),
      person(2, { generation: 2 }),
      person(3, { generation: 1 }),
      person(4, { generation: 2 }),
      person(5),
    ];
    expect(exportPeople(tree({ people })).map(({ row }) => row.code)).toEqual([
      'P3',
      'P2',
      'P4',
      'P1',
      'P5',
    ]);
  });

  it('gives each name its column, and the rest to be read', () => {
    const names: ExportPerson['names'] = [
      { kind: 'taboo', value: 'Phúc', hanValue: '福', isPrimary: false },
      { kind: 'common', value: 'Cả', hanValue: null, isPrimary: true },
      { kind: 'taboo', value: 'Lộc', hanValue: null, isPrimary: false },
      { kind: 'birth', value: 'An', hanValue: '安', isPrimary: false },
    ];
    expect(exported({ people: [person(1, { names })] })['P1']).toMatchObject({
      name: 'Cả',
      han: undefined,
      taboo: 'Phúc',
      other: [
        'Chữ Hán của tên húy: 福',
        'Cột Tên là tên thường gọi',
        'Có tên húy khác: Lộc',
        'Có tên khai sinh khác: An (安)',
      ],
    });
  });

  it('names the parents by gender, those by birth before any other', () => {
    const rows = exported({
      people: [
        person(1, { gender: 'female' }),
        person(2),
        person(3, { gender: 'unknown' }),
        person(4, { gender: 'female' }),
        person(5),
      ],
      unions: [union('u1', 1, 2), union('u2', 4, 3)],
      children: [child('u2', 5, 'adopted'), child('u1', 5)],
    });
    expect(rows['P5']).toMatchObject({
      father: 'P2',
      mother: 'P1',
      relation: 'Đẻ',
      birthOrder: '2',
      other: ['Con nuôi của Nguyễn Văn 3 (P3) và Nguyễn Văn 4 (P4)'],
    });
  });

  it('names nobody deleted', () => {
    // P9 is in no list of the living tree.
    const rows = exported({
      people: [person(1), person(2), person(3)],
      unions: [union('u1', 1, 9), union('u2', 9, null)],
      children: [child('u1', 2), child('u2', 3)],
    });
    expect(rows['P1']!.spouseOf).toBeUndefined();
    expect(rows['P2']).toMatchObject({ father: 'P1', mother: undefined });
    expect(rows['P3']).toMatchObject({ other: [] });
    expect(rows['P3']!.relation).toBeUndefined();
  });

  it('writes a couple once, on the row of whoever married in', () => {
    const rows = exported({
      people: [
        person(1),
        person(2, { gender: 'female', lineage: 'spouse' }),
        person(3, { gender: 'female', lineage: 'spouse' }),
        person(4),
      ],
      unions: [union('u1', 1, 2, 2), union('u2', 3, 1), union('u3', 4, 2, 1)],
    });
    expect(rows['P1']!.spouseOf).toBeUndefined();
    expect(rows['P2']).toMatchObject({
      spouseOf: 'P1',
      spouseOrder: '2',
      other: ['Cũng là vợ/chồng của Nguyễn Văn 4 (P4)'],
    });
    expect(rows['P3']).toMatchObject({
      spouseOf: 'P1',
      spouseOrder: undefined,
    });
  });

  it('writes the dates as they are typed, and what is more to be read', () => {
    const own = { personId: 'p1' };
    const rows = exported({
      people: [person(1, { isLiving: false })],
      events: [
        event('birth', {
          ...own,
          yearTo: 1905,
          qualifier: 'between',
          month: 3,
        }),
        event('death', { ...own, year: 1960, place: 'Huế', notes: 'Theo bia' }),
        event('burial', { ...own, year: 1960 }),
        event('burial', { ...own, year: 1965, place: 'Đồng Mả' }),
      ],
    });
    expect(rows['P1']).toMatchObject({
      dead: 'x',
      birth: '1900-1905',
      death: '1960',
      deathPlace: 'Huế',
      burial: '1960',
      other: [
        expect.stringContaining('tháng 3'),
        'Về Mất: Theo bia',
        'An táng lần khác: 1965, Đồng Mả',
      ],
    });
  });
});

describe('exportMarriages', () => {
  it('lists the couples of living rows, by the rank of each', () => {
    const marriages = exportMarriages(
      tree({
        people: [person(1), person(2), person(3)],
        unions: [
          union('u2', 1, 3, 2),
          union('u1', 1, 2, 1),
          union('u3', 2, null),
          union('u4', 2, 9),
        ],
        events: [
          event('marriage', { unionId: 'u1' }),
          event('divorce', { unionId: 'u1', year: 1910 }),
        ],
      }),
    );
    expect(
      marriages.map(({ partners, order, marriage, divorce }) => [
        ...partners.map(({ number }) => number),
        order,
        marriage?.year,
        divorce?.year,
      ]),
    ).toEqual([
      [1, 2, 1, 1900, 1910],
      [1, 3, 2, undefined, undefined],
    ]);
  });
});
