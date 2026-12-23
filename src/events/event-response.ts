import type { RecordedDate } from './event-date.js';
import type { EventRow } from './events.repository.js';

export const dateOf = (event: EventRow): RecordedDate => ({
  calendar: event.calendar,
  year: event.year,
  month: event.month,
  day: event.day,
  isLeapMonth: event.isLeapMonth,
  qualifier: event.qualifier,
  yearTo: event.yearTo,
});

/**
 * An event as an editor sees it, without timestamps: what a revision stores.
 * `sort_key` is left out — it is derived, and would tell a birthday the
 * response hides.
 */
export const toEventSnapshot = (event: EventRow) => ({
  id: event.id,
  personId: event.personId,
  unionId: event.unionId,
  kind: event.kind,
  date: dateOf(event),
  place: event.place,
  notes: event.notes,
});
export type EventSnapshot = ReturnType<typeof toEventSnapshot>;

/**
 * A birth as a reader who may not see a living person's sensitive fields
 * sees it: the year, never the month or the day — left out, not nulled, as
 * `withoutSensitive` does. Anything else passes unchanged.
 */
export const withoutBirthDay = <T extends Record<string, unknown>>(
  view: T,
  mayReadSensitive: boolean,
): T => {
  if (mayReadSensitive || view['kind'] !== 'birth') return view;
  const date = view['date'] as RecordedDate | undefined;
  if (!date) return view;
  const year = {
    calendar: date.calendar,
    year: date.year,
    qualifier: date.qualifier,
    yearTo: date.yearTo,
  };
  return { ...view, date: year };
};

export const toEventResponse = (event: EventRow, mayReadSensitive: boolean) =>
  withoutBirthDay(
    {
      ...toEventSnapshot(event),
      createdAt: event.createdAt.toISOString(),
      updatedAt: event.updatedAt.toISOString(),
    },
    mayReadSensitive,
  );
