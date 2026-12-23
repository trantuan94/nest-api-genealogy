import { Module } from '@nestjs/common';
import { RevisionsModule } from '../revisions/revisions.js';
import { PeopleController } from './people.controller.js';
import { PeopleRepository } from './people.repository.js';
import { PeopleService } from './people.service.js';
import { PersonPolicy } from './person.policy.js';

@Module({
  imports: [RevisionsModule],
  controllers: [PeopleController],
  providers: [PeopleRepository, PeopleService, PersonPolicy],
})
export class PeopleModule {}
