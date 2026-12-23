import { sessions } from '@citizenrun/db';
import { insertUser } from '@citizenrun/db/testing';
import type { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import type { FakeIdentityProviders } from './fakes/identity.ts';
import { createTestApp } from './app.ts';
import type { TestApp } from './app.ts';
import { insertSession } from './factories.ts';
import { FIXTURE_CERT_FINGERPRINT, FakeRestoreKey } from './fakes/restore-key.ts';
import type { RestoreKeyTweaks } from './fakes/restore-key.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from './request.ts';

/** The client header of the phone a restore key lives on. */
export const ANDROID_CLIENT = 'android/1.4.0';

const NONCE_PATH = '/v1/auth/nonce';
const CREATE_PATH = '/v1/auth/restore-key';
const RESTORE_PATH = '/v1/auth/restore';
const HOSTS = 250;

let nextHost = 0;

/** An address of its own for each request, so no case nears a per-address limit. */
export function restoreKeyIp(): string {
  nextHost += 1;
  return `203.0.113.${String((nextHost % HOSTS) + 1)}`;
}

/** A test app whose certificate setting names the fixture signing certificate. */
export function createRestoreKeyApp(
  overrides: {
    env?: Readonly<Record<string, string | undefined>>;
    clock?: FakeClock;
    identity?: FakeIdentityProviders;
  } = {},
): Promise<TestApp> {
  return createTestApp({
    ...overrides,
    env: { ANDROID_CERT_FINGERPRINTS: FIXTURE_CERT_FINGERPRINT, ...overrides.env },
  });
}

/** E-AUTH-03 from `client`: the raw nonce. */
export async function restoreNonce(testApp: TestApp, client = ANDROID_CLIENT): Promise<string> {
  const response = await testApp.request.post(NONCE_PATH, { ip: restoreKeyIp(), body: {}, client });
  if (response.status !== 200) {
    throw new Error('The nonce was refused.');
  }
  return (await response.json<{ nonce: string }>()).nonce;
}

/** E-AUTH-12 for the session of `auth`, over `nonce`, or a new nonce when none is given. */
export async function sendRestoreKey(
  testApp: TestApp,
  auth: TestAuth | null,
  key: FakeRestoreKey,
  options: { nonce?: string; tweaks?: RestoreKeyTweaks; request?: TestRequestOptions } = {},
): Promise<TestResponse> {
  const nonce = options.nonce ?? (await restoreNonce(testApp));
  return testApp.request.post(CREATE_PATH, {
    ip: restoreKeyIp(),
    client: ANDROID_CLIENT,
    ...(auth === null ? {} : { auth }),
    body: { nonce, credential: key.create(nonce, options.tweaks) },
    ...options.request,
  });
}

/** E-AUTH-13 with `key`, over `nonce`, or a new nonce when none is given. */
export async function sendRestore(
  testApp: TestApp,
  key: FakeRestoreKey,
  options: { nonce?: string; tweaks?: RestoreKeyTweaks; request?: TestRequestOptions } = {},
): Promise<TestResponse> {
  const nonce = options.nonce ?? (await restoreNonce(testApp));
  return testApp.request.post(RESTORE_PATH, {
    ip: restoreKeyIp(),
    client: ANDROID_CLIENT,
    body: { nonce, credential: key.get(nonce, options.tweaks) },
    ...options.request,
  });
}

/** What `signedInPhone` made. */
export type SignedInPhone = {
  userId: string;
  sessionId: string;
  auth: TestAuth;
  key: FakeRestoreKey;
};

/**
 * A user signed in on an Android phone whose restore key is stored, by E-AUTH-12 itself, at the sign-in.
 * `session` then sets the times of the session, as if they had passed since; `user` any column of the user.
 */
export async function signedInPhone(
  testApp: TestApp,
  options: {
    user?: Parameters<typeof insertUser>[1];
    session?: { authenticatedAt?: Date; createdAt?: Date; expiresAt?: Date };
  } = {},
): Promise<SignedInPhone> {
  const user = await insertUser(testApp.deps.db, options.user);
  const now = testApp.deps.clock.now();
  const { row, token } = await insertSession(testApp.deps.db, {
    userId: user.id,
    platform: 'android',
    authenticatedAt: now,
    createdAt: now,
  });
  const auth: TestAuth = { kind: 'bearer', token };
  const key = new FakeRestoreKey();
  const response = await sendRestoreKey(testApp, auth, key);
  if (response.status !== 204) {
    throw new Error(`The restore key was refused with ${String(response.status)}.`);
  }
  if (options.session !== undefined) {
    await testApp.deps.db.update(sessions).set(options.session).where(eq(sessions.id, row.id));
  }
  return { userId: user.id, sessionId: row.id, auth, key };
}
