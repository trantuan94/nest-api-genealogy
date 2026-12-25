import { Module } from '@nestjs/common';
import { ExportsModule } from '../exports/exports.module.js';
import { PeopleModule } from '../people/people.module.js';
import { RevisionsModule } from '../revisions/revisions.js';
import { ImportsController } from './imports.controller.js';
import { ImportsRepository } from './imports.repository.js';
import { ImportsService } from './imports.service.js';

/** People added to the tree from a spreadsheet, and taken back out. */
@Module({
  imports: [PeopleModule, RevisionsModule, ExportsModule],
  controllers: [ImportsController],
  providers: [ImportsRepository, ImportsService],
})
export class ImportsModule {}
