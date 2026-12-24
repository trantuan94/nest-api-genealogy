import { Controller, Get, Param } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { personIdSchema } from '../people/people.schemas.js';
import { PersonPolicy } from '../people/person.policy.js';
import type { User } from '../users/user.js';
import { KinshipService } from './kinship.service.js';

@ApiTags('people')
@ApiBearerAuth()
@Controller('people')
export class KinshipController {
  constructor(private readonly kinship: KinshipService) {}

  /**
   * What two people call each other
   *
   * @remarks `term` is what `:id` calls `:otherId`, `reciprocalTerm` the
   * other way, by the Northern convention with vai vế; `ambiguous` when a
   * combined form stands in for an unknown seniority or gender. Null terms
   * past four generations up on either side (a direct ancestor excepted) or
   * past one marriage, with the path still given; an empty path for two
   * people the tree does not connect. `otherPaths` lists up to three other
   * ways they are related. Seniority uses only the birth dates the caller
   * may read. 400 for one person twice, 404 unless both are live.
   */
  @Can(PersonPolicy, 'read')
  @Get(':id/kinship/:otherId')
  between(
    @CurrentUser() user: User,
    @Param('id', { schema: personIdSchema }) id: string,
    @Param('otherId', { schema: personIdSchema }) otherId: string,
  ) {
    return this.kinship.between(id, otherId, user);
  }
}
