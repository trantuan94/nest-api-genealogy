import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { CurrentUser, Public, TokenService } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { StrictThrottle } from '../throttling/throttles.js';
import { PeopleService } from '../people/people.service.js';
import { toUserResponse } from '../users/user-response.js';
import type { User } from '../users/user.js';
import { UsersService } from '../users/users.service.js';
import {
  type ChangePassword,
  changePasswordSchema,
  type RefreshTokenBody,
  refreshTokenSchema,
  type SignIn,
  signInSchema,
  type SignUp,
  signUpSchema,
  type ForgotPassword,
  forgotPasswordSchema,
  type ResetPassword,
  resetPasswordSchema,
} from './auth.schemas.js';
import { CredentialsService } from './credentials.service.js';
import { PasswordResets } from './password-resets.service.js';
import { AllowPending } from './pending-account.guard.js';

/** One answer for an unknown email, a wrong password and a disabled account. */
const INVALID_CREDENTIALS = 'Invalid email or password';

const RESET_OFF = 'The service is not set up to send mail';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly users: UsersService,
    private readonly credentials: CredentialsService,
    private readonly tokens: TokenService,
    private readonly people: PeopleService,
    private readonly resets: PasswordResets,
  ) {}

  /**
   * Create an account
   *
   * @remarks The account is a `pending` member until an editor or an admin
   * approves it; it signs in meanwhile, but most routes answer 403
   * `ACCOUNT_PENDING`. The very first account is an `active` admin. 409 when
   * the email is taken.
   */
  @Public()
  @StrictThrottle()
  @Post('sign-up')
  async signUp(@Body({ schema: signUpSchema }) body: SignUp) {
    return toUserResponse(await this.users.register(body));
  }

  /**
   * Sign in
   *
   * @remarks Answers an access token (`Authorization: Bearer …`) and a
   * single-use refresh token.
   */
  @Public()
  @StrictThrottle({ perIp: 30, perAccount: 'email' })
  @Post('sign-in')
  @HttpCode(200)
  async signIn(@Body({ schema: signInSchema }) body: SignIn) {
    const tokens = await this.credentials.signIn(body.email, body.password);
    if (!tokens) throw new UnauthorizedException(INVALID_CREDENTIALS);
    return tokens;
  }

  /**
   * Exchange a refresh token for a new pair
   *
   * @remarks Each refresh token works once. 401 for an unknown, expired or
   * spent one; a spent one coming back also ends every token of its
   * sign-in, since two parties hold it.
   */
  @Public()
  @StrictThrottle()
  @Post('refresh')
  @HttpCode(200)
  refresh(@Body({ schema: refreshTokenSchema }) body: RefreshTokenBody) {
    return this.tokens.refresh(body.refreshToken);
  }

  /**
   * Sign out
   *
   * @remarks Ends the refresh token's sign-in. The same answer for an unknown
   * token (RFC 7009). The access token lives until it expires.
   */
  @Public()
  @Post('sign-out')
  @HttpCode(204)
  async signOut(@Body({ schema: refreshTokenSchema }) body: RefreshTokenBody) {
    await this.tokens.revoke(body.refreshToken);
  }

  /**
   * Ask for a password reset link
   *
   * @remarks The link goes to the address by email, if it has an account that
   * may sign in. The same answer for every address, whether or not one was
   * sent; an account gets a few an hour at most. 503 when the service is not
   * set up to send mail.
   */
  @Public()
  @ApiBadRequestResponse({ description: 'The body is not valid' })
  @ApiServiceUnavailableResponse({ description: RESET_OFF })
  @StrictThrottle()
  @Post('forgot-password')
  @HttpCode(202)
  forgotPassword(
    @Body({ schema: forgotPasswordSchema }) body: ForgotPassword,
  ): void {
    this.resets.request(body.email);
  }

  /**
   * Set a new password with a reset link's token
   *
   * @remarks Signs every device out, access tokens included. 400
   * `RESET_LINK_INVALID` for a token that is unknown, used or expired. The
   * link itself opens a page that does the same. 503 when the service is not
   * set up to send mail.
   */
  @Public()
  @ApiBadRequestResponse({
    description:
      '`RESET_LINK_INVALID`: the link is unknown, used or expired; or the body is not valid',
  })
  @ApiServiceUnavailableResponse({ description: RESET_OFF })
  @StrictThrottle()
  @Post('reset-password')
  @HttpCode(204)
  async resetPassword(
    @Body({ schema: resetPasswordSchema }) body: ResetPassword,
  ) {
    if (!(await this.resets.reset(body.token, body.password))) {
      throw new BadRequestException({
        statusCode: 400,
        message: 'This link is not valid: ask for a new one',
        errorCode: 'RESET_LINK_INVALID',
      });
    }
  }

  /**
   * The signed-in account
   *
   * @remarks `status` says whether it awaits approval; `personId` is the
   * person of the tree it is linked to, or null.
   */
  @ApiBearerAuth()
  @Can.Anyone()
  @AllowPending()
  @Get('me')
  async me(@CurrentUser() user: User) {
    return {
      ...toUserResponse(user),
      personId: await this.people.linkedPersonId(user.id),
    };
  }

  /**
   * Change your password
   *
   * @remarks Signs every device out, this one included, access tokens too:
   * sign in again. 401 when the current password is wrong, 409 when another change
   * replaced it since.
   */
  @ApiBearerAuth()
  @Can.Anyone()
  @AllowPending()
  @StrictThrottle({ perAccount: 'user' })
  @Patch('me/password')
  @HttpCode(204)
  async changePassword(
    @CurrentUser() user: User,
    @Body({ schema: changePasswordSchema }) body: ChangePassword,
  ) {
    const changed = await this.credentials.changePassword(
      user.id,
      body.currentPassword,
      body.newPassword,
    );
    if (!changed) {
      throw new UnauthorizedException('The current password is wrong');
    }
  }
}
