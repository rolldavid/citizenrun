import { authChallenges, restoreCredentials, sessions } from '@citizenrun/db';
import { insertRateCounter, insertUser, noJobs } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { sha256Hex } from '@citizenrun/shared/crypto';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { deleteSession } from '../../services/auth/sessions.ts';
import type { TestApp } from '../../testing/app.ts';
import { insertSession } from '../../testing/factories.ts';
import { FakeRestoreKey } from '../../testing/fakes/restore-key.ts';
import type { RestoreKeyTweaks } from '../../testing/fakes/restore-key.ts';
import { duringChange, withWritesHeld } from '../../testing/held-writes.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';
import {
  createRestoreKeyApp,
  restoreKeyIp,
  restoreNonce,
  sendRestore,
  sendRestoreKey,
  signedInPhone,
} from '../../testing/restore-keys.ts';

// E-AUTH-12: TEST-api-AUTH and CTL-18 for POST /v1/auth/restore-key.
const PATH = '/v1/auth/restore-key';
const SECOND_MS = 1000;
const HOUR_MS = 60 * 60 * SECOND_MS;
const DAY_MS = 24 * HOUR_MS;
// auth.restoreKey: 20 an hour per user.
const PER_USER_HOUR = 20;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createRestoreKeyApp();
});

async function expectError(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

async function phoneSession(
  platform: 'ios' | 'android' | 'web' = 'android',
  user: Parameters<typeof insertUser>[1] = {},
): Promise<{ userId: string; sessionId: string; auth: TestAuth }> {
  const { id: userId } = await insertUser(testApp.deps.db, user);
  const { row, token } = await insertSession(testApp.deps.db, { userId, platform });
  return { userId, sessionId: row.id, auth: { kind: 'bearer', token } };
}

function storedKeys() {
  return testApp.deps.db.select().from(restoreCredentials);
}

async function nonceUsed(nonce: string): Promise<boolean> {
  const [row] = await testApp.deps.db
    .select({ usedAt: authChallenges.usedAt })
    .from(authChallenges)
    .where(eq(authChallenges.secretHash, sha256Hex(nonce)));
  if (row === undefined) {
    throw new Error('The nonce row is missing.');
  }
  return row.usedAt !== null;
}

describe('POST /v1/auth/restore-key', () => {
  it('stores the id and the public key for the session, and nothing else', async () => {
    const { sessionId, auth } = await phoneSession();
    const key = new FakeRestoreKey();
    const nonce = await restoreNonce(testApp);
    const response = await sendRestoreKey(testApp, auth, key, { nonce });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    const stored = await storedKeys();
    expect(stored).toEqual([
      {
        credentialId: key.id,
        sessionId,
        publicKey: expect.any(Uint8Array),
        createdAt: expect.any(Date),
      },
    ]);
    expect(await nonceUsed(nonce)).toBe(true);
  });

  it('a second key replaces the first, which restores nothing after', async () => {
    const { sessionId, auth } = await phoneSession();
    const first = new FakeRestoreKey();
    const second = new FakeRestoreKey();
    expect((await sendRestoreKey(testApp, auth, first)).status).toBe(204);
    expect((await sendRestoreKey(testApp, auth, second)).status).toBe(204);
    // The same key again, after an answer that was lost on the way.
    expect((await sendRestoreKey(testApp, auth, second)).status).toBe(204);
    expect((await storedKeys()).map((row) => [row.credentialId, row.sessionId])).toEqual([
      [second.id, sessionId],
    ]);
    await expectError(await sendRestore(testApp, first), 'identity_token_invalid');
    expect((await sendRestore(testApp, second)).status).toBe(200);
  });

  it('a credential id another session holds is refused and left as it was', async () => {
    const owner = await signedInPhone(testApp);
    const before = await storedKeys();
    const { auth } = await phoneSession();
    const own = new FakeRestoreKey();
    expect((await sendRestoreKey(testApp, auth, own)).status).toBe(204);
    // Another key pair under the owner's id: a creation is not signed, so only the store can refuse it.
    const nonce = await restoreNonce(testApp);
    await expectError(
      await sendRestoreKey(testApp, auth, new FakeRestoreKey(owner.key.id), { nonce }),
      'identity_token_invalid',
    );
    expect(await nonceUsed(nonce)).toBe(false);
    const after = await storedKeys();
    expect(after).toHaveLength(2);
    expect(after).toEqual(expect.arrayContaining(before));
    expect(after.map((row) => row.credentialId)).toContain(own.id);
  });

  it.each<[string, RestoreKeyTweaks]>([
    ['another relying party', { rpId: 'example.test' }],
    ['a signature in place of a creation', { type: 'webauthn.get' }],
    ['another algorithm', { alg: -257 }],
    ['an attestation', { fmt: 'android-key' }],
  ])('%s is refused', async (_name, tweaks) => {
    const { auth } = await phoneSession();
    await expectError(
      await sendRestoreKey(testApp, auth, new FakeRestoreKey(), { tweaks }),
      'identity_token_invalid',
    );
    expect(await storedKeys()).toEqual([]);
  });

  it('an app signature that is not accepted answers 503 and is logged once', async () => {
    const { auth } = await phoneSession();
    const nonce = await restoreNonce(testApp);
    const tweaks = { origin: `android:apk-key-hash:${'A'.repeat(43)}` };
    await expectError(
      await sendRestoreKey(testApp, auth, new FakeRestoreKey(), { nonce, tweaks }),
      'provider_not_configured',
    );
    expect(await storedKeys()).toEqual([]);
    expect(await nonceUsed(nonce)).toBe(false);
    expect(
      testApp.logs.filter((line) => line.parsed['event'] === 'auth.restore_origin_not_accepted'),
    ).toHaveLength(1);
  });

  it('a nonce works once, within its time, for the key made over it', async () => {
    const { auth } = await phoneSession();
    const nonce = await restoreNonce(testApp);
    expect((await sendRestoreKey(testApp, auth, new FakeRestoreKey(), { nonce })).status).toBe(204);
    await expectError(
      await sendRestoreKey(testApp, auth, new FakeRestoreKey(), { nonce }),
      'nonce_invalid',
    );
    const other = await restoreNonce(testApp);
    await expectError(
      await sendRestoreKey(testApp, auth, new FakeRestoreKey(), {
        nonce: other,
        tweaks: { challenge: await restoreNonce(testApp) },
      }),
      'nonce_invalid',
    );
    await testApp.deps.db
      .update(authChallenges)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(authChallenges.secretHash, sha256Hex(other)));
    await expectError(
      await sendRestoreKey(testApp, auth, new FakeRestoreKey(), { nonce: other }),
      'nonce_invalid',
    );
    expect(await storedKeys()).toHaveLength(1);
  });

  it('two requests at once with one nonce store one key', async () => {
    const first = await phoneSession();
    const second = await phoneSession();
    const nonce = await restoreNonce(testApp);
    const responses = await withWritesHeld('auth_challenges', 2, () =>
      [first, second].map(({ auth }) =>
        sendRestoreKey(testApp, auth, new FakeRestoreKey(), { nonce }),
      ),
    );
    expect(responses.map((response) => response.status).sort()).toEqual([204, 422]);
    expect(await storedKeys()).toHaveLength(1);
  });

  it('only an Android session on an Android client with an Android nonce', async () => {
    const { auth } = await phoneSession();
    await expectError(
      await sendRestoreKey(testApp, auth, new FakeRestoreKey(), {
        nonce: await restoreNonce(testApp, 'ios/1.4.0'),
      }),
      'nonce_invalid',
    );
    await expectError(
      await sendRestoreKey(testApp, auth, new FakeRestoreKey(), {
        request: { client: 'ios/1.4.0' },
      }),
      'nonce_invalid',
    );
    const phone = await phoneSession('ios');
    await expectError(
      await sendRestoreKey(testApp, phone.auth, new FakeRestoreKey()),
      'nonce_invalid',
    );
    expect(await storedKeys()).toEqual([]);
  });

  it('needs a session, and one that a logout ends meanwhile gets no key', async () => {
    await expectError(await sendRestoreKey(testApp, null, new FakeRestoreKey()), 'unauthenticated');
    const { sessionId, auth } = await phoneSession();
    const nonce = await restoreNonce(testApp);
    const response = await duringChange(
      (tx) => deleteSession(tx, sessionId, { enqueue: noJobs }),
      () => sendRestoreKey(testApp, auth, new FakeRestoreKey(), { nonce }),
    );
    await expectError(response, 'unauthenticated');
    expect(await storedKeys()).toEqual([]);
  });

  describe('near the start of the session only', () => {
    let clock: FakeClock;

    beforeEach(async () => {
      clock = new FakeClock();
      testApp = await createRestoreKeyApp({ clock });
    });

    it('a session older than 24 hours registers no key and keeps the one it has', async () => {
      const phone = await signedInPhone(testApp);
      const before = await storedKeys();

      // The holder of nothing but the session token, once the 24 hours are over.
      clock.advance(DAY_MS + 1);
      const own = new FakeRestoreKey();
      const nonce = await restoreNonce(testApp);
      await expectError(
        await sendRestoreKey(testApp, phone.auth, own, { nonce }),
        'recent_sign_in_required',
      );

      expect(await storedKeys()).toEqual(before);
      expect(await nonceUsed(nonce)).toBe(false);
      await expectError(await sendRestore(testApp, own), 'identity_token_invalid');
      expect((await sendRestore(testApp, phone.key)).status).toBe(200);
    });

    it('24 hours to the millisecond is still in time', async () => {
      const phone = await signedInPhone(testApp);
      clock.advance(DAY_MS);
      const own = new FakeRestoreKey();
      expect((await sendRestoreKey(testApp, phone.auth, own)).status).toBe(204);
      expect((await storedKeys()).map((row) => row.credentialId)).toEqual([own.id]);
    });

    it('a restored session has 24 hours of its own, whatever its sign-in time', async () => {
      const phone = await signedInPhone(testApp);
      clock.advance(40 * DAY_MS);
      const restored = await sendRestore(testApp, phone.key);
      const { token } = await restored.json<{ token: string }>();
      const auth: TestAuth = { kind: 'bearer', token };
      clock.advance(DAY_MS);
      expect((await sendRestoreKey(testApp, auth, new FakeRestoreKey())).status).toBe(204);
      clock.advance(1);
      await expectError(
        await sendRestoreKey(testApp, auth, new FakeRestoreKey()),
        'recent_sign_in_required',
      );
    });

    it('using the session does not move its 24 hours', async () => {
      const phone = await signedInPhone(testApp);
      for (let hour = 0; hour < 25; hour += 1) {
        clock.advance(HOUR_MS);
        expect((await testApp.request.get('/v1/me', { auth: phone.auth })).status).toBe(200);
      }
      await expectError(
        await sendRestoreKey(testApp, phone.auth, new FakeRestoreKey()),
        'recent_sign_in_required',
      );
    });

    it('reads the age again once the session is locked', async () => {
      const { sessionId, auth } = await phoneSession();
      await testApp.deps.db
        .update(sessions)
        .set({ createdAt: clock.now() })
        .where(eq(sessions.id, sessionId));
      const nonce = await restoreNonce(testApp);
      const response = await duringChange(
        (tx) =>
          tx
            .update(sessions)
            .set({ createdAt: new Date(clock.now().getTime() - DAY_MS - SECOND_MS) })
            .where(eq(sessions.id, sessionId)),
        () => sendRestoreKey(testApp, auth, new FakeRestoreKey(), { nonce }),
      );
      await expectError(response, 'recent_sign_in_required');
      expect(await storedKeys()).toEqual([]);
      expect(await nonceUsed(nonce)).toBe(false);
    });

    it('is the answer for an old session where a certificate is missing or another one too', async () => {
      const phone = await signedInPhone(testApp);
      clock.advance(DAY_MS + 1);
      const tweaks = { origin: `android:apk-key-hash:${'A'.repeat(43)}` };
      await expectError(
        await sendRestoreKey(testApp, phone.auth, new FakeRestoreKey(), { tweaks }),
        'recent_sign_in_required',
      );
      const unset = await createRestoreKeyApp({
        clock,
        env: { ANDROID_CERT_FINGERPRINTS: undefined },
      });
      await expectError(
        await sendRestoreKey(unset, phone.auth, new FakeRestoreKey()),
        'recent_sign_in_required',
      );
    });
  });

  it('a suspended user may store one', async () => {
    const { auth } = await phoneSession('android', {
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'spam',
    });
    expect((await sendRestoreKey(testApp, auth, new FakeRestoreKey())).status).toBe(204);
  });

  it('invalid input is 400', async () => {
    const { auth } = await phoneSession();
    const nonce = await restoreNonce(testApp);
    const credential = new FakeRestoreKey().create(nonce);
    for (const body of [
      {},
      { nonce },
      { nonce: 'short', credential },
      { nonce, credential: { ...credential, type: 'password' } },
      { nonce, credential: { ...credential, id: 'not base64url' } },
    ]) {
      await expectError(
        await testApp.request.post(PATH, {
          ip: restoreKeyIp(),
          client: 'android/1.4.0',
          auth,
          body,
        }),
        'invalid_request',
      );
    }
    expect(await nonceUsed(nonce)).toBe(false);
  });

  it('is off without a certificate, before the nonce is read', async () => {
    testApp = await createRestoreKeyApp({ env: { ANDROID_CERT_FINGERPRINTS: undefined } });
    const { auth } = await phoneSession();
    const nonce = await restoreNonce(testApp);
    await expectError(
      await sendRestoreKey(testApp, auth, new FakeRestoreKey(), { nonce }),
      'provider_not_configured',
    );
    expect(await nonceUsed(nonce)).toBe(false);
  });

  it('is limited to 20 an hour for a user', async () => {
    const { userId, auth } = await phoneSession();
    const now = testApp.deps.clock.now().getTime();
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:restore_key:1h`,
      windowStart: new Date(Math.floor(now / HOUR_MS) * HOUR_MS),
      count: PER_USER_HOUR,
    });
    await expectError(await sendRestoreKey(testApp, auth, new FakeRestoreKey()), 'rate_limited');
  });
});
