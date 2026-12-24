import type { PaginatedResult } from '../database/base-pg.repository.js';
import {
  ACCOUNT_FIELDS,
  fullNameOf,
  type Person,
  SENSITIVE_FIELDS,
} from './person.js';

/**
 * A person as an editor sees it, without timestamps: what a revision stores
 * as `before` / `after`, so a history entry reads like the API.
 */
export const toPersonSnapshot = (person: Person) => ({
  id: person.id,
  surname: person.surname,
  fullName: fullNameOf(person),
  gender: person.gender,
  lineage: person.lineage,
  generation: person.generation,
  isLiving: person.isLiving,
  hometown: person.hometown,
  bio: person.bio,
  notes: person.notes,
  address: person.address,
  contact: person.contact,
  accountId: person.accountId,
  names: person.names.map((name) => ({
    kind: name.kind,
    value: name.value,
    hanValue: name.hanValue,
    isPrimary: name.isPrimary,
  })),
});
export type PersonSnapshot = ReturnType<typeof toPersonSnapshot>;

/**
 * What a reader of one person may see beyond its public fields:
 * `sensitive` its whereabouts (`PersonPolicy.readSensitive`), `account` its
 * linked account (`PersonPolicy.readAccount`).
 */
export interface PersonVisibility {
  sensitive: boolean;
  account: boolean;
}

/** An editor's view: everything. */
export const FULL_VIEW: PersonVisibility = { sensitive: true, account: true };

/**
 * Drops what the reader may not see. Left out, not nulled: a null would
 * claim there is nothing recorded.
 */
export const withoutHidden = <T extends Record<string, unknown>>(
  view: T,
  { sensitive, account }: PersonVisibility,
): T => {
  if (sensitive && account) return view;
  const redacted: Record<string, unknown> = { ...view };
  if (!sensitive) for (const field of SENSITIVE_FIELDS) delete redacted[field];
  if (!account) for (const field of ACCOUNT_FIELDS) delete redacted[field];
  return redacted as T;
};

/** A person as a response carries it, field by field. */
export const toPersonResponse = (
  person: Person,
  visibility: PersonVisibility,
) =>
  withoutHidden(
    {
      ...toPersonSnapshot(person),
      createdAt: person.createdAt.toISOString(),
      updatedAt: person.updatedAt.toISOString(),
      deletedAt: person.deletedAt?.toISOString() ?? null,
    },
    visibility,
  );

export const toPersonPage = (
  page: PaginatedResult<Person>,
  visibility: (person: Person) => PersonVisibility,
) => ({
  ...page,
  data: page.data.map((person) => toPersonResponse(person, visibility(person))),
});
