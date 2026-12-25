import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { ServiceUnavailableException } from '@nestjs/common';
import { strFromU8, unzipSync } from 'fflate';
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

/** What reading one file may take: the memory of its thread, and its time. */
const READER_HEAP_MB = 512;
const READER_TIMEOUT_MS = 30_000;
/**
 * The text of a sheet, every cell counted: a workbook keeps a repeated text
 * once, and handing the rows over copies it for each cell that has it.
 */
const MAX_CHARACTERS = 20_000_000;
/** Files being read or waiting to be: they are read one at a time. */
const MAX_READS = 5;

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

/**
 * Refuses, saying where, a cell too far out. It looks for what a spreadsheet
 * program writes; a file made to slip past it is stopped by the limits of
 * `readInWorker`.
 */
const assertSheetsNear = (sheets: Uint8Array[]): void => {
  for (const sheet of sheets) assertCellsNear(strFromU8(sheet));
};

/** Refuses a file that would unzip to more than the process should hold. */
const assertReasonable = (file: Uint8Array): void => {
  let size = 0;
  // fflate, here and in the reader, allocates for a part what it declares: its
  // unzipped size when compressed, its size in the file when only stored.
  const sheets = unzipSync(file, {
    filter: ({ name, size: stored, originalSize }) => {
      size += Math.max(stored, originalSize);
      if (size > MAX_UNZIPPED_BYTES) {
        throw new WorkbookError('File quá lớn sau khi giải nén');
      }
      return name.startsWith('xl/worksheets/') && name.endsWith('.xml');
    },
  });
  assertSheetsNear(Object.values(sheets));
};

/**
 * Plain JavaScript, so it runs the same from `src` and from `dist`. Only the
 * sheet wanted comes back, and only when it is of a size to be held here.
 */
const READER = `
const { parentPort, workerData } = require('node:worker_threads');
const reader = require(workerData.reader);
(reader.default ?? reader)(workerData.file).then((sheets) => {
  const { data } =
    sheets.find(({ sheet }) => sheet.normalize('NFC') === workerData.sheet) ??
    sheets[0] ?? { data: [] };
  const isFar =
    data.length > workerData.maxRow ||
    data.some((row) => row.length > workerData.maxColumn);
  let characters = 0;
  if (!isFar) {
    for (const row of data) {
      for (const cell of row) {
        if (typeof cell === 'string') characters += cell.length;
      }
    }
  }
  const isTooMuch = isFar || characters > workerData.maxCharacters;
  parentPort.postMessage(isTooMuch ? null : data);
});
`;

/**
 * Reads the workbook in a thread of its own: whatever the file makes the
 * reader do, it runs out of that thread's memory or time, not the server's.
 */
const readInWorker = async (file: Uint8Array): Promise<Cell[][]> => {
  const worker = new Worker(READER, {
    eval: true,
    workerData: {
      file: new Uint8Array(file),
      reader: createRequire(import.meta.url).resolve(
        'read-excel-file/universal-single-thread',
      ),
      sheet: PEOPLE_SHEET,
      maxRow: MAX_ROW,
      maxColumn: MAX_COLUMN,
      maxCharacters: MAX_CHARACTERS,
    },
    resourceLimits: { maxOldGenerationSizeMb: READER_HEAP_MB },
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise((resolve, reject) => {
      const tooMuch = () =>
        reject(
          new WorkbookError(
            'File quá lớn hoặc có ô quá xa bảng: hãy xoá các dòng và cột thừa',
          ),
        );
      timer = setTimeout(tooMuch, READER_TIMEOUT_MS);
      worker.once('message', (rows: Cell[][] | null) =>
        rows ? resolve(rows) : tooMuch(),
      );
      worker.once('error', (error: NodeJS.ErrnoException) =>
        error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? tooMuch() : reject(error),
      );
      worker.once('exit', () => reject(new Error('The reader stopped')));
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
};

let reads = 0;
let lastRead: Promise<unknown> = Promise.resolve();

/**
 * Runs `read` after those before it, so that however many files arrive at
 * once, one reader's memory is all they take. 503 when too many wait.
 */
const inTurn = async <T>(read: () => Promise<T>): Promise<T> => {
  if (reads >= MAX_READS) {
    throw new ServiceUnavailableException(
      'Too many files are being read: try again shortly',
    );
  }
  reads++;
  const mine = lastRead.then(read);
  lastRead = mine.catch(() => undefined);
  try {
    return await mine;
  } finally {
    reads--;
  }
};

/**
 * The rows of the people's sheet, header included. Throws `WorkbookError`
 * for a file that is not an `.xlsx` workbook, or not one to be held in memory.
 */
export const readPeopleSheet = (file: Uint8Array): Promise<Cell[][]> =>
  inTurn(() => readSheet(file));

const readSheet = async (file: Uint8Array): Promise<Cell[][]> => {
  try {
    assertReasonable(file);
    return await readInWorker(file);
  } catch (error) {
    if (error instanceof WorkbookError) throw error;
    throw new WorkbookError('Không đọc được file: cần một file Excel (.xlsx)', {
      cause: error,
    });
  }
};
