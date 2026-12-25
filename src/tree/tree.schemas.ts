import { z } from 'zod';
import { createPersonSchema } from '../people/people.schemas.js';
import { LINEAGES } from '../people/people.table.js';
import { MAX_GRAPH_DEPTH } from './tree.repository.js';
import {
  CHILD_RELATIONS,
  MAX_BIRTH_ORDER,
  MAX_UNION_ORDER,
} from './unions.table.js';

export const unionIdSchema = z.uuid();

const orderSchema = z.int().min(1).max(MAX_UNION_ORDER);
const birthOrderSchema = z.int().min(1).max(MAX_BIRTH_ORDER).nullable();

export const createUnionSchema = z
  .strictObject({
    partnerAId: z.uuid(),
    partnerBId: z.uuid().nullable().default(null),
    order: orderSchema.default(1),
  })
  .refine((union) => union.partnerAId !== union.partnerBId, {
    message: 'A union needs two different people',
    path: ['partnerBId'],
  });
export type CreateUnion = z.infer<typeof createUnionSchema>;

/** `partnerBId` only fills a partner not yet recorded; it never replaces one. */
export const updateUnionSchema = z
  .strictObject({ order: orderSchema, partnerBId: z.uuid() })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'Nothing to change',
  });
export type UpdateUnion = z.infer<typeof updateUnionSchema>;

export const putChildSchema = z.strictObject({
  relation: z.enum(CHILD_RELATIONS).default('birth'),
  birthOrder: birthOrderSchema.default(null),
});
export type PutChild = z.infer<typeof putChildSchema>;

/**
 * A new person, without a generation (the tree gives it one) and with a
 * lineage only when the editor overrides the suggestion.
 */
const newRelativeSchema = createPersonSchema
  .omit({ generation: true, lineage: true })
  .extend({ lineage: z.enum(LINEAGES).optional() });

export const newChildSchema = newRelativeSchema.extend({
  /** Which of the parent's unions; needed only when there are several. */
  unionId: z.uuid().optional(),
  relation: z.enum(CHILD_RELATIONS).default('birth'),
  birthOrder: birthOrderSchema.default(null),
});
export type NewChild = z.infer<typeof newChildSchema>;

export const newSpouseSchema = newRelativeSchema.extend({
  order: orderSchema.default(1),
});
export type NewSpouse = z.infer<typeof newSpouseSchema>;

export const graphQuerySchema = z.strictObject({
  depth: z.coerce.number().int().min(1).max(MAX_GRAPH_DEPTH).default(3),
});
export type GraphQuery = z.infer<typeof graphQuerySchema>;
