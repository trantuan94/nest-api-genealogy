import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import type { Env } from '../config/env.js';
import { pinoHttpOptionsFor } from './pino-options.js';

/**
 * pino, through `nestjs-pino`: the application's logger (`main.ts` installs
 * it with `app.useLogger`) and pino-http's middleware on every route, which
 * writes the access log and binds the request id to every line logged while
 * the request runs. Options: `pino-options.ts`.
 */
@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        pinoHttp: pinoHttpOptionsFor({
          NODE_ENV: config.get('NODE_ENV', { infer: true }),
          LOG_LEVEL: config.get('LOG_LEVEL', { infer: true }),
          LOG_FORMAT: config.get('LOG_FORMAT', { infer: true }),
        }),
      }),
    }),
  ],
})
export class LoggingModule {}
