import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import writeWorkbook from 'write-excel-file/node';
import { readPeopleSheet, WorkbookError } from './workbook.js';

const workbook = (sheets: [name: string, rows: string[][]][]) =>
  writeWorkbook(
    sheets.map(([sheet, rows]) => ({
      sheet,
      data: rows.map((row) => row.map((value) => ({ value }))),
    })),
  ).toBuffer();

/** The workbook with its first sheet's XML rewritten. */
const altered = async (change: (xml: string) => string) => {
  const parts = unzipSync(await workbook([['Gia phả', [['Mã'], ['A1']]]]));
  const path = 'xl/worksheets/sheet1.xml';
  parts[path] = strToU8(change(strFromU8(parts[path]!)));
  return zipSync(parts);
};

describe('readPeopleSheet', () => {
  it('reads the sheet named for people, wherever it stands', async () => {
    const file = await workbook([
      ['Khác', [['x']]],
      ['Gia phả', [['Mã'], ['A1']]],
    ]);
    expect(await readPeopleSheet(file)).toEqual([['Mã'], ['A1']]);
  });

  it('reads the first sheet when none has that name', async () => {
    const file = await workbook([
      ['Sheet1', [['Mã']]],
      ['Sheet2', [['x']]],
    ]);
    expect(await readPeopleSheet(file)).toEqual([['Mã']]);
  });

  it('refuses what is not a workbook', async () => {
    for (const file of [
      Buffer.from('Mã,Họ,Tên'),
      Buffer.alloc(0),
      zipSync({ 'a.txt': strToU8('a') }),
    ]) {
      await expect(readPeopleSheet(file)).rejects.toThrow(WorkbookError);
    }
  });

  // The reader would build every cell up to it, and run out of memory.
  it.each(['XFD2', 'A200000'])('refuses a stray cell at %s', async (cell) => {
    const file = await altered((xml) => xml.replace('r="A2"', `r="${cell}"`));
    await expect(readPeopleSheet(file)).rejects.toThrow(cell);
  });

  // Written as no spreadsheet program does, so the check before misses it.
  it.each([
    ['r="XFD00200000"', 'sheet1.xml'],
    ['r="XFD200000"', 'elsewhere.xml'],
  ])('survives %s in %s', async (cell, path) => {
    const parts = unzipSync(
      await altered((xml) => xml.replace('r="A2"', cell)),
    );
    const sheet = parts['xl/worksheets/sheet1.xml']!;
    delete parts['xl/worksheets/sheet1.xml'];
    const isMoved = path !== 'sheet1.xml';
    parts[isMoved ? `xl/${path}` : `xl/worksheets/${path}`] = sheet;
    const rels = 'xl/_rels/workbook.xml.rels';
    if (isMoved) {
      parts[rels] = strToU8(
        strFromU8(parts[rels]!).replace('worksheets/sheet1.xml', path),
      );
    }
    await expect(readPeopleSheet(zipSync(parts))).rejects.toThrow(/quá xa/);
  });

  it('outlives a file that uses up the memory of its reader', async () => {
    const far = Array.from({ length: 9000 }, (_, index) => {
      const row = index + 3;
      const cell = `XFD${String(row).padStart(8, '0')}`;
      return `<row r="${row}"><c r="${cell}"><v>1</v></c></row>`;
    }).join('');
    const file = await altered((xml) =>
      xml.replace('</sheetData>', `${far}</sheetData>`),
    );
    await expect(readPeopleSheet(file)).rejects.toThrow(/quá xa/);
  }, 30_000);

  it('counts a text for every cell that repeats it', async () => {
    const text = 'x'.repeat(30_000);
    const file = await workbook([
      ['Gia phả', Array.from({ length: 700 }, () => [text])],
    ]);
    expect(file.length).toBeLessThan(1024 * 1024);
    await expect(readPeopleSheet(file)).rejects.toThrow(/quá lớn/);
  });

  it('reads one file at a time', async () => {
    const file = await workbook([['Gia phả', [['Mã']]]]);
    const settled: string[] = [];
    await Promise.all([
      readPeopleSheet(file).then(() => settled.push('first')),
      // Refused at once, were it not waiting for the first.
      readPeopleSheet(Buffer.from('Mã')).catch(() => settled.push('second')),
    ]);
    expect(settled).toEqual(['first', 'second']);
  });

  it('turns away files past the fifth waiting', async () => {
    const file = await workbook([['Gia phả', [['Mã']]]]);
    const broken = Buffer.from('Mã');
    const results = await Promise.allSettled(
      [broken, file, file, file, file, file, file].map(readPeopleSheet),
    );
    expect(results.map(({ status }) => status)).toEqual([
      'rejected',
      ...Array<string>(4).fill('fulfilled'),
      'rejected',
      'rejected',
    ]);
    expect(results.at(-1)).toMatchObject({ reason: { status: 503 } });
    await expect(readPeopleSheet(file)).resolves.toEqual([['Mã']]);
  });

  it('counts a stored part by what it takes, not by what it declares', async () => {
    const parts = unzipSync(await workbook([['Gia phả', [['Mã']]]]));
    parts['xl/media/a.bin'] = new Uint8Array(61 * 1024 * 1024);
    const file = zipSync(parts, { level: 0 });
    // The part's entry in the central directory: declare it empty.
    const at = Buffer.from(file).lastIndexOf('xl/media/a.bin') - 46;
    new DataView(file.buffer, file.byteOffset).setUint32(at + 24, 0, true);
    await expect(readPeopleSheet(file)).rejects.toThrow(/sau khi giải nén/);
  });

  it('refuses a small file that unzips to a huge one', async () => {
    const file = await altered((xml) => xml + ' '.repeat(61 * 1024 * 1024));
    expect(file.length).toBeLessThan(1024 * 1024);
    await expect(readPeopleSheet(file)).rejects.toThrow(/quá lớn/);
  });
});
