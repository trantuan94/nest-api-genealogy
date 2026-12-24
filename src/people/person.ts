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

/**
 * What a reader of one person may see beyond its public fields:
 * `sensitive` its whereabouts (`PersonPolicy.readSensitive`), `account` its
 * linked account (`PersonPolicy.readAccount`).
 */
export interface PersonVisibility {
  sensitive: boolean;
  account: boolean;
}

/** Surname, then the primary name: "Nguyễn" + "Văn An". */
export const fullNameOf = (person: Pick<Person, 'surname' | 'names'>) => {
  const primary = person.names.find((name) => name.isPrimary);
  return primary ? `${person.surname} ${primary.value}` : person.surname;
};
