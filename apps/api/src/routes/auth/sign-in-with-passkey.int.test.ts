import { sessions, users } from '@citizenrun/db';
import type { SessionInfo } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { FakePasskey, UNCHECKED_TOUCH } from '../../testing/fakes/passkey.ts';
import type { PasskeyTweaks } from '../../testing/fakes/passkey.ts';
import {
  expectError,
  expectStatus,
  passkeyAccount,
  passkeyChallenge,
  postAs,
  removePasskeyAs,
  touchToAdd,
  touchToSignIn,
} from '../../testing/passkeys.ts';
import type { TestAuth } from '../../testing/request.ts';

const MINUTE_MS = 60 * 1000;
const SIGN_IN = '/v1/auth/passkey/sign-in';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

const newKey = (options?: ConstructorParameters<typeof FakePasskey>[1]) =>
  new FakePasskey(testApp.deps.env.PUBLIC_URL, options);
const remove = (auth: TestAuth, id: string) => removePasskeyAs(testApp, auth, id);

describe('POST /v1/auth/passkey/sign-in', () => {
  it('signs in the account of the passkey in a new session', async () => {
    const { userId, key } = await passkeyAccount(testApp);
    const response = await touchToSignIn(testApp, key);
    await expectStatus(response, 200);
    expect((await response.json<SessionInfo>()).me.id).toBe(userId);
    expect(await testApp.deps.db.$count(sessions)).toBe(2);
  });

  it('refuses what is not the touch of this passkey', async () => {
    const { key } = await passkeyAccount(testApp);
    const REFUSED: readonly PasskeyTweaks[] = [
      { signer: newKey() },
      { flags: UNCHECKED_TOUCH },
      { origin: 'https://evil.example.test' },
      { rpId: 'evil.example.test' },
      { type: 'webauthn.create' },
      { userHandle: 'A'.repeat(43) },
    ];
    for (const tweaks of REFUSED) {
      await expectError(await touchToSignIn(testApp, key, { tweaks }), 'identity_token_invalid');
    }
    await expectStatus(await touchToSignIn(testApp, key, { tweaks: { userHandle: null } }), 200);
  });

  it('refuses a counter that went back', async () => {
    const { key } = await passkeyAccount(testApp);
    await expectStatus(await touchToSignIn(testApp, key, { tweaks: { counter: 5 } }), 200);
    await expectError(
      await touchToSignIn(testApp, key, { tweaks: { counter: 5 } }),
      'identity_token_invalid',
    );
  });

  it('says that a passkey nobody here has is not known, and spends the challenge', async () => {
    const { challenge } = await passkeyChallenge(testApp, 'sign_in');
    const body = { challenge, credential: newKey().get(challenge) };
    await expectError(await postAs(testApp, SIGN_IN, null, body), 'passkey_unknown');
    await expectError(await postAs(testApp, SIGN_IN, null, body), 'nonce_invalid');
  });

  it('says that a passkey was removed only to who can touch it', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    await expectStatus(await remove(auth, key.id), 204);
    await expectError(await touchToSignIn(testApp, key), 'passkey_removed');
    // Somebody who knows its id alone learns what they learn of one that is in use.
    const { challenge } = await passkeyChallenge(testApp, 'sign_in');
    const credential = { ...newKey().get(challenge), id: key.id };
    const guess = await postAs(testApp, SIGN_IN, null, { challenge, credential });
    await expectError(guess, 'identity_token_invalid');
  });

  it('does not sign in an account that is being deleted', async () => {
    const { userId, key } = await passkeyAccount(testApp);
    await testApp.deps.db.update(users).set({ status: 'deleting' }).where(eq(users.id, userId));
    await expectError(await touchToSignIn(testApp, key), 'account_deleting');
  });

  it('confirms with the own passkey and with no other', async () => {
    const own = await passkeyAccount(testApp);
    const other = await passkeyAccount(testApp);
    testApp.deps.clock.advance(20 * MINUTE_MS);
    await expectError(
      await touchToSignIn(testApp, other.key, { auth: own.auth, intent: 'reauth' }),
      'reauth_mismatch',
    );
    await expectError(
      await touchToSignIn(testApp, own.key, { intent: 'reauth' }),
      'unauthenticated',
    );
    await expectStatus(
      await touchToSignIn(testApp, own.key, { auth: own.auth, intent: 'reauth' }),
      200,
    );
  });
});
