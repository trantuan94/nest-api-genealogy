import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequestId } from '../logging/request-id.decorator.js';
import { PeopleService } from '../people/people.service.js';
import {
  type HistoryQuery,
  historySchema,
  personIdSchema,
} from '../people/people.schemas.js';
import { PersonPolicy } from '../people/person.policy.js';
import { unionIdSchema } from '../tree/tree.schemas.js';
import type { User } from '../users/user.js';
import { toEventResponse, withoutBirthDay } from './event-response.js';
import {
  type CreateEvent,
  createEventSchema,
  eventIdSchema,
  type UpdateEvent,
  updateEventSchema,
} from './events.schemas.js';
import { EventsService } from './events.service.js';

/**
 * Births, deaths and burials of people; marriages and divorces of unions.
 * Members read — a living person's birth by its year alone — editors write.
 */
@ApiTags('events')
@ApiBearerAuth()
@Controller()
export class EventsController {
  constructor(
    private readonly events: EventsService,
    private readonly people: PeopleService,
    private readonly policy: PersonPolicy,
  ) {}

  /** A person's events, oldest first */
  @Can(PersonPolicy, 'read')
  @Get('people/:id/events')
  async ofPerson(
    @CurrentUser() user: User,
    @Param('id', { schema: personIdSchema }) id: string,
  ) {
    const { person, events } = await this.events.ofPerson(id);
    const mayRead = this.policy.readSensitive(user, person);
    return events.map((event) => toEventResponse(event, mayRead));
  }

  /**
   * Record a birth, death or burial
   *
   * @remarks At most one birth and one death; recording a death marks the
   * person no longer living. A death before the birth, both known to the
   * day, is a 400.
   */
  @Can(PersonPolicy, 'edit')
  @Post('people/:id/events')
  async createOnPerson(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: personIdSchema }) id: string,
    @Body({ schema: createEventSchema }) body: CreateEvent,
  ) {
    return toEventResponse(
      await this.events.create({ personId: id }, body, {
        actorId: user.id,
        requestId,
      }),
      true,
    );
  }

  /** A union's events, oldest first */
  @Can(PersonPolicy, 'read')
  @Get('unions/:id/events')
  async ofUnion(@Param('id', { schema: unionIdSchema }) id: string) {
    return (await this.events.ofUnion(id)).map((event) =>
      toEventResponse(event, true),
    );
  }

  /** Record a marriage or divorce: at most one of each */
  @Can(PersonPolicy, 'edit')
  @Post('unions/:id/events')
  async createOnUnion(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: unionIdSchema }) id: string,
    @Body({ schema: createEventSchema }) body: CreateEvent,
  ) {
    return toEventResponse(
      await this.events.create({ unionId: id }, body, {
        actorId: user.id,
        requestId,
      }),
      true,
    );
  }

  /** One event */
  @Can(PersonPolicy, 'read')
  @Get('events/:id')
  async get(
    @CurrentUser() user: User,
    @Param('id', { schema: eventIdSchema }) id: string,
  ) {
    const { event, person } = await this.events.get(id);
    return toEventResponse(
      event,
      !person || this.policy.readSensitive(user, person),
    );
  }

  /** Change an event's date (whole), place or notes */
  @Can(PersonPolicy, 'edit')
  @Patch('events/:id')
  async update(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: eventIdSchema }) id: string,
    @Body({ schema: updateEventSchema }) body: UpdateEvent,
  ) {
    return toEventResponse(
      await this.events.update(id, body, { actorId: user.id, requestId }),
      true,
    );
  }

  /**
   * Delete an event
   *
   * @remarks Deleting a death leaves the person marked dead.
   */
  @Can(PersonPolicy, 'edit')
  @Delete('events/:id')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: eventIdSchema }) id: string,
  ) {
    await this.events.remove(id, { actorId: user.id, requestId });
  }

  /** An event's history, newest first; kept after it is deleted */
  @Can(PersonPolicy, 'read')
  @Get('events/:id/history')
  async history(
    @CurrentUser() user: User,
    @Param('id', { schema: eventIdSchema }) id: string,
    @Query({ schema: historySchema }) query: HistoryQuery,
  ) {
    const page = await this.events.history(id, query);
    // Read as the event is: 404 once its person is deleted (an admin
    // excepted, as for the person's own history), and a birth's day hidden.
    const personId = page.data
      .flatMap((revision) => [revision.before, revision.after])
      .map((state) => state?.['personId'])
      .find((id) => typeof id === 'string');
    let mayRead = true;
    if (typeof personId === 'string') {
      const person = await this.people.get(
        personId,
        this.policy.remove(user) ? 'any' : 'live',
      );
      mayRead = this.policy.readSensitive(user, person);
    }
    return {
      ...page,
      data: page.data.map((revision) => ({
        ...revision,
        before: revision.before && withoutBirthDay(revision.before, mayRead),
        after: revision.after && withoutBirthDay(revision.after, mayRead),
        createdAt: revision.createdAt.toISOString(),
      })),
    };
  }
}
