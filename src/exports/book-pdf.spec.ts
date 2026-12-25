import { extractText, getDocumentProxy } from 'unpdf';
import type { Book } from './book.js';
import { type BookLayout, printBook } from './book-pdf.js';

const line = (text: string) => ({ text });

const bookOf = (entries: Book['sections'][number]['entries']): Book => ({
  sections: [{ title: 'Đời thứ 1', entries }],
  index: [
    {
      letter: 'N',
      people: entries.map(({ personId, title }) => ({
        personId,
        text: title,
      })),
    },
  ],
  calendar: [{ month: 3, days: [{ day: 10, people: ['Nguyễn Tổ (P1)'] }] }],
  counts: { people: entries.length, generations: 1 },
});

const cover = { names: ['dòng họ Nguyễn Đình'], date: 'Xuất ngày 25' };
const a4: BookLayout = { paper: 'A4', orientation: 'portrait' };

const print = async (book: Book, layout = a4) => {
  const { file, missing } = await printBook(book, cover, layout);
  const pdf = await getDocumentProxy(new Uint8Array(file));
  const { text } = await extractText(pdf, { mergePages: false });
  const [, , width, height] = (await pdf.getPage(1)).view;
  return {
    pages: text.map((page) => page.replace(/\s+/g, ' ')),
    size: [Math.round(width!), Math.round(height!)],
    outline: (await pdf.getOutline())?.map(({ title }) => title),
    missing,
  };
};

const people = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    personId: `p${index}`,
    title: `P${index}. Nguyễn Văn ${index}`,
    lines: [line('Nam'), line('Đỗ tú tài khoa Giáp Ngọ. '.repeat(6))],
  }));

describe('printBook', () => {
  it('prints a cover, the generations, the giỗ and the names', async () => {
    const { pages, outline, missing } = await print(
      bookOf([
        {
          personId: 'p1',
          title: 'P1. Nguyễn Phúc Ưỡng (阮福)',
          lines: [line('Tên húy: Ễnh Ương')],
        },
      ]),
    );
    expect(pages).toHaveLength(4);
    expect(pages[0]).toContain('GIA PHẢ dòng họ Nguyễn Đình');
    expect(pages[0]).toContain('1 đời, 1 người');
    expect(pages[1]).toContain('P1. Nguyễn Phúc Ưỡng (阮福)');
    expect(pages[1]).toContain('Tên húy: Ễnh Ương');
    expect(pages[2]).toContain('Tháng 3 Ngày 10: Nguyễn Tổ (P1)');
    expect(pages[3]).toContain('P1. Nguyễn Phúc Ưỡng (阮福), trang 2');
    expect(outline).toEqual([
      'Đời thứ 1',
      'Lịch giỗ theo tháng âm lịch',
      'Bảng tra tên',
    ]);
    expect(missing).toEqual([]);
  });

  it('names in the index the page each person is on', async () => {
    const { pages } = await print(bookOf(people(200)));
    const index = pages.slice(pages.findIndex((p) => p.includes('Bảng tra')));
    const entries = [
      ...index.join(' ').matchAll(/P(\d+)\. Nguyễn Văn \d+, trang (\d+)/g),
    ];
    expect(entries).toHaveLength(200);
    for (const [, number, page] of entries) {
      expect(pages[Number(page) - 1]).toContain(
        `P${number}. Nguyễn Văn ${number} `,
      );
    }
  });

  it('names in the index the page of a spouse, not of whom they married', async () => {
    const book = bookOf([
      {
        personId: 'p1',
        title: 'P1. Nguyễn Tổ',
        lines: [
          line('ruộng '.repeat(3000)),
          { text: 'Vợ: Trần Thị Bình (P2)', isSpouse: true, personId: 'p2' },
        ],
      },
    ]);
    book.index[0]!.people.push({ personId: 'p2', text: 'Trần Thị Bình (P2)' });
    const { pages } = await print(book);
    const [, page] = /Bình \(P2\), trang (\d+)/.exec(pages.at(-1)!)!;
    expect(Number(page)).toBeGreaterThan(2);
    expect(pages[Number(page) - 1]).toContain('Vợ: Trần Thị Bình (P2)');
    // A text longer than a page goes on to the next.
    expect(pages[1]!.match(/ruộng/g)!.length).toBeLessThan(2000);
    expect(pages.join(' ').match(/ruộng/g)).toHaveLength(3000);
  });

  it('takes the paper asked for, a larger one on fewer pages', async () => {
    const book = bookOf(people(120));
    const printed = await Promise.all([
      print(book, { paper: 'A5', orientation: 'portrait' }),
      print(book),
      print(book, { paper: 'A3', orientation: 'landscape' }),
      print(book, { paper: 'A0', orientation: 'portrait' }),
    ]);
    expect(printed.map(({ size }) => size)).toEqual([
      [420, 595],
      [595, 842],
      [1191, 842],
      [2384, 3370],
    ]);
    const counts = printed.map(({ pages }) => pages.length);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
    expect(new Set(counts).size).toBe(4);
    for (const { pages } of printed) {
      const text = pages.join(' ');
      // One word: a phrase may run over to the next page.
      expect(text.match(/Giáp/g)).toHaveLength(120 * 6);
    }
  });

  it('prints an empty box for a letter no font has, and reports it', async () => {
    const { pages, missing } = await print(
      bookOf([
        {
          personId: 'p1',
          title: 'P1. Nguyễn 𡨸\u200b',
          lines: [line('A\u0001')],
        },
      ]),
    );
    expect(pages[1]).toContain('P1. Nguyễn □');
    expect(missing).toEqual(['𡨸', '\u0001']);
  });

  it('breaks a word longer than a column rather than run over it', async () => {
    const word = 'x'.repeat(400);
    const { pages } = await print(
      bookOf([{ personId: 'p1', title: 'P1', lines: [line(word)] }]),
    );
    expect(pages[1]!.replace(/ /g, '')).toContain(word);
    expect(pages[1]).not.toContain(word);
  });

  it('prints a book of no one', async () => {
    const { pages } = await print({
      sections: [],
      index: [],
      calendar: [],
      counts: { people: 0, generations: 0 },
    });
    expect(pages).toHaveLength(1);
  });
});
