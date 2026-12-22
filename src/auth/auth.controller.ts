import {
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
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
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
} from './auth.schemas.js';
import { CredentialsService } from './credentials.service.js';

/** One answer for an unknown email, a wrong password and a disabled account. */
const INVALID_CREDENTIALS = 'Invalid email or password';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly users: UsersService,
    private readonly credentials: CredentialsService,
    private readonly tokens: TokenService,
  ) {}

  /**
   * Create an account
   *
   * @remarks The account is a `member`, except the very first one, which is
   * an `admin`. 409 when the email is taken.
   */
  @Public()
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
  @Post('sign-in')
  @HttpCode(200)
  async signIn(@Body({ schema: signInSchema }) body: SignIn) {
    const user = await this.credentials.verify(body.email, body.password);
    if (!user) throw new UnauthorizedException(INVALID_CREDENTIALS);
    return this.tokens.issue(user.id, { method: 'password' });
  }

  /**
   * Exchange a refresh token for a new pair
   *
   * @remarks Each refresh token works once. 401 for an unknown, expired or
   * spent one; a spent one coming back also ends every token of its
   * sign-in, since two parties hold it.
   */
  @Public()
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

  /** The signed-in account */
  @ApiBearerAuth()
  @Can.Anyone()
  @Get('me')
  me(@CurrentUser() user: User) {
    return toUserResponse(user);
  }

  /**
   * Change your password
   *
   * @remarks Ends every refresh token of the account: other devices sign in
   * again. 401 when the current password is wrong.
   */
  @ApiBearerAuth()
  @Can.Anyone()
  @Patch('me/password')
  @HttpCode(204)
  async changePassword(
    @CurrentUser() user: User,
    @Body({ schema: changePasswordSchema }) body: ChangePassword,
  ) {
    if (!(await this.credentials.matches(user.id, body.currentPassword))) {
      throw new UnauthorizedException('The current password is wrong');
    }
    await this.credentials.replacePassword(user.id, body.newPassword);
    await this.tokens.revokeAll(user.id);
  }
}
