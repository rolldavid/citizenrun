import { authIdentities, passkeys, users } from '@citizenrun/db';
import type { ErrorCode, SessionInfo } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { FakePasskey, UNCHECKED_TOUCH } from '../../testing/fakes/passkey.ts';
import type { PasskeyTweaks } from '../../testing/fakes/passkey.ts';
import {
  expectError,
  expectStatus,
  listPasskeysAs,
  onlySessionOf,
  passkeyAccount,
  passkeyChallenge,
  passkeySignup,
  postAs,
  touchToSignIn,
} from '../../testing/passkeys.ts';
import type { TestAuth } from '../../testing/request.ts';

const MINUTE_MS = 60 * 1000;
const SIGN_UP = '/v1/auth/passkey/sign-up';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

const newKey = (options?: ConstructorParameters<typeof FakePasskey>[1]) =>
  new FakePasskey(testApp.deps.env.PUBLIC_URL, options);
const listed = (auth: TestAuth) => listPasskeysAs(testApp, auth);
const sessionOf = (userId: string) => onlySessionOf(testApp, userId);

describe('POST /v1/auth/passkey/sign-up', () => {
  it('makes an account with a passkey alone', async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    const { db, clock } = testApp.deps;
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user).toMatchObject({ email: null, onboardingStep: 'photo' });
    expect(await db.select().from(authIdentities)).toEqual([]);
    const [stored] = await db.select().from(passkeys);
    expect(stored).toMatchObject({
      credentialId: key.id,
      userId,
      algorithm: -7,
      transports: ['internal', 'hybrid'],
      backupEligible: true,
      backedUp: true,
      givesSecret: null,
      removedAt: null,
    });
    expect(Buffer.from(stored?.userHandle ?? []).toString('base64url')).toBe(key.userHandle);
    expect(await sessionOf(userId)).toMatchObject({
      passkeyCredentialId: key.id,
      passkeyProvedAt: clock.now(),
    });
    expect(await listed(auth)).toEqual([
      {
        id: key.id,
        manager: 'Apple Passwords',
        syncs: true,
        createdAt: clock.now().toISOString(),
        lastUsedAt: clock.now().toISOString(),
      },
    ]);
  });

  it('answers what the account signs in with', async () => {
    const asked = await passkeyChallenge(testApp, 'sign_up');
    const response = await postAs(testApp, SIGN_UP, null, {
      challenge: asked.challenge,
      credential: newKey().create(asked),
      givesSecret: false,
      signup: passkeySignup(),
    });
    const body = await response.json<SessionInfo>();
    expect(body.me).toMatchObject({ signInMethods: [], passkeyCount: 1, email: null });
  });

  it('takes RS256, an unknown manager and one that sends a statement of its maker', async () => {
    const key = newKey({ algorithm: 'RS256', aaguid: '00'.repeat(16) });
    const { auth } = await passkeyAccount(testApp, key);
    expect(await listed(auth)).toEqual([expect.objectContaining({ manager: null })]);
    await expectStatus(await touchToSignIn(testApp, key), 200);
    const asked = await passkeyChallenge(testApp, 'sign_up');
    const response = await postAs(testApp, SIGN_UP, null, {
      challenge: asked.challenge,
      credential: newKey().create(asked, { fmt: 'packed' }),
      givesSecret: null,
      signup: passkeySignup(),
    });
    await expectStatus(response, 200);
  });

  const REFUSED: readonly (readonly [string, PasskeyTweaks, ErrorCode])[] = [
    ['a touch without a check', { flags: UNCHECKED_TOUCH }, 'identity_token_invalid'],
    ['another page', { origin: 'https://evil.example.test' }, 'identity_token_invalid'],
    ['another address', { rpId: 'evil.example.test' }, 'identity_token_invalid'],
    ['another algorithm', { alg: -8 }, 'identity_token_invalid'],
    ['a touch in place of a making', { type: 'webauthn.get' }, 'identity_token_invalid'],
    ['another challenge', { challenge: 'A'.repeat(43) }, 'nonce_invalid'],
  ];
  for (const [what, tweaks, code] of REFUSED) {
    it(`refuses ${what}`, async () => {
      const asked = await passkeyChallenge(testApp, 'sign_up');
      const response = await postAs(testApp, SIGN_UP, null, {
        challenge: asked.challenge,
        credential: newKey().create(asked, tweaks),
        givesSecret: null,
        signup: passkeySignup(),
      });
      await expectError(response, code);
      expect(await testApp.deps.db.select().from(users)).toEqual([]);
    });
  }

  it('takes a challenge once, in time and for its purpose, and never an id that is there', async () => {
    const asked = await passkeyChallenge(testApp, 'sign_up');
    const key = newKey();
    const body = {
      challenge: asked.challenge,
      credential: key.create(asked),
      givesSecret: null,
      signup: passkeySignup(),
    };
    await expectStatus(await postAs(testApp, SIGN_UP, null, body), 200);
    await expectError(await postAs(testApp, SIGN_UP, null, body), 'nonce_invalid');

    const again = await passkeyChallenge(testApp, 'sign_up');
    const taken = { ...body, challenge: again.challenge, credential: key.create(again) };
    await expectError(await postAs(testApp, SIGN_UP, null, taken), 'identity_token_invalid');

    const forSignIn = await passkeyChallenge(testApp, 'sign_in');
    const wrong = {
      ...body,
      challenge: forSignIn.challenge,
      credential: newKey().create(forSignIn),
    };
    await expectError(await postAs(testApp, SIGN_UP, null, wrong), 'nonce_invalid');

    const late = await passkeyChallenge(testApp, 'sign_up');
    testApp.deps.clock.advance(6 * MINUTE_MS);
    const tooLate = { ...body, challenge: late.challenge, credential: newKey().create(late) };
    await expectError(await postAs(testApp, SIGN_UP, null, tooLate), 'nonce_invalid');
    expect(await testApp.deps.db.$count(users)).toBe(1);
  });

  it('leaves the challenge usable when only the sign-up details are refused', async () => {
    const asked = await passkeyChallenge(testApp, 'sign_up');
    const signup = passkeySignup();
    const body = {
      challenge: asked.challenge,
      credential: newKey().create(asked),
      givesSecret: null,
    };
    const outdated = passkeySignup({
      agreements: {
        termsVersion: '2000-01-01',
        contentPolicyVersion: '2000-01-01',
        privacyPolicyVersion: '2000-01-01',
      },
    });
    await expectError(
      await postAs(testApp, SIGN_UP, null, { ...body, signup: outdated }),
      'consent_version_outdated',
    );
    await expectStatus(await postAs(testApp, SIGN_UP, null, { ...body, signup }), 200);
  });
});
