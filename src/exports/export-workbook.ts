import writeWorkbook, {
  type Cell,
  type Feature,
  type FileContent,
} from 'write-excel-file/node';
import type { BranchRow } from '../branches/branches.table.js';
import type { Membership } from '../branches/branch-membership.js';
import { writeDateText } from '../events/date-text.js';
import {
  headerCell,
  peopleSheet,
  peopleSheets,
  textCell,
} from '../sheet/people-sheet.js';
import {
  OTHER_HEADER,
  PEOPLE_SHEET,
  SHEET_COLUMNS,
} from '../sheet/sheet-columns.js';
import { personCodeOf } from '../people/person-code.js';
import { fullNameOf } from '../people/person.js';
import { type ExportEvent, nameAndCode } from '../sheet/export-tree.js';
import { type ExportedMarriage } from './marriages.js';
import { type ExportedPerson } from '../sheet/person-rows.js';

export const MARRIAGES_SHEET = 'Hôn nhân';
export const BRANCHES_SHEET = 'Chi';

export interface WorkbookContent {
  people: ExportedPerson[];
  marriages: ExportedMarriage[];
  branches: BranchRow[];
  membership: Membership;
}

/** What Excel holds in one cell. */
const MAX_CELL_LENGTH = 32_767;

/** The text as a cell can hold it: XML has no place for control characters. */
const cell = (value: string | null | undefined): Cell =>
  value
    ? textCell(
        value
          // oxlint-disable-next-line no-control-regex
          .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
          .slice(0, MAX_CELL_LENGTH),
      )
    : null;

/**
 * Locks the sheets nothing is read back from, without a password: a change
 * made there would go nowhere. Sorting and column widths stay free.
 */
const lockedSheets: Feature<FileContent | string> = {
  files: {
    transform: {
      'xl/worksheets/sheet{id}.xml': {
        transform: (xml, { sheet }) =>
          sheet === MARRIAGES_SHEET || sheet === BRANCHES_SHEET
            ? xml
                .replace('activePane="bottomRight"', 'activePane="bottomLeft"')
                .replace(
                  '</sheetData>',
                  '</sheetData><sheetProtection sheet="1" formatColumns="0" formatRows="0"/>',
                )
            : xml,
      },
    },
  },
};

const table = (
  sheet: string,
  columns: [header: string, width: number][],
  rows: (string | null | undefined)[][],
) => ({
  sheet,
  data: [
    columns.map(([header]) => headerCell(header)),
    ...rows.map((row) => row.map(cell)),
  ],
  columns: columns.map(([, width]) => ({ width })),
  stickyRowsCount: 1,
});

const dateAndPlace = (event: ExportEvent | undefined) => [
  event && writeDateText(event),
  event?.place,
];

const marriagesSheet = (marriages: ExportedMarriage[]) =>
  table(
    MARRIAGES_SHEET,
    [
      ['Mã', 10],
      ['Họ tên', 24],
      ['Mã vợ/chồng', 12],
      ['Họ tên vợ/chồng', 24],
      ['Thứ', 6],
      ['Kết hôn', 16],
      ['Nơi kết hôn', 18],
      ['Ly hôn', 16],
      ['Nơi ly hôn', 18],
      ['Ghi chú', 30],
    ],
    marriages.map(({ partners, order, marriage, divorce }) => [
      ...partners.flatMap((person) => [
        personCodeOf(person.number),
        fullNameOf(person),
      ]),
      String(order),
      ...dateAndPlace(marriage),
      ...dateAndPlace(divorce),
      [marriage?.notes, divorce?.notes].filter(Boolean).join('\n'),
    ]),
  );

const branchesSheet = ({ people, branches, membership }: WorkbookContent) => {
  const live = new Map(people.map(({ person }) => [person.id, person]));
  const nameOf = new Map(branches.map((branch) => [branch.id, branch.name]));
  const rows = [...branches].sort(
    (a, b) =>
      (a.order ?? Infinity) - (b.order ?? Infinity) ||
      a.name.localeCompare(b.name, 'vi'),
  );
  return table(
    BRANCHES_SHEET,
    [
      ['Tên chi', 24],
      ['Thứ tự', 8],
      ['Người lập chi', 30],
      ['Thuộc chi', 24],
      ['Số người', 10],
      ['Ghi chú', 40],
    ],
    rows.map((branch) => {
      const founder = live.get(branch.founderId);
      const parentId = membership.parentOf.get(branch.id);
      const members = [...membership.membersOf.get(branch.id)!];
      return [
        branch.name,
        branch.order?.toString(),
        founder && nameAndCode(founder),
        parentId && nameOf.get(parentId),
        String(members.filter((id) => live.has(id)).length),
        branch.notes,
      ];
    }),
  );
};

/** The tree as an Excel file: the import's sheet, and two to read. */
export const exportWorkbook = (content: WorkbookContent): Promise<Buffer> => {
  const rows = content.people.map(({ row, other }) => [
    ...SHEET_COLUMNS.map(({ key }) => cell(row[key])),
    cell(other.join('\n')),
  ]);
  return writeWorkbook(
    [
      peopleSheet(PEOPLE_SHEET, rows.length > 0 ? rows : [[textCell()]], [
        { header: OTHER_HEADER, width: 40 },
      ]),
      marriagesSheet(content.marriages),
      branchesSheet(content),
    ],
    { features: [peopleSheets([PEOPLE_SHEET]), lockedSheets] },
  ).toBuffer();
};
