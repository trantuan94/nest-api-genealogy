import { Injectable, Logger, type NestMiddleware } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';

/** Probes call these every few seconds; a line each would bury the rest. */
const QUIET_PREFIXES = ['/health/'];

/**
 * One line per request, once its response is finished: method, path, status
 * and duration, as params so a JSON collector can query them. The path is
 * logged WITHOUT its query string, which can carry personal data, and no
 * header or body is logged.
 *
 * A 5xx is logged as an error, a 4xx as a warning, the rest at `log`. Typed
 * against `node:http`: Nest hands middleware the raw request and response.
 */
@Injectable()
export class AccessLogMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HTTP');

  use(
    req: IncomingMessage & { originalUrl?: string },
    res: ServerResponse,
    next: () => void,
  ): void {
    const path = (req.originalUrl ?? req.url ?? '').split('?')[0] ?? '';
    if (QUIET_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      next();
      return;
    }
    const started = process.hrtime.bigint();
    let logged = false;
    const log = (aborted: boolean) => {
      if (logged) return;
      logged = true;
      const durationMs =
        Math.round(Number(process.hrtime.bigint() - started) / 1e4) / 100;
      const fields = {
        method: req.method,
        path,
        status: aborted ? null : res.statusCode,
        durationMs,
      };
      const message = `${req.method} ${path} ${aborted ? 'aborted' : res.statusCode}`;
      if (aborted || res.statusCode < 400) this.logger.log(message, fields);
      else if (res.statusCode < 500) this.logger.warn(message, fields);
      else this.logger.error(message, fields);
    };
    res.on('finish', () => log(false));
    // `close` without `finish`: the client went away before the answer.
    res.on('close', () => log(!res.writableFinished));
    next();
  }
}
