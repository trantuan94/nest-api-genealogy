import {
  BadRequestException,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  HttpStatus,
  Res,
  UseInterceptors,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { RequestId } from '../logging/request-id.decorator.js';
import { type HistoryQuery, historySchema } from '../people/people.schemas.js';
import { PersonPolicy } from '../people/person.policy.js';
import { StrictThrottle } from '../throttling/throttles.js';
import type { User } from '../users/user.js';
import { importTemplate } from './import-template.js';
import { type ImportSummary, ImportsService } from './imports.service.js';
import { XLSX } from '../sheet/people-sheet.js';
import { MAX_FILE_BYTES } from '../sheet/workbook.js';

/** Files a window: enough for a dry run after each correction. */
const IMPORTS_PER_IP = 60;

const importQuerySchema = z.strictObject({
  /** Say what the file would do, and write nothing. */
  dryRun: z.stringbool().default(false),
  /** Import people who may be recorded already. */
  confirmDuplicates: z.stringbool().default(false),
});
type ImportQuery = z.infer<typeof importQuerySchema>;

const toImportResponse = (summary: ImportSummary) => ({
  ...summary,
  createdAt: summary.createdAt.toISOString(),
  undoneAt: summary.undoneAt?.toISOString() ?? null,
});

/** People added from a spreadsheet: an admin's. */
@ApiTags('imports')
@ApiBearerAuth()
@Can(PersonPolicy, 'import')
@Controller('imports')
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  /** The imports made, newest first */
  @Get()
  async list(@Query({ schema: historySchema }) query: HistoryQuery) {
    const page = await this.imports.list(query);
    return { ...page, data: page.data.map(toImportResponse) };
  }

  /**
   * The Excel file to fill in
   *
   * @remarks With instructions and an example on sheets of their own.
   */
  @Get('template')
  @StrictThrottle({ perIp: IMPORTS_PER_IP })
  @ApiProduces(XLSX)
  @Header('Content-Disposition', 'attachment; filename="gia-pha.xlsx"')
  async template(): Promise<StreamableFile> {
    return new StreamableFile(await importTemplate(), { type: XLSX });
  }

  /**
   * Add the people of an Excel file to the tree
   *
   * @remarks All of them or none, and only new people: a row whose code is
   * someone's already in the tree (`P12`) is skipped. `dryRun=true` answers
   * the errors, the warnings, the likely duplicates and how each person and
   * date was understood, and writes nothing. The file is not kept.
   */
  @Post()
  @StrictThrottle({ perIp: IMPORTS_PER_IP })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiCreatedResponse({ description: 'The people were added' })
  @ApiOkResponse({ description: 'A dry run: what the file would do' })
  @ApiBadRequestResponse({
    description:
      '`IMPORT_UNREADABLE`: not an Excel file. `IMPORT_INVALID`: it has errors, all listed by row',
  })
  @ApiConflictResponse({
    description:
      '`IMPORT_DUPLICATES`: some people may be recorded already. Send it again with `confirmDuplicates=true` if they are not',
  })
  @ApiPayloadTooLargeResponse({ description: 'The file is over 5 MB' })
  @ApiServiceUnavailableResponse({
    description: 'Too many files are being read: try again shortly',
  })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_FILE_BYTES, files: 1 },
      // Or a name in Vietnamese is read as Latin-1.
      defParamCharset: 'utf8',
    }),
  )
  async import(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Query({ schema: importQuerySchema }) query: ImportQuery,
    @Res({ passthrough: true }) response: Response,
    @UploadedFile() file?: { originalname: string; buffer: Buffer },
  ) {
    if (!file) throw new BadRequestException('Send the file as `file`');
    const workbook = { name: file.originalname, content: file.buffer };
    if (query.dryRun) {
      // Nothing is created, so not a POST's 201.
      response.status(HttpStatus.OK);
      return this.imports.check(workbook);
    }
    return this.imports.import(workbook, query, {
      actorId: user.id,
      requestId,
    });
  }

  /**
   * Undo an import
   *
   * @remarks Deletes the people it added, and their unions and events.
   */
  @Post(':id/undo')
  @HttpCode(200)
  @ApiNotFoundResponse({ description: 'No such import' })
  @ApiConflictResponse({
    description:
      'Undone already, or `IMPORT_CHANGED`: something it made was changed, added to or linked since',
  })
  async undo(
    @CurrentUser() user: User,
    @RequestId() requestId: string | undefined,
    @Param('id', { schema: z.uuid() }) id: string,
  ) {
    return toImportResponse(
      await this.imports.undo(id, { actorId: user.id, requestId }),
    );
  }
}
