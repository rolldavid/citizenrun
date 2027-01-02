import {
  authChallenges,
  markAccountDeleting,
  restoreCredentials,
  sessions,
  users,
} from '@citizenrun/db';
import { insertUser, noJobs } from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, MeSchema } from '@citizenrun/shared';
import type { ErrorCode, SessionInfo } from '@citizenrun/shared';
import { sha256Hex } from '@citizenrun/shared/crypto';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as completeSignIn from '../../services/auth/complete-sign-in.ts';
import { createSession, deleteAllSessions, deleteSession } from '../../services/auth/sessions.ts';
import type { TestApp } from '../../testing/app.ts';
import { confirmAs } from '../../testing/auth.ts';
import { insertIdentity } from '../../testing/factories.ts';
import { FakeIdentityProviders } from '../../testing/fakes/identity.ts';
import { FIXTURE_UPLOAD_FINGERPRINT, FakeRestoreKey } from '../../testing/fakes/restore-key.ts';
import type { RestoreKeyTweaks } from '../../testing/fakes/restore-key.ts';
import { duringChange, withWritesHeld } from '../../testing/held-writes.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';
import {
  ANDROID_CLIENT,
  createRestoreKeyApp,
  restoreKeyIp,
  restoreNonce,
  sendRestore,
  sendRestoreKey,
  signedInPhone,
} from '../../testing/restore-keys.ts';
import type { SignedInPhone } from '../../testing/restore-keys.ts';

const answer = vi.hoisted(() => ({ isFailing: false }));
vi.mock('../../services/auth/complete-sign-in.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof completeSignIn>();
  return {
    ...actual,
    answerSignIn: (...input: Parameters<typeof actual.answerSignIn>) =>
      answer.isFailing ? Promise.reject(new Error('fixture')) : actual.answerSignIn(...input),
  };
});

// E-AUTH-13: TEST-api-AUTH, CTL-16, CTL-17 and CTL-18 for POST /v1/auth/restore.
const PATH = '/v1/auth/restore';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const SESSIONS_MAX = 20;
// auth.token allows 60 an hour per address.
const PER_ADDRESS_HOURLY = 60;

let testApp: TestApp;
let identity: FakeIdentityProviders;

beforeEach(async () => {
  answer.isFailing = false;
  const clock = new FakeClock();
  identity = new FakeIdentityProviders(clock);
  testApp = await createRestoreKeyApp({ clock, identity, env: identity.appleEnv() });
});

function shift(at: Date, ms: number): Date {
  return new Date(at.getTime() + ms);
}

async function expectError(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

async function expectRestored(
  response: TestResponse,
): Promise<{ info: SessionInfo; auth: TestAuth }> {
  expect(response.status).toBe(200);
  const info = await response.json<SessionInfo>();
  MeSchema.parse(info.me);
  expect(info.created).toBe(false);
  expect(info.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  return { info, auth: { kind: 'bearer', token: info.token ?? '' } };
}

function sessionsOf(userId: string) {
  return testApp.deps.db.select().from(sessions).where(eq(sessions.userId, userId));
}

async function sessionOf(auth: TestAuth) {
  const [row] = await testApp.deps.db
    .select()
    .from(sessions)
    .where(eq(sessions.tokenHash, sha256Hex(auth.token)));
  if (row === undefined) {
    throw new Error('The session row is missing.');
  }
  return row;
}

async function meStatus(auth: TestAuth): Promise<number> {
  return (await testApp.request.get('/v1/me', { auth })).status;
}

describe('POST /v1/auth/restore', () => {
  it('signs the user in with a session of its own and keeps the old phone signed in', async () => {
    const phone = await signedInPhone(testApp);
    const response = await sendRestore(testApp, phone.key);
    expect(response.headers.get('set-cookie')).toBeNull();
    const { info, auth } = await expectRestored(response);
    expect(info.me.id).toBe(phone.userId);
    const now = testApp.deps.clock.now();
    expect(info.expiresAt).toBe(shift(now, 90 * DAY_MS).toISOString());
    expect(await sessionOf(auth)).toMatchObject({
      userId: phone.userId,
      platform: 'android',
      createdAt: now,
      lastSeenAt: now,
    });
    expect(await meStatus(auth)).toBe(200);
    expect(await meStatus(phone.auth)).toBe(200);
    // The new phone makes a key of its own; the old one is still the old session's.
    const own = new FakeRestoreKey();
    expect((await sendRestoreKey(testApp, auth, own)).status).toBe(204);
    expect(await testApp.deps.db.$count(restoreCredentials)).toBe(2);
    await expectRestored(await sendRestore(testApp, own));
  });

  it('is not a recent sign-in: the earlier of the source time and 12 hours ago', async () => {
    const now = testApp.deps.clock.now();
    const fresh = await signedInPhone(testApp);
    const restored = await expectRestored(await sendRestore(testApp, fresh.key));
    expect((await sessionOf(restored.auth)).authenticatedAt).toEqual(shift(now, -12 * HOUR_MS));
    const signedInAt = shift(now, -40 * DAY_MS);
    const old = await signedInPhone(testApp, {
      session: { authenticatedAt: signedInAt, createdAt: signedInAt },
    });
    const later = await expectRestored(await sendRestore(testApp, old.key));
    expect((await sessionOf(later.auth)).authenticatedAt).toEqual(signedInAt);

    // No export and no deletion until the user signs in again.
    for (const send of [
      () => testApp.request.delete('/v1/me', { auth: restored.auth, body: {} }),
      () => testApp.request.post('/v1/me/export', { auth: restored.auth, body: {} }),
    ]) {
      await expectError(await send(), 'recent_sign_in_required');
    }
  });

  it('a chain of restores ends 365 days after the last real sign-in', async () => {
    const clock = testApp.deps.clock;
    const signedInAt = clock.now();
    const phone = await signedInPhone(testApp);
    let key = phone.key;
    for (let hop = 0; hop < 5; hop += 1) {
      clock.advance(73 * DAY_MS);
      const { auth } = await expectRestored(await sendRestore(testApp, key));
      expect((await sessionOf(auth)).authenticatedAt.getTime()).toBeLessThanOrEqual(
        signedInAt.getTime(),
      );
      key = new FakeRestoreKey();
      expect((await sendRestoreKey(testApp, auth, key)).status).toBe(204);
    }
    // 365 days to the second still restores; one second more does not.
    expect(clock.now()).toEqual(shift(signedInAt, 365 * DAY_MS));
    clock.advance(SECOND_MS);
    await expectError(await sendRestore(testApp, key), 'identity_token_invalid');
  });

  it('promotes no admin', async () => {
    const phone = await signedInPhone(testApp, { user: { email: 'admin@example.test' } });
    const { info } = await expectRestored(await sendRestore(testApp, phone.key));
    expect(info.me.role).toBe('user');
    const [user] = await testApp.deps.db
      .select({ role: users.role })
      .from(users)
      .where(eq(users.id, phone.userId));
    expect(user?.role).toBe('user');
    expect(
      testApp.logs.filter((line) => line.parsed['event'] === 'auth.admin_bootstrap'),
    ).toHaveLength(0);
  });

  it('a replay is refused, one after the other and at once', async () => {
    const phone = await signedInPhone(testApp);
    const nonce = await restoreNonce(testApp);
    await expectRestored(await sendRestore(testApp, phone.key, { nonce }));
    await expectError(await sendRestore(testApp, phone.key, { nonce }), 'nonce_invalid');

    const next = await restoreNonce(testApp);
    const responses = await withWritesHeld('auth_challenges', 2, () => [
      sendRestore(testApp, phone.key, { nonce: next }),
      sendRestore(testApp, phone.key, { nonce: next }),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 422]);
    expect(await sessionsOf(phone.userId)).toHaveLength(3);
  });

  it.each<[string, RestoreKeyTweaks, ErrorCode]>([
    ['another relying party', { rpId: 'example.test' }, 'identity_token_invalid'],
    ['another key', { signer: new FakeRestoreKey() }, 'identity_token_invalid'],
    [
      'another key from another app',
      { signer: new FakeRestoreKey(), origin: `android:apk-key-hash:${'A'.repeat(43)}` },
      'identity_token_invalid',
    ],
    ['a creation in place of a signature', { type: 'webauthn.create' }, 'identity_token_invalid'],
    ['another challenge', { challenge: 'A'.repeat(43) }, 'nonce_invalid'],
  ])('%s is refused and the nonce stays usable', async (_name, tweaks, code) => {
    const phone = await signedInPhone(testApp);
    const nonce = await restoreNonce(testApp);
    await expectError(await sendRestore(testApp, phone.key, { nonce, tweaks }), code);
    expect(await sessionsOf(phone.userId)).toHaveLength(1);
    await expectRestored(await sendRestore(testApp, phone.key, { nonce }));
  });

  it('another challenge is refused alike for a stored id and an unknown one', async () => {
    const phone = await signedInPhone(testApp);
    const tweaks = { challenge: 'A'.repeat(43) };
    await expectError(await sendRestore(testApp, phone.key, { tweaks }), 'nonce_invalid');
    await expectError(
      await sendRestore(testApp, new FakeRestoreKey(), { tweaks }),
      'nonce_invalid',
    );
  });

  it('a session that cannot be answered is ended, and the key restores later', async () => {
    const phone = await signedInPhone(testApp);
    answer.isFailing = true;
    await expectError(await sendRestore(testApp, phone.key), 'internal');
    expect((await sessionsOf(phone.userId)).map((row) => row.id)).toEqual([phone.sessionId]);
    answer.isFailing = false;
    await expectRestored(await sendRestore(testApp, phone.key));
  });

  it('a good key under a wrong certificate setting answers 503, signs nobody in and works once it is right', async () => {
    const phone = await signedInPhone(testApp);
    const wrong = await createRestoreKeyApp({
      env: { ANDROID_CERT_FINGERPRINTS: FIXTURE_UPLOAD_FINGERPRINT },
    });
    const nonce = await restoreNonce(wrong);
    await expectError(await sendRestore(wrong, phone.key, { nonce }), 'provider_not_configured');
    expect(await sessionsOf(phone.userId)).toHaveLength(1);
    expect(await testApp.deps.db.$count(restoreCredentials)).toBe(1);
    const warnings = wrong.logs.filter(
      (line) => line.parsed['event'] === 'auth.restore_origin_not_accepted',
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.parsed['level']).toBe('warn');
    // A key that was never stored is refused for good whatever the setting is.
    await expectError(await sendRestore(wrong, new FakeRestoreKey()), 'identity_token_invalid');

    await expectRestored(await sendRestore(testApp, phone.key, { nonce }));
  });

  it('a key that was never stored, an expired nonce and another platform are refused', async () => {
    await expectError(await sendRestore(testApp, new FakeRestoreKey()), 'identity_token_invalid');
    const phone = await signedInPhone(testApp);
    const nonce = await restoreNonce(testApp);
    await testApp.deps.db
      .update(authChallenges)
      .set({ expiresAt: new Date(Date.now() - SECOND_MS) })
      .where(eq(authChallenges.secretHash, sha256Hex(nonce)));
    await expectError(await sendRestore(testApp, phone.key, { nonce }), 'nonce_invalid');
    await expectError(
      await sendRestore(testApp, phone.key, { nonce: await restoreNonce(testApp, 'ios/1.4.0') }),
      'nonce_invalid',
    );
    for (const client of ['ios/1.4.0', 'web/1.4.0']) {
      await expectError(
        await sendRestore(testApp, phone.key, { request: { client } }),
        'nonce_invalid',
      );
    }
    expect(await sessionsOf(phone.userId)).toHaveLength(1);
  });

  // Each path that ends a session ends its key, by the endpoint a client or a provider calls.
  const ENDINGS: ReadonlyArray<readonly [string, (phone: SignedInPhone) => Promise<void>]> = [
    [
      'a logout',
      async ({ auth }) => {
        const response = await testApp.request.post('/v1/auth/logout', { auth, body: {} });
        expect(response.status).toBe(204);
      },
    ],
    [
      'a logout everywhere from another device',
      async ({ userId }) => {
        const other = await testApp.deps.db.transaction((tx) =>
          createSession(tx, {
            userId,
            platform: 'web',
            now: testApp.deps.clock.now(),
            enqueue: noJobs,
          }),
        );
        const response = await testApp.request.post('/v1/auth/logout-all', {
          auth: { kind: 'cookie', token: other.token },
          body: {},
        });
        expect(response.status).toBe(204);
      },
    ],
    [
      'an account deletion',
      async ({ auth }) => {
        await confirmAs(testApp.deps.db, auth, 'account');
        expect((await testApp.request.delete('/v1/me', { auth, body: {} })).status).toBe(202);
      },
    ],
    [
      'an under-18 signal',
      async ({ auth }) => {
        const response = await testApp.request.post('/v1/me/age', {
          auth,
          body: { result: 'under_18', sourceTier: 'declared' },
        });
        expect(response.status).toBe(202);
      },
    ],
    [
      "Apple's consent-revoked notice",
      async ({ userId }) => {
        const subject = '000999.fixture.restore';
        await insertIdentity(testApp.deps.db, {
          userId,
          provider: 'apple',
          subject,
          email: 'restore.apple@example.test',
          emailVerified: true,
        });
        const response = await testApp.request.post('/v1/auth/apple/notifications', {
          ip: restoreKeyIp(),
          client: null,
          origin: null,
          body: {
            payload: await identity.appleNotification({ type: 'consent-revoked', sub: subject }),
          },
        });
        expect(response.status).toBe(200);
      },
    ],
    [
      'an eviction by newer sessions',
      async ({ userId }) => {
        const now = shift(testApp.deps.clock.now(), MINUTE_MS);
        for (let index = 0; index < SESSIONS_MAX; index += 1) {
          await testApp.deps.db.transaction((tx) =>
            createSession(tx, { userId, platform: 'ios', now, enqueue: noJobs }),
          );
        }
      },
    ],
  ];

  it.each(ENDINGS)('%s ends the key', async (_name, end) => {
    const phone = await signedInPhone(testApp);
    await end(phone);
    expect(await testApp.deps.db.$count(restoreCredentials)).toBe(0);
    await expectError(await sendRestore(testApp, phone.key), 'identity_token_invalid');
  });

  it('a session past its expiry or its year restores nothing before the cleanup deletes it', async () => {
    const now = testApp.deps.clock.now();
    const phone = await signedInPhone(testApp);
    const change = (values: Partial<typeof sessions.$inferInsert>) =>
      testApp.deps.db.update(sessions).set(values).where(eq(sessions.id, phone.sessionId));
    await change({ expiresAt: now });
    await expectError(await sendRestore(testApp, phone.key), 'identity_token_invalid');
    await change({ expiresAt: shift(now, DAY_MS), createdAt: shift(now, -365 * DAY_MS) });
    await expectError(await sendRestore(testApp, phone.key), 'identity_token_invalid');
    await change({ createdAt: shift(now, -365 * DAY_MS + SECOND_MS) });
    await expectRestored(await sendRestore(testApp, phone.key));
  });

  it('a logout, a logout everywhere or a deletion that commits first wins', async () => {
    const changes: ReadonlyArray<
      readonly [(phone: SignedInPhone) => Parameters<typeof duringChange>[0], ErrorCode]
    > = [
      [
        (phone) => (tx) => deleteSession(tx, phone.sessionId, { enqueue: noJobs }),
        'identity_token_invalid',
      ],
      [
        (phone) => (tx) => deleteAllSessions(tx, phone.userId, { enqueue: noJobs }),
        'identity_token_invalid',
      ],
      [(phone) => (tx) => markAccountDeleting(tx, phone.userId, noJobs), 'account_deleting'],
    ];
    for (const [changeOf, code] of changes) {
      const phone = await signedInPhone(testApp);
      const nonce = await restoreNonce(testApp);
      const response = await duringChange(changeOf(phone), () =>
        sendRestore(testApp, phone.key, { nonce }),
      );
      await expectError(response, code);
      expect(await sessionsOf(phone.userId)).toEqual([]);
    }
  });

  it('a logout everywhere at the same moment leaves no restored session', async () => {
    const phone = await signedInPhone(testApp);
    const nonce = await restoreNonce(testApp);
    const [restored, loggedOut] = await withWritesHeld('sessions', 2, () => [
      sendRestore(testApp, phone.key, { nonce }),
      testApp.request.post('/v1/auth/logout-all', { auth: phone.auth, body: {} }),
    ]);
    expect(loggedOut?.status).toBe(204);
    // Restored just before it, or refused just after it; never a 401.
    expect([200, 422]).toContain(restored?.status);
    expect(await sessionsOf(phone.userId)).toEqual([]);
  });

  it('a suspended user is restored into the same read-only account', async () => {
    const phone = await signedInPhone(testApp);
    await testApp.deps.db
      .update(users)
      .set({
        status: 'suspended',
        suspendedAt: testApp.deps.clock.now(),
        suspendedReason: 'spam',
      })
      .where(eq(users.id, phone.userId));
    const { info, auth } = await expectRestored(await sendRestore(testApp, phone.key));
    expect(info.me.status).toBe('suspended');
    await expectError(
      await testApp.request.patch('/v1/me', { auth, body: { name: 'Fixture Name' } }),
      'account_suspended',
    );
  });

  it('a deleting user is refused even while a session remains', async () => {
    const phone = await signedInPhone(testApp);
    await testApp.deps.db
      .update(users)
      .set({ status: 'deleting', deletionRequestedAt: testApp.deps.clock.now() })
      .where(eq(users.id, phone.userId));
    await expectError(await sendRestore(testApp, phone.key), 'account_deleting');
    expect(await sessionsOf(phone.userId)).toHaveLength(1);
  });

  it('reads no session: a dead bearer token changes nothing', async () => {
    const phone = await signedInPhone(testApp);
    const auth: TestAuth = { kind: 'bearer', token: 'A'.repeat(43) };
    await expectRestored(await sendRestore(testApp, phone.key, { request: { auth } }));
    // A live session of another user stays as it is.
    const other = await insertUser(testApp.deps.db);
    const session = await testApp.deps.db.transaction((tx) =>
      createSession(tx, {
        userId: other.id,
        platform: 'android',
        now: testApp.deps.clock.now(),
        enqueue: noJobs,
      }),
    );
    const { info } = await expectRestored(
      await sendRestore(testApp, phone.key, {
        request: { auth: { kind: 'bearer', token: session.token } },
      }),
    );
    expect(info.me.id).toBe(phone.userId);
    expect(await sessionsOf(other.id)).toHaveLength(1);
  });

  it('invalid input is 400, and it is off without a certificate', async () => {
    const nonce = await restoreNonce(testApp);
    const credential = new FakeRestoreKey().get(nonce);
    for (const body of [
      {},
      { nonce, credential: { ...credential, response: {} } },
      { nonce: `${nonce}=`, credential },
    ]) {
      await expectError(
        await testApp.request.post(PATH, { ip: restoreKeyIp(), client: ANDROID_CLIENT, body }),
        'invalid_request',
      );
    }
    testApp = await createRestoreKeyApp({ env: { ANDROID_CERT_FINGERPRINTS: undefined } });
    await expectError(await sendRestore(testApp, new FakeRestoreKey()), 'provider_not_configured');
  });

  it('shares the 60 an hour of the provider sign-ins for an address', async () => {
    const ip = '192.0.2.77';
    for (let index = 0; index < PER_ADDRESS_HOURLY; index += 1) {
      const response = await testApp.request.post(PATH, { ip, client: ANDROID_CLIENT, body: {} });
      expect(response.status).toBe(400);
    }
    await expectError(
      await testApp.request.post(PATH, { ip, client: ANDROID_CLIENT, body: {} }),
      'rate_limited',
    );
  });
});
