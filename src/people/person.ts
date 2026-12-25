import type { people, personNames } from './people.table.js';

export type PersonRow = typeof people.$inferSelect;

/** A name as the API carries it: its row without the keys. */
export type PersonName = Pick<
  typeof personNames.$inferSelect,
  'kind' | 'value' | 'hanValue' | 'isPrimary'
>;

/** A person with its names, in their recorded order. */
export interface Person extends PersonRow {
  names: PersonName[];
}

/** The fields only an editor reads for a living person (`PersonPolicy`). */
export const SENSITIVE_FIELDS = ['address', 'contact'] as const;

/** The fields only an editor reads, of any person (`PersonPolicy`). */
export const ACCOUNT_FIELDS = ['accountId'] as const;

/** The editors' own remarks: never the person's nor a member's to read. */
export const EDITORIAL_FIELDS = ['notes'] as const;

/**
 * What a reader of one person may see beyond its public fields:
 * `sensitive` its whereabouts (`PersonPolicy.readSensitive`), `account` its
 * linked account (`PersonPolicy.readAccount`), `editorial` the editors' notes
 * on it (`PersonPolicy.readNotes`).
 */
export interface PersonVisibility {
  sensitive: boolean;
  account: boolean;
  editorial: boolean;
}

/** Surname, then the primary name: "Nguyễn" + "Văn An". */
export const fullNameOf = (person: Pick<Person, 'surname' | 'names'>) => {
  const primary = person.names.find((name) => name.isPrimary);
  return primary ? `${person.surname} ${primary.value}` : person.surname;
};
