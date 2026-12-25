import { strFromU8, unzipSync } from 'fflate';
import readWorkbook from 'read-excel-file/universal-single-thread';
import { planImport } from './import-plan.js';
import { EXAMPLE_SHEET, importTemplate } from './import-template.js';
import { PEOPLE_SHEET, SHEET_COLUMNS } from '../sheet/sheet-columns.js';
import { readSheetRows } from '../sheet/sheet-rows.js';
import { type Cell, readPeopleSheet } from '../sheet/workbook.js';

const NOW = new Date('2026-12-25T00:00:00Z');

describe('importTemplate', () => {
  it('has a sheet with every column and no person yet', async () => {
    const rows = await readPeopleSheet(await importTemplate());
    expect(rows[0]).toEqual(SHEET_COLUMNS.map((column) => column.header));
    expect(readSheetRows(rows, NOW).errors).toMatchObject([
      { message: 'File không có dòng nào' },
    ]);
  });

  it('gives an example that imports without an error or a warning', async () => {
    const sheets = await readWorkbook(await importTemplate());
    const example = sheets.find(({ sheet }) => sheet === EXAMPLE_SHEET)!;
    const reading = readSheetRows(example.data as Cell[][], NOW);
    expect(reading).toMatchObject({ errors: [], warnings: [] });

    let next = 0;
    const plan = planImport({
      rows: reading.people,
      tree: { people: [], unions: [], children: [] },
      newId: () => `id-${next++}`,
      now: NOW,
    });
    expect(plan).toMatchObject({ errors: [], warnings: [], duplicates: [] });
    expect(
      plan.people.map(({ sheet, lineage, generation }) => [
        sheet.code,
        lineage,
        generation,
      ]),
    ).toEqual([
      ['A1', 'member', 1],
      ['A2', 'spouse', 1],
      ['A3', 'spouse', 1],
      ['A4', 'member', 2],
      ['A5', 'member', 2],
      ['A6', 'spouse', 2],
      ['A7', 'member', 3],
    ]);
  });

  it('keeps every column of people as text, and offers the choices', async () => {
    const parts = unzipSync(await importTemplate());
    const sheet = strFromU8(parts['xl/worksheets/sheet1.xml']!);
    const styles = strFromU8(parts['xl/styles.xml']!);
    const style = /<col style="(\d+)"/.exec(sheet)![1];
    expect(sheet.match(/<col style="/g)).toHaveLength(SHEET_COLUMNS.length);
    const formats = /<cellXfs[^>]*>(.*?)<\/cellXfs>/s
      .exec(styles)![1]!
      .match(/<xf [^>]*>/g)!;
    const format = /numFmtId="(\d+)"/.exec(formats[Number(style)]!)![1];
    const isText =
      format === '49' ||
      styles.includes(`<numFmt numFmtId="${format}" formatCode="@"`);
    expect(isText).toBe(true);
    expect(sheet).toContain('"Nam,Nữ,Không rõ"');
    expect(sheet).toContain('"Đẻ,Nuôi,Riêng"');
    // After the cells and before the page's margins, or Excel repairs the file.
    expect(sheet).toMatch(/<\/sheetData><dataValidations /);
    expect(PEOPLE_SHEET).toBe('Gia phả');
  });
});
