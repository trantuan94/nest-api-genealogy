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

  it('refuses a small file that unzips to a huge one', async () => {
    const file = await altered((xml) => xml + ' '.repeat(61 * 1024 * 1024));
    expect(file.length).toBeLessThan(1024 * 1024);
    await expect(readPeopleSheet(file)).rejects.toThrow(/quá lớn/);
  });
});
