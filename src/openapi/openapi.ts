import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  type OpenAPIObject,
  SwaggerModule,
} from '@nestjs/swagger';
import type { Env } from '../config/env.js';

/** Swagger UI at `/docs`, the document at `/docs-json` and `/docs-yaml`. */
export const OPENAPI_PATH = 'docs';

/**
 * The document's fixed part. Title, description and version are constants:
 * the document should not differ by who generated it or from where.
 */
export const openApiConfig = (): Omit<OpenAPIObject, 'paths'> =>
  new DocumentBuilder()
    .setTitle('Genealogy API')
    .setDescription('Family trees: people, their relationships and events.')
    .setVersion('0.0.1')
    .addBearerAuth()
    .build();

/**
 * Whether the docs are served: `OPENAPI_ENABLED` when set, otherwise
 * everywhere but production.
 */
export const isOpenApiEnabled = (
  env: Pick<Env, 'NODE_ENV' | 'OPENAPI_ENABLED'>,
): boolean => env.OPENAPI_ENABLED ?? env.NODE_ENV !== 'production';

/**
 * Serves the docs, as the NestJS docs set them up: a document FACTORY, so
 * the document is built on the first request, after every route (and any
 * versioning) is registered.
 *
 * `SwaggerModule.setup` serves outside Nest's router: no guard, interceptor
 * or global prefix applies to these three paths, so anyone who can reach the
 * application can read them. That is why production serves nothing unless
 * `OPENAPI_ENABLED=true` says otherwise.
 */
export const setupOpenApi = (
  app: INestApplication,
  env: Pick<Env, 'NODE_ENV' | 'OPENAPI_ENABLED'>,
): boolean => {
  if (!isOpenApiEnabled(env)) return false;
  SwaggerModule.setup(OPENAPI_PATH, app, () =>
    SwaggerModule.createDocument(app, openApiConfig()),
  );
  return true;
};
