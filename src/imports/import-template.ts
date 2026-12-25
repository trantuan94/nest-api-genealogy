import writeWorkbook, {
  type Cell,
  type Feature,
  type FileContent,
  type Sheet,
} from 'write-excel-file/node';
import {
  type ColumnKey,
  PEOPLE_SHEET,
  SHEET_COLUMNS,
  type SheetColumn,
} from './sheet-columns.js';
import { MAX_PEOPLE } from './workbook.js';

const COLUMNS: readonly SheetColumn[] = SHEET_COLUMNS;
export const EXAMPLE_SHEET = 'Ví dụ';
const HELP_SHEET = 'Hướng dẫn';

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
const peopleSheets: Feature<FileContent | string> = {
  files: {
    transform: {
      'xl/worksheets/sheet{id}.xml': {
        transform: (xml, { sheet }) => {
          if (sheet !== PEOPLE_SHEET && sheet !== EXAMPLE_SHEET) return xml;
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
};

const header = (): Cell[] =>
  COLUMNS.map((column) => ({
    value: column.header,
    fontWeight: 'bold',
    backgroundColor: column.required ? '#f4d9a8' : '#e8e8e8',
  }));

const textCell = (value?: string): Cell => ({
  value,
  type: String,
  format: '@',
});

const EXAMPLE: Partial<Record<ColumnKey, string>>[] = [
  {
    code: 'A1',
    surname: 'Nguyễn',
    name: 'Văn Tổ',
    gender: 'Nam',
    generation: '1',
    taboo: 'Phúc Tổ',
    birth: 'khoảng 1850',
    death: '15/3/1920 âm',
    deathPlace: 'Hà Tĩnh',
  },
  {
    code: 'A2',
    surname: 'Trần',
    name: 'Thị Cả',
    gender: 'Nữ',
    spouseOf: 'A1',
    spouseOrder: '1',
    death: '2/7/1925 âm',
  },
  {
    code: 'A3',
    surname: 'Lê',
    name: 'Thị Hai',
    gender: 'Nữ',
    dead: 'x',
    spouseOf: 'A1',
    spouseOrder: '2',
  },
  {
    code: 'A4',
    surname: 'Nguyễn',
    name: 'Văn Trưởng',
    gender: 'Nam',
    father: 'A1',
    mother: 'A2',
    birthOrder: '1',
    birth: '10/2 nhuận/1890 âm',
    death: 'trước 1960',
  },
  {
    code: 'A5',
    surname: 'Nguyễn',
    name: 'Thị Thứ',
    gender: 'Nữ',
    father: 'A1',
    mother: 'A3',
    birthOrder: '1',
    birth: '1895-1898',
    death: '1970',
  },
  {
    code: 'A6',
    surname: 'Phạm',
    name: 'Thị Dâu',
    gender: 'Nữ',
    spouseOf: 'A4',
    birth: '1893',
    death: '1975',
  },
  {
    code: 'A7',
    surname: 'Nguyễn',
    name: 'Văn Cháu',
    gender: 'Nam',
    father: 'A4',
    mother: 'A6',
    relation: 'Nuôi',
    birthOrder: '1',
    birth: '5/8/1930',
    birthPlace: 'Hà Nội',
    address: 'Hà Nội',
  },
];

const HELP: string[] = [
  `Nhập người vào sheet "${PEOPLE_SHEET}", mỗi người một dòng. Xem mẫu ở sheet "${EXAMPLE_SHEET}".`,
  `Tối đa ${MAX_PEOPLE} người một file. Không đổi tên cột; cột không dùng có thể xoá, trừ các cột bắt buộc.`,
  'File chỉ thêm người mới, không sửa người đã có trong cây.',
  'Người trong file liên hệ với nhau bằng mã. Muốn nối với người đã có trong cây thì dùng mã P của họ, ví dụ P12.',
  'Nên kiểm tra thử (dryRun) trước khi nhập thật: hệ thống báo lỗi theo từng dòng và cho biết từng ngày được hiểu thế nào.',
];

const DATE_HELP: [string, string][] = [
  ['15/3/1890', 'Ngày/tháng/năm, dương lịch'],
  ['3/1890 hoặc 1890', 'Chỉ biết tháng hoặc năm'],
  ['15/3/1890 âm', 'Âm lịch: thêm chữ "âm" ở cuối'],
  ['10/2 nhuận/1890 âm', 'Tháng nhuận âm lịch'],
  ['khoảng 1890, trước 1890, sau 1890', 'Không biết chính xác'],
  ['1890-1895', 'Trong khoảng hai năm'],
];

const helpRows = (): Cell[][] => {
  const title = (value: string): Cell[] => [{ value, fontWeight: 'bold' }];
  const wrapped = (value: string): Cell => ({ value, wrap: true });
  return [
    title('Cách nhập'),
    ...HELP.map((line) => [{ value: line, wrap: true, columnSpan: 2 }, null]),
    [],
    title('Các cột'),
    ...COLUMNS.map((column) => [
      { value: column.header },
      wrapped(column.help),
    ]),
    [],
    title('Cách ghi ngày'),
    ...DATE_HELP.map((line) => line.map(wrapped)),
    [{ value: 'Không ghi năm can chi (Canh Dần): hãy đổi ra số năm.' }],
  ];
};

const peopleSheet = (sheet: string, rows: Cell[][]): Sheet<FileContent> => ({
  sheet,
  data: [header(), ...rows],
  columns: COLUMNS.map(({ width }) => ({ width })),
  stickyRowsCount: 1,
});

/** The empty file an admin fills in, with its instructions and an example. */
export const importTemplate = (): Promise<Buffer> =>
  writeWorkbook(
    [
      peopleSheet(PEOPLE_SHEET, [COLUMNS.map(() => textCell())]),
      {
        sheet: HELP_SHEET,
        data: helpRows(),
        columns: [{ width: 34 }, { width: 100 }],
      },
      peopleSheet(
        EXAMPLE_SHEET,
        EXAMPLE.map((person) =>
          SHEET_COLUMNS.map(({ key }) => textCell(person[key])),
        ),
      ),
    ],
    { features: [peopleSheets] },
  ).toBuffer();
