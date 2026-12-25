import { isExactlyBefore, todayInVietnam } from '../events/event-date.js';
import type { PersonEventKind } from '../events/events.table.js';
import {
  personCodeOf,
  personNumberOf,
  resemblesPersonCode,
} from '../people/person-code.js';
import {
  type Gender,
  type Lineage,
  MAX_GENERATION,
} from '../people/people.table.js';
import {
  computeGenerations,
  suggestChildLineage,
  suggestPartnerLineage,
} from '../tree/generations.js';
import { type ChildRelation, MAX_UNION_ORDER } from '../tree/unions.table.js';
import { findLoops } from './loops.js';
import { type ColumnKey, headerOf, normalized } from './sheet-columns.js';
import type {
  RecordedRow,
  RowNote,
  SheetEvent,
  SheetPerson,
} from './sheet-rows.js';

export interface TreeMember {
  id: string;
  number: number;
  fullName: string;
  gender: Gender;
  lineage: Lineage;
  generation: number | null;
  isDeleted: boolean;
  birthYear: number | null;
}

export interface UnionShape {
  id: string;
  partnerAId: string;
  partnerBId: string | null;
  order: number;
}

export interface ChildLink {
  unionId: string;
  childId: string;
  relation: ChildRelation;
  birthOrder: number | null;
}

/** The tree an import is added to, deleted people included. */
export interface CurrentTree {
  people: TreeMember[];
  unions: UnionShape[];
  children: ChildLink[];
}

export interface PlannedPerson {
  id: string;
  sheet: SheetPerson;
  gender: Gender;
  lineage: Lineage;
  generation: number | null;
}

export interface PlannedEvent extends SheetEvent {
  personId: string;
  kind: PersonEventKind;
}

/** Someone who may be recorded twice: in the tree already, or in the file. */
export interface LikelyDuplicate {
  row: number;
  code: string;
  fullName: string;
  /** The code of the person already in the tree, or the other row's. */
  sameAs: string;
  sameAsRow: number | null;
}

export interface ImportPlan {
  errors: RowNote[];
  warnings: RowNote[];
  duplicates: LikelyDuplicate[];
  people: PlannedPerson[];
  /** The unions to create; a child may also be linked to one of the tree's. */
  unions: UnionShape[];
  children: ChildLink[];
  events: PlannedEvent[];
  /** The people already in the tree that the new ones are linked to. */
  linkedTo: string[];
}

const LONG_AGO_YEARS = 100;

/** The columns that decide a person's generation. */
const PLACING_COLUMNS = [
  'father',
  'mother',
  'relation',
  'spouseOf',
  'generation',
] as const satisfies ColumnKey[];

/** The columns that say how people are related, and in which order. */
const LINK_COLUMNS = [
  ...PLACING_COLUMNS,
  'code',
  'birthOrder',
  'spouseOrder',
] as const satisfies ColumnKey[];

const fullNameOfRow = (row: SheetPerson) =>
  `${row.surname} ${row.names.find((name) => name.isPrimary)!.value}`;

/** Anyone a row can point at: someone new, or someone of the tree. */
type Someone =
  | { id: string; sheet: SheetPerson; member?: undefined }
  | { id: string; member: TreeMember; sheet?: undefined };

/** A cell's text for telling whether it was edited: spacing aside. */
const comparable = (text: string) =>
  text.normalize('NFC').trim().replace(/\s+/g, ' ');

const noOneCalled = (code: string) =>
  personNumberOf(code) === undefined
    ? `Mã ${code} chưa đúng cách ghi: mã của người đã có là P kèm số, viết liền, như P12`
    : `Không có ai mang mã ${code} trong cây (mã dạng P kèm số chỉ dùng cho người đã có)`;

const coupleKey = (a: string, b: string) => [a, b].sort().join(' ');

/**
 * Turns the sheet's rows into what is to be written, looking every code up
 * in the file and the tree. Pure: it writes nothing, and guesses nothing —
 * what a row leaves out stays unknown, with a warning where that is likely
 * a slip (ADR-0010). `errors` empty means the plan can be written; with any,
 * lineages and generations are only what the links that hold give.
 */
export const planImport = (input: {
  rows: SheetPerson[];
  /** The rows of people already in the tree, to skip. */
  recorded?: RecordedRow[];
  /** Those people as the export writes them now, by their number. */
  exported?: Map<number, Partial<Record<ColumnKey, string>>>;
  tree: CurrentTree;
  newId: () => string;
  now: Date;
}): ImportPlan => new Planner(input).plan();

class Planner {
  private readonly errors: RowNote[] = [];
  private readonly warnings: RowNote[] = [];

  private readonly members: Map<string, TreeMember>;
  private readonly byNumber: Map<number, TreeMember>;
  private readonly added: { id: string; sheet: SheetPerson }[] = [];
  private readonly byCode = new Map<string, Someone>();
  private readonly byId = new Map<string, Someone>();

  private readonly fatherOf = new Map<string, Someone>();
  private readonly motherOf = new Map<string, Someone>();
  private readonly spouseOf = new Map<string, Someone>();
  private readonly genders = new Map<string, Gender>();

  private readonly couples = new Map<string, UnionShape>();
  private readonly alone = new Map<string, UnionShape>();
  private readonly unionsOf = new Map<string, UnionShape[]>();
  private readonly unions: UnionShape[] = [];
  private readonly children: ChildLink[] = [];
  private readonly lineages = new Map<string, Lineage>();
  /** The cells that cannot be relied on: misread, or leading nowhere. */
  private readonly wrong = new Map<SheetPerson, Set<ColumnKey>>();
  /** The codes of more than one row: whom they mean is not known. */
  private readonly repeated = new Set<string>();
  /** Those who are their own ancestor. */
  private readonly looped = new Set<string>();

  constructor(private readonly input: Parameters<typeof planImport>[0]) {
    const { people, unions } = input.tree;
    this.members = new Map(people.map((person) => [person.id, person]));
    this.byNumber = new Map(people.map((person) => [person.number, person]));
    for (const union of unions) this.addToIndex(union);
    for (const sheet of input.rows) {
      this.wrong.set(sheet, new Set(sheet.misread));
    }
  }

  plan(): ImportPlan {
    this.readCodes();
    this.lookUpRelatives();
    this.refuseLoops();
    // Every error so far is of a code or a parent, so of a link.
    const areLinksWhole =
      this.errors.length === 0 &&
      !this.input.rows.some((sheet) => this.isWrong(sheet, ...LINK_COLUMNS));
    // The rest is checked all the same, so that every error is told at once.
    // But a link that is wrong may have meant anyone: what is merely likely of
    // how people are related may only come of that, and is not told.
    const told = this.warnings.length;
    this.makeUnions();
    const people = this.placePeople();
    this.checkBirthOrders();
    if (!areLinksWhole) this.warnings.length = told;
    this.checkLiving();
    return this.result(people);
  }

  private result(people: PlannedPerson[]): ImportPlan {
    const linked = new Set<string>();
    for (const relatives of [this.fatherOf, this.motherOf, this.spouseOf]) {
      for (const someone of relatives.values()) {
        if (someone.member) linked.add(someone.id);
      }
    }
    const byRow = (a: RowNote, b: RowNote) => a.row - b.row;
    return {
      errors: this.errors.sort(byRow),
      warnings: this.warnings.sort(byRow),
      duplicates: this.findDuplicates(),
      people,
      unions: this.unions,
      children: this.children,
      events: this.added.flatMap(({ id, sheet }) =>
        (['birth', 'death', 'burial'] as const).flatMap((kind) => {
          const event = sheet[kind];
          return event ? [{ personId: id, kind, ...event }] : [];
        }),
      ),
      linkedTo: [...linked].sort(),
    };
  }

  private note(
    notes: RowNote[],
    sheet: SheetPerson,
    column: ColumnKey | null,
    message: string,
  ) {
    notes.push({
      row: sheet.row,
      code: sheet.code || null,
      column: column && headerOf(column),
      message,
    });
  }

  private fail(sheet: SheetPerson, column: ColumnKey | null, message: string) {
    this.note(this.errors, sheet, column, message);
    if (column) this.distrust(sheet, column);
  }

  private distrust(sheet: SheetPerson, column: ColumnKey) {
    this.wrong.get(sheet)!.add(column);
  }

  /** Whether any of these cells of the row cannot be relied on. */
  private isWrong(sheet: SheetPerson, ...columns: ColumnKey[]): boolean {
    const wrong = this.wrong.get(sheet)!;
    return columns.some((column) => wrong.has(column));
  }

  private warn(sheet: SheetPerson, column: ColumnKey | null, message: string) {
    this.note(this.warnings, sheet, column, message);
  }

  // --- Codes -------------------------------------------------------------

  private readCodes() {
    for (const row of this.input.recorded ?? []) this.skip(row);
    for (const sheet of this.input.rows) {
      const someone = { id: this.input.newId(), sheet };
      this.added.push(someone);
      this.byId.set(someone.id, someone);
      // Blank: the reader has already said so.
      if (sheet.code === '') continue;
      const key = normalized(sheet.code);
      const other = this.byCode.get(key);
      if (other) {
        this.fail(sheet, 'code', `Mã này đã dùng ở dòng ${other.sheet!.row}`);
        this.repeated.add(key);
      } else {
        this.byCode.set(key, someone);
      }
    }
  }

  /** Says what of the row will not be imported, if any of it is new. */
  private skip({ row, code, written }: RecordedRow) {
    const note = (notes: RowNote[], message: string) =>
      notes.push({ row, code, column: headerOf('code'), message });
    const member = this.byNumber.get(personNumberOf(code) ?? 0);
    if (!member) {
      note(this.errors, noOneCalled(code));
      return;
    }
    if (member.isDeleted) {
      note(
        this.warnings,
        `${code} (${member.fullName}) đã bị xoá khỏi cây: bỏ qua dòng này`,
      );
      return;
    }
    const known = this.input.exported?.get(member.number) ?? {};
    const edited = (Object.keys(written) as ColumnKey[]).filter(
      (key) =>
        key !== 'code' &&
        comparable(written[key] ?? '') !== comparable(known[key] ?? ''),
    );
    if (edited.length === 0) return;
    note(
      this.warnings,
      `${member.fullName} (${personCodeOf(member.number)}) đã có trong cây: bỏ qua dòng này, kể cả chỗ khác với trong cây (${edited.map(headerOf).join(', ')})`,
    );
  }

  private memberCalled(
    code: string,
  ):
    | { member: TreeMember; problem?: never }
    | { problem: string; member?: never } {
    const number = personNumberOf(code);
    const member = number === undefined ? undefined : this.byNumber.get(number);
    if (!member) {
      return {
        problem: noOneCalled(code),
      };
    }
    return member.isDeleted
      ? { problem: `${code} (${member.fullName}) đã bị xoá khỏi cây` }
      : { member };
  }

  private lookUp(sheet: SheetPerson, column: ColumnKey, code: string | null) {
    if (code === null) return undefined;
    if (resemblesPersonCode(code)) {
      const { member, problem } = this.memberCalled(code);
      if (problem) this.fail(sheet, column, problem);
      return member && { id: member.id, member };
    }
    const key = normalized(code);
    if (this.repeated.has(key)) {
      this.distrust(sheet, column);
      return undefined;
    }
    const found = this.byCode.get(key);
    if (!found) this.fail(sheet, column, `Không có dòng nào mang mã ${code}`);
    return found;
  }

  private lookUpRelatives() {
    for (const { id, sheet } of this.added) {
      const another = (column: 'father' | 'mother' | 'spouseOf') => {
        const someone = this.lookUp(sheet, column, sheet[column]);
        if (someone?.id !== id) return someone;
        this.fail(sheet, column, 'Là chính người này');
        return undefined;
      };
      const isOneParent =
        sheet.father !== null &&
        sheet.mother !== null &&
        normalized(sheet.father) === normalized(sheet.mother);
      const father = another('father');
      const mother = isOneParent ? undefined : another('mother');
      const spouse = another('spouseOf');
      if (father) {
        this.fatherOf.set(id, father);
        this.settleGender(sheet, father, 'father');
      }
      if (isOneParent) {
        this.fail(sheet, 'mother', 'Cha và Mẹ là cùng một người');
      } else if (mother) {
        this.motherOf.set(id, mother);
        this.settleGender(sheet, mother, 'mother');
      }
      if (spouse) this.spouseOf.set(id, spouse);
    }
    for (const { id, sheet } of this.added) {
      const spouse = this.spouseOf.get(id);
      if (spouse?.sheet && this.spouseOf.get(spouse.id)?.id === id) {
        // Once a couple, on the row that comes later.
        if (sheet.row > spouse.sheet.row) {
          this.fail(
            sheet,
            'spouseOf',
            `Dòng ${spouse.sheet.row} đã ghi hai người này là vợ chồng: chỉ ghi ở một dòng`,
          );
          this.spouseOf.delete(id);
        }
      }
    }
  }

  /** A father is a man and a mother a woman; a blank gender follows. */
  private settleGender(
    child: SheetPerson,
    parent: Someone,
    column: 'father' | 'mother',
  ) {
    const gender = column === 'father' ? 'male' : 'female';
    const current = this.genderOf(parent);
    if (current === gender) return;
    if (current !== 'unknown') {
      this.fail(
        child,
        column,
        `${this.nameOf(parent)} được ghi là ${column === 'father' ? 'nữ' : 'nam'}`,
      );
      return;
    }
    this.genders.set(parent.id, gender);
    if (parent.sheet && !this.isWrong(parent.sheet, 'gender')) {
      this.warn(
        parent.sheet,
        'gender',
        `Để trống: được ghi là ${column === 'father' ? 'nam, vì là cha' : 'nữ, vì là mẹ'} của người ở dòng ${child.row}`,
      );
    }
  }

  private genderOf(someone: Someone): Gender {
    return (
      this.genders.get(someone.id) ?? (someone.sheet ?? someone.member).gender
    );
  }

  private nameOf(someone: Someone): string {
    return someone.sheet
      ? fullNameOfRow(someone.sheet)
      : someone.member.fullName;
  }

  /**
   * Refuses each loop, on its first row. Only the file's own people can loop:
   * the tree's gain no parent here.
   */
  private refuseLoops() {
    const loops = findLoops(
      this.added.map(({ id }) => id),
      (id) =>
        [this.fatherOf.get(id), this.motherOf.get(id)].flatMap((parent) =>
          parent?.sheet ? [parent.id] : [],
        ),
    );
    for (const loop of loops) {
      for (const id of loop) this.looped.add(id);
      const [first, ...others] = loop
        .map((id) => this.byId.get(id)!.sheet!)
        .sort((a, b) => a.row - b.row);
      this.fail(
        first!,
        null,
        `Người này là tổ tiên của chính mình, qua dòng ${others.map(({ row }) => row).join(', ')}: xem lại cột Cha và Mẹ`,
      );
    }
  }

  // --- Unions ------------------------------------------------------------

  private addToIndex(union: UnionShape) {
    if (union.partnerBId === null) {
      if (!this.alone.has(union.partnerAId)) {
        this.alone.set(union.partnerAId, union);
      }
      return;
    }
    this.couples.set(coupleKey(union.partnerAId, union.partnerBId), union);
    for (const id of [union.partnerAId, union.partnerBId]) {
      this.unionsOf.set(id, [...(this.unionsOf.get(id) ?? []), union]);
    }
  }

  private addUnion(
    partnerAId: string,
    partnerBId: string | null,
    order: number,
  ): UnionShape {
    const union = { id: this.input.newId(), partnerAId, partnerBId, order };
    this.unions.push(union);
    this.addToIndex(union);
    return union;
  }

  /** The first rank nobody holds among `partnerAId`'s unions. */
  private freeOrder(partnerAId: string, taken: Iterable<number> = []): number {
    const used = new Set(taken);
    for (const union of this.unionsOf.get(partnerAId) ?? []) {
      if (union.partnerAId === partnerAId) used.add(union.order);
    }
    let order = 1;
    while (used.has(order)) order++;
    return order;
  }

  private makeUnions() {
    const ranked = new Map<string, number[]>();
    for (const { id, sheet } of this.added) {
      const spouse = this.spouseOf.get(id);
      if (!spouse || sheet.spouseOrder === null) continue;
      ranked.set(spouse.id, [
        ...(ranked.get(spouse.id) ?? []),
        sheet.spouseOrder,
      ]);
    }
    for (const { id, sheet } of this.added) {
      const spouse = this.spouseOf.get(id);
      if (!spouse) continue;
      if (sheet.spouseOrder !== null) {
        const same = (this.unionsOf.get(spouse.id) ?? []).some(
          (union) =>
            union.partnerAId === spouse.id && union.order === sheet.spouseOrder,
        );
        if (same) {
          this.warn(
            sheet,
            'spouseOrder',
            `${this.nameOf(spouse)} đã có một người khác ở thứ ${sheet.spouseOrder}`,
          );
        }
      }
      const order =
        sheet.spouseOrder ??
        this.freeOrder(spouse.id, ranked.get(spouse.id) ?? []);
      if (order > MAX_UNION_ORDER) {
        this.fail(sheet, 'spouseOf', `Quá ${MAX_UNION_ORDER} vợ hoặc chồng`);
      }
      this.addUnion(spouse.id, id, order);
    }
    for (const { id, sheet } of this.added) {
      const union = this.unionOfParents(id, sheet);
      if (!union) continue;
      this.children.push({
        unionId: union.id,
        childId: id,
        relation: sheet.relation,
        birthOrder: sheet.birthOrder,
      });
    }
  }

  private unionOfParents(id: string, sheet: SheetPerson) {
    const father = this.fatherOf.get(id);
    const mother = this.motherOf.get(id);
    if (father && mother) {
      const known = this.couples.get(coupleKey(father.id, mother.id));
      if (known) return known;
      const order = this.freeOrder(father.id);
      if (order > MAX_UNION_ORDER) {
        this.fail(sheet, 'mother', `Quá ${MAX_UNION_ORDER} vợ hoặc chồng`);
      }
      return this.addUnion(father.id, mother.id, order);
    }
    const only = father ?? mother;
    if (!only) return undefined;
    // Only couples are indexed here, so any union is with a partner.
    if (this.isMarried(only.id)) {
      this.warn(
        sheet,
        father ? 'mother' : 'father',
        father
          ? `Để trống mà cha (${this.nameOf(only)}) có vợ: mẹ được ghi là chưa biết`
          : `Để trống mà mẹ (${this.nameOf(only)}) có chồng: cha được ghi là chưa biết`,
      );
    }
    return this.alone.get(only.id) ?? this.addUnion(only.id, null, 1);
  }

  /** Has a partner in the tree or in the file, on whichever row it is said. */
  private isMarried(id: string): boolean {
    if ((this.unionsOf.get(id) ?? []).length > 0) return true;
    return this.added.some(
      (child) =>
        (this.fatherOf.get(child.id)?.id === id &&
          this.motherOf.has(child.id)) ||
        (this.motherOf.get(child.id)?.id === id && this.fatherOf.has(child.id)),
    );
  }

  // --- Lineage and generation --------------------------------------------

  private placePeople(): PlannedPerson[] {
    const people = this.added.map(({ id, sheet }) => ({
      id,
      sheet,
      gender: this.genderOf({ id, sheet }),
      lineage: this.lineageOf({ id, sheet }),
      generation: sheet.generation,
    }));
    const { generationOf, roots } = computeGenerations({
      people: [...this.input.tree.people, ...people],
      unions: [...this.input.tree.unions, ...this.unions],
      children: [...this.input.tree.children, ...this.children],
    });
    const unsure = this.findUnsure(generationOf);
    for (const person of people) {
      const generation = generationOf.get(person.id) ?? null;
      const { sheet } = person;
      if (generation !== null && generation > MAX_GENERATION) {
        this.fail(sheet, null, `Quá đời thứ ${MAX_GENERATION}`);
      }
      if (
        !roots.has(person.id) &&
        sheet.generation !== null &&
        sheet.generation !== generation &&
        !unsure.has(person.id)
      ) {
        this.fail(
          sheet,
          'generation',
          generation === null
            ? 'Đời của người này theo cha mẹ hoặc vợ chồng, là người chưa có đời: ghi Đời ở người đứng đầu, để trống ở đây'
            : `Tính theo cha mẹ hoặc vợ chồng thì là đời ${generation}: sửa lại, hoặc để trống`,
        );
      }
      person.generation = generation;
    }
    return people;
  }

  /** Asks relative after relative in a loop: a line may be thousands long. */
  private lineageOf(someone: Someone): Lineage {
    const knownOf = ({ id, member }: Someone) =>
      member?.lineage ?? this.lineages.get(id);
    const known = knownOf(someone);
    if (known) return known;
    const start = ({ id, sheet }: Someone) => {
      // Holds while its relatives are asked, should they lead back here.
      this.lineages.set(id, 'out');
      return { id, steps: this.findLineage(id, sheet!) };
    };
    const asking = [start(someone)];
    let answer: Lineage = 'out';
    while (asking.length > 0) {
      const { id, steps } = asking.at(-1)!;
      const { done, value } = steps.next(answer);
      if (done) {
        this.lineages.set(id, value);
        answer = value;
        asking.pop();
        continue;
      }
      const relative = knownOf(value);
      if (relative) answer = relative;
      else asking.push(start(value));
    }
    return answer;
  }

  /** Yields each relative whose lineage it needs, and is given it. */
  private *findLineage(
    id: string,
    sheet: SheetPerson,
  ): Generator<Someone, Lineage, Lineage> {
    const parents = this.parentsOf(id);
    const spouse = this.spouseOf.get(id);
    if (parents.length > 0) {
      const known: { lineage: Lineage; gender: Gender }[] = [];
      for (const parent of parents) {
        known.push({ lineage: yield parent, gender: this.genderOf(parent) });
      }
      const lineage = suggestChildLineage(known, sheet.relation);
      if (lineage === 'member' || !spouse) return lineage;
    }
    if (spouse) return suggestPartnerLineage({ lineage: yield spouse });
    if (sheet.generation !== null) return 'member';
    const partner = this.partnerPlacing(id);
    if (partner) return suggestPartnerLineage({ lineage: yield partner });
    if (this.hasChildMarriedIn(id)) {
      this.warn(
        sheet,
        null,
        'Là cha hoặc mẹ của một người dâu, rể: được ghi là người ngoài họ',
      );
      return 'out';
    }
    this.warn(
      sheet,
      null,
      'Không có cha mẹ, vợ chồng hay đời: được ghi là người trong họ, chưa xếp đời. Nếu là dâu, rể thì ghi "Vợ/chồng của"',
    );
    return 'member';
  }

  private parentsOf(id: string): Someone[] {
    return [this.fatherOf.get(id), this.motherOf.get(id)].filter(
      (parent) => parent !== undefined,
    );
  }

  /** Those whose place in the tree decides this person's. */
  private placedBy(id: string, sheet: SheetPerson): Someone[] {
    const spouse = this.spouseOf.get(id);
    const relatives = [...this.parentsOf(id), ...(spouse ? [spouse] : [])];
    if (relatives.length > 0 || sheet.generation !== null) return relatives;
    const partner = this.partnerPlacing(id);
    return partner ? [partner] : [];
  }

  /**
   * The people whose generation may be wrong only because a cell is: their
   * own, or one of a relative who decides it. One relative placed for sure is
   * enough to tell it by.
   */
  private findUnsure(
    generationOf: Map<string, number | null>,
  ): ReadonlySet<string> {
    const unsure = new Set(this.looped);
    for (const { id, sheet } of this.added) {
      if (this.isWrong(sheet, ...PLACING_COLUMNS)) unsure.add(id);
      if (this.isWrong(sheet, 'father', 'mother')) {
        // The parent it cannot name might have placed the one it does.
        for (const parent of this.parentsOf(id)) {
          if (parent.sheet && !this.hasPlace(parent)) unsure.add(parent.id);
        }
      }
    }
    if (unsure.size === 0) return unsure;

    const decides = new Map<string, { id: string; by: Someone[] }[]>();
    for (const { id, sheet } of this.added) {
      const by = this.placedBy(id, sheet);
      for (const relative of by) {
        const others = decides.get(relative.id) ?? [];
        others.push({ id, by });
        decides.set(relative.id, others);
      }
    }
    // Grows as it is read: a set gives what is added to it meanwhile.
    for (const relative of unsure) {
      for (const { id, by } of decides.get(relative) ?? []) {
        const isTold = by.some(
          (other) =>
            !unsure.has(other.id) &&
            (generationOf.get(other.id) ?? null) !== null,
        );
        if (!isTold) unsure.add(id);
      }
    }
    return unsure;
  }

  /**
   * The partner that tells how someone with nothing else recorded stands to
   * the clan: a child names both. The one who has a place of their own; else
   * the father places the mother.
   */
  private partnerPlacing(id: string): Someone | undefined {
    let husband: Someone | undefined;
    for (const child of this.added) {
      const father = this.fatherOf.get(child.id);
      const mother = this.motherOf.get(child.id);
      if (!father || !mother) continue;
      const partner =
        father.id === id ? mother : mother.id === id ? father : undefined;
      if (!partner) continue;
      if (this.hasPlace(partner)) return partner;
      if (partner === father) husband ??= father;
    }
    return husband;
  }

  private hasPlace(someone: Someone): boolean {
    return (
      someone.member !== undefined ||
      someone.sheet.generation !== null ||
      this.fatherOf.has(someone.id) ||
      this.motherOf.has(someone.id) ||
      this.spouseOf.has(someone.id)
    );
  }

  private hasChildMarriedIn(id: string): boolean {
    return this.added.some(
      (child) =>
        this.spouseOf.has(child.id) &&
        (this.fatherOf.get(child.id)?.id === id ||
          this.motherOf.get(child.id)?.id === id),
    );
  }

  // --- Likely slips ------------------------------------------------------

  private checkBirthOrders() {
    const families = new Map<string, ChildLink[]>();
    for (const child of [...this.input.tree.children, ...this.children]) {
      const family = families.get(child.unionId) ?? [];
      family.push(child);
      families.set(child.unionId, family);
    }
    for (const family of families.values()) {
      if (family.length < 2) continue;
      const added = family.flatMap((child) => {
        const sheet = this.byId.get(child.childId)?.sheet;
        return sheet ? [{ child, sheet }] : [];
      });
      const blank = added.filter(({ child }) => child.birthOrder === null);
      if (blank.length > 0) {
        this.warn(
          blank[0]!.sheet,
          'birthOrder',
          `Gia đình này có ${family.length} con, ${blank.length} người trong file chưa ghi Con thứ (dòng ${blank.map(({ sheet }) => sheet.row).join(', ')})`,
        );
      }
      for (const { child, sheet } of added) {
        const same = family.some(
          (other) =>
            other !== child &&
            child.birthOrder !== null &&
            other.birthOrder === child.birthOrder,
        );
        if (same) {
          this.warn(
            sheet,
            'birthOrder',
            `Có hai người con thứ ${child.birthOrder} trong gia đình này`,
          );
        }
      }
    }
  }

  private checkLiving() {
    const thisYear = todayInVietnam(this.input.now).year;
    const grandparents = new Set<string>();
    for (const relatives of [this.fatherOf, this.motherOf]) {
      for (const parent of relatives.values()) {
        for (const above of [this.fatherOf, this.motherOf]) {
          const grandparent = above.get(parent.id);
          if (grandparent) grandparents.add(grandparent.id);
        }
      }
    }
    for (const { id, sheet } of this.added) {
      const { birth, death } = sheet;
      if (birth && death && isExactlyBefore(death.date, birth.date)) {
        this.fail(sheet, 'death', 'Mất trước khi sinh');
      }
      if (!sheet.isLiving || this.isWrong(sheet, 'dead')) continue;
      const born = birth && (birth.date.yearTo ?? birth.date.year);
      if (born !== null && thisYear - born >= LONG_AGO_YEARS) {
        this.warn(
          sheet,
          'dead',
          `Sinh năm ${born} mà không ghi đã mất: được ghi là còn sống`,
        );
      } else if (
        born === null &&
        grandparents.has(id) &&
        !this.looped.has(id) &&
        !this.isWrong(sheet, 'birth')
      ) {
        this.warn(
          sheet,
          'dead',
          'Đã có cháu, không có năm sinh, không ghi đã mất: được ghi là còn sống',
        );
      }
    }
  }

  /** The same full name, father's name and birth year, one of them known. */
  private findDuplicates(): LikelyDuplicate[] {
    const keyOf = (
      fullName: string,
      father: string | undefined,
      birthYear: number | null,
    ) =>
      father === undefined && birthYear === null
        ? undefined
        : JSON.stringify([
            normalized(fullName),
            father === undefined ? null : normalized(father),
            birthYear,
          ]);
    const fathers = this.fatherNamesInTree();
    const seen = new Map<
      string,
      { sameAs: string; sameAsRow: number | null }
    >();
    for (const member of this.input.tree.people) {
      if (member.isDeleted) continue;
      for (const father of fathers.get(member.id) ?? [undefined]) {
        const key = keyOf(member.fullName, father, member.birthYear);
        if (!key) continue;
        seen.set(key, { sameAs: personCodeOf(member.number), sameAsRow: null });
      }
    }
    return this.added.flatMap(({ id, sheet }) => {
      const father = this.fatherOf.get(id);
      if (
        this.isWrong(sheet, 'code', 'surname', 'name', 'father', 'birth') ||
        (father?.sheet && this.isWrong(father.sheet, 'surname', 'name'))
      ) {
        return [];
      }
      const key = keyOf(
        fullNameOfRow(sheet),
        father && this.nameOf(father),
        sheet.birth?.date.year ?? null,
      );
      if (!key) return [];
      const same = seen.get(key);
      if (!same) {
        seen.set(key, { sameAs: sheet.code, sameAsRow: sheet.row });
        return [];
      }
      return [
        {
          row: sheet.row,
          code: sheet.code,
          fullName: fullNameOfRow(sheet),
          ...same,
        },
      ];
    });
  }

  /** More than one where nobody recorded which parent is the father. */
  private fatherNamesInTree(): Map<string, string[]> {
    const { unions, children } = this.input.tree;
    const byId = new Map(unions.map((union) => [union.id, union]));
    const names = new Map<string, string[]>();
    for (const child of children) {
      if (child.relation === 'step' && names.has(child.childId)) continue;
      const union = byId.get(child.unionId);
      const partners = [union?.partnerAId, union?.partnerBId].flatMap(
        (id) => (id && this.members.get(id)) || [],
      );
      const men = partners.filter(({ gender }) => gender === 'male');
      const fathers =
        men.length > 0
          ? men
          : partners.filter(({ gender }) => gender === 'unknown');
      if (fathers.length > 0) {
        names.set(
          child.childId,
          fathers.map(({ fullName }) => fullName),
        );
      }
    }
    return names;
  }
}
