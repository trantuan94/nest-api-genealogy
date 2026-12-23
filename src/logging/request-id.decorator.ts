import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

/**
 * The id pino-http gave this request (`genReqId`, `pino-options.ts`): the
 * one on its log lines and in its `X-Request-Id`, so a revision can be
 * traced to the request that wrote it.
 */
export const RequestId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string | undefined => {
    const id = context.switchToHttp().getRequest<{ id?: unknown }>().id;
    return typeof id === 'string' ? id : undefined;
  },
);
