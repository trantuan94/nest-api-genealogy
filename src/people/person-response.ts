import type { PaginatedResult } from '../database/base-pg.repository.js';
import { fullNameOf, type Person, SENSITIVE_FIELDS } from './person.js';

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
  names: person.names.map((name) => ({
    kind: name.kind,
    value: name.value,
    hanValue: name.hanValue,
    isPrimary: name.isPrimary,
  })),
});
export type PersonSnapshot = ReturnType<typeof toPersonSnapshot>;

/** Drops the sensitive fields unless the reader may see them. */
export const withoutSensitive = <T extends Record<string, unknown>>(
  view: T,
  mayReadSensitive: boolean,
): T => {
  if (mayReadSensitive) return view;
  const redacted: Record<string, unknown> = { ...view };
  for (const field of SENSITIVE_FIELDS) delete redacted[field];
  return redacted as T;
};

/**
 * A person as a response carries it, field by field. `address` and
 * `contact` are left out, not nulled, when the reader may not see them: a
 * null would claim there is nothing recorded.
 */
export const toPersonResponse = (person: Person, mayReadSensitive: boolean) =>
  withoutSensitive(
    {
      ...toPersonSnapshot(person),
      createdAt: person.createdAt.toISOString(),
      updatedAt: person.updatedAt.toISOString(),
      deletedAt: person.deletedAt?.toISOString() ?? null,
    },
    mayReadSensitive,
  );

export const toPersonPage = (
  page: PaginatedResult<Person>,
  mayReadSensitive: (person: Person) => boolean,
) => ({
  ...page,
  data: page.data.map((person) =>
    toPersonResponse(person, mayReadSensitive(person)),
  ),
});
