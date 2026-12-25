import { strFromU8, unzipSync } from 'fflate';
import readWorkbook from 'read-excel-file/universal-single-thread';
import { PEOPLE_SHEET } from './sheet-columns.js';

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_PEOPLE = 5000;

/** What the parts of the file may weigh once unzipped, all together. */
const MAX_UNZIPPED_BYTES = 60 * 1024 * 1024;
/**
 * How far from A1 a cell may be. The reader builds the whole rectangle up to
 * the furthest cell, so one stray cell at XFD200000 — a small file — would
 * take more memory than the process has.
 */
const MAX_ROW = 10_000;
const MAX_COLUMN = 100;

export type Cell = string | number | boolean | Date | null;

/** The file cannot be read as a table at all; `message` is for its author. */
export class WorkbookError extends Error {}

const columnNumber = (letters: string): number => {
  let number = 0;
  for (const letter of letters) {
    number = number * 26 + letter.charCodeAt(0) - 64;
  }
  return number;
};

const assertCellsNear = (xml: string): void => {
  for (const [, letters, digits] of xml.matchAll(
    /\br=["']([A-Z]{0,3})(\d{1,7})["']/g,
  )) {
    if (Number(digits) > MAX_ROW || columnNumber(letters!) > MAX_COLUMN) {
      throw new WorkbookError(
        `File có dữ liệu hoặc định dạng ở ô ${letters}${digits}, quá xa bảng: hãy xoá các dòng và cột thừa`,
      );
    }
  }
};

/** Refuses a file that would unzip to more than the process should hold. */
const assertReasonable = (file: Uint8Array): void => {
  let size = 0;
  // The size each part declares is what fflate, here and in the reader,
  // allocates for it: a part that lies about it is cut or refused.
  const sheets = unzipSync(file, {
    filter: ({ name, originalSize }) => {
      size += originalSize;
      if (size > MAX_UNZIPPED_BYTES) {
        throw new WorkbookError('File quá lớn sau khi giải nén');
      }
      return name.startsWith('xl/worksheets/') && name.endsWith('.xml');
    },
  });
  for (const sheet of Object.values(sheets)) assertCellsNear(strFromU8(sheet));
};

/**
 * The rows of the people's sheet, header included. Throws `WorkbookError`
 * for a file that is not an `.xlsx` workbook, or not one to be held in memory.
 */
export const readPeopleSheet = async (file: Uint8Array): Promise<Cell[][]> => {
  try {
    assertReasonable(file);
    const sheets = await readWorkbook(file);
    const sheet =
      sheets.find(
        ({ sheet: name }) => name.normalize('NFC') === PEOPLE_SHEET,
      ) ?? sheets[0];
    return (sheet?.data ?? []) as Cell[][];
  } catch (error) {
    if (error instanceof WorkbookError) throw error;
    throw new WorkbookError('Không đọc được file: cần một file Excel (.xlsx)', {
      cause: error,
    });
  }
};
