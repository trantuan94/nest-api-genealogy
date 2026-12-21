import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import type { Env } from './config/env.js';
import { setupOpenApi } from './openapi/openapi.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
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
