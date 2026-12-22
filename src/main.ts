import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import type { Env } from './config/env.js';
import { loggerFor } from './logging/logger.js';
import { setupOpenApi } from './openapi/openapi.js';

async function bootstrap() {
  // Lines written before the logger below is installed are held, then
  // written through it: the boot's lines come out in the configured format.
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  // On SIGTERM/SIGINT, close the application: `@nestjs/drizzle` ends the pg pool.
  app.enableShutdownHooks();
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  app.useLogger(
    loggerFor({
      NODE_ENV: config.get('NODE_ENV', { infer: true }),
      LOG_LEVEL: config.get('LOG_LEVEL', { infer: true }),
      LOG_FORMAT: config.get('LOG_FORMAT', { infer: true }),
    }),
  );
  setupOpenApi(app, {
    NODE_ENV: config.get('NODE_ENV', { infer: true }),
    OPENAPI_ENABLED: config.get('OPENAPI_ENABLED', { infer: true }),
  });
  await app.listen(config.get('PORT', { infer: true }));
}
await bootstrap();
