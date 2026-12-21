import { Logger } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import type { RedisClient } from '../redis/redis.module.js';
import { RedisHealthIndicator } from './redis.health.js';

describe('RedisHealthIndicator', () => {
  const indicatorWith = (ping: () => Promise<string>) =>
    new RedisHealthIndicator(
      { ping } as unknown as RedisClient,
      new HealthIndicatorService(),
    );

  it('is up when Redis answers', async () => {
    await expect(
      indicatorWith(() => Promise.resolve('PONG')).isHealthy(),
    ).resolves.toEqual({ redis: { status: 'up' } });
  });

  it('is down, without the client’s message, when it does not', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});

    const result = await indicatorWith(() =>
      Promise.reject(new Error('connect ECONNREFUSED 10.0.0.6:6379')),
    ).isHealthy();

    expect(result).toEqual({
      redis: { status: 'down', message: 'Redis is not answering' },
    });
    expect(warn).toHaveBeenCalledWith(
      'Redis is not answering: connect ECONNREFUSED 10.0.0.6:6379',
    );
    warn.mockRestore();
  });
});
