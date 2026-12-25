import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import type { Book } from './book.js';

export const PAPERS = ['A5', 'A4', 'A3', 'A2', 'A1', 'A0'] as const;
export type Paper = (typeof PAPERS)[number];
export const ORIENTATIONS = ['portrait', 'landscape'] as const;
export type Orientation = (typeof ORIENTATIONS)[number];

export interface BookLayout {
  paper: Paper;
  orientation: Orientation;
}

export interface BookCover {
  /** The clan, and the branch when the book is of one. */
  names: string[];
  /** The day it was made, in words. */
  date: string;
}

const fontAt = (name: string) =>
  fileURLToPath(new URL(`./fonts/${name}.ttf`, import.meta.url));

const FONTS = {
  regular: fontAt('NotoSerif-Regular'),
  bold: fontAt('NotoSerif-Bold'),
  /** For what the other two have no letter for: Hán. */
  han: fontAt('NotoSerifTC-Regular'),
} as const;
type Font = keyof typeof FONTS;

/** Printed for a letter no font has. */
const BLANK = '□';

/**
 * The type keeps its size on every paper: a larger sheet takes more columns,
 * each at least this wide, and so fewer pages.
 */
const MIN_COLUMN = 225;
const GUTTER = 20;
const SIZE = { title: 16, entry: 10.5, text: 9, small: 8 };
const LEADING = 1.4;
/** Items laid out before other requests get a turn. */
const ITEMS_A_TURN = 25;

interface Run {
  text: string;
  font: Font;
  width: number;
}

interface TextStyle {
  size: number;
  isBold?: boolean;
  indent?: number;
  /** Space above. */
  before?: number;
  /** Lines after this text that must stand in the same column. */
  keepWith?: number;
}

/** What pdfkit's own types leave out: the font in use. */
interface WithFont {
  _font: { font: { hasGlyphForCodePoint(codePoint: number): boolean } };
}

/** The book as a PDF, and the letters no font had. */
export const printBook = async (
  book: Book,
  cover: BookCover,
  layout: BookLayout,
): Promise<{ file: Buffer; missing: string[] }> => {
  const press = new Press(cover, layout);
  await press.print(book);
  return press.finish();
};

class Press {
  private readonly doc: PDFKit.PDFDocument;
  private readonly chunks: Buffer[] = [];
  private readonly done: Promise<void>;

  private readonly margin: number;
  private readonly columnWidth: number;
  private readonly columns: number;
  private readonly top: number;
  private readonly bottom: number;

  private column = 0;
  private y = 0;
  private page = 1;
  private header = '';
  private items = 0;
  private readonly pageOf = new Map<string, number>();
  private readonly fontOf = new Map<string, Font>();
  private readonly widths = new Map<string, number>();
  private readonly missing = new Set<string>();

  constructor(
    private readonly cover: BookCover,
    { paper, orientation }: BookLayout,
  ) {
    this.doc = new PDFDocument({
      size: paper,
      layout: orientation,
      margin: 0,
      lang: 'vi',
      info: { Title: ['Gia phả', ...cover.names].join(' ') },
    });
    this.done = new Promise((resolve, reject) => {
      this.doc.on('data', (chunk: Buffer) => this.chunks.push(chunk));
      this.doc.on('end', resolve);
      this.doc.on('error', reject);
    });
    for (const [name, file] of Object.entries(FONTS)) {
      this.doc.registerFont(name, file);
    }
    const { width, height } = this.doc.page;
    this.margin = paper === 'A5' ? 36 : 50;
    const inside = width - 2 * this.margin;
    this.columns = Math.floor((inside + GUTTER) / (MIN_COLUMN + GUTTER));
    this.columnWidth = (inside - GUTTER * (this.columns - 1)) / this.columns;
    this.top = this.margin + 14;
    this.bottom = height - this.margin - 14;
  }

  async print(book: Book): Promise<void> {
    this.printCover(book);
    for (const [index, section] of book.sections.entries()) {
      // One after another: a founder alone would leave a sheet all but empty.
      this.openSection(section.title, index === 0);
      for (const entry of section.entries) {
        this.pageOf.set(
          entry.personId,
          this.place(entry.title, {
            size: SIZE.entry,
            isBold: true,
            before: 7,
            keepWith: 2,
          }),
        );
        for (const line of entry.lines) {
          const page = this.place(line.text, {
            size: SIZE.text,
            isBold: line.isSpouse,
            indent: 10,
            before: line.isSpouse ? 2 : 0,
            keepWith: line.isSpouse ? 1 : 0,
          });
          if (line.personId) this.pageOf.set(line.personId, page);
        }
        await this.pause();
      }
    }
    if (book.calendar.length > 0) {
      this.openSection('Lịch giỗ theo tháng âm lịch');
      for (const { month, days } of book.calendar) {
        this.subheading(`Tháng ${month}`);
        for (const { day, people } of days) {
          this.place(`Ngày ${day}: ${people.join('; ')}`, { size: SIZE.text });
          await this.pause();
        }
      }
    }
    if (book.index.length > 0) {
      this.openSection('Bảng tra tên');
      for (const { letter, people } of book.index) {
        this.subheading(letter);
        for (const { personId, text } of people) {
          this.place(`${text}, trang ${this.pageOf.get(personId)}`, {
            size: SIZE.text,
          });
          await this.pause();
        }
      }
    }
  }

  private async pause(): Promise<void> {
    if (++this.items % ITEMS_A_TURN === 0) await setImmediate();
  }

  async finish(): Promise<{ file: Buffer; missing: string[] }> {
    this.doc.end();
    await this.done;
    return { file: Buffer.concat(this.chunks), missing: [...this.missing] };
  }

  // --- Pages --------------------------------------------------------------

  private printCover({ counts }: Book) {
    const { width, height } = this.doc.page;
    const centred = (text: string, size: number, y: number, font?: 'bold') => {
      const lines = this.linesOf(text, {
        size,
        isBold: font === 'bold',
        width: width - 2 * this.margin,
      });
      for (const [index, line] of lines.entries()) {
        const length = line.reduce((sum, run) => sum + run.width, 0);
        this.draw(line, (width - length) / 2, y + index * size * LEADING, size);
      }
      return y + lines.length * size * LEADING;
    };
    let y = centred('GIA PHẢ', 34, height * 0.3, 'bold') + 8;
    for (const name of this.cover.names) y = centred(name, 20, y) + 4;
    y = centred(
      `${counts.generations} đời, ${counts.people} người`,
      12,
      y + 20,
    );
    centred(this.cover.date, 12, y + 4);
  }

  private openSection(title: string, isOnNewPage = true) {
    this.header = title;
    if (isOnNewPage) this.openPage();
    this.place(title, {
      size: SIZE.title,
      isBold: true,
      before: 16,
      keepWith: 4,
    });
    // After its title, which may have opened a page: a bookmark is to a page.
    this.doc.outline.addItem(title);
  }

  private subheading(text: string) {
    this.place(text, {
      size: SIZE.entry,
      isBold: true,
      before: 7,
      keepWith: 1,
    });
  }

  private openPage() {
    this.doc.addPage();
    this.page++;
    this.column = 0;
    this.y = this.top;
    const { width, height } = this.doc.page;
    this.draw(
      this.linesOf(this.header, { size: SIZE.small, width })[0]!,
      this.margin,
      this.margin - 12,
      SIZE.small,
    );
    const number = this.linesOf(String(this.page), {
      size: SIZE.small,
      width,
    })[0]!;
    this.draw(
      number,
      (width - number[0]!.width) / 2,
      height - this.margin,
      SIZE.small,
    );
  }

  private nextColumn() {
    if (this.column + 1 < this.columns) {
      this.column++;
      this.y = this.top;
    } else {
      this.openPage();
    }
  }

  /** Writes the text where the last one ended; the page its first line is on. */
  private place(text: string, style: TextStyle): number {
    const { size, indent = 0, before = 0, keepWith = 0 } = style;
    const height = size * LEADING;
    const lines = this.linesOf(text, {
      ...style,
      width: this.columnWidth - indent,
    });
    if (this.y > this.top) this.y += before;
    const together = height + keepWith * SIZE.text * LEADING;
    if (this.y + together > this.bottom) this.nextColumn();
    const page = this.page;
    for (const line of lines) {
      if (this.y + height > this.bottom) this.nextColumn();
      const x =
        this.margin + this.column * (this.columnWidth + GUTTER) + indent;
      this.draw(line, x, this.y, size);
      this.y += height;
    }
    return page;
  }

  // --- Text ---------------------------------------------------------------

  private draw(line: Run[], x: number, y: number, size: number) {
    for (const run of line) {
      this.doc
        .font(run.font)
        .fontSize(size)
        // From the baseline, so that fonts of other heights stand level.
        .text(run.text, x, y + size, {
          lineBreak: false,
          baseline: 'alphabetic',
        });
      x += run.width;
    }
  }

  /** The text broken into lines, each run of it in a font that has it. */
  private linesOf(
    text: string,
    { size, isBold, width }: { size: number; isBold?: boolean; width: number },
  ): Run[][] {
    const lines: Run[][] = [];
    let line: Run[] = [];
    let length = 0;
    const add = (run: Run) => {
      const last = line.at(-1);
      if (last?.font === run.font) {
        last.text += run.text;
        last.width += run.width;
      } else line.push({ ...run });
      length += run.width;
    };
    const close = () => {
      lines.push(line);
      line = [];
      length = 0;
    };
    const main = isBold ? 'bold' : 'regular';
    for (const word of wordsOf(text)) {
      const runs = this.runsOf(word, main, size);
      const wide = runs.reduce((sum, run) => sum + run.width, 0);
      if (length > 0 && length + wide > width) close();
      if (length === 0 && word === ' ') continue;
      if (wide <= width) runs.forEach(add);
      else {
        // Longer than a line: broken where it must be.
        for (const letter of word) {
          const [run] = this.runsOf(letter, main, size);
          if (length > 0 && length + run!.width > width) close();
          add(run!);
        }
      }
    }
    if (line.length > 0 || lines.length === 0) close();
    return lines;
  }

  private runsOf(word: string, main: 'regular' | 'bold', size: number): Run[] {
    const runs: Run[] = [];
    for (const letter of word) {
      const [font, text] = this.printable(letter, main);
      const last = runs.at(-1);
      if (last?.font === font) last.text += text;
      else runs.push({ text, font, width: 0 });
    }
    for (const run of runs) run.width = this.widthOf(run, size);
    return runs;
  }

  /** At size 1, as widths grow with the size; words repeat a great deal. */
  private widthOf({ text, font }: Run, size: number): number {
    const key = `${font} ${text}`;
    let width = this.widths.get(key);
    if (width === undefined) {
      width = this.doc.font(font).fontSize(1).widthOfString(text);
      this.widths.set(key, width);
    }
    return width * size;
  }

  private printable(letter: string, main: 'regular' | 'bold'): [Font, string] {
    const key = `${main} ${letter}`;
    let font = this.fontOf.get(key);
    if (!font) {
      font = ([main, 'han'] as const).find((name) => this.has(name, letter));
      if (!font) {
        this.missing.add(letter);
        return ['han', BLANK];
      }
      this.fontOf.set(key, font);
    }
    return [font, letter];
  }

  private has(font: Font, letter: string): boolean {
    this.doc.font(font);
    return (this.doc as unknown as WithFont)._font.font.hasGlyphForCodePoint(
      letter.codePointAt(0)!,
    );
  }
}

const HAN = /\p{Script=Han}/u;

/** What a line may be broken between: words, spaces, and each Hán letter. */
const wordsOf = (text: string): string[] => {
  const printable = text
    .normalize('NFC')
    // Marks on how to show a letter, not letters.
    .replace(/[\p{Cf}\p{Variation_Selector}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  const words: string[] = [];
  let word = '';
  const close = () => {
    if (word) words.push(word);
    word = '';
  };
  for (const letter of printable) {
    if (letter === ' ' || HAN.test(letter)) {
      close();
      words.push(letter);
    } else word += letter;
  }
  close();
  return words;
};
