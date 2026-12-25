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
import { StrictThrottle } from '../throttling/throttles.js';
import {
  PASSWORD_MAX,
  PASSWORD_MIN,
  resetPasswordSchema,
} from './auth.schemas.js';
import {
  resetDonePage,
  resetFormPage,
  resetLinkDeadPage,
  resetOffPage,
} from './password-reset-pages.js';
import { RESET_PAGE_PATH } from './password-reset-options.js';
import { PasswordResets } from './password-resets.service.js';

const { token: tokenSchema, password: passwordSchema } =
  resetPasswordSchema.shape;

/**
 * The page a reset link opens: no sign-in, the token is the credential. GET
 * shows the form and spends nothing (a mail scanner follows links); POST sets
 * the password. A password refused by the rules shows the form again with the
 * link still good. Read unvalidated, so whatever is sent answers a page.
 * HTML for a person, out of the OpenAPI document; a client of its own posts
 * to `POST /auth/reset-password`.
 */
@ApiExcludeController()
@Public()
@Controller(RESET_PAGE_PATH)
export class PasswordResetPageController {
  constructor(private readonly resets: PasswordResets) {}

  @HtmlPage()
  @StrictThrottle()
  @Get()
  form(
    @Query('token') token: unknown,
    @Res({ passthrough: true }) res: Response,
  ): string {
    if (!this.resets.isOn) {
      res.status(503);
      return resetOffPage();
    }
    const link = tokenSchema.safeParse(token);
    if (link.success) return resetFormPage(link.data);
    res.status(400);
    return resetLinkDeadPage();
  }

  @HtmlPage()
  @StrictThrottle()
  @Post()
  @HttpCode(200)
  async reset(
    @Body() body: Record<string, unknown> | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    if (!this.resets.isOn) {
      res.status(503);
      return resetOffPage();
    }
    const link = tokenSchema.safeParse(body?.token);
    if (!link.success) {
      res.status(400);
      return resetLinkDeadPage();
    }
    const password = passwordSchema.safeParse(body?.password);
    if (!password.success) {
      res.status(400);
      return resetFormPage(
        link.data,
        `Mật khẩu phải có từ ${PASSWORD_MIN} đến ${PASSWORD_MAX} ký tự.`,
      );
    }
    if (password.data !== body?.confirmation) {
      res.status(400);
      return resetFormPage(link.data, 'Hai lần nhập mật khẩu không khớp.');
    }
    if (await this.resets.reset(link.data, password.data)) {
      return resetDonePage();
    }
    res.status(400);
    return resetLinkDeadPage();
  }
}
