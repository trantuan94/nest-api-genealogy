import { Controller, Get, Header, StreamableFile } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiProduces, ApiTags } from '@nestjs/swagger';
import { todayInVietnam } from '../events/event-date.js';
import { XLSX } from '../imports/people-sheet.js';
import { PersonPolicy } from '../people/person.policy.js';
import { AuthThrottle } from '../throttling/throttles.js';
import type { User } from '../users/user.js';
import { ExportsService } from './exports.service.js';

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
  @AuthThrottle({ perAccount: 'user' })
  @ApiProduces(XLSX)
  @Header('Cache-Control', 'no-store')
  async excel(@CurrentUser() user: User): Promise<StreamableFile> {
    const { year, month, day } = todayInVietnam(new Date());
    const date = [year, month, day]
      .map((part) => String(part).padStart(2, '0'))
      .join('-');
    return new StreamableFile(await this.exports.excel(user.id), {
      type: XLSX,
      disposition: `attachment; filename="gia-pha-${date}.xlsx"`,
    });
  }
}
