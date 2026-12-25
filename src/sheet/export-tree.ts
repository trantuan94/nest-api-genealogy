import type { RecordedDate } from '../events/event-date.js';
import type { EventKind } from '../events/events.table.js';
import { personCodeOf } from '../people/person-code.js';
import { fullNameOf, type Person } from '../people/person.js';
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

export const nameAndCode = (person: ExportPerson) =>
  `${fullNameOf(person)} (${personCodeOf(person.number)})`;

export const grouped = <T>(
  items: T[],
  keysOf: (item: T) => (string | null)[],
) => {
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
export const sorted = (people: ExportPerson[]) => [...people].sort(inOrder);
