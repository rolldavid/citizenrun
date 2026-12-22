import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { EmailStartResultSchema, MeSchema } from '@citizenrun/shared';
import type { StartEmailSignInBody, VerifyEmailSignInBody } from '@citizenrun/shared';
import { expect } from '@playwright/test';
import type { Browser } from '@playwright/test';

import { apiHeaders, operationPath } from './api.ts';
import { readCode } from './mailbox.ts';

// A seed user's saved session, shared by the journeys and the design-review capture. The file is
// git-ignored; nothing typed is printed.

const MOBILE_DIR = resolve(import.meta.dirname, '../../..');

/** A seed user and the one client address its requests send (TC-26). */
export type SeedUser = { handle: string; email: string; address: string };

/** The handle every numbered seed account has: `seed_user_` and two digits. */
const SEED_HANDLE = /^seed_user_(\d{2})$/;

/**
 * A numbered seed account: its fixture address, and the client address `198.51.100.<NN>` its
 * number gives, one for each person (TC-26).
 */
export function seedUser(handle: string): SeedUser {
  const match = SEED_HANDLE.exec(handle);
  if (match?.[1] === undefined) {
    throw new Error(`${handle} is not a numbered seed account`);
  }
  return {
    handle,
    email: `${handle}@example.test`,
    address: `198.51.100.${String(Number(match[1]))}`,
  };
}

/** Where the user's session is saved. */
export function stateFileOf(user: SeedUser): string {
  return resolve(MOBILE_DIR, `e2e/.auth/${user.handle}.json`);
}

/** Whether the saved session still answers as the seed user: a reseeded stack ends it. */
async function stateIsValid(browser: Browser, baseURL: string, user: SeedUser): Promise<boolean> {
  const file = stateFileOf(user);
  if (!existsSync(file)) {
    return false;
  }
  const context = await browser.newContext({
    baseURL,
    storageState: file,
    extraHTTPHeaders: { 'x-real-ip': user.address },
  });
  try {
    const page = await context.newPage();
    const response = await context.request.get(operationPath('getMe'), {
      headers: await apiHeaders(page),
    });
    if (response.status() !== 200) {
      return false;
    }
    return MeSchema.parse(await response.json()).handle === user.handle;
  } finally {
    await context.close();
  }
}

/**
 * The seed user's saved session, signed in once through the real email-code routes, the code read
 * from the dev mailbox. Returns the file's path.
 */
export async function signedInState(
  browser: Browser,
  baseURL: string | undefined,
  user: SeedUser,
): Promise<string> {
  if (baseURL === undefined) {
    throw new Error('The project has no base URL');
  }
  const file = stateFileOf(user);
  if (await stateIsValid(browser, baseURL, user)) {
    return file;
  }
  // The sign-in starts from an empty state. Without one, the context takes the test's own
  // `storageState` (another user's session, in a journey that signs a second person in), and a
  // sign-in that carries a session ends it (L-session's Replace): the journey's user is signed out.
  const context = await browser.newContext({
    baseURL,
    extraHTTPHeaders: { 'x-real-ip': user.address },
    storageState: { cookies: [], origins: [] },
  });
  try {
    const page = await context.newPage();
    const headers = await apiHeaders(page);
    const { request } = context;
    const startBody: StartEmailSignInBody = { email: user.email };
    const started = await request.post(operationPath('startEmailSignIn'), {
      headers,
      data: startBody,
    });
    expect(started.status(), 'E-AUTH-01 starts the sign-in').toBe(200);
    const { pendingToken } = EmailStartResultSchema.parse(await started.json());
    const code = await readCode(request, user.email);
    const verifyBody: VerifyEmailSignInBody = { pendingToken, code, intent: 'sign_in' };
    const verified = await request.post(operationPath('verifyEmailSignIn'), {
      headers,
      data: verifyBody,
    });
    expect(verified.status(), 'E-AUTH-02 signs the seed user in').toBe(200);
    mkdirSync(dirname(file), { recursive: true });
    await context.storageState({ path: file });
  } finally {
    await context.close();
  }
  return file;
}
