import { bannedIdentities, passkeys, users, waitingWaysIn } from '@citizenrun/db';
import { insertPasskey } from '@citizenrun/db/testing';
import { WAY_IN_WAIT_MS } from '@citizenrun/shared';
import type { Me, SessionInfo } from '@citizenrun/shared';
import { keyedHash, newEmailCode } from '@citizenrun/shared/crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import { insertEmailCode, insertIdentity } from '../../testing/factories.ts';
import { FakePasskey } from '../../testing/fakes/passkey.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import {
  addressAccount,
  expectError,
  expectStatus,
  passkeyAccount,
  passkeyChallenge,
  passkeyIp,
  postAs,
  touchToAdd,
  touchToConfirm,
  touchToProve,
  touchToSignIn,
} from '../../testing/passkeys.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

const PATH = '/v1/me/waiting-way-in';
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const ADDRESS = 'found-again@example.test';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

const newKey = () => new FakePasskey(testApp.deps.env.PUBLIC_URL);

/** Asks for `key` as a new way in. */
async function askWithKey(auth: TestAuth, key: FakePasskey): Promise<TestResponse> {
  const asked = await passkeyChallenge(testApp, 'wait', auth);
  return postAs(testApp, PATH, auth, {
    challenge: asked.challenge,
    credential: key.create(asked),
    givesSecret: true,
  });
}

/** A code sent to `email`, as the start of an email sign-in stores it. */
async function codeFor(email: string): Promise<{ pendingToken: string; code: string }> {
  const now = testApp.deps.clock.now();
  const code = newEmailCode();
  const { pendingToken } = await insertEmailCode(testApp.deps.db, testApp.deps.keyRing, {
    email,
    code,
    expiresAt: new Date(now.getTime() + 10 * MINUTE_MS),
    lastSentAt: now,
  });
  return { pendingToken, code };
}

async function askWithAddress(auth: TestAuth, email = ADDRESS): Promise<TestResponse> {
  return postAs(testApp, PATH, auth, await codeFor(email));
}

async function waitingOf(auth: TestAuth): Promise<Me['waitingWayIn']> {
  const response = await testApp.request.get('/v1/me', { auth, ip: passkeyIp() });
  return (await response.json<Me>()).waitingWayIn;
}

const cancel = (auth: TestAuth) => testApp.request.delete(PATH, { auth, ip: passkeyIp() });
const rows = () => testApp.deps.db.select().from(waitingWaysIn);

describe('POST /v1/me/waiting-way-in', () => {
  it('takes a passkey from a session of any age, to work in seven days, and tells every device', async () => {
    const { userId, auth } = await passkeyAccount(testApp);
    const { db, clock } = testApp.deps;
    clock.advance(30 * DAY_MS);
    const other = await signIn(db, { id: userId }, 'cookie', { authenticatedAt: clock.now() });
    const key = newKey();
    await expectStatus(await askWithKey(auth, key), 204);
    const startsAt = new Date(clock.now().getTime() + WAY_IN_WAIT_MS);
    const waiting = { kind: 'passkey', startsAt: startsAt.toISOString() };
    expect(await waitingOf(auth)).toEqual({ ...waiting, askedHere: true });
    expect(await waitingOf(other)).toEqual({ ...waiting, askedHere: false });
    expect((await queuedJobs(db, 'notify.event')).map((job) => job.data)).toEqual([
      expect.objectContaining({ event: 'account_notice', userId, kind: 'way_in_requested' }),
    ]);
    // It is no passkey of the account yet.
    expect(await db.$count(passkeys, eq(passkeys.userId, userId))).toBe(1);
  });

  it('signs nobody in before, says from when to who can touch it, and stays', async () => {
    const { auth } = await passkeyAccount(testApp);
    const key = newKey();
    await expectStatus(await askWithKey(auth, key), 204);
    testApp.deps.clock.advance(6 * DAY_MS);
    const early = await touchToSignIn(testApp, key);
    await expectError(early, 'way_in_waiting');
    expect(early.headers.get('retry-after')).toBe(String(DAY_MS / 1000));
    await expectError(
      await touchToSignIn(testApp, key, { tweaks: { signer: newKey() } }),
      'identity_token_invalid',
    );
    expect(await rows()).toHaveLength(1);
  });

  it('takes an address with its code, which hears the same and makes no second account', async () => {
    const { userId, auth } = await passkeyAccount(testApp);
    await expectStatus(await askWithAddress(auth), 204);
    expect(await waitingOf(auth)).toMatchObject({ kind: 'email', askedHere: true });
    const { db } = testApp.deps;
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user?.email).toBeNull();
    const early = await postAs(testApp, '/v1/auth/email/verify', null, await codeFor(ADDRESS));
    await expectError(early, 'way_in_waiting');
    expect(early.headers.get('retry-after')).toBe(String(WAY_IN_WAIT_MS / 1000));
    expect(await db.$count(users)).toBe(1);
  });

  it('counts a wrong code, and takes no address of another account or a banned one', async () => {
    const { auth } = await passkeyAccount(testApp);
    const { db, keyRing } = testApp.deps;
    const right = await codeFor(ADDRESS);
    const wrong = { ...right, code: right.code === '000000' ? '000001' : '000000' };
    for (let tries = 1; tries < 5; tries += 1) {
      await expectError(await postAs(testApp, PATH, auth, wrong), 'code_invalid');
    }
    await expectError(await postAs(testApp, PATH, auth, wrong), 'code_attempts_exhausted');
    await expectError(await postAs(testApp, PATH, auth, right), 'code_expired');
    const taken = await addressAccount(testApp);
    await expectError(await askWithAddress(auth, taken.email), 'email_in_use');
    await db.insert(bannedIdentities).values({
      identityHash: keyedHash(keyRing, { kind: 'email', email: ADDRESS }),
      kind: 'email',
      reason: 'spam',
    });
    await expectError(await askWithAddress(auth), 'account_banned');
    expect(await rows()).toEqual([]);
  });

  it('sends who has another way to it', async () => {
    const byAddress = await addressAccount(testApp);
    await insertPasskey(testApp.deps.db, { userId: byAddress.userId });
    await expectError(await askWithKey(byAddress.auth, newKey()), 'recent_sign_in_required');
    await expectError(await askWithAddress(byAddress.auth), 'email_already_set');
    expect(await rows()).toEqual([]);
  });

  it('waits for one at a time', async () => {
    const { auth } = await passkeyAccount(testApp);
    await expectStatus(await askWithKey(auth, newKey()), 204);
    testApp.deps.clock.advance(DAY_MS);
    const second = await askWithAddress(auth);
    await expectError(second, 'way_in_waiting');
    expect(second.headers.get('retry-after')).toBe(String((6 * DAY_MS) / 1000));
  });

  it('lets no other way be added before a new sign-in, which ends it', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    await expectStatus(await askWithKey(auth, newKey()), 204);
    await expectError(await touchToAdd(testApp, auth, newKey()), 'recent_sign_in_required');
    const body = { ...(await codeFor(ADDRESS)), intent: 'add_email' };
    const added = await postAs(testApp, '/v1/auth/email/verify', auth, body);
    await expectError(added, 'recent_sign_in_required');
    const again = await touchToSignIn(testApp, key, { auth, intent: 'reauth' });
    const { token, me } = await again.json<SessionInfo>();
    expect(me.waitingWayIn).toBeNull();
    const own: TestAuth = { kind: 'bearer', token: token ?? '' };
    await expectStatus(await touchToAdd(testApp, own, newKey()), 204);
  });
});

describe('a challenge for a passkey that is to wait', () => {
  async function made(purpose: 'wait' | 'add', auth: TestAuth) {
    const asked = await passkeyChallenge(testApp, purpose, auth);
    return {
      challenge: asked.challenge,
      credential: newKey().create(asked),
      givesSecret: true,
    };
  }

  it('adds no passkey that signs in at once, also for who may add one', async () => {
    const { userId, auth } = await passkeyAccount(testApp);
    const body = await made('wait', auth);
    await expectError(await postAs(testApp, '/v1/me/passkeys', auth, body), 'nonce_invalid');
    expect(await testApp.deps.db.$count(passkeys, eq(passkeys.userId, userId))).toBe(1);
    // It is not used up by that, and good for the waiting alone, once.
    await expectStatus(await postAs(testApp, PATH, auth, body), 204);
    await expectError(await postAs(testApp, PATH, auth, body), 'nonce_invalid');
  });

  it('is good in the session that asked alone', async () => {
    const { userId, auth } = await passkeyAccount(testApp);
    const { db, clock } = testApp.deps;
    const other = await signIn(db, { id: userId }, 'cookie', { authenticatedAt: clock.now() });
    const body = await made('wait', auth);
    await expectError(await postAs(testApp, PATH, other, body), 'nonce_invalid');
    const stranger = await passkeyAccount(testApp);
    await expectError(await postAs(testApp, PATH, stranger.auth, body), 'nonce_invalid');
    expect(await rows()).toEqual([]);
  });

  it('says nothing that one for adding does not say', async () => {
    const { auth } = await passkeyAccount(testApp);
    const one = await passkeyChallenge(testApp, 'wait', auth);
    const other = await passkeyChallenge(testApp, 'add', auth);
    const { challenge, expiresAt } = other;
    expect({ ...one, challenge, expiresAt }).toEqual(other);
  });

  it('may be one for adding, as a page from before asks for it', async () => {
    const { auth } = await passkeyAccount(testApp);
    await expectStatus(await postAs(testApp, PATH, auth, await made('add', auth)), 204);
    expect(await rows()).toHaveLength(1);
  });
});

describe('what ends a new way in that waits', () => {
  const ENDINGS: Readonly<
    Record<string, (is: { auth: TestAuth; key: FakePasskey }) => Promise<TestResponse>>
  > = {
    'a sign-in with the passkey on another device': ({ key }) => touchToSignIn(testApp, key),
    'a touch of the passkey': ({ auth, key }) => touchToProve(testApp, auth, key),
    'logging out everywhere': async ({ auth, key }) =>
      testApp.request.post('/v1/auth/logout-all', {
        auth: await touchToConfirm(testApp, auth, key, 'sessions'),
        ip: passkeyIp(),
      }),
    'taking it back': ({ auth }) => cancel(auth),
  };

  for (const [what, end] of Object.entries(ENDINGS)) {
    it(what, async () => {
      const { auth, key } = await passkeyAccount(testApp);
      const asked = newKey();
      await expectStatus(await askWithKey(auth, asked), 204);
      expect((await end({ auth, key })).status).toBeLessThan(300);
      expect(await rows()).toEqual([]);
      await expectError(await touchToSignIn(testApp, asked), 'passkey_unknown');
    });
  }

  it('and the session that asked for it, where the person signs in with an older way', async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    const { db } = testApp.deps;
    const read = async (as: TestAuth) =>
      (await testApp.request.get('/v1/me', { auth: as, ip: passkeyIp() })).status;
    const [thief, bystander] = [
      await signIn(db, { id: userId }, 'bearer'),
      await signIn(db, { id: userId }, 'bearer'),
    ];
    await expectStatus(await askWithKey(thief, newKey()), 204);
    await expectStatus(await touchToSignIn(testApp, key, { auth, intent: 'reauth' }), 200);
    expect([await read(thief), await read(bystander)]).toEqual([401, 200]);
    // A way went with it, so its device keeps what it has (D-1264).
    await expectError(
      await testApp.request.get('/v1/me', { auth: thief, ip: passkeyIp() }),
      'session_closed_way_removed',
    );
    // Taking it back asks for no sign-in, so it ends nobody's session.
    await expectStatus(await askWithKey(bystander, newKey()), 204);
    const again = await signIn(db, { id: userId }, 'bearer');
    await expectStatus(await cancel(again), 204);
    expect(await read(bystander)).toBe(200);
  });

  it('any device of the person, and nobody else', async () => {
    const { userId, auth } = await passkeyAccount(testApp);
    const stranger = await passkeyAccount(testApp);
    await expectStatus(await askWithKey(auth, newKey()), 204);
    await expectStatus(await cancel(stranger.auth), 204);
    expect(await rows()).toHaveLength(1);
    const { db, clock } = testApp.deps;
    const other = await signIn(db, { id: userId }, 'bearer', { authenticatedAt: clock.now() });
    await expectStatus(await cancel(other), 204);
    expect(await waitingOf(auth)).toBeNull();
  });

  it('not the end of the session that asked for it', async () => {
    const { userId, auth } = await passkeyAccount(testApp);
    await expectStatus(await askWithKey(auth, newKey()), 204);
    await expectStatus(
      await testApp.request.post('/v1/auth/logout', { auth, ip: passkeyIp(), body: {} }),
      204,
    );
    const { db, clock } = testApp.deps;
    const other = await signIn(db, { id: userId }, 'bearer', { authenticatedAt: clock.now() });
    expect(await waitingOf(other)).toMatchObject({ kind: 'passkey', askedHere: false });
  });
});

describe('with a way in that somebody added of late', () => {
  const mayAsk = async (auth: TestAuth) =>
    (await (await testApp.request.get('/v1/me', { auth, ip: passkeyIp() })).json<Me>())
      .mayAskForWayIn;

  /** An old passkey, and an address whose seven days began `days` ago. */
  async function withAddress(days: number) {
    const account = await passkeyAccount(testApp);
    const { db, clock } = testApp.deps;
    clock.advance(30 * DAY_MS);
    const { userId } = account;
    const email = `${userId}@example.test`;
    const agesFrom = new Date(clock.now().getTime() - days * DAY_MS);
    await db.update(users).set({ email }).where(eq(users.id, userId));
    await insertIdentity(db, {
      userId,
      provider: 'email',
      subject: email,
      email,
      emailVerified: true,
      createdAt: agesFrom,
      agesFrom,
    });
    const byEmail = async (): Promise<TestAuth> => {
      const answer = await postAs(testApp, '/v1/auth/email/verify', null, await codeFor(email));
      await expectStatus(answer, 200);
      return { kind: 'bearer', token: (await answer.json<SessionInfo>()).token ?? '' };
    };
    return { ...account, email, byEmail };
  }

  it('stays open, until that way is seven days old', async () => {
    const young = await withAddress(6);
    expect(await mayAsk(young.auth)).toBe(true);
    await expectError(await askWithAddress(young.auth), 'email_already_set');
    await expectStatus(await askWithKey(young.auth, newKey()), 204);
    expect(await mayAsk(young.auth)).toBe(false);
    const old = await withAddress(7);
    expect(await mayAsk(old.auth)).toBe(false);
    await expectError(await askWithKey(old.auth, newKey()), 'recent_sign_in_required');
  });

  it('is no way of somebody without a passkey', async () => {
    const { auth } = await addressAccount(testApp);
    expect(await mayAsk(auth)).toBe(false);
    await expectError(await askWithKey(auth, newKey()), 'recent_sign_in_required');
  });

  it('is not ended by it, neither by a sign-in nor by what that one does', async () => {
    const { auth, byEmail, key } = await withAddress(3);
    await expectStatus(await askWithKey(auth, newKey()), 204);
    const young = await byEmail();
    expect(await rows()).toHaveLength(1);
    await expectStatus(await testApp.request.get('/v1/me', { auth, ip: passkeyIp() }), 200);
    const refused = await cancel(young);
    await expectError(refused, 'older_way_in_required');
    expect(refused.headers.get('retry-after')).toBe(String(WAY_IN_WAIT_MS / 1000));
    await expectStatus(await postAs(testApp, '/v1/auth/logout-all', young, {}), 204);
    expect(await rows()).toHaveLength(1);
    // Nor once it is old: it was not when the other one was asked for.
    testApp.deps.clock.advance(5 * DAY_MS);
    const older = await byEmail();
    await expectError(await cancel(older), 'older_way_in_required');
    const added = await touchToAdd(testApp, older, newKey());
    await expectError(added, 'older_way_in_required');
    expect(added.headers.get('retry-after')).toBe(String((2 * DAY_MS) / 1000));
    // The passkey that was not lost after all ends it.
    await expectStatus(await touchToSignIn(testApp, key), 200);
    expect(await rows()).toEqual([]);
  });

  it('is ended by the oldest way, however new the account is', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    testApp.deps.clock.advance(DAY_MS);
    await expectStatus(await askWithKey(auth, newKey()), 204);
    await expectStatus(await touchToSignIn(testApp, key), 200);
    expect(await rows()).toEqual([]);
  });

  it('is taken back by the device that asked, whatever it signed in with', async () => {
    const { byEmail } = await withAddress(3);
    const young = await byEmail();
    await expectStatus(await askWithKey(young, newKey()), 204);
    await expectStatus(await cancel(young), 204);
    expect(await rows()).toEqual([]);
  });
});
