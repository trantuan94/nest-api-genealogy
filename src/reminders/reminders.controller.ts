import {
  applyDecorators,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import type { Env } from '../config/env.js';
import { AuthThrottle } from '../throttling/throttles.js';
import { UsersService } from '../users/users.service.js';
import { confirmPage, donePage, invalidLinkPage } from './unsubscribe-pages.js';
import { verifyUnsubscribeToken } from './unsubscribe-token.js';

/**
 * Requests per IP per window: far above `AUTH_PER_IP`, since one-click POSTs
 * come from the mail provider's servers, many recipients behind one address.
 * The token cannot be guessed, so the limit bounds load, not guesses.
 */
export const UNSUBSCRIBE_PER_IP = 300;

/**
 * An HTML page, never cached. `Referrer-Policy: same-origin` in place of
 * `no-referrer`, under which a browser posts the page's form with
 * `Origin: null`: one that sends no `Sec-Fetch-Site` (an old one, or any over
 * plain http) would then be refused by the CSRF check.
 */
const HtmlPage = () =>
  applyDecorators(
    AuthThrottle({ perIp: UNSUBSCRIBE_PER_IP }),
    Header('Content-Type', 'text/html; charset=utf-8'),
    Header('Cache-Control', 'no-store'),
    Header('Referrer-Policy', 'same-origin'),
  );

/**
 * The one-click unsubscribe link of a giỗ reminder: no sign-in, the signed
 * token is the credential (`unsubscribe-token.ts`). GET shows a page that
 * asks; POST turns reminders off — the button's, and a mail client's
 * one-click POST (RFC 8058), which sends no browser headers and so passes
 * the CSRF check. The token is read unvalidated, so a missing or malformed
 * one gets the same 400 page as a wrong one. HTML for a person, not JSON; out of the OpenAPI document.
 */
@ApiExcludeController()
@Public()
@Controller('reminders/unsubscribe')
export class RemindersController {
  constructor(
    private readonly users: UsersService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** The account a token is for; none without a secret, as no link was sent. */
  private accountOf(token: unknown): string | undefined {
    const secret = this.config.get('REMINDERS_SECRET', { infer: true });
    return secret && typeof token === 'string'
      ? verifyUnsubscribeToken(secret, token)
      : undefined;
  }

  private refuse(res: Response): string {
    res.status(400);
    return invalidLinkPage();
  }

  @HtmlPage()
  @Get()
  confirm(
    @Query('token') token: unknown,
    @Res({ passthrough: true }) res: Response,
  ): string {
    return this.accountOf(token)
      ? confirmPage(token as string)
      : this.refuse(res);
  }

  @HtmlPage()
  @Post()
  @HttpCode(200)
  async unsubscribe(
    @Query('token') token: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const accountId = this.accountOf(token);
    if (!accountId) return this.refuse(res);
    await this.users.setReminders(accountId, false);
    return donePage();
  }
}
