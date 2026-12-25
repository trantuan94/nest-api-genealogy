import { Module } from '@nestjs/common';
import { RevisionsModule } from '../revisions/revisions.js';
import { PeopleController } from './people.controller.js';
import { PeopleRepository } from './people.repository.js';
import { PeopleService } from './people.service.js';
import { PersonPolicy } from './person.policy.js';
import { FamilyController } from '../tree/family.controller.js';
import { TreeGenerations } from '../tree/tree-generations.js';
import { TreeRepository } from '../tree/tree.repository.js';
import { TreeService } from '../tree/tree.service.js';
import { UnionsController } from '../tree/unions.controller.js';
import { BranchesController } from '../branches/branches.controller.js';
import { BranchesRepository } from '../branches/branches.repository.js';
import { BranchesService } from '../branches/branches.service.js';
import { AnniversariesController } from '../events/anniversaries.controller.js';
import { AnniversariesService } from '../events/anniversaries.service.js';
import { EventsController } from '../events/events.controller.js';
import { EventsRepository } from '../events/events.repository.js';
import { EventsService } from '../events/events.service.js';
import { KinshipController } from '../kinship/kinship.controller.js';
import { KinshipRepository } from '../kinship/kinship.repository.js';
import { KinshipService } from '../kinship/kinship.service.js';

/**
 * The people of the tree, its shape — unions, children, generations — and
 * what happened to them: events, and the giỗ they bring; its branches; and
 * what its people call each other.
 */
@Module({
  imports: [RevisionsModule],
  controllers: [
    PeopleController,
    FamilyController,
    UnionsController,
    EventsController,
    AnniversariesController,
    BranchesController,
    KinshipController,
  ],
  providers: [
    PeopleRepository,
    PeopleService,
    PersonPolicy,
    TreeRepository,
    TreeGenerations,
    TreeService,
    EventsRepository,
    EventsService,
    AnniversariesService,
    BranchesRepository,
    BranchesService,
    KinshipRepository,
    KinshipService,
  ],
  exports: [
    PeopleService,
    PersonPolicy,
    KinshipService,
    AnniversariesService,
    // For `ImportsModule`, which writes many people in one go.
    PeopleRepository,
    TreeRepository,
    TreeGenerations,
    EventsRepository,
    BranchesRepository,
  ],
})
export class PeopleModule {}
