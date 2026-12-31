import { LEGAL_VERSIONS } from '@citizenrun/shared';
import type { PasskeyChallenge, PasskeyPurpose, SessionInfo } from '@citizenrun/shared';
import type { TestApp } from './app.ts';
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
  options: { auth?: TestAuth; intent?: 'sign_in' | 'reauth'; tweaks?: PasskeyTweaks } = {},
): Promise<TestResponse> {
  const { challenge } = await passkeyChallenge(testApp, 'sign_in');
  return postAs(testApp, '/v1/auth/passkey/sign-in', options.auth ?? null, {
    challenge,
    credential: key.get(challenge, options.tweaks),
    intent: options.intent ?? 'sign_in',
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
