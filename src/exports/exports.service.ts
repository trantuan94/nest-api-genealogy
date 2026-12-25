import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { computeMembership } from '../branches/branch-membership.js';
import type { Env } from '../config/env.js';
import type { DrizzleTx } from '../database/database.js';
import { todayInVietnam } from '../events/event-date.js';
import { printBook } from './book-pdf.js';
import { composeBook } from './book.js';
import type { BookQuery } from './exports.schemas.js';
import { exportMarriages } from './marriages.js';
import { type ExportRow, exportPeople } from '../sheet/person-rows.js';
import { exportWorkbook } from './export-workbook.js';
import { ExportsRepository } from './exports.repository.js';

/** The tree as a file to keep, print or fill in (ADR-0010). */
@Injectable()
export class ExportsService {
  private readonly logger = new Logger(ExportsService.name);

  constructor(
    private readonly exports: ExportsRepository,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Everything recorded, whereabouts included: an editor's to read. */
  async excel(accountId: string): Promise<Buffer> {
    const { tree, branches, membership } = await this.load();
    const file = await exportWorkbook({
      people: exportPeople(tree),
      marriages: exportMarriages(tree),
      branches,
      membership,
    });
    this.logger.log(
      { accountId, format: 'excel', people: tree.people.length },
      'Tree exported',
    );
    return file;
  }

  /**
   * The clan's book, or one branch's: for every member, so it says little of
   * the living (GLOSSARY.md → *Book*).
   */
  async pdf(
    accountId: string,
    { branchId, ...layout }: BookQuery,
  ): Promise<Buffer> {
    const { tree, branches, membership } = await this.load();
    const branch = branches.find(({ id }) => id === branchId);
    if (branchId !== undefined && !branch) {
      throw new NotFoundException('Branch not found');
    }
    const book = composeBook(
      tree,
      branch && (membership.membersOf.get(branch.id) ?? new Set()),
    );
    const { year, month, day } = todayInVietnam(new Date());
    const { file, missing } = await printBook(
      book,
      {
        names: [
          this.config.get('CLAN_NAME', { infer: true }),
          branch?.name,
        ].filter((name) => name !== undefined),
        date: `Xuất ngày ${day} tháng ${month} năm ${year}`,
      },
      layout,
    );
    this.logger.log(
      {
        accountId,
        format: 'pdf',
        people: book.counts.people,
        ...layout,
        branchId,
      },
      'Tree exported',
    );
    if (missing.length > 0) {
      this.logger.warn(
        { letters: missing.slice(0, 100), count: missing.length },
        'Letters no font has were printed as empty boxes',
      );
    }
    return file;
  }

  /** The tree at one moment, and who is of each branch. */
  private load() {
    return this.exports.snapshot(async (tx) => {
      const tree = await this.exports.loadTree(tx);
      const branches = await this.exports.loadBranches(tx);
      const deleted = await this.exports.deletedPeople(tx);
      return {
        tree,
        branches,
        membership: computeMembership(
          { ...tree, people: [...tree.people, ...deleted] },
          branches,
        ),
      };
    });
  }

  /** What the export says of each live person now, by their number. */
  async rowsByNumber(tx?: DrizzleTx): Promise<Map<number, ExportRow>> {
    const tree = tx
      ? await this.exports.loadTree(tx)
      : await this.exports.snapshot((own) => this.exports.loadTree(own));
    return new Map(
      exportPeople(tree).map(({ person, row }) => [person.number, row]),
    );
  }
}
