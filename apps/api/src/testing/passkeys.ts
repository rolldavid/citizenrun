import { sessions, users } from '@citizenrun/db';
import { insertUser } from '@citizenrun/db/testing';
import { ERROR_CODES, LEGAL_VERSIONS } from '@citizenrun/shared';
import type {
  Confirms,
  ErrorCode,
  PasskeyChallenge,
  PasskeyList,
  PasskeyPurpose,
  SessionInfo,
} from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { expect } from 'vitest';
import type { TestApp } from './app.ts';
import { insertIdentity, insertSession } from './factories.ts';
import { FakePasskey } from './fakes/passkey.ts';
import type { PasskeyTweaks } from './fakes/passkey.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from './request.ts';

const HOSTS = 250;
let nextHost = 0;

/** An address of its own for each request, so no case nears a per-address limit. */
export function passkeyIp(): string {
  nextHost += 1;
  return `198.51.100.${String((nextHost % HOSTS) + 1)}`;
}

/** Sign-up details a new account is made with. */
export function passkeySignup(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    age: { method: 'none', sourceTier: null },
    agreements: {
      termsVersion: LEGAL_VERSIONS.terms,
      contentPolicyVersion: LEGAL_VERSIONS.content_policy,
      privacyPolicyVersion: LEGAL_VERSIONS.privacy_policy,
    },
    ...overrides,
  };
}

/** A POST with an address of its own, as the session of `auth` when there is one. */
export function postAs(
  testApp: TestApp,
  path: string,
  auth: TestAuth | null,
  body: unknown,
  request: TestRequestOptions = {},
): Promise<TestResponse> {
  return testApp.request.post(path, {
    ip: passkeyIp(),
    ...(auth === null ? {} : { auth }),
    body,
    ...request,
  });
}

/** What a browser is asked with for `purpose`. */
export async function passkeyChallenge(
  testApp: TestApp,
  purpose: PasskeyPurpose,
  auth: TestAuth | null = null,
): Promise<PasskeyChallenge> {
  const response = await postAs(testApp, '/v1/auth/passkey/challenge', auth, { purpose });
  if (response.status !== 200) {
    throw new Error(`The challenge was refused with ${String(response.status)}.`);
  }
  return response.json<PasskeyChallenge>();
}

/** An account made by the routes themselves with a passkey alone. */
export async function passkeyAccount(
  testApp: TestApp,
  key = new FakePasskey(testApp.deps.env.PUBLIC_URL),
): Promise<{ userId: string; auth: TestAuth; key: FakePasskey }> {
  const asked = await passkeyChallenge(testApp, 'sign_up');
  const response = await postAs(testApp, '/v1/auth/passkey/sign-up', null, {
    challenge: asked.challenge,
    credential: key.create(asked),
    givesSecret: null,
    signup: passkeySignup(),
  });
  if (response.status !== 200) {
    throw new Error(`The sign-up was refused with ${String(response.status)}.`);
  }
  const { token, me } = await response.json<SessionInfo>();
  if (token === null) {
    throw new Error('The sign-up answered no token.');
  }
  return { userId: me.id, auth: { kind: 'bearer', token }, key };
}

/** Signs in with `key`. */
export async function touchToSignIn(
  testApp: TestApp,
  key: FakePasskey,
  options: {
    auth?: TestAuth;
    intent?: 'sign_in' | 'reauth';
    confirms?: Confirms;
    tweaks?: PasskeyTweaks;
  } = {},
): Promise<TestResponse> {
  const { challenge } = await passkeyChallenge(testApp, 'sign_in');
  return postAs(testApp, '/v1/auth/passkey/sign-in', options.auth ?? null, {
    challenge,
    credential: key.get(challenge, options.tweaks),
    intent: options.intent ?? 'sign_in',
    ...(options.confirms === undefined ? {} : { confirms: options.confirms }),
  });
}

/** Touches `key` in the session of `auth`. */
export async function touchToProve(
  testApp: TestApp,
  auth: TestAuth,
  key: FakePasskey,
): Promise<TestResponse> {
  const { challenge } = await passkeyChallenge(testApp, 'prove', auth);
  return postAs(testApp, '/v1/auth/passkey/prove', auth, {
    challenge,
    credential: key.get(challenge),
  });
}

/** Adds `key` to the account of `auth`. */
export async function touchToAdd(
  testApp: TestApp,
  auth: TestAuth,
  key: FakePasskey,
): Promise<TestResponse> {
  const asked = await passkeyChallenge(testApp, 'add', auth);
  return postAs(testApp, '/v1/me/passkeys', auth, {
    challenge: asked.challenge,
    credential: key.create(asked),
    givesSecret: true,
  });
}

/** The refusal `code`, with the status it is registered under. */
export async function expectError(response: TestResponse, code: ErrorCode): Promise<void> {
  const body = await response.json<{ error: { code: string } }>();
  expect(body.error.code).toBe(code);
  expect(response.status).toBe(ERROR_CODES[code].status);
}

/** The status, with what the answer says where it is another one. */
export async function expectStatus(response: TestResponse, status: number): Promise<void> {
  expect([response.status, response.status === status ? '' : await response.text()]).toEqual([
    status,
    '',
  ]);
}

/** Signs the person of `auth` in again with `key`, for the one thing `confirms` names. */
export async function touchToConfirm(
  testApp: TestApp,
  auth: TestAuth,
  key: FakePasskey,
  confirms: Confirms,
): Promise<TestAuth> {
  const response = await touchToSignIn(testApp, key, { auth, intent: 'reauth', confirms });
  await expectStatus(response, 200);
  const { token } = await response.json<SessionInfo>();
  return { kind: 'bearer', token: token ?? '' };
}

/** Takes the passkey `id` off after a sign-in with `key` made for it, and answers with its session. */
export async function removeAfterTouch(
  testApp: TestApp,
  auth: TestAuth,
  key: FakePasskey,
  id: string,
): Promise<{ response: TestResponse; auth: TestAuth }> {
  const own = await touchToConfirm(testApp, auth, key, `passkey:${id}`);
  return { response: await removePasskeyAs(testApp, own, id), auth: own };
}

export function removePasskeyAs(
  testApp: TestApp,
  auth: TestAuth,
  id: string,
): Promise<TestResponse> {
  return testApp.request.delete(`/v1/me/passkeys/${id}`, { auth, ip: passkeyIp() });
}

export async function listPasskeysAs(
  testApp: TestApp,
  auth: TestAuth,
): Promise<PasskeyList['passkeys']> {
  const response = await testApp.request.get('/v1/me/passkeys', { auth, ip: passkeyIp() });
  return (await response.json<PasskeyList>()).passkeys;
}

export async function onlySessionOf(testApp: TestApp, userId: string) {
  const [row] = await testApp.deps.db.select().from(sessions).where(eq(sessions.userId, userId));
  if (row === undefined) {
    throw new Error('The user has no session.');
  }
  return row;
}

/** An account that signs in with an address or Google and has no passkey, in a session of its own. */
export async function addressAccount(
  testApp: TestApp,
  provider: 'email' | 'google' = 'email',
): Promise<{ userId: string; auth: TestAuth; email: string }> {
  const { db, clock } = testApp.deps;
  const user = await insertUser(db);
  const email = `${user.id}@example.test`;
  await db.update(users).set({ email }).where(eq(users.id, user.id));
  await insertIdentity(db, {
    userId: user.id,
    provider,
    subject: provider === 'email' ? email : user.id,
    email,
  });
  const { token } = await insertSession(db, { userId: user.id, authenticatedAt: clock.now() });
  return { userId: user.id, auth: { kind: 'bearer', token }, email };
}
