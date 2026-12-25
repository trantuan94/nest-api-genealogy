import { type Book, composeBook } from './book.js';
import type {
  ExportEvent,
  ExportPerson,
  ExportTree,
  ExportUnion,
} from '../sheet/export-tree.js';

const person = (
  number: number,
  value: string,
  fields: Partial<ExportPerson> = {},
): ExportPerson => ({
  id: `p${number}`,
  number,
  surname: 'Nguyễn',
  names: [{ kind: 'birth', value, hanValue: null, isPrimary: true }],
  gender: 'male',
  lineage: 'member',
  generation: 1,
  isLiving: false,
  hometown: null,
  bio: null,
  notes: null,
  address: null,
  contact: null,
  ...fields,
});

const event = (
  number: number,
  kind: ExportEvent['kind'],
  fields: Partial<ExportEvent> = {},
): ExportEvent => ({
  personId: `p${number}`,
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

const child = (
  unionId: string,
  number: number,
  birthOrder: number | null = null,
  relation: ExportTree['children'][number]['relation'] = 'birth',
) => ({ unionId, childId: `p${number}`, relation, birthOrder });

const compose = (tree: Partial<ExportTree>, only?: string[]) =>
  composeBook(
    { people: [], unions: [], children: [], events: [], ...tree },
    only && new Set(only),
  );

const titles = (book: Book) =>
  book.sections.map(({ title, entries }) => [
    title,
    ...entries.map((entry) => entry.title),
  ]);

const linesOf = (book: Book, number: number) =>
  book.sections
    .flatMap(({ entries }) => entries)
    .find(({ personId }) => personId === `p${number}`)
    ?.lines.map(({ text }) => text);

const wife = { gender: 'female', lineage: 'spouse', surname: 'Trần' } as const;

describe('composeBook', () => {
  it('orders a generation by father, then his unions, then birth order', () => {
    const book = compose({
      people: [
        person(9, 'Tổ'),
        person(1, 'Em', { generation: 2 }),
        person(2, 'Anh', { generation: 2 }),
        person(3, 'Con Vợ Hai', { generation: 2 }),
        person(4, 'Con Em', { generation: 3 }),
        person(5, 'Con Anh', { generation: 3 }),
        person(6, 'Vợ Cả', wife),
        person(7, 'Vợ Hai', wife),
      ],
      unions: [
        union('second', 9, 7, 2),
        union('first', 9, 6, 1),
        union('em', 1, null),
        union('anh', 2, null),
      ],
      children: [
        child('second', 3, 1),
        child('first', 1, 2),
        child('first', 2, 1),
        child('em', 4),
        child('anh', 5),
      ],
    });
    expect(titles(book)).toEqual([
      ['Đời thứ 1', 'P9. Nguyễn Tổ'],
      ['Đời thứ 2', 'P2. Nguyễn Anh', 'P1. Nguyễn Em', 'P3. Nguyễn Con Vợ Hai'],
      ['Đời thứ 3', 'P5. Nguyễn Con Anh', 'P4. Nguyễn Con Em'],
    ]);
    expect(linesOf(book, 9)).toEqual([
      'Nam',
      'Đã mất',
      'Vợ cả: Trần Vợ Cả (P6)',
      'Nữ',
      'Đã mất',
      'Con: Nguyễn Anh (P2); Nguyễn Em (P1)',
      'Vợ thứ 2: Trần Vợ Hai (P7)',
      'Nữ',
      'Đã mất',
      'Con: Nguyễn Con Vợ Hai (P3)',
    ]);
    expect(linesOf(book, 1)![0]).toBe(
      'Con thứ 2 của Nguyễn Tổ (P9) và Trần Vợ Cả (P6)',
    );
    expect(book.counts).toEqual({ people: 8, generations: 3 });
  });

  it('tells the dead in full, but never a note or whereabouts', () => {
    const book = compose({
      people: [
        person(1, 'Văn Tổ', {
          names: [
            {
              kind: 'birth',
              value: 'Văn Tổ',
              hanValue: '文祖',
              isPrimary: true,
            },
            {
              kind: 'taboo',
              value: 'Phúc An',
              hanValue: '福安',
              isPrimary: false,
            },
          ],
          hometown: 'Nam Định',
          bio: 'Đỗ tú tài.\n\nDạy học.',
          notes: 'SECRET',
          address: 'SECRET',
          contact: 'SECRET',
        }),
      ],
      events: [
        event(1, 'birth', { qualifier: 'about', notes: 'SECRET' }),
        event(1, 'death', {
          calendar: 'lunar',
          year: 1970,
          month: 3,
          day: 10,
          place: 'Hà Nội',
        }),
        event(1, 'burial', { year: 1970, place: 'Đồng Trên' }),
      ],
    });
    expect(book.sections[0]!.entries[0]!.title).toBe(
      'P1. Nguyễn Văn Tổ (文祖)',
    );
    expect(linesOf(book, 1)).toEqual([
      'Nam',
      'Tên húy: Phúc An (福安)',
      'Sinh: khoảng 1900',
      'Mất: 10/3/1970 âm lịch, tại Hà Nội',
      'An táng: 1970, tại Đồng Trên',
      'Giỗ: ngày 10 tháng 3 âm lịch',
      'Quê quán: Nam Định',
      'Đỗ tú tài.',
      'Dạy học.',
    ]);
    expect(JSON.stringify(book)).not.toContain('SECRET');
  });

  it('says of the living only their name, gender, birth year and family', () => {
    const secret = {
      isLiving: true,
      hometown: 'SECRET',
      bio: 'SECRET',
      notes: 'SECRET',
      address: 'SECRET',
      contact: 'SECRET',
    };
    const names: ExportPerson['names'] = [
      { kind: 'birth', value: 'Văn Sống', hanValue: '密', isPrimary: true },
      { kind: 'common', value: 'SECRET', hanValue: null, isPrimary: false },
    ];
    const book = compose({
      people: [
        person(1, '', { ...secret, names }),
        person(2, 'Thị Vợ', { ...wife, ...secret }),
      ],
      unions: [union('u', 1, 2)],
      events: [
        event(1, 'birth', {
          year: 1980,
          month: 5,
          day: 17,
          place: 'SECRET',
          notes: 'SECRET',
        }),
        event(2, 'birth', { year: 1982, month: 6, day: 18, place: 'SECRET' }),
        // Contradictory, as records may be: still told as a living person.
        event(1, 'burial', { place: 'SECRET' }),
      ],
    });
    expect(book.sections[0]!.entries).toMatchObject([
      {
        title: 'P1. Nguyễn Văn Sống',
        lines: [
          { text: 'Nam, sinh 1980' },
          { text: 'Vợ: Trần Thị Vợ (P2)', isSpouse: true, personId: 'p2' },
          { text: 'Nữ, sinh 1982' },
        ],
      },
    ]);
    expect(JSON.stringify(book)).not.toMatch(/SECRET|密/);
  });

  it('names a father before a parent whose gender is not known', () => {
    const book = compose({
      people: [
        person(1, 'Ai Đó', { gender: 'unknown', lineage: 'spouse' }),
        person(2, 'Văn Cha', { generation: 1 }),
        person(3, 'Văn Con', { generation: 2 }),
      ],
      unions: [union('u', 1, 2)],
      children: [child('u', 3, 1)],
    });
    expect(linesOf(book, 3)![0]).toBe(
      'Con thứ 1 của Nguyễn Văn Cha (P2) và Nguyễn Ai Đó (P1)',
    );
  });

  it("names a daughter's children in her entry and follows them no further", () => {
    const out = { lineage: 'out', surname: 'Lê' } as const;
    const book = compose({
      people: [
        person(1, 'Thị Gái', { gender: 'female' }),
        person(2, 'Văn Rể', { lineage: 'spouse', surname: 'Lê' }),
        person(3, 'Cháu Ngoại', out),
        person(4, 'Chắt Ngoại', out),
        person(5, 'Văn Nuôi', { generation: 2 }),
      ],
      unions: [union('u', 1, 2), union('v', 3, null)],
      children: [
        child('u', 3, 1),
        child('v', 4, 1),
        child('u', 5, null, 'adopted'),
      ],
    });
    expect(linesOf(book, 1)).toContain('Chồng: Lê Văn Rể (P2)');
    expect(linesOf(book, 1)!.at(-1)).toBe(
      'Con: Lê Cháu Ngoại; Nguyễn Văn Nuôi (P5), con nuôi',
    );
    expect(linesOf(book, 5)![0]).toBe(
      'Con nuôi của Lê Văn Rể (P2) và Nguyễn Thị Gái (P1)',
    );
    expect(JSON.stringify(book)).not.toContain('Chắt');
    expect(book.index.flatMap(({ people }) => people)).toHaveLength(3);
  });

  it('gives a spouse of the clan their own entry, and tells no one twice', () => {
    const book = compose({
      people: [
        person(1, 'Anh', { bio: 'Tiểu sử anh' }),
        person(2, 'Em', { gender: 'female', bio: 'Tiểu sử em' }),
        person(3, 'Goá', { ...wife, bio: 'Tiểu sử goá' }),
        person(4, 'Út'),
      ],
      unions: [union('a', 1, 2), union('b', 1, 3, 2), union('c', 4, 3)],
    });
    expect(linesOf(book, 1)).toContain('Vợ cả: Nguyễn Em (P2)');
    const text = JSON.stringify(book);
    for (const bio of ['Tiểu sử anh', 'Tiểu sử em', 'Tiểu sử goá']) {
      expect(text.split(bio)).toHaveLength(2);
    }
    expect(linesOf(book, 4)).toEqual(['Nam', 'Đã mất', 'Vợ: Trần Goá (P3)']);
  });

  it('puts whoever has no generation, and spouses of no one, at the end', () => {
    const book = compose({
      people: [
        person(1, 'Lạc', { generation: null }),
        person(2, 'Tổ'),
        person(3, 'Thị Lẻ', wife),
        person(4, 'Ngoài', { lineage: 'out', generation: null }),
      ],
    });
    expect(titles(book)).toEqual([
      ['Đời thứ 1', 'P2. Nguyễn Tổ'],
      ['Chưa xếp đời', 'P1. Nguyễn Lạc', 'P3. Trần Thị Lẻ', 'P4. Nguyễn Ngoài'],
    ]);
    expect(book.counts).toEqual({ people: 4, generations: 1 });
  });

  it('keeps to the people of a branch', () => {
    const book = compose(
      {
        people: [
          person(1, 'Tổ'),
          person(2, 'Trưởng Chi', { generation: 2 }),
          person(3, 'Chi Khác', { generation: 2 }),
          person(4, 'Thị Lẻ', wife),
        ],
        unions: [union('u', 1, null)],
        children: [child('u', 2, 1), child('u', 3, 2)],
      },
      ['p2'],
    );
    expect(titles(book)).toEqual([['Đời thứ 2', 'P2. Nguyễn Trưởng Chi']]);
    expect(linesOf(book, 2)![0]).toBe('Con thứ 1 của Nguyễn Tổ (P1)');
    expect(book.index.flatMap(({ people }) => people)).toHaveLength(1);
  });

  it('lists names by the given name, Ă, Â and Đ letters of their own', () => {
    const names = ['Văn Đức', 'Văn Ấn', 'Thị Ánh', 'Văn Dũng', 'Bá An'];
    const book = compose({
      people: names.map((name, index) => person(index + 1, name)),
    });
    expect(
      book.index.map(({ letter, people }) => [
        letter,
        ...people.map(({ text }) => text),
      ]),
    ).toEqual([
      ['A', 'Nguyễn Bá An (P5)', 'Nguyễn Thị Ánh (P3)'],
      ['Â', 'Nguyễn Văn Ấn (P2)'],
      ['D', 'Nguyễn Văn Dũng (P4)'],
      ['Đ', 'Nguyễn Văn Đức (P1)'],
    ]);
  });

  it('lists giỗ by lunar month and day, of the dead alone', () => {
    const lunar = (month: number, day: number) =>
      ({ calendar: 'lunar', year: 1950, month, day }) as const;
    const book = compose({
      people: [
        person(1, 'Một'),
        person(2, 'Hai'),
        person(3, 'Ba'),
        person(4, 'Bốn'),
        person(5, 'Sống', { isLiving: true }),
      ],
      events: [
        event(1, 'death', lunar(12, 2)),
        event(2, 'death', lunar(2, 20)),
        event(3, 'death', { ...lunar(2, 3), isLeapMonth: true }),
        event(4, 'death', lunar(2, 20)),
        event(5, 'death', lunar(1, 1)),
      ],
    });
    expect(book.calendar).toEqual([
      {
        month: 2,
        days: [
          { day: 3, people: ['Nguyễn Ba (P3)'] },
          { day: 20, people: ['Nguyễn Hai (P2)', 'Nguyễn Bốn (P4)'] },
        ],
      },
      { month: 12, days: [{ day: 2, people: ['Nguyễn Một (P1)'] }] },
    ]);
  });
});
