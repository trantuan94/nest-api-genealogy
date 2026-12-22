import type { INestApplication } from '@nestjs/common';
import type { Env } from '../config/env.js';

/** How long a browser may reuse a CORS preflight's answer, in seconds. */
export const CORS_PREFLIGHT_MAX_AGE_S = 600;

/**
 * The browser-facing protections, all Nest 12 built-ins sharing one request
 * hook, so they also cover 404s, errors and each other's rejections:
 *
 * - **Security headers** (`useSecurityHeaders`): helmet 8's defaults. Outside
 *   production the CSP drops `upgrade-insecure-requests`, which would have a
 *   browser fetch Swagger UI's assets from `https://localhost` and fail.
 * - **CSRF** (`enableCsrfProtection`): a POST/PATCH/PUT/DELETE a browser
 *   marks cross-site (`Sec-Fetch-Site`, else `Origin` ≠ `Host`) is a 403,
 *   unless its origin is in `CORS_ORIGINS`. Callers that send neither header
 *   (curl, other services) pass: their requests carry no ambient credential.
 * - **CORS** (`enableCors`): only for `CORS_ORIGINS`, and not at all when
 *   it is unset. No `credentials`: the API authenticates by bearer token,
 *   never a cookie.
 *
 * Call it before `listen`/`init`: `useSecurityHeaders` throws once the
 * application has started, and when called twice.
 */
export const setupSecurity = (
  app: INestApplication,
  env: Pick<Env, 'NODE_ENV' | 'CORS_ORIGINS'>,
): void => {
  const origins = env.CORS_ORIGINS ?? [];
  app.useSecurityHeaders({
    contentSecurityPolicy:
      env.NODE_ENV === 'production'
        ? true
        : { directives: { upgradeInsecureRequests: null } },
  });
  app.enableCsrfProtection({ trustedOrigins: origins });
  if (origins.length > 0) {
    app.enableCors({
      origin: origins,
      // A 429's `Retry-After` is not a CORS-safelisted header: without this,
      // the frontend cannot read when to try again.
      exposedHeaders: ['Retry-After'],
      maxAge: CORS_PREFLIGHT_MAX_AGE_S,
    });
  }
};
