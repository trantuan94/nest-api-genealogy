import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import type { Env } from './config/env.js';
import { setupOpenApi } from './openapi/openapi.js';

async function bootstrap() {
  // Lines written before pino is installed are held, then written through
  // it: the boot's lines come out as pino's too.
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  // On SIGTERM/SIGINT, close the application: `@nestjs/drizzle` ends the pg pool.
  app.enableShutdownHooks();
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  setupOpenApi(app, {
    NODE_ENV: config.get('NODE_ENV', { infer: true }),
    OPENAPI_ENABLED: config.get('OPENAPI_ENABLED', { infer: true }),
  });
  await app.listen(config.get('PORT', { infer: true }));
}
await bootstrap();
