import writeWorkbook, { type Cell } from 'write-excel-file/node';
import { peopleSheet, peopleSheets, textCell } from '../sheet/people-sheet.js';
import {
  type ColumnKey,
  PEOPLE_SHEET,
  SHEET_COLUMNS,
  type SheetColumn,
} from '../sheet/sheet-columns.js';
import { MAX_PEOPLE } from '../sheet/workbook.js';

const COLUMNS: readonly SheetColumn[] = SHEET_COLUMNS;
export const EXAMPLE_SHEET = 'Ví dụ';
const HELP_SHEET = 'Hướng dẫn';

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
  'File xuất từ hệ thống có cùng các cột này: thêm dòng mới vào đó rồi nhập lại, các dòng mã P được bỏ qua.',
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
    { features: [peopleSheets([PEOPLE_SHEET, EXAMPLE_SHEET])] },
  ).toBuffer();
