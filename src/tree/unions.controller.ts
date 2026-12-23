import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequestId } from '../logging/request-id.decorator.js';
import {
  type HistoryQuery,
  historySchema,
  personIdSchema,
} from '../people/people.schemas.js';
import { PersonPolicy } from '../people/person.policy.js';
import type { User } from '../users/user.js';
import {
  type CreateUnion,
  createUnionSchema,
  type PutChild,
  putChildSchema,
  unionIdSchema,
  type UpdateUnion,
  updateUnionSchema,
} from './tree.schemas.js';
import { toUnionSnapshot, TreeService } from './tree.service.js';
import type { Union } from './tree.repository.js';

export const toUnionResponse = (union: Union) => ({
  ...toUnionSnapshot(union),
  createdAt: union.createdAt.toISOString(),
  updatedAt: union.updatedAt.toISOString(),
});

/**
 * Unions — a couple, or a parent with no partner recorded — and their
 * children. Members read, editors change. Every change refuses a cycle and
 * recomputes generations.
 */
@ApiTags('unions')
@ApiBearerAuth()
@Controller('unions')
export class UnionsController {
  constructor(private readonly tree: TreeService) {}

  /** One union, with its children */
  @Can(PersonPolicy, 'read')
  @Get(':id')
  async get(@Param('id', { schema: unionIdSchema }) id: string) {
    return toUnionResponse(await this.tree.getUnion(id));
  }

  /** A union's history, newest first; kept after the union is deleted */
  @Can(PersonPolicy, 'read')
  @Get(':id/history')
  async history(
    @Param('id', { schema: unionIdSchema }) id: string,
    @Query({ schema: historySchema }) query: HistoryQuery,
  ) {
    const page = await this.tree.historyOf(id, query);
    return {
      ...page,
      data: page.data.map((revision) => ({
        ...revision,
        createdAt: revision.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Record a union
   *
   * @remarks `order` ranks the unions of `partnerA`: 1 for the first wife,
   * 2 for the next. 409 when the two already have one.
   */
  @Can(PersonPolicy, 'edit')
  @Post()
  async create(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Body({ schema: createUnionSchema }) body: CreateUnion,
  ) {
    return toUnionResponse(
      await this.tree.createUnion(body, { actorId: user.id, requestId }),
    );
  }

  /**
   * Change a union's order, or record the partner it lacked
   *
   * @remarks A recorded partner is never replaced: 409.
   */
  @Can(PersonPolicy, 'edit')
  @Patch(':id')
  async update(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: unionIdSchema }) id: string,
    @Body({ schema: updateUnionSchema }) body: UpdateUnion,
  ) {
    return toUnionResponse(
      await this.tree.updateUnion(id, body, { actorId: user.id, requestId }),
    );
  }

  /** Delete a union; 409 while it has children */
  @Can(PersonPolicy, 'edit')
  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: unionIdSchema }) id: string,
  ) {
    await this.tree.deleteUnion(id, { actorId: user.id, requestId });
  }

  /**
   * Make a person a child of the union, or change how
   *
   * @remarks 409 when it would make someone their own ancestor, or give a
   * person a second union they were born to.
   */
  @Can(PersonPolicy, 'edit')
  @Put(':id/children/:personId')
  async putChild(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: unionIdSchema }) id: string,
    @Param('personId', { schema: personIdSchema }) personId: string,
    @Body({ schema: putChildSchema }) body: PutChild,
  ) {
    return toUnionResponse(
      await this.tree.putChild(id, personId, body, {
        actorId: user.id,
        requestId,
      }),
    );
  }

  /** Unlink a child from the union */
  @Can(PersonPolicy, 'edit')
  @Delete(':id/children/:personId')
  @HttpCode(204)
  async removeChild(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: unionIdSchema }) id: string,
    @Param('personId', { schema: personIdSchema }) personId: string,
  ) {
    await this.tree.removeChild(id, personId, { actorId: user.id, requestId });
  }
}
