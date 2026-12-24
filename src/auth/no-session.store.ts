import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type SessionRecord,
  type SessionStore,
} from '@nestjs/authentication';

/**
 * This service has no cookie sessions, but a password reset ends "every
 * session and refresh token", so `@nestjs/authentication` will not start in
 * production without a session store. This one is truthfully empty, and
 * refuses to hold a session rather than lose it.
 */
@Injectable()
export class NoSessionStore implements SessionStore {
  constructor(storage: AuthenticationStorage) {
    storage.registerSource({ sessions: this });
  }

  getSession(): Promise<SessionRecord | undefined> {
    return Promise.resolve(undefined);
  }

  createSession(): Promise<void> {
    return Promise.reject(
      new Error('This service keeps no sessions: sign in with tokens'),
    );
  }

  touchSession(): Promise<void> {
    return Promise.resolve();
  }

  deleteSession(): Promise<boolean> {
    return Promise.resolve(false);
  }

  listUserSessions(): Promise<SessionRecord[]> {
    return Promise.resolve([]);
  }

  deleteUserSessions(): Promise<void> {
    return Promise.resolve();
  }
}
