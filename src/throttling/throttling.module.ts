import { type ExecutionContext, Injectable, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import {
  ThrottlerGuard,
  type ThrottlerLimitDetail,
  ThrottlerModule,
} from '@nestjs/throttler';
import type { Env } from '../config/env.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';
import { THROTTLERS } from './throttles.js';

/**
 * A named throttler answers its 429 with `Retry-After-<name>` only; this adds
 * the plain `Retry-After` every client reads.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected override async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    const { res } = this.getRequestResponse(context);
    this.setResponseHeader(res, 'Retry-After', detail.timeToBlockExpire);
    return super.throwThrottlingException(context, detail);
  }
}

/** A provider of its own, so Nest closes its Redis client at shutdown. */
@Module({
  providers: [
    {
      provide: RedisThrottlerStorage,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        new RedisThrottlerStorage({
          REDIS_URL: config.get('REDIS_URL', { infer: true }),
          CACHE_NAMESPACE: config.get('CACHE_NAMESPACE', { infer: true }),
          CACHE_OPERATION_TIMEOUT_MS: config.get('CACHE_OPERATION_TIMEOUT_MS', {
            infer: true,
          }),
        }),
    },
  ],
  exports: [RedisThrottlerStorage],
})
class ThrottlerStorageModule {}

/**
 * Rate limits (`THROTTLERS`), counted in Redis and shared by every instance.
 * Imported AFTER `AuthenticationModule`, whose guard must have set
 * `request.user` for a per-user limit, and before `AuthorizationModule`.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      imports: [ThrottlerStorageModule],
      inject: [RedisThrottlerStorage],
      useFactory: (storage: RedisThrottlerStorage) => ({
        throttlers: THROTTLERS,
        storage,
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
})
export class ThrottlingModule {}
