import { authChallenges, authIdentities, users } from '@citizenrun/db';
import { BRAND } from '@citizenrun/shared';
import type { SessionInfo } from '@citizenrun/shared';
import { newEmailCode, sha256Hex } from '@citizenrun/shared/crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { insertEmailCode } from '../../testing/factories.ts';
import { FakePasskey } from '../../testing/fakes/passkey.ts';
import { findTextInTables } from '../../testing/find-in-tables.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import {
  addressAccount,
  expectError,
  expectStatus,
  passkeyAccount,
  passkeyChallenge,
  passkeyIp,
  passkeySignup,
  postAs,
  removePasskeyAs,
  touchToAdd,
  touchToProve,
  touchToSignIn,
} from '../../testing/passkeys.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

const MINUTE_MS = 60 * 1000;
const SIGN_UP = '/v1/auth/passkey/sign-up';
const SIGN_IN = '/v1/auth/passkey/sign-in';
const PROVE = '/v1/auth/passkey/prove';
const MINE = '/v1/me/passkeys';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

const newKey = (options?: ConstructorParameters<typeof FakePasskey>[1]) =>
  new FakePasskey(testApp.deps.env.PUBLIC_URL, options);
const remove = (auth: TestAuth, id: string) => removePasskeyAs(testApp, auth, id);
const emailAccount = (provider?: 'email' | 'google') => addressAccount(testApp, provider);

function removeMethod(auth: TestAuth, method: string): Promise<TestResponse> {
  return testApp.request.delete(`/v1/me/sign-in-methods/${method}`, { auth, ip: passkeyIp() });
}

describe('the sessions a removed passkey opened', () => {
  async function sessionBy(key: FakePasskey): Promise<TestAuth> {
    const { token } = await (await touchToSignIn(testApp, key)).json<SessionInfo>();
    return { kind: 'bearer', token: token ?? '' };
  }
  const read = async (auth: TestAuth) =>
    (await testApp.request.get('/v1/me', { auth, ip: passkeyIp() })).status;

  it('end with it, and no others, and stay ended after a restore', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    const lost = newKey();
    await expectStatus(await touchToAdd(testApp, auth, lost), 204);
    const [byLost, byOwn] = [await sessionBy(lost), await sessionBy(key)];
    await expectStatus(await touchToProve(testApp, auth, key), 204);
    await expectStatus(await remove(auth, lost.id), 204);
    expect(await read(byLost)).toBe(401);
    expect(await read(byOwn)).toBe(200);
    expect(await read(auth)).toBe(200);
    // The log a restore of the database reads names that one session.
    const tokenHash = sha256Hex('token' in byLost ? byLost.token : '');
    const kept = (await queuedJobs(testApp.deps.db, 'replay.log')).map(({ data }) => data);
    expect(kept.filter((one) => (one as { kind: string }).kind === 'session_ended')).toEqual([
      { kind: 'session_ended', tokenHash, isClosed: true },
    ]);
  });

  it('leave out the one that removes it', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    await expectStatus(await touchToProve(testApp, auth, key), 204);
    await expectStatus(await remove(auth, key.id), 204);
    expect(await read(auth)).toBe(200);
  });
});

describe('an old session of an account with a passkey alone', () => {
  async function verifyEmail(email: string, intent: string, auth: TestAuth | null) {
    const now = testApp.deps.clock.now();
    const code = newEmailCode();
    const { pendingToken } = await insertEmailCode(testApp.deps.db, testApp.deps.keyRing, {
      email,
      code,
      expiresAt: new Date(now.getTime() + 10 * MINUTE_MS),
      lastSentAt: now,
    });
    const body = { pendingToken, code, intent };
    const send = (as: TestAuth | null) => postAs(testApp, '/v1/auth/email/verify', as, body);
    return { response: await send(auth), send };
  }

  it('adds no way in, and so opens no door to the others', async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    testApp.deps.clock.advance(30 * 24 * 60 * MINUTE_MS);
    await expectError(await touchToAdd(testApp, auth, newKey()), 'recent_sign_in_required');
    const added = await verifyEmail('another@example.test', 'add_email', auth);
    await expectError(added.response, 'recent_sign_in_required');
    // The address signs nobody in to this account.
    const { response } = await verifyEmail('another@example.test', 'sign_in', null);
    await expectError(response, 'signup_details_required');
    await expectStatus(await touchToSignIn(testApp, key), 200);
    const { db } = testApp.deps;
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user?.email).toBeNull();
    expect(await db.select().from(authIdentities)).toEqual([]);
  });

  it('adds the address with the same code after one touch', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    testApp.deps.clock.advance(16 * MINUTE_MS);
    const added = await verifyEmail('own@example.test', 'add_email', auth);
    await expectError(added.response, 'recent_sign_in_required');
    const again = await touchToSignIn(testApp, key, { auth, intent: 'reauth' });
    expect(again.status).toBe(200);
    const { token } = await again.json<SessionInfo>();
    const answer = await added.send({ kind: 'bearer', token: token ?? '' });
    expect((await answer.json<SessionInfo>()).me.email).toBe('own@example.test');
  });
});

describe('DELETE /v1/me/sign-in-methods/{method}', () => {
  it('takes the address off once there is a passkey', async () => {
    const { userId, auth, email } = await emailAccount();
    await expectError(await removeMethod(auth, 'email'), 'last_sign_in_method');
    expect(testApp.fakes.mailer.sent).toEqual([]);
    const key = newKey();
    await expectStatus(await touchToAdd(testApp, auth, key), 204);
    const linesBefore = testApp.logs.length;
    await expectStatus(await removeMethod(auth, 'email'), 204);
    const { db } = testApp.deps;
    // One last email to the address, which no table, job or log line holds afterwards.
    expect(testApp.fakes.mailer.sent.map(({ to, subject }) => ({ to, subject }))).toEqual([
      {
        to: [email],
        subject: `Your email is being removed from your ${BRAND.displayName} account`,
      },
    ]);
    expect(testApp.fakes.mailer.last(email)?.text).toContain(
      `This email address is being removed from your ${BRAND.displayName} account.`,
    );
    expect(testApp.logs.length).toBeGreaterThan(linesBefore);
    expect(JSON.stringify(testApp.logs)).not.toContain(email);
    expect(await queuedJobs(db, 'notify.email')).toHaveLength(1); // the added passkey's
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user?.email).toBeNull();
    expect(await db.select().from(authIdentities)).toEqual([]);
    expect(await findTextInTables(db, email)).toEqual([]);
    await expectStatus(await touchToSignIn(testApp, key), 200);
  });

  it('keeps the address when it cannot be told', async () => {
    const { userId, auth, email } = await emailAccount();
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    testApp.fakes.mailer.failNext('5xx');
    await expectError(await removeMethod(auth, 'email'), 'unavailable');
    const mine = eq(users.id, userId);
    const [kept] = await testApp.deps.db.select().from(users).where(mine);
    expect(kept?.email).toBe(email);
    await expectStatus(await removeMethod(auth, 'email'), 204);
    expect(testApp.fakes.mailer.sent).toHaveLength(1);
  });

  it('keeps the address when the session ends while the email is on its way', async () => {
    const { userId, auth, email } = await emailAccount();
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    const { db } = testApp.deps;
    const before = await db.select().from(authIdentities);
    const { mailer } = testApp.fakes;
    const send = mailer.sendEmail.bind(mailer);
    vi.spyOn(mailer, 'sendEmail').mockImplementationOnce(async (message) => {
      await send(message);
      const everywhere = await testApp.request.post('/v1/auth/logout-all', {
        auth,
        ip: passkeyIp(),
      });
      await expectStatus(everywhere, 204);
    });
    await expectError(await removeMethod(auth, 'email'), 'unauthenticated');
    const [kept] = await db.select().from(users).where(eq(users.id, userId));
    expect(kept?.email).toBe(email);
    expect(before).not.toEqual([]);
    expect(await db.select().from(authIdentities)).toEqual(before);
  });

  it('has no address to take off, and tells nobody', async () => {
    const { auth } = await passkeyAccount(testApp);
    await expectError(await removeMethod(auth, 'email'), 'not_found');
    expect(testApp.fakes.mailer.sent).toEqual([]);
    expect(await queuedJobs(testApp.deps.db, 'notify.event')).toEqual([]);
  });

  it('names a passkey of the last day in that email, and no older one', async () => {
    for (const [hours, isNamed] of [
      [0, true],
      [25, false],
    ] as const) {
      const { userId, auth, email } = await emailAccount();
      const key = newKey();
      await expectStatus(await touchToAdd(testApp, auth, key), 204);
      testApp.deps.clock.advance(hours * 60 * MINUTE_MS);
      const again = await touchToSignIn(testApp, key);
      const { token, me } = await again.json<SessionInfo>();
      expect(me.id).toBe(userId);
      await expectStatus(await removeMethod({ kind: 'bearer', token: token ?? '' }, 'email'), 204);
      const text = testApp.fakes.mailer.last(email)?.text ?? '';
      expect(text.includes('A passkey was added to your account on ')).toBe(isNamed);
    }
  });

  it('sends nothing to an address that takes no mail', async () => {
    const { userId, auth } = await emailAccount();
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    const { db } = testApp.deps;
    await db.update(users).set({ emailStatus: 'bounced' }).where(eq(users.id, userId));
    await expectStatus(await removeMethod(auth, 'email'), 204);
    expect(testApp.fakes.mailer.sent).toEqual([]);
  });

  it('takes Google off, and the address only after it', async () => {
    const { userId, auth } = await emailAccount('google');
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    await expectError(await removeMethod(auth, 'email'), 'invalid_request');
    await expectStatus(await removeMethod(auth, 'google'), 204);
    await expectError(await removeMethod(auth, 'google'), 'not_found');
    await expectStatus(await removeMethod(auth, 'email'), 204);
    const jobs = await queuedJobs(testApp.deps.db, 'notify.email');
    expect(jobs.at(-1)?.data).toEqual({
      template: 'signin_method_removed',
      userId,
      provider: 'google',
    });
  });

  it('needs a recent sign-in, and knows no way to remove Apple', async () => {
    const { auth } = await emailAccount();
    await expectError(await removeMethod(auth, 'apple'), 'invalid_request');
    testApp.deps.clock.advance(16 * MINUTE_MS);
    await expectError(await removeMethod(auth, 'email'), 'recent_sign_in_required');
  });
});

// The secret of a passkey opens the private chats and never leaves the device (D-1231, D-1232).
describe('a request that carries the secret of a passkey', () => {
  const SECRET = Buffer.alloc(32, 7).toString('base64url');
  const RESULTS = { prf: { enabled: true, results: { first: SECRET } } };

  // Each place a browser's own answer, or a library, would put it.
  const PLACES: Readonly<Record<string, (body: Sent) => unknown>> = {
    'the extension results': (body) => ({
      ...body,
      credential: { ...body.credential, clientExtensionResults: RESULTS },
    }),
    'the response': (body) => ({
      ...body,
      credential: { ...body.credential, response: { ...body.credential.response, ...RESULTS } },
    }),
    'the body': (body) => ({ ...body, ...RESULTS }),
  };
  type Sent = { credential: { response: object } };

  type Route = {
    path: string;
    make: () => Promise<{ auth: TestAuth | null; body: Sent }>;
  };
  const ROUTES: readonly Route[] = [
    {
      path: SIGN_UP,
      make: async () => {
        const asked = await passkeyChallenge(testApp, 'sign_up');
        const { challenge } = asked;
        const credential = newKey().create(asked);
        const body = { challenge, credential, givesSecret: true, signup: passkeySignup() };
        return { auth: null, body };
      },
    },
    {
      path: SIGN_IN,
      make: async () => {
        const { key } = await passkeyAccount(testApp);
        const { challenge } = await passkeyChallenge(testApp, 'sign_in');
        return { auth: null, body: { challenge, credential: key.get(challenge) } };
      },
    },
    {
      path: PROVE,
      make: async () => {
        const { auth, key } = await passkeyAccount(testApp);
        const { challenge } = await passkeyChallenge(testApp, 'prove', auth);
        return { auth, body: { challenge, credential: key.get(challenge) } };
      },
    },
    {
      path: MINE,
      make: async () => {
        const { auth } = await passkeyAccount(testApp);
        const asked = await passkeyChallenge(testApp, 'add', auth);
        const { challenge } = asked;
        return { auth, body: { challenge, credential: newKey().create(asked), givesSecret: true } };
      },
    },
  ];

  for (const { path, make } of ROUTES) {
    it(`is refused by ${path} and written down nowhere`, async () => {
      const { auth, body } = await make();
      for (const place of Object.values(PLACES)) {
        const response = await postAs(testApp, path, auth, place(body));
        expect(response.status).toBe(400);
        expect(await response.text()).not.toContain(SECRET);
      }
      expect(JSON.stringify(testApp.logs)).not.toContain(SECRET);
      expect(await findTextInTables(testApp.deps.db, SECRET)).toEqual([]);
      // The same request without it is taken, so nothing else refused it.
      expect((await postAs(testApp, path, auth, body)).status).toBeLessThan(300);
    });
  }

  it('and no challenge or passkey is logged by a request that is taken', async () => {
    const { key } = await passkeyAccount(testApp);
    const { challenge } = await passkeyChallenge(testApp, 'sign_in');
    const credential = key.get(challenge);
    await expectStatus(await postAs(testApp, SIGN_IN, null, { challenge, credential }), 200);
    const logs = JSON.stringify(testApp.logs);
    for (const value of [challenge, key.id, credential.response.signature]) {
      expect(logs).not.toContain(value);
    }
    expect(await testApp.deps.db.$count(authChallenges)).toBe(2);
  });
});
