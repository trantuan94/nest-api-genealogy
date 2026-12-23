import { z } from 'zod';
import {
  GENDERS,
  LINEAGES,
  MAX_GENERATION,
  NAME_KINDS,
} from './people.table.js';

export const personIdSchema = z.uuid();

/** Optional free text: trimmed, and an empty string recorded as nothing. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null)
    .nullable()
    .optional();

const generationSchema = z.int().min(1).max(MAX_GENERATION);

export const MAX_NAMES = 20;

export const personNameSchema = z.strictObject({
  kind: z.enum(NAME_KINDS),
  value: z.string().trim().min(1).max(100),
  hanValue: optionalText(100),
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
  surname: z.string().trim().min(1).max(50),
  gender: z.enum(GENDERS),
  lineage: z.enum(LINEAGES),
  generation: generationSchema.nullable(),
  isLiving: z.boolean(),
  hometown: optionalText(200),
  bio: optionalText(5000),
  notes: optionalText(5000),
  address: optionalText(500),
  contact: optionalText(500),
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

export const replaceNamesSchema = z.strictObject({ names: personNamesSchema });
export type ReplaceNames = z.infer<typeof replaceNamesSchema>;

const pageFields = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

export const listPeopleSchema = z.strictObject({
  ...pageFields,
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
