import { z } from 'zod';
import { ORIENTATIONS, PAPERS } from './book-pdf.js';

export const bookQuerySchema = z.strictObject({
  paper: z
    .enum(PAPERS)
    .default('A4')
    .describe('A larger sheet has more columns, not larger type.'),
  orientation: z.enum(ORIENTATIONS).default('portrait'),
  branchId: z
    .uuid()
    .optional()
    .describe("Only this branch's people, its sub-branches included."),
});

export type BookQuery = z.infer<typeof bookQuerySchema>;
