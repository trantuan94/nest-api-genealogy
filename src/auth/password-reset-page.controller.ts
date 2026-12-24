import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { HtmlPage } from '../pages/html-page.js';
import { AuthThrottle } from '../throttling/throttles.js';
import {
  PASSWORD_MAX,
  PASSWORD_MIN,
  resetPasswordSchema,
} from './auth.schemas.js';
import {
  resetDonePage,
  resetFormPage,
  resetLinkDeadPage,
} from './password-reset-pages.js';
import { RESET_PAGE_PATH } from './password-reset-options.js';
import { PasswordResets } from './password-resets.service.js';

/**
 * The page a reset link opens: no sign-in, the token is the credential. GET
 * shows the form and spends nothing (a mail scanner follows links); POST sets
 * the password. A password refused by the rules shows the form again with the
 * link still good. Read unvalidated, so whatever is wrong answers a page.
 * HTML for a person, out of the OpenAPI document; a client of its own posts
 * to `POST /auth/reset-password`.
 */
@ApiExcludeController()
@Public()
@Controller(RESET_PAGE_PATH)
export class PasswordResetPageController {
  constructor(private readonly resets: PasswordResets) {}

  @HtmlPage()
  @AuthThrottle()
  @Get()
  form(
    @Query('token') token: unknown,
    @Res({ passthrough: true }) res: Response,
  ): string {
    if (typeof token === 'string' && token !== '') return resetFormPage(token);
    res.status(400);
    return resetLinkDeadPage();
  }

  @HtmlPage()
  @AuthThrottle()
  @Post()
  @HttpCode(200)
  async reset(
    @Body() body: Record<string, unknown> | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const { token, password, confirmation } = body ?? {};
    if (typeof token !== 'string' || token === '') {
      res.status(400);
      return resetLinkDeadPage();
    }
    const parsed = resetPasswordSchema.safeParse({ token, password });
    const problem = !parsed.success
      ? `Mật khẩu phải có từ ${PASSWORD_MIN} đến ${PASSWORD_MAX} ký tự.`
      : password !== confirmation
        ? 'Hai lần nhập mật khẩu không khớp.'
        : undefined;
    if (problem) {
      res.status(400);
      return resetFormPage(token, problem);
    }
    if (await this.resets.reset(token, password as string)) {
      return resetDonePage();
    }
    res.status(400);
    return resetLinkDeadPage();
  }
}
