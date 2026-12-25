import { Controller, Get, Header, Query, StreamableFile } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { todayInVietnam } from '../events/event-date.js';
import { XLSX } from '../imports/people-sheet.js';
import { PersonPolicy } from '../people/person.policy.js';
import { StrictThrottle } from '../throttling/throttles.js';
import type { User } from '../users/user.js';
import { bookQuerySchema, type BookQuery } from './exports.schemas.js';
import { ExportsService } from './exports.service.js';

const PDF = 'application/pdf';

/** The tree as a file. */
@ApiTags('exports')
@ApiBearerAuth()
@Controller('exports')
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  /**
   * The tree as an Excel file
   *
   * @remarks Everyone in it, with the columns an import takes. Sent back as
   * an import, the rows of people already recorded (`P12`) are skipped. It is
   * not a backup: an import cannot rebuild the tree from it.
   */
  @Get('excel')
  @Can(PersonPolicy, 'export')
  @StrictThrottle({ perAccount: 'user' })
  @ApiProduces(XLSX)
  @Header('Cache-Control', 'no-store')
  async excel(@CurrentUser() user: User): Promise<StreamableFile> {
    return new StreamableFile(await this.exports.excel(user.id), {
      type: XLSX,
      disposition: attachment('xlsx'),
    });
  }
  /**
   * The clan's book, as a PDF to print
   *
   * @remarks By generation, then an index of names and the giỗ calendar. Of
   * the living it gives only the name, gender, birth year and family; nobody's
   * notes, address or contact are in it.
   */
  @Get('pdf')
  @Can(PersonPolicy, 'read')
  @StrictThrottle({ perAccount: 'user' })
  @ApiProduces(PDF)
  @ApiNotFoundResponse({ description: 'No such branch' })
  @Header('Cache-Control', 'no-store')
  async pdf(
    @CurrentUser() user: User,
    @Query({ schema: bookQuerySchema }) query: BookQuery,
  ): Promise<StreamableFile> {
    return new StreamableFile(await this.exports.pdf(user.id, query), {
      type: PDF,
      disposition: attachment('pdf'),
    });
  }
}

const attachment = (extension: string) => {
  const { year, month, day } = todayInVietnam(new Date());
  const date = [year, month, day]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');
  return `attachment; filename="gia-pha-${date}.${extension}"`;
};
