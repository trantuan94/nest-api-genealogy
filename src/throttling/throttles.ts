import {
  applyDecorators,
  type ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import {
  DEFAULT_IPV6_SUBNET_PREFIX,
  normalizeIp,
  Throttle,
  type ThrottlerOptions,
} from '@nestjs/throttler';
import { normalizeEmail } from '../users/user.js';

/** The window of every `@AuthThrottle` limit. */
export const AUTH_WINDOW_MS = 15 * 60_000;
/** Requests per IP per window on an `@AuthThrottle` route, unless it says otherwise. */
export const AUTH_PER_IP = 20;
/** Requests per account per window, where a route counts per account. */
export const AUTH_PER_ACCOUNT = 10;

export interface AuthThrottleOptions {
  /** Requests per IP per window; `AUTH_PER_IP` when omitted. */
  perIp?: number;
  /**
   * Also count per account, `AUTH_PER_ACCOUNT` a window: by the body's
   * `email` together with the IP (keyed on the email alone, anyone could
   * lock its owner out of signing in), or by the signed-in user.
   */
  perAccount?: 'email' | 'user';
}

const AUTH_THROTTLE = Symbol('auth-throttle');

/**
 * The stricter limits of a route that checks a credential, or that reads or
 * makes a whole file: `auth` per IP and, with `perAccount`, `account`. Both throttlers
 * skip every route without this decorator; `default` still applies to it.
 */
export const AuthThrottle = (options: AuthThrottleOptions = {}) =>
  applyDecorators(
    SetMetadata(AUTH_THROTTLE, options),
    ...(options.perIp === undefined
      ? []
      : [Throttle({ auth: { limit: options.perIp, ttl: AUTH_WINDOW_MS } })]),
  );

const authThrottleOf = (context: ExecutionContext) =>
  Reflect.getMetadata(AUTH_THROTTLE, context.getHandler()) as
    AuthThrottleOptions | undefined;

interface TrackedRequest {
  ip?: string;
  body?: { email?: unknown };
  user?: { id: string };
}

/**
 * The address as the package's own tracker counts it: an IPv6 address by its
 * /64, which one client holds whole (counted by the full address, it could
 * take a fresh one per attempt), an IPv4-mapped one as the IPv4.
 */
const addressOf = (req: TrackedRequest) =>
  normalizeIp(req.ip ?? '', DEFAULT_IPV6_SUBNET_PREFIX);

// Throttling runs before validation: the body may hold anything.
const emailOf = (req: TrackedRequest) =>
  typeof req.body?.email === 'string' ? normalizeEmail(req.body.email) : '';

const accountTracker = (
  req: TrackedRequest,
  by: NonNullable<AuthThrottleOptions['perAccount']>,
) =>
  by === 'user'
    ? `user:${req.user?.id}`
    : `ip:${addressOf(req)}:email:${emailOf(req)}`;

/**
 * - `default`: 100 requests a minute per IP and route, everywhere but where
 *   `@SkipThrottle()` says (the probes).
 * - `auth`: `AUTH_PER_IP` per IP and route a window, on `@AuthThrottle` routes.
 * - `account`: `AUTH_PER_ACCOUNT` per account and route a window, on the
 *   `@AuthThrottle({ perAccount })` ones.
 */
export const THROTTLERS: ThrottlerOptions[] = [
  { name: 'default', ttl: 60_000, limit: 100 },
  {
    name: 'auth',
    ttl: AUTH_WINDOW_MS,
    limit: AUTH_PER_IP,
    skipIf: (context) => !authThrottleOf(context),
  },
  {
    name: 'account',
    ttl: AUTH_WINDOW_MS,
    limit: AUTH_PER_ACCOUNT,
    skipIf: (context) => !authThrottleOf(context)?.perAccount,
    getTracker: (req, context) =>
      accountTracker(req, authThrottleOf(context)!.perAccount!),
  },
];
