import { Logger } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import type { Database } from '../database/database.js';
import { DatabaseHealthIndicator } from './database.health.js';

describe('DatabaseHealthIndicator', () => {
  const indicatorWith = (execute: () => Promise<unknown>) =>
    new DatabaseHealthIndicator(
      { execute } as unknown as Database,
      new HealthIndicatorService(),
    );

  it('is up when the database answers', async () => {
    await expect(
      indicatorWith(() => Promise.resolve({ rows: [] })).isHealthy(),
    ).resolves.toEqual({ database: { status: 'up' } });
  });

  it('is down, without the driver’s message, when it does not', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const failure = Object.assign(new Error('Failed query: select 1'), {
      cause: new Error('connect ECONNREFUSED 10.0.0.5:5432'),
    });

    const result = await indicatorWith(() =>
      Promise.reject(failure),
    ).isHealthy();

    expect(result).toEqual({
      database: { status: 'down', message: 'The database is not answering' },
    });
    expect(warn).toHaveBeenCalledWith(
      'Database is not answering: connect ECONNREFUSED 10.0.0.5:5432',
    );
    warn.mockRestore();
  });
});
