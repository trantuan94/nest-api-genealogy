import type { Cell, Feature, FileContent, Sheet } from 'write-excel-file/node';
import { SHEET_COLUMNS, type SheetColumn } from './sheet-columns.js';
import { MAX_PEOPLE } from './workbook.js';

export const XLSX =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const COLUMNS: readonly SheetColumn[] = SHEET_COLUMNS;

const LAST_ROW = MAX_PEOPLE + 1;

/** A, B, … Z, AA: how a sheet names its columns. */
const columnLetters = (index: number): string =>
  (index >= 26 ? columnLetters(Math.floor(index / 26) - 1) : '') +
  String.fromCharCode(65 + (index % 26));

/** The drop-downs of the columns that take one of a few words. */
const dropDowns = (): string => {
  const lists = COLUMNS.flatMap(({ choices }, index) => {
    if (!choices) return [];
    const letters = columnLetters(index);
    return [
      `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${letters}2:${letters}${LAST_ROW}"><formula1>"${choices.join(',')}"</formula1></dataValidation>`,
    ];
  });
  return `<dataValidations count="${lists.length}">${lists.join('')}</dataValidations>`;
};

/**
 * Two things the writer has no option for, on the sheets of people: the
 * drop-downs, and every column as text, or Excel would turn `15/3/1990` into
 * a date of its own — of the wrong month on a computer set to American dates.
 */
export const peopleSheets = (
  names: string[],
): Feature<FileContent | string> => ({
  files: {
    transform: {
      'xl/worksheets/sheet{id}.xml': {
        transform: (xml, { sheet }) => {
          if (!sheet || !names.includes(sheet)) return xml;
          const textStyle = /<c r="A2" s="(\d+)"/.exec(xml)?.[1];
          if (textStyle === undefined) {
            throw new Error('The template has no text cell to copy');
          }
          return (
            xml
              // The writer names a pane that a sheet frozen by its first row
              // alone does not have.
              .replace('activePane="bottomRight"', 'activePane="bottomLeft"')
              .replace(/<col /g, `<col style="${textStyle}" `)
              .replace('</sheetData>', `</sheetData>${dropDowns()}`)
          );
        },
      },
    },
  },
});

export const headerCell = (value: string, color = '#e8e8e8'): Cell => ({
  value,
  fontWeight: 'bold',
  backgroundColor: color,
});

const header = (): Cell[] =>
  COLUMNS.map((column) =>
    headerCell(column.header, column.required ? '#f4d9a8' : '#e8e8e8'),
  );

export const textCell = (value?: string): Cell => ({
  value,
  type: String,
  format: '@',
});

/** A sheet of people, the first cell of the first row given by `textCell`. */
export const peopleSheet = (
  sheet: string,
  rows: Cell[][],
  /** Columns after the import's own. */
  more: { header: string; width: number }[] = [],
): Sheet<FileContent> => ({
  sheet,
  data: [
    [...header(), ...more.map((column) => headerCell(column.header))],
    ...rows,
  ],
  columns: [...COLUMNS, ...more].map(({ width }) => ({ width })),
  stickyRowsCount: 1,
});
