import { z } from 'zod';
import {
  GENDERS,
  LINEAGES,
  MAX_GENERATION,
  NAME_KINDS,
  PERSON_MAX_LENGTH,
} from './people.table.js';

export const personIdSchema = z.uuid();

/** Optional free text: trimmed, and an empty string recorded as nothing. */
const optionalText = (max: number, text = z.string().trim()) =>
  text
    .max(max)
    .transform((value) => value || null)
    .nullable()
    .optional();

/**
 * Text kept in NFC, so a search for a word as written finds it whichever
 * keyboard typed it (ADR-0012). Normalized before its length is checked.
 */
export const nfcText = () => z.string().trim().normalize('NFC');

const generationSchema = z.int().min(1).max(MAX_GENERATION);

export const MAX_NAMES = 20;

export const personNameSchema = z.strictObject({
  kind: z.enum(NAME_KINDS),
  value: nfcText().min(1).max(PERSON_MAX_LENGTH.name),
  hanValue: optionalText(PERSON_MAX_LENGTH.name, nfcText()),
  isPrimary: z.boolean().default(false),
});

/** A person's whole set of names: at least one, exactly one primary. */
export const personNamesSchema = z
  .array(personNameSchema)
  .min(1)
  .max(MAX_NAMES)
  .refine((names) => names.filter((name) => name.isPrimary).length === 1, {
    message: 'Exactly one name must be primary',
  });
export type PersonNamesInput = z.infer<typeof personNamesSchema>;

const personFields = {
  surname: nfcText().min(1).max(PERSON_MAX_LENGTH.surname),
  gender: z.enum(GENDERS),
  lineage: z.enum(LINEAGES),
  generation: generationSchema.nullable(),
  isLiving: z.boolean(),
  hometown: optionalText(PERSON_MAX_LENGTH.hometown),
  bio: optionalText(PERSON_MAX_LENGTH.bio),
  notes: optionalText(PERSON_MAX_LENGTH.notes),
  address: optionalText(PERSON_MAX_LENGTH.address),
  contact: optionalText(PERSON_MAX_LENGTH.contact),
};

export const createPersonSchema = z.strictObject({
  ...personFields,
  gender: personFields.gender.default('unknown'),
  lineage: personFields.lineage.default('member'),
  generation: personFields.generation.optional(),
  isLiving: personFields.isLiving.default(true),
  names: personNamesSchema,
});
export type CreatePerson = z.infer<typeof createPersonSchema>;

/** Any subset of the person's own fields; names change through `PUT …/names`. */
export const updatePersonSchema = z
  .strictObject(personFields)
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'Nothing to change',
  });
export type UpdatePerson = z.infer<typeof updatePersonSchema>;

/**
 * What a linked account changes of its own person (`PATCH /me/person`):
 * whereabouts, hometown and bio. Never names, generation, lineage or
 * whether the person lives: those are the tree's, and an editor's.
 */
export const ownPersonPatchSchema = z
  .strictObject({
    hometown: personFields.hometown,
    bio: personFields.bio,
    address: personFields.address,
    contact: personFields.contact,
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'Nothing to change',
  });
export type OwnPersonPatch = z.infer<typeof ownPersonPatchSchema>;

/** `PUT /users/:id/person`. */
export const linkPersonSchema = z.strictObject({ personId: personIdSchema });
export type LinkPerson = z.infer<typeof linkPersonSchema>;

export const replaceNamesSchema = z.strictObject({ names: personNamesSchema });
export type ReplaceNames = z.infer<typeof replaceNamesSchema>;

const pageFields = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

export const listPeopleSchema = z.strictObject({
  ...pageFields,
  /**
   * The starts of the words of a name ("ng an" is Nguyễn Văn An), in any
   * order, with or without the surname, or a code
   * (`P12`). A word typed without accents matches any accents ("nguyen" is
   * Nguyễn); one typed with them, đ included, only those.
   */
  searchKey: z.string().trim().max(100).optional(),
  generation: z.coerce.number().pipe(generationSchema).optional(),
  lineage: z.enum(LINEAGES).optional(),
  branch: z.uuid().optional(),
  /** The deleted instead of the living tree: an admin's. */
  deleted: z.stringbool().default(false),
  sortBy: z.enum(['generation', 'surname', 'createdAt']).optional(),
  order: z.enum(['asc', 'desc']).optional(),
});
export type ListPeople = z.infer<typeof listPeopleSchema>;

export const historySchema = z.strictObject(pageFields);
export type HistoryQuery = z.infer<typeof historySchema>;
