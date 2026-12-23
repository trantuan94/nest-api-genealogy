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

/** The people of the tree and its shape: unions, children, generations. */
@Module({
  imports: [RevisionsModule],
  controllers: [PeopleController, FamilyController, UnionsController],
  providers: [
    PeopleRepository,
    PeopleService,
    PersonPolicy,
    TreeRepository,
    TreeGenerations,
    TreeService,
  ],
})
export class PeopleModule {}
