import { Inject, Injectable, Logger } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import { REDIS_CLIENT, type RedisClient } from '../redis/redis.module.js';

/**
 * Readiness asks Redis a question (`PING`). Like the database indicator it
 * RETURNS `down` and never throws (a throw is a 500, not a 503), and logs why
 * rather than answering it: the message names the host.
 */
@Injectable()
export class RedisHealthIndicator {
  private readonly logger = new Logger(RedisHealthIndicator.name);

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: RedisClient,
    private readonly health: HealthIndicatorService,
  ) {}

  async isHealthy(key = 'redis') {
    const indicator = this.health.check(key);
    try {
      await this.redis.ping();
      return indicator.up();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Redis is not answering: ${reason}`);
      return indicator.down({ message: 'Redis is not answering' });
    }
  }
}
