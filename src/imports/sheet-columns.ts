import type { ChildRelation } from '../tree/unions.table.js';
import type { Gender, NameKind } from '../people/people.table.js';

/** The sheet people are read from; the first one when none has this name. */
export const PEOPLE_SHEET = 'Gia phả';

export interface SheetColumn {
  key: string;
  header: string;
  width: number;
  /** What the instructions sheet says of it. */
  help: string;
  required?: true;
  /** The choices a cell offers in the template. */
  choices?: readonly string[];
}

export const GENDER_WORDS: Record<string, Gender> = {
  nam: 'male',
  nữ: 'female',
  'không rõ': 'unknown',
};

export const RELATION_WORDS: Record<string, ChildRelation> = {
  đẻ: 'birth',
  nuôi: 'adopted',
  riêng: 'step',
};

/** What "Đã mất" is answered with. */
export const DEAD_WORDS: Record<string, boolean> = {
  x: true,
  có: true,
  rồi: true,
  'đã mất': true,
  không: false,
  'còn sống': false,
};

/** One row a person, one column a fact (ADR-0010). The order is the template's. */
export const SHEET_COLUMNS = [
  {
    key: 'code',
    header: 'Mã',
    width: 10,
    required: true,
    help: 'Bắt buộc. Tự đặt cho người mới, mỗi người một mã, ví dụ A1, A2. Mã dạng P kèm số (P12) là của người đã có trong cây.',
  },
  {
    key: 'surname',
    header: 'Họ',
    width: 12,
    required: true,
    help: 'Bắt buộc. Ví dụ: Nguyễn.',
  },
  {
    key: 'name',
    header: 'Tên',
    width: 20,
    required: true,
    help: 'Bắt buộc. Tên đệm và tên, không ghi họ. Ví dụ: Văn An.',
  },
  {
    key: 'gender',
    header: 'Giới tính',
    width: 10,
    choices: ['Nam', 'Nữ', 'Không rõ'],
    help: 'Nam, Nữ hoặc Không rõ. Để trống là không rõ.',
  },
  {
    key: 'generation',
    header: 'Đời',
    width: 6,
    help: 'Chỉ cần ghi cho người đứng đầu, không có cha mẹ trong cây (cụ tổ là 1). Đời của con cháu, dâu rể được tính tự động; nếu có ghi thì phải khớp.',
  },
  {
    key: 'dead',
    header: 'Đã mất',
    width: 8,
    help: 'Ghi x nếu đã mất mà không biết ngày. Có ngày mất hoặc an táng thì không cần ghi. Để trống là còn sống.',
  },
  { key: 'hometown', header: 'Quê quán', width: 20, help: 'Tối đa 200 ký tự.' },
  { key: 'bio', header: 'Tiểu sử', width: 30, help: 'Tối đa 5.000 ký tự.' },
  {
    key: 'notes',
    header: 'Ghi chú',
    width: 24,
    help: 'Ghi chú nội bộ. Tối đa 5.000 ký tự.',
  },
  {
    key: 'address',
    header: 'Địa chỉ',
    width: 24,
    help: 'Của người còn sống thì chỉ biên tập viên và quản trị viên xem được.',
  },
  {
    key: 'contact',
    header: 'Liên hệ',
    width: 18,
    help: 'Số điện thoại, email... Của người còn sống thì chỉ biên tập viên và quản trị viên xem được.',
  },
  { key: 'taboo', header: 'Tên húy', width: 14, help: 'Không ghi họ.' },
  { key: 'courtesy', header: 'Tên tự', width: 14, help: 'Không ghi họ.' },
  { key: 'pen', header: 'Tên hiệu', width: 14, help: 'Không ghi họ.' },
  { key: 'posthumous', header: 'Tên thụy', width: 14, help: 'Không ghi họ.' },
  { key: 'religious', header: 'Pháp danh', width: 14, help: 'Không ghi họ.' },
  {
    key: 'han',
    header: 'Chữ Hán',
    width: 12,
    help: 'Chữ Hán của cột Tên, không ghi họ.',
  },
  {
    key: 'father',
    header: 'Cha',
    width: 8,
    help: 'Mã của cha. Chỉ ghi cha thì mẹ được coi là chưa biết.',
  },
  { key: 'mother', header: 'Mẹ', width: 8, help: 'Mã của mẹ.' },
  {
    key: 'relation',
    header: 'Loại con',
    width: 9,
    choices: ['Đẻ', 'Nuôi', 'Riêng'],
    help: 'Đẻ, Nuôi hoặc Riêng (con riêng của vợ hoặc chồng). Để trống là con đẻ. Người có cả cha mẹ đẻ và cha mẹ nuôi thì chỉ ghi một bên, bên còn lại nhập sau trên hệ thống.',
  },
  {
    key: 'birthOrder',
    header: 'Con thứ',
    width: 8,
    help: 'Thứ tự trong các con: 1, 2, 3...',
  },
  {
    key: 'spouseOf',
    header: 'Vợ/chồng của',
    width: 13,
    help: 'Ghi ở dòng của con dâu, con rể: mã của người trong họ mà họ lấy. Chỉ ghi ở một dòng, không ghi ở cả hai.',
  },
  {
    key: 'spouseOrder',
    header: 'Vợ thứ',
    width: 8,
    help: '1 là vợ cả, 2 là vợ hai... Để trống thì theo thứ tự dòng trong file.',
  },
  {
    key: 'birth',
    header: 'Sinh',
    width: 16,
    help: 'Ngày sinh, xem "Cách ghi ngày".',
  },
  { key: 'birthPlace', header: 'Nơi sinh', width: 18, help: '' },
  {
    key: 'death',
    header: 'Mất',
    width: 16,
    help: 'Ngày mất, xem "Cách ghi ngày". Ngày giỗ được tính từ cột này.',
  },
  { key: 'deathPlace', header: 'Nơi mất', width: 18, help: '' },
  {
    key: 'burial',
    header: 'An táng',
    width: 16,
    help: 'Ngày an táng, xem "Cách ghi ngày".',
  },
  { key: 'burialPlace', header: 'Nơi an táng', width: 22, help: 'Mộ phần.' },
] as const satisfies readonly SheetColumn[];

/**
 * The export's own column, for people to read: what is recorded and has no
 * column of its own. Never read back.
 */
export const OTHER_HEADER = 'Khác';

export type ColumnKey = (typeof SHEET_COLUMNS)[number]['key'];

/** The columns that are a further name of the person, by its kind. */
export const NAME_COLUMNS = [
  'taboo',
  'courtesy',
  'pen',
  'posthumous',
  'religious',
] as const satisfies readonly (ColumnKey & NameKind)[];

export const DATE_COLUMNS = ['birth', 'death', 'burial'] as const;

export const headerOf = (key: ColumnKey): string =>
  SHEET_COLUMNS.find((column) => column.key === key)!.header;

/** Whether a code is of someone already in the tree: `P` and a number. */
export const isTreeCode = (code: string): boolean => /^p\s*\d+$/i.test(code);

/** How a word typed in a cell is compared: composed, lower case, one space. */
export const normalized = (text: string): string =>
  text.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
