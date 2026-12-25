import type { RecordedDate } from '../events/event-date.js';
import type { EventKind } from '../events/events.table.js';
import { describeDate, writeDateText } from '../imports/date-text.js';
import {
  type ColumnKey,
  headerOf,
  NAME_COLUMNS,
} from '../imports/sheet-columns.js';
import { personCodeOf } from '../people/person-code.js';
import { fullNameOf, type Person, type PersonName } from '../people/person.js';
import type { NameKind } from '../people/people.table.js';
import type { ChildRelation } from '../tree/unions.table.js';

export type ExportPerson = Pick<
  Person,
  | 'id'
  | 'number'
  | 'surname'
  | 'names'
  | 'gender'
  | 'lineage'
  | 'generation'
  | 'isLiving'
  | 'hometown'
  | 'bio'
  | 'notes'
  | 'address'
  | 'contact'
>;

export interface ExportUnion {
  id: string;
  partnerAId: string;
  partnerBId: string | null;
  order: number;
}

export interface ExportEvent extends RecordedDate {
  personId: string | null;
  unionId: string | null;
  kind: EventKind;
  place: string | null;
  notes: string | null;
}

export interface ExportTree {
  /** The live people only; a union or a child may name one who is not. */
  people: ExportPerson[];
  unions: ExportUnion[];
  children: {
    unionId: string;
    childId: string;
    relation: ChildRelation;
    birthOrder: number | null;
  }[];
  /** Oldest first. */
  events: ExportEvent[];
}

/** A person as a row of the import's sheet; a column left out is blank. */
export type ExportRow = Partial<Record<ColumnKey, string>>;

export interface ExportedPerson {
  person: ExportPerson;
  row: ExportRow;
  /** What is recorded and has no column, a line each. */
  other: string[];
}

export interface ExportedMarriage {
  partners: [ExportPerson, ExportPerson];
  order: number;
  marriage?: ExportEvent;
  divorce?: ExportEvent;
}

/** A couple as one row says it: `on` is the row's person, `of` the other. */
interface Couple {
  on: string;
  of: ExportPerson;
  order: number | null;
}

const GENDER_TEXT = { male: 'Nam', female: 'Nữ', unknown: 'Không rõ' } as const;
const RELATION_TEXT = { birth: 'Đẻ', adopted: 'Nuôi', step: 'Riêng' } as const;
/** The parents a row names, when there are several. */
const RELATION_RANK = { birth: 0, adopted: 1, step: 2 } as const;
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

export const nameAndCode = (person: ExportPerson) =>
  `${fullNameOf(person)} (${personCodeOf(person.number)})`;

const grouped = <T>(items: T[], keysOf: (item: T) => (string | null)[]) => {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    for (const key of keysOf(item)) {
      if (key === null) continue;
      const group = groups.get(key);
      if (group) group.push(item);
      else groups.set(key, [item]);
    }
  }
  return groups;
};

/** By generation, those with none last, then as they were recorded. */
const inOrder = (a: ExportPerson, b: ExportPerson) =>
  (a.generation ?? Infinity) - (b.generation ?? Infinity) ||
  a.number - b.number;

/** `Infinity - Infinity` is NaN, which `||` passes over. */
const sorted = (people: ExportPerson[]) => [...people].sort(inOrder);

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
  const unionById = new Map(tree.unions.map((union) => [union.id, union]));
  const eventsOf = grouped(tree.events, (event) => [event.personId]);
  const linksOf = grouped(tree.children, (child) => [child.childId]);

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

  const parentsOf = (unionId: string) => {
    const union = unionById.get(unionId)!;
    const partners = [live(union.partnerAId), live(union.partnerBId)].filter(
      (partner) => partner !== undefined,
    );
    const father =
      partners.find((partner) => partner.gender === 'male') ??
      partners.find((partner) => partner.gender === 'unknown');
    return { father, mother: partners.find((partner) => partner !== father) };
  };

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

    const links = (linksOf.get(person.id) ?? [])
      .map((link) => ({ ...link, ...parentsOf(link.unionId) }))
      .filter(({ father, mother }) => father ?? mother)
      .sort((a, b) => RELATION_RANK[a.relation] - RELATION_RANK[b.relation]);
    for (const [index, link] of links.entries()) {
      const { father, mother, relation, birthOrder } = link;
      if (index === 0) {
        row.father = father && personCodeOf(father.number);
        row.mother = mother && personCodeOf(mother.number);
        row.relation = RELATION_TEXT[relation];
        row.birthOrder = birthOrder?.toString();
      } else {
        const parents = [father, mother]
          .filter((parent) => parent !== undefined)
          .map(nameAndCode);
        other.push(
          `Con ${RELATION_TEXT[relation].toLowerCase()} của ${parents.join(' và ')}`,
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

/** The couples, both live, by the first partner and the rank of the union. */
export const exportMarriages = (tree: ExportTree): ExportedMarriage[] => {
  const eventsOf = grouped(tree.events, (event) => [event.unionId]);
  const unionsOf = grouped(tree.unions, (union) => [union.partnerAId]);
  const byId = new Map(tree.people.map((person) => [person.id, person]));
  return sorted(tree.people).flatMap((person) =>
    (unionsOf.get(person.id) ?? [])
      .sort((a, b) => a.order - b.order)
      .flatMap((union) => {
        const partner = union.partnerBId && byId.get(union.partnerBId);
        if (!partner) return [];
        const events = eventsOf.get(union.id) ?? [];
        return [
          {
            partners: [person, partner] satisfies [unknown, unknown],
            order: union.order,
            marriage: events.find((event) => event.kind === 'marriage'),
            divorce: events.find((event) => event.kind === 'divorce'),
          },
        ];
      }),
  );
};
