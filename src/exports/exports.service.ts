import { Injectable, Logger } from '@nestjs/common';
import { computeMembership } from '../branches/branch-membership.js';
import type { DrizzleTx } from '../database/database.js';
import {
  type ExportRow,
  exportMarriages,
  exportPeople,
} from './export-rows.js';
import { exportWorkbook } from './export-workbook.js';
import { ExportsRepository } from './exports.repository.js';

/** The tree as a file to keep, print or fill in (ADR-0010). */
@Injectable()
export class ExportsService {
  private readonly logger = new Logger(ExportsService.name);

  constructor(private readonly exports: ExportsRepository) {}

  /** Everything recorded, whereabouts included: an editor's to read. */
  async excel(accountId: string): Promise<Buffer> {
    const { tree, branches, membership } = await this.exports.snapshot(
      async (tx) => {
        const loaded = await this.exports.loadTree(tx);
        const founded = await this.exports.loadBranches(tx);
        const deleted = await this.exports.deletedPeople(tx);
        return {
          tree: loaded,
          branches: founded,
          membership: computeMembership(
            { ...loaded, people: [...loaded.people, ...deleted] },
            founded,
          ),
        };
      },
    );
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
