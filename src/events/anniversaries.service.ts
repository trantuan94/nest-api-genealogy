import { BadRequestException, Injectable } from '@nestjs/common';
import { PeopleService } from '../people/people.service.js';
import { fullNameOf, type Person } from '../people/person.js';
import {
  anniversariesBetween,
  canChiOfYear,
  type DeathAnniversary,
  deathLunarDay,
  julianDayOf,
  type RecordedDate,
  type SolarDay,
  solarDayOf,
  todayInVietnam,
} from './event-date.js';
import { dateOf } from './event-response.js';
import { EventsRepository } from './events.repository.js';
import {
  type AnniversariesQuery,
  MAX_ANNIVERSARY_WINDOW_DAYS,
} from './events.schemas.js';

/** The days a window holds by default: today and the 29 after. */
const DEFAULT_WINDOW_DAYS = 30;

export interface Anniversary extends DeathAnniversary {
  person: Person;
  death: RecordedDate;
  deathYearCanChi: string;
}

const parseIsoDate = (iso: string): SolarDay => {
  const [year, month, day] = iso.split('-').map(Number);
  return { year: year!, month: month!, day: day! };
};

/**
 * The giỗ due in a window of solar days: one per person in the tree whose
 * death is known to the day, kept on that lunar day each year (ADR-0004).
 * A death known less precisely has none.
 */
@Injectable()
export class AnniversariesService {
  constructor(
    private readonly events: EventsRepository,
    private readonly people: PeopleService,
  ) {}

  async between(
    query: AnniversariesQuery,
    now: Date,
  ): Promise<{ from: SolarDay; to: SolarDay; anniversaries: Anniversary[] }> {
    const from = julianDayOf(
      query.from ? parseIsoDate(query.from) : todayInVietnam(now),
    );
    const to = query.to
      ? julianDayOf(parseIsoDate(query.to))
      : from + DEFAULT_WINDOW_DAYS - 1;
    if (to < from) throw new BadRequestException('"to" is before "from"');
    if (to - from + 1 > MAX_ANNIVERSARY_WINDOW_DAYS) {
      throw new BadRequestException(
        `A window is at most ${MAX_ANNIVERSARY_WINDOW_DAYS} days`,
      );
    }
    const due: (Omit<Anniversary, 'person'> & { personId: string })[] = [];
    for (const event of await this.events.deaths()) {
      const death = dateOf(event);
      const lunar = deathLunarDay(death);
      if (!lunar) continue;
      const deathYearCanChi = canChiOfYear(lunar.year);
      for (const anniversary of anniversariesBetween(lunar, from, to)) {
        due.push({
          ...anniversary,
          death,
          deathYearCanChi,
          personId: event.personId!,
        });
      }
    }
    const people = new Map(
      (
        await this.people.findLive([...new Set(due.map((d) => d.personId))])
      ).map((person) => [person.id, person]),
    );
    // `findLive` leaves out the deleted: their giỗ are not listed.
    const anniversaries = due
      .flatMap(({ personId, ...entry }) => {
        const person = people.get(personId);
        return person ? [{ ...entry, person }] : [];
      })
      .sort(
        (a, b) =>
          julianDayOf(a.date) - julianDayOf(b.date) ||
          fullNameOf(a.person).localeCompare(fullNameOf(b.person), 'vi'),
      );
    return { from: solarDayOf(from), to: solarDayOf(to), anniversaries };
  }
}
