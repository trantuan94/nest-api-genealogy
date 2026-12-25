import { z } from 'zod';
import {
  CALENDARS,
  EVENT_KINDS,
  MAX_PLACE_LENGTH,
  QUALIFIERS,
} from './events.table.js';
import { dateProblem, type RecordedDate } from './event-date.js';

export const eventIdSchema = z.uuid();

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null)
    .nullable()
    .optional();

/**
 * A recorded date. The year ranges, a day that does not exist and a leap
 * month the year lacks are refused here, as a 400 on `date`.
 */
export const recordedDateSchema = z
  .strictObject({
    calendar: z.enum(CALENDARS),
    year: z.int(),
    month: z.int().min(1).max(12).nullable().default(null),
    day: z.int().min(1).max(31).nullable().default(null),
    isLeapMonth: z.boolean().default(false),
    qualifier: z.enum(QUALIFIERS).default('exact'),
    yearTo: z.int().nullable().default(null),
  })
  .superRefine((date, context) => {
    const problem = dateProblem(date satisfies RecordedDate, new Date());
    if (problem) context.addIssue({ code: 'custom', message: problem });
  });

export const createEventSchema = z.strictObject({
  kind: z.enum(EVENT_KINDS),
  date: recordedDateSchema,
  place: optionalText(MAX_PLACE_LENGTH),
  notes: optionalText(5000),
});
export type CreateEvent = z.infer<typeof createEventSchema>;

/** A new date (whole), place or notes; the kind and the owner are fixed. */
export const updateEventSchema = createEventSchema
  .omit({ kind: true })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'Nothing to change',
  });
export type UpdateEvent = z.infer<typeof updateEventSchema>;

/** At most 366 days, both ends included; defaults to the next 30 days. */
export const MAX_ANNIVERSARY_WINDOW_DAYS = 366;

export const anniversariesSchema = z.strictObject({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
export type AnniversariesQuery = z.infer<typeof anniversariesSchema>;
