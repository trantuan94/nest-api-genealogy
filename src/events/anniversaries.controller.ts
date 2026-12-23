import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { toPersonResponse } from '../people/person-response.js';
import { PersonPolicy } from '../people/person.policy.js';
import type { User } from '../users/user.js';
import { AnniversariesService } from './anniversaries.service.js';
import { isoOf } from './event-date.js';
import {
  type AnniversariesQuery,
  anniversariesSchema,
} from './events.schemas.js';

@ApiTags('events')
@ApiBearerAuth()
@Controller('anniversaries')
export class AnniversariesController {
  constructor(
    private readonly anniversaries: AnniversariesService,
    private readonly policy: PersonPolicy,
  ) {}

  /**
   * The giỗ due between two days
   *
   * @remarks `from` and `to` are solar days (`YYYY-MM-DD`), both included,
   * at most 366 days apart; by default today (in Vietnam) and the 29 days
   * after. A giỗ is kept on the lunar day of the death — in the regular
   * month when the death was in a leap one, on the 29th when the month has
   * no 30th. A death not known to the day has none.
   */
  @Can(PersonPolicy, 'read')
  @Get()
  async list(
    @CurrentUser() user: User,
    @Query({ schema: anniversariesSchema }) query: AnniversariesQuery,
  ) {
    const { from, to, anniversaries } = await this.anniversaries.between(
      query,
      new Date(),
    );
    return {
      from: isoOf(from),
      to: isoOf(to),
      data: anniversaries.map((anniversary) => ({
        date: isoOf(anniversary.date),
        lunar: anniversary.lunar,
        yearsSince: anniversary.yearsSince,
        deathYearCanChi: anniversary.deathYearCanChi,
        death: anniversary.death,
        person: toPersonResponse(
          anniversary.person,
          this.policy.readSensitive(user, anniversary.person),
        ),
      })),
    };
  }
}
