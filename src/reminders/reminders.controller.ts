import {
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
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { AuthThrottle } from '../throttling/throttles.js';
import { UsersService } from '../users/users.service.js';
import { confirmPage, donePage, invalidLinkPage } from './unsubscribe-pages.js';
import { verifyUnsubscribeToken } from './unsubscribe-token.js';

const tokenSchema = z.string().min(1).max(200);

/**
 * The one-click unsubscribe link of a giỗ reminder: no sign-in, the signed
 * token is the credential (`unsubscribe-token.ts`). GET shows a page that
 * asks; POST turns reminders off — the button's, and a mail client's
 * one-click POST (RFC 8058), which sends no browser headers and so passes
 * the CSRF check. HTML for a person, not JSON; out of the OpenAPI document.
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
  private accountOf(token: string): string | undefined {
    const secret = this.config.get('REMINDERS_SECRET', { infer: true });
    return secret ? verifyUnsubscribeToken(secret, token) : undefined;
  }

  @AuthThrottle()
  @Get()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  confirm(
    @Query('token', { schema: tokenSchema }) token: string,
    @Res({ passthrough: true }) res: Response,
  ): string {
    if (!this.accountOf(token)) {
      res.status(400);
      return invalidLinkPage();
    }
    return confirmPage(token);
  }

  @AuthThrottle()
  @Post()
  @HttpCode(200)
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async unsubscribe(
    @Query('token', { schema: tokenSchema }) token: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const accountId = this.accountOf(token);
    if (!accountId) {
      res.status(400);
      return invalidLinkPage();
    }
    await this.users.setReminders(accountId, false);
    return donePage();
  }
}
