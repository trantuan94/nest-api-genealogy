import { z } from 'zod';
import { MAX_BRANCH_ORDER } from './branches.table.js';

export const branchIdSchema = z.uuid();

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null)
    .nullable()
    .optional();

const branchFields = {
  name: z.string().trim().min(1).max(100),
  order: z.int().min(1).max(MAX_BRANCH_ORDER).nullable(),
  notes: optionalText(5000),
};

export const createBranchSchema = z.strictObject({
  founderId: z.uuid(),
  ...branchFields,
  order: branchFields.order.optional(),
});
export type CreateBranch = z.infer<typeof createBranchSchema>;

/** The name, order or notes; the founder is fixed. */
export const updateBranchSchema = z
  .strictObject(branchFields)
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'Nothing to change',
  });
export type UpdateBranch = z.infer<typeof updateBranchSchema>;
