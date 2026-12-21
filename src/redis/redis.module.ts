import { Global, Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import type { Env } from '../config/env.js';
import { redisOptionsFor } from './redis-options.js';

export const REDIS_CLIENT = Symbol('REDIS_CLIENT');
export type RedisClient = Redis;

const QUIT_TIMEOUT_MS = 2000;

/**
 * One Redis client for the process. A consumer that needs subscribe mode must
 * open its OWN connection (a subscribed client cannot run ordinary commands):
 * never put this one into subscribe mode.
 */
@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): RedisClient =>
        new Redis(
          config.get('REDIS_URL', { infer: true }),
          redisOptionsFor({
            REDIS_KEY_PREFIX: config.get('REDIS_KEY_PREFIX', { infer: true }),
          }),
        ),
    },
  ],
  exports: [REDIS_CLIENT],
})
export class RedisModule implements OnModuleDestroy {
  constructor(@Inject(REDIS_CLIENT) private readonly redis: RedisClient) {}

  /**
   * QUIT waits for the replies to commands already sent. Bounded, because on
   * a connection that never opened it would wait for ever.
   */
  async onModuleDestroy(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('QUIT timed out')),
        QUIT_TIMEOUT_MS,
      );
    });
    try {
      await Promise.race([this.redis.quit(), timeout]);
    } catch {
      this.redis.disconnect();
    } finally {
      clearTimeout(timer);
    }
  }
}
