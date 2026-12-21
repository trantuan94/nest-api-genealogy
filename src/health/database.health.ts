import { Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { HealthIndicatorService } from '@nestjs/terminus';
import { sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';

/**
 * Readiness asks the database a question (`SELECT 1`), never whether it is
 * configured. It RETURNS `down` and never throws: terminus answers a returned
 * `down` with 503, while a throw is an unexpected error (500).
 *
 * Why it failed is logged, not answered: the driver's message names the
 * database host, and the endpoint is unauthenticated.
 */
@Injectable()
export class DatabaseHealthIndicator {
  private readonly logger = new Logger(DatabaseHealthIndicator.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly health: HealthIndicatorService,
  ) {}

  async isHealthy(key = 'database') {
    const indicator = this.health.check(key);
    try {
      await this.db.execute(sql`select 1`);
      return indicator.up();
    } catch (error) {
      this.logger.warn(`Database is not answering: ${causeOf(error)}`);
      return indicator.down({ message: 'The database is not answering' });
    }
  }
}

/** Drizzle's own message is only "Failed query: …"; the driver's is its cause. */
const causeOf = (error: unknown): string => {
  let current = error;
  while (current instanceof Error && current.cause instanceof Error) {
    current = current.cause;
  }
  return current instanceof Error ? current.message : String(current);
};
