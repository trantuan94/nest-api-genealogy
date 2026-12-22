import type { User } from '../users/user.js';

// The user `@CurrentUser()`, `AuthenticationContext` and the providers carry.
declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: User;
  }
}
