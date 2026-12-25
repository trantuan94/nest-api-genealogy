import {
  type ExportEvent,
  type ExportPerson,
  type ExportTree,
  grouped,
  nameAndCode,
  sorted,
} from './export-tree.js';
import { describeDate, writeDateText } from '../events/date-text.js';
import {
  type ColumnKey,
  DEAD_TEXT,
  EVENT_COLUMNS,
  GENDER_TEXT,
  headerOf,
  NAME_COLUMNS,
  RELATION_TEXT,
} from './sheet-columns.js';
import { personCodeOf } from '../people/person-code.js';
import type { PersonName } from '../people/person.js';
import type { NameKind } from '../people/people.table.js';
import { parentsIn } from '../tree/parents.js';

/**
 * A person as a row of the import's sheet, undefined where a cell is blank.
 * Every column is named: one that is not written here does not compile.
 */
export type ExportRow = Record<ColumnKey, string | undefined>;

type NameColumn = 'name' | 'han' | (typeof NAME_COLUMNS)[number];
type EventColumn = (typeof EVENT_COLUMNS)[number][number];

export interface ExportedPerson {
  person: ExportPerson;
  row: ExportRow;
  /** What is recorded and has no column, a line each. */
  other: string[];
}

/** A couple as one row says it: `on` is the row's person, `of` the other. */
interface Couple {
  on: string;
  of: ExportPerson;
  order: number | null;
}

const NAME_TEXT: Record<NameKind, string> = {
  birth: 'tên khai sinh',
  common: 'tên thường gọi',
  taboo: 'tên húy',
  courtesy: 'tên tự',
  pen: 'tên hiệu',
  posthumous: 'tên thụy',
  religious: 'pháp danh',
};
const nameColumns = (names: PersonName[]) => {
  const row: Pick<ExportRow, NameColumn> = {
    name: undefined,
    han: undefined,
    taboo: undefined,
    courtesy: undefined,
    pen: undefined,
    posthumous: undefined,
    religious: undefined,
  };
  const other: string[] = [];
  for (const name of names) {
    const kind = NAME_TEXT[name.kind];
    const han = name.hanValue === null ? '' : ` (${name.hanValue})`;
    const column = NAME_COLUMNS.find((key) => key === name.kind);
    if (name.isPrimary) {
      row.name = name.value;
      row.han = name.hanValue ?? undefined;
      if (name.kind !== 'birth') other.push(`Cột Tên là ${kind}`);
    } else if (column && row[column] === undefined) {
      row[column] = name.value;
      if (han) other.push(`Chữ Hán của ${kind}: ${name.hanValue}`);
    } else {
      other.push(`Có ${kind} khác: ${name.value}${han}`);
    }
  }
  return { row, other };
};

const eventColumns = (events: ExportEvent[]) => {
  const row: Pick<ExportRow, EventColumn> = {
    birth: undefined,
    birthPlace: undefined,
    death: undefined,
    deathPlace: undefined,
    burial: undefined,
    burialPlace: undefined,
  };
  const other: string[] = [];
  for (const [kind, placeKey] of EVENT_COLUMNS) {
    const label = headerOf(kind);
    for (const [index, event] of events
      .filter((one) => one.kind === kind)
      .entries()) {
      if (index === 0) {
        row[kind] = writeDateText(event);
        row[placeKey] = event.place ?? undefined;
        if (event.yearTo !== null && event.month !== null) {
          other.push(`${label}: ${describeDate(event)}`);
        }
      } else {
        const place = event.place === null ? '' : `, ${event.place}`;
        other.push(`${label} lần khác: ${writeDateText(event)}${place}`);
      }
      if (event.notes !== null) other.push(`Về ${label}: ${event.notes}`);
    }
  }
  return { row, other };
};

/**
 * The live people as the import's sheet has them, in the same words, so that
 * a row sent back unchanged reads as nothing new. What a sheet of one row a
 * person cannot hold goes to `other`.
 */
export const exportPeople = (tree: ExportTree): ExportedPerson[] => {
  const byId = new Map(tree.people.map((person) => [person.id, person]));
  const live = (id: string | null) => (id === null ? undefined : byId.get(id));
  const eventsOf = grouped(tree.events, (event) => [event.personId]);
  const parentsOf = parentsIn(tree);

  /** Each couple on one row: of whoever married in, or else the second named. */
  const couplesOn = grouped(
    tree.unions.flatMap((union): Couple[] => {
      const a = live(union.partnerAId);
      const b = live(union.partnerBId);
      if (!a || !b) return [];
      const swapped = a.lineage === 'spouse' && b.lineage !== 'spouse';
      return swapped
        ? // The order ranks a's unions, and says nothing of b's.
          [{ on: a.id, of: b, order: null }]
        : [{ on: b.id, of: a, order: union.order }];
    }),
    (couple) => [couple.on],
  );

  return sorted(tree.people).map((person) => {
    const names = nameColumns(person.names);
    const events = eventColumns(eventsOf.get(person.id) ?? []);
    const [family, ...otherFamilies] = parentsOf(person.id);
    const [couple, ...otherCouples] = couplesOn.get(person.id) ?? [];
    const row: ExportRow = {
      code: personCodeOf(person.number),
      surname: person.surname,
      ...names.row,
      gender: GENDER_TEXT[person.gender],
      generation: person.generation?.toString(),
      dead: person.isLiving ? undefined : DEAD_TEXT,
      hometown: person.hometown ?? undefined,
      bio: person.bio ?? undefined,
      notes: person.notes ?? undefined,
      address: person.address ?? undefined,
      contact: person.contact ?? undefined,
      father: family?.father && personCodeOf(family.father.number),
      mother: family?.mother && personCodeOf(family.mother.number),
      relation: family && RELATION_TEXT[family.relation],
      birthOrder: family?.birthOrder?.toString(),
      spouseOf: couple && personCodeOf(couple.of.number),
      spouseOrder: couple?.order?.toString(),
      ...events.row,
    };
    const other = [
      ...names.other,
      ...events.other,
      ...otherFamilies.map(
        ({ relation, parents }) =>
          `Con ${RELATION_TEXT[relation].toLowerCase()} của ${parents.map(nameAndCode).join(' và ')}`,
      ),
      ...otherCouples.map(
        ({ of }) => `Cũng là vợ/chồng của ${nameAndCode(of)}`,
      ),
    ];
    return { person, row, other };
  });
};
