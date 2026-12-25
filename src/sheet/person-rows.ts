import {
  type ExportEvent,
  type ExportPerson,
  type ExportTree,
  grouped,
  nameAndCode,
  sorted,
} from './export-tree.js';
import { describeDate, writeDateText } from '../events/date-text.js';
import { type ColumnKey, headerOf, NAME_COLUMNS } from './sheet-columns.js';
import { personCodeOf } from '../people/person-code.js';
import type { PersonName } from '../people/person.js';
import type { NameKind } from '../people/people.table.js';
import { parentsIn } from '../tree/parents.js';

/** A person as a row of the import's sheet; a column left out is blank. */
export type ExportRow = Partial<Record<ColumnKey, string>>;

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

const GENDER_TEXT = { male: 'Nam', female: 'Nữ', unknown: 'Không rõ' } as const;
const RELATION_TEXT = { birth: 'Đẻ', adopted: 'Nuôi', step: 'Riêng' } as const;
const NAME_TEXT: Record<NameKind, string> = {
  birth: 'tên khai sinh',
  common: 'tên thường gọi',
  taboo: 'tên húy',
  courtesy: 'tên tự',
  pen: 'tên hiệu',
  posthumous: 'tên thụy',
  religious: 'pháp danh',
};
const EVENT_COLUMNS = [
  ['birth', 'birthPlace'],
  ['death', 'deathPlace'],
  ['burial', 'burialPlace'],
] as const;

const nameColumns = (names: PersonName[]) => {
  const row: ExportRow = {};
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
  const row: ExportRow = {};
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
    const row: ExportRow = {
      code: personCodeOf(person.number),
      surname: person.surname,
      ...names.row,
      gender: GENDER_TEXT[person.gender],
      generation: person.generation?.toString(),
      dead: person.isLiving ? undefined : 'x',
      hometown: person.hometown ?? undefined,
      bio: person.bio ?? undefined,
      notes: person.notes ?? undefined,
      address: person.address ?? undefined,
      contact: person.contact ?? undefined,
      ...events.row,
    };
    const other = [...names.other, ...events.other];

    for (const [index, pair] of parentsOf(person.id).entries()) {
      const { father, mother, relation, birthOrder } = pair;
      if (index === 0) {
        row.father = father && personCodeOf(father.number);
        row.mother = mother && personCodeOf(mother.number);
        row.relation = RELATION_TEXT[relation];
        row.birthOrder = birthOrder?.toString();
      } else {
        other.push(
          `Con ${RELATION_TEXT[relation].toLowerCase()} của ${pair.parents.map(nameAndCode).join(' và ')}`,
        );
      }
    }

    for (const [index, couple] of (couplesOn.get(person.id) ?? []).entries()) {
      if (index === 0) {
        row.spouseOf = personCodeOf(couple.of.number);
        row.spouseOrder = couple.order?.toString();
      } else {
        other.push(`Cũng là vợ/chồng của ${nameAndCode(couple.of)}`);
      }
    }
    return { person, row, other };
  });
};
