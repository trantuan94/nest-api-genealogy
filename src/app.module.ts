import { CacheModule } from '@nestjs/cache-manager';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { cacheOptionsFor } from './cache/cache-options.js';
import { type Env, envSchema } from './config/env.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { LoggingModule } from './logging/logging.module.js';

@Module({
  imports: [
    // `.env` (never committed) then the environment, validated by `envSchema`.
    ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
    DatabaseModule,
    // `CACHE_MANAGER` in every module, over Redis (`src/cache/cache-options.ts`).
    CacheModule.registerAsync({
      isGlobal: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        cacheOptionsFor({
          REDIS_URL: config.get('REDIS_URL', { infer: true }),
          CACHE_NAMESPACE: config.get('CACHE_NAMESPACE', { infer: true }),
          CACHE_TTL_MS: config.get('CACHE_TTL_MS', { infer: true }),
          CACHE_OPERATION_TIMEOUT_MS: config.get('CACHE_OPERATION_TIMEOUT_MS', {
            infer: true,
          }),
        }),
    }),
    HealthModule,
    LoggingModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
