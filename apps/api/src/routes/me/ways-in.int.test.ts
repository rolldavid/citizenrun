import { authIdentities, passkeys, sessions, users, waitingWaysIn } from '@citizenrun/db';
import { WAY_IN_WAIT_MS } from '@citizenrun/shared';
import type { SessionInfo } from '@citizenrun/shared';
import { newEmailCode } from '@citizenrun/shared/crypto';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { insertEmailCode } from '../../testing/factories.ts';
import { FakePasskey } from '../../testing/fakes/passkey.ts';
import { duringChange } from '../../testing/held-writes.ts';
import {
  addressAccount,
  expectError,
  expectStatus,
  passkeyAccount,
  passkeyChallenge,
  passkeyIp,
  postAs,
  removeAfterTouch,
  touchToAdd,
  touchToConfirm,
  touchToSignIn,
} from '../../testing/passkeys.ts';
import type { TestAuth } from '../../testing/request.ts';

// What keeps an account with its owner while somebody else has one of its sessions (D-1251).

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const CODE_TTL_MS = 10 * MINUTE_MS;
const CODES_PER_HOUR = 3;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

const newKey = () => new FakePasskey(testApp.deps.env.PUBLIC_URL);
const me = (auth: TestAuth) => testApp.request.get('/v1/me', { auth, ip: passkeyIp() });
const logoutAll = (auth: TestAuth, body: object = {}) =>
  postAs(testApp, '/v1/auth/logout-all', auth, body);

async function signedInWith(key: FakePasskey): Promise<TestAuth> {
  const { token } = await (await touchToSignIn(testApp, key)).json<SessionInfo>();
  return { kind: 'bearer', token: token ?? '' };
}

/** A code that was sent to `email` a moment ago. */
async function codeFor(email: string): Promise<{ pendingToken: string; code: string }> {
  const { db, keyRing, clock } = testApp.deps;
  const code = newEmailCode();
  const now = clock.now();
  const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
  const { pendingToken } = await insertEmailCode(db, keyRing, {
    email,
    code,
    expiresAt,
    lastSentAt: now,
  });
  return { pendingToken, code };
}

const askForCode = (email: string, auth: TestAuth | null, ip = passkeyIp()) =>
  postAs(testApp, '/v1/auth/email/start', auth, { email }, { ip });

describe('the codes of the account’s address', () => {
  it('are not multiplied by the sessions of a way that is too new', async () => {
    const { auth, email } = await addressAccount(testApp);
    testApp.deps.clock.advance(MINUTE_MS);
    const added = newKey();
    await expectStatus(await touchToAdd(testApp, auth, added), 204);
    const answers: number[] = [];
    for (let opened = 0; opened < 4; opened += 1) {
      const thief = await signedInWith(added);
      for (let asked = 0; asked < CODES_PER_HOUR; asked += 1) {
        answers.push((await askForCode(email, thief)).status);
      }
    }
    expect(answers.filter((status) => status === 200)).toHaveLength(CODES_PER_HOUR);
  });

  it('have a count of their own in a session of an older way, whoever else asks', async () => {
    const { auth, email } = await addressAccount(testApp);
    testApp.deps.clock.advance(MINUTE_MS);
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    const verified = await postAs(testApp, '/v1/auth/email/verify', null, await codeFor(email));
    const { token } = await verified.json<SessionInfo>();
    for (let asked = 0; asked < CODES_PER_HOUR; asked += 1) {
      await expectStatus(await askForCode(email, null), 200);
    }
    await expectError(await askForCode(email, null), 'rate_limited');
    await expectStatus(await askForCode(email, { kind: 'bearer', token: token ?? '' }), 200);
  });
});

describe('logging out of every device where passkeys are the only way in', () => {
  it('asks for the passkey first, so that nobody locks themselves out', async () => {
    const { userId, key } = await passkeyAccount(testApp);
    const laptop = await signedInWith(key);
    testApp.deps.clock.advance(30 * 24 * HOUR_MS);
    const asked = await passkeyChallenge(testApp, 'add', laptop);
    const waits = await postAs(testApp, '/v1/me/waiting-way-in', laptop, {
      challenge: asked.challenge,
      credential: newKey().create(asked),
      givesSecret: true,
    });
    await expectStatus(waits, 204);
    await expectError(await logoutAll(laptop), 'recent_sign_in_required');
    const { db } = testApp.deps;
    expect(await db.$count(waitingWaysIn, eq(waitingWaysIn.userId, userId))).toBe(1);
    await expectStatus(await me(laptop), 200);

    // The others alone: this device goes on, and so does what waits.
    await expectStatus(await logoutAll(laptop, { keepThis: true }), 204);
    expect(await db.$count(sessions, eq(sessions.userId, userId))).toBe(1);
    await expectStatus(await me(laptop), 200);
    expect(await db.$count(waitingWaysIn, eq(waitingWaysIn.userId, userId))).toBe(1);

    // With the passkey it is done, once for each touch.
    const shown = await touchToConfirm(testApp, laptop, key, 'sessions');
    await expectStatus(await logoutAll(shown), 204);
    expect(await db.$count(sessions, eq(sessions.userId, userId))).toBe(0);
  });

  it('takes any passkey of the account, a new one too', async () => {
    const { auth } = await passkeyAccount(testApp);
    const added = newKey();
    await expectStatus(await touchToAdd(testApp, auth, added), 204);
    const shown = await touchToConfirm(testApp, auth, added, 'sessions');
    await expectStatus(await logoutAll(shown), 204);
  });

  it('asks where the address takes no email, and not where it does', async () => {
    const { db } = testApp.deps;
    const { userId, auth } = await addressAccount(testApp);
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    await db.update(users).set({ emailStatus: 'bounced' }).where(eq(users.id, userId));
    await expectError(await logoutAll(auth), 'recent_sign_in_required');
    await db.update(users).set({ emailStatus: 'ok' }).where(eq(users.id, userId));
    await expectStatus(await logoutAll(auth), 204);
  });
});

describe('a sign-in with a way that goes at the same moment', () => {
  const lockUser = (userId: string) => (tx: Parameters<Parameters<typeof duringChange>[0]>[0]) =>
    tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');

  it('waits for the removal of its passkey and is refused', async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    const other = newKey();
    await expectStatus(await touchToAdd(testApp, auth, other), 204);
    const answer = await duringChange(
      lockUser(userId),
      () => touchToSignIn(testApp, other),
      (tx) =>
        tx
          .update(passkeys)
          .set({ removedAt: testApp.deps.clock.now() })
          .where(eq(passkeys.credentialId, other.id)),
    );
    await expectError(answer, 'identity_token_invalid');
    await expectStatus(await touchToSignIn(testApp, key), 200);
  });

  it('waits for the removal of its address and is refused', async () => {
    const { userId, email } = await addressAccount(testApp);
    const body = await codeFor(email);
    const answer = await duringChange(
      lockUser(userId),
      () => postAs(testApp, '/v1/auth/email/verify', null, body),
      async (tx) => {
        await tx.delete(authIdentities).where(eq(authIdentities.userId, userId));
        await tx.update(users).set({ email: null }).where(eq(users.id, userId));
      },
    );
    await expectError(answer, 'code_expired');
    expect(await testApp.deps.db.$count(sessions, eq(sessions.userId, userId))).toBe(1);
  });
});

describe('a device that is logged out because a way in went', () => {
  it('is told why, and one that was logged out by hand is not', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    const added = newKey();
    await expectStatus(await touchToAdd(testApp, auth, added), 204);
    const phone = await signedInWith(key);
    const removed = await removeAfterTouch(testApp, auth, added, added.id);
    await expectStatus(removed.response, 204);
    await expectError(await me(phone), 'session_closed_way_removed');
    const tablet = await signedInWith(key);
    const shown = await touchToConfirm(testApp, removed.auth, key, 'sessions');
    await expectStatus(await logoutAll(shown), 204);
    await expectError(await me(tablet), 'session_closed');
  });
});

describe('a way that is too new to add another', () => {
  it('is told from which day it will do', async () => {
    const { auth } = await passkeyAccount(testApp);
    testApp.deps.clock.advance(MINUTE_MS);
    const added = newKey();
    await expectStatus(await touchToAdd(testApp, auth, added), 204);
    testApp.deps.clock.advance(MINUTE_MS);
    const withAdded = await signedInWith(added);
    const body = { purpose: 'add' };
    const refused = await postAs(testApp, '/v1/auth/passkey/challenge', withAdded, body);
    const seconds = (WAY_IN_WAIT_MS - MINUTE_MS) / 1000;
    expect(refused.headers.get('retry-after')).toBe(String(seconds));
    await expectError(refused, 'older_way_in_required');
  });
});
