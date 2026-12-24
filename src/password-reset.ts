import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { NestFactory } from '@nestjs/core';
import {
  PasswordCommand,
  PasswordCommandError,
  PasswordCommandModule,
} from './auth/password-command.js';

/**
 * `npm run password:reset -- <email>`, after a build: sets a new password for
 * an account. The password is asked for and never shown; it is not taken as an
 * argument, which a shell's history and `ps` would keep.
 */
async function run(): Promise<void> {
  const [email, ...extra] = process.argv.slice(2);
  if (!email || extra.length > 0) {
    throw new PasswordCommandError('Usage: npm run password:reset -- <email>');
  }
  if (!process.stdin.isTTY) {
    throw new PasswordCommandError(
      'The password is typed in: run this in a terminal',
    );
  }
  const app = await NestFactory.createApplicationContext(
    PasswordCommandModule,
    { logger: ['error'], abortOnError: false },
  );
  try {
    const command = app.get(PasswordCommand);
    const account = await command.accountOf(email);
    const password = await askHidden(`New password for ${account.email}: `);
    if ((await askHidden('The same again: ')) !== password) {
      throw new PasswordCommandError('The two passwords differ');
    }
    await command.setPassword(account, password);
    console.log(
      `The password of ${account.email} is changed, and it is signed out everywhere.`,
    );
  } finally {
    // Waits for the notice mail in flight, and ends the pool.
    await app.close();
  }
}

/** One line from the terminal, with nothing echoed. */
async function askHidden(question: string): Promise<string> {
  process.stdout.write(question);
  const silent = new Writable({
    write: (_chunk, _encoding, done) => done(),
  });
  const lines = createInterface({
    input: process.stdin,
    output: silent,
    terminal: true,
  });
  try {
    return await new Promise<string>((resolve, reject) => {
      lines.once('line', resolve);
      // Ctrl+C or Ctrl+D.
      lines.once('close', () => reject(new PasswordCommandError('Cancelled')));
    });
  } finally {
    lines.close();
    process.stdout.write('\n');
  }
}

try {
  await run();
} catch (error) {
  console.error(error instanceof PasswordCommandError ? error.message : error);
  process.exitCode = 1;
}
