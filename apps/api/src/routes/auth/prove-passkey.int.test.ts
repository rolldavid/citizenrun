import { PASSKEY_PROOF_MS } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { passkeyProof } from '../../services/auth/passkey-proof.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { FakePasskey } from '../../testing/fakes/passkey.ts';
import {
  expectError,
  expectStatus,
  onlySessionOf,
  passkeyAccount,
  passkeyChallenge,
  postAs,
  removePasskeyAs,
  touchToAdd,
  touchToProve,
  touchToSignIn,
} from '../../testing/passkeys.ts';
import type { TestAuth } from '../../testing/request.ts';

const MINUTE_MS = 60 * 1000;
const PROVE = '/v1/auth/passkey/prove';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

const newKey = (options?: ConstructorParameters<typeof FakePasskey>[1]) =>
  new FakePasskey(testApp.deps.env.PUBLIC_URL, options);
const remove = (auth: TestAuth, id: string) => removePasskeyAs(testApp, auth, id);
const sessionOf = (userId: string) => onlySessionOf(testApp, userId);

describe('the touch noted in the session', () => {
  const proofOf = async (userId: string, limit: { withinMs?: number } = {}) => {
    const session = await sessionOf(userId);
    const { db, clock } = testApp.deps;
    return passkeyProof(db, { sessionId: session.id, now: clock.now(), ...limit });
  };

  it('counts for five minutes and is renewed by a touch, which is no sign-in', async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    const { clock } = testApp.deps;
    const before = await sessionOf(userId);
    clock.advance(PASSKEY_PROOF_MS - 1);
    expect(await proofOf(userId)).toEqual({ credentialId: key.id, isRemoved: false });
    clock.advance(1);
    expect(await proofOf(userId)).toBeNull();
    expect(await proofOf(userId, { withinMs: 60 * MINUTE_MS })).not.toBeNull();
    await expectStatus(await touchToProve(testApp, auth, key), 204);
    expect(await proofOf(userId)).toEqual({ credentialId: key.id, isRemoved: false });
    expect(await sessionOf(userId)).toMatchObject({
      id: before.id,
      tokenHash: before.tokenHash,
      authenticatedAt: before.authenticatedAt,
    });
  });

  it('takes no passkey of another account, and no challenge of another session', async () => {
    const own = await passkeyAccount(testApp);
    const other = await passkeyAccount(testApp);
    await expectError(await touchToProve(testApp, own.auth, other.key), 'passkey_unknown');
    const { challenge } = await passkeyChallenge(testApp, 'prove', own.auth);
    await expectError(
      await postAs(testApp, PROVE, other.auth, { challenge, credential: other.key.get(challenge) }),
      'nonce_invalid',
    );
  });

  it('takes a removed passkey, says so, and opens nothing with it', async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    const second = newKey();
    await expectStatus(await touchToAdd(testApp, auth, second), 204);
    await expectStatus(await remove(auth, key.id), 204);
    await expectStatus(await touchToProve(testApp, auth, key), 204);
    expect(await proofOf(userId)).toEqual({ credentialId: key.id, isRemoved: true });
    await expectError(await remove(auth, second.id), 'passkey_touch_required');
    await expectError(await touchToSignIn(testApp, key), 'passkey_removed');
  });
});
