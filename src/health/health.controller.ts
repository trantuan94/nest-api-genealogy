import { Public } from '@nestjs/authentication';
import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { HealthCheck, HealthCheckService } from '@nestjs/terminus';
import { DatabaseHealthIndicator } from './database.health.js';

// Probes carry no credentials, and are never rate-limited: an orchestrator
// that got a 429 would take a healthy instance out.
@Public()
@SkipThrottle()
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly database: DatabaseHealthIndicator,
  ) {}

  /**
   * Liveness: the process is up
   *
   * @remarks Checks no dependency, or the orchestrator would restart a healthy
   * process during a database outage.
   */
  @Get('liveness')
  @HealthCheck()
  liveness() {
    return this.health.check([]);
  }

  /**
   * Readiness: the process can serve
   *
   * @remarks 503 while the database cannot answer. Redis is not checked: the
   * cache answers from the source while it is down.
   */
  @Get('readiness')
  @HealthCheck()
  readiness() {
    return this.health.check([() => this.database.isHealthy()]);
  }
}
