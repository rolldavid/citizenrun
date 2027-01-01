import { passkeys, sessions, users } from '@citizenrun/db';
import { PASSKEYS_MAX, WAY_IN_WAIT_MS } from '@citizenrun/shared';
import type { SessionInfo } from '@citizenrun/shared';
import { wayRef } from '@citizenrun/shared/crypto';
import { eq, isNull } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { insertSession } from '../../testing/factories.ts';
import { FakePasskey } from '../../testing/fakes/passkey.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import {
  addressAccount,
  expectError,
  expectStatus,
  listPasskeysAs,
  passkeyAccount,
  passkeyChallenge,
  passkeyIp,
  postAs,
  removeAfterTouch,
  removePasskeyAs,
  touchToAdd,
  touchToConfirm,
  touchToSignIn,
} from '../../testing/passkeys.ts';
import type { TestAuth } from '../../testing/request.ts';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const WAYS_OFF_PER_HOUR = 60;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

const newKey = (options?: ConstructorParameters<typeof FakePasskey>[1]) =>
  new FakePasskey(testApp.deps.env.PUBLIC_URL, options);
const remove = (auth: TestAuth, id: string) => removePasskeyAs(testApp, auth, id);
const removeWith = (auth: TestAuth, key: FakePasskey, id: string) =>
  removeAfterTouch(testApp, auth, key, id);
async function signedInWith(key: FakePasskey): Promise<TestAuth> {
  const { token } = await (await touchToSignIn(testApp, key)).json<SessionInfo>();
  return { kind: 'bearer', token: token ?? '' };
}
const listed = (auth: TestAuth) => listPasskeysAs(testApp, auth);
const emailAccount = (provider?: 'email' | 'google') => addressAccount(testApp, provider);

describe('the passkeys of an account', () => {
  it('adds one to an account with an address, and tells the address and the other devices', async () => {
    const { userId, auth } = await emailAccount();
    const key = newKey();
    await expectStatus(await touchToAdd(testApp, auth, key), 204);
    const response = await touchToSignIn(testApp, key);
    expect((await response.json<SessionInfo>()).me).toMatchObject({
      id: userId,
      signInMethods: ['email'],
      passkeyCount: 1,
    });
    const { db } = testApp.deps;
    expect((await queuedJobs(db, 'notify.email')).map((job) => job.data)).toEqual([
      { template: 'signin_method_added', userId, provider: 'passkey', passkeyRef: wayRef(key.id) },
    ]);
    expect((await queuedJobs(db, 'notify.event')).map((job) => job.data)).toEqual([
      expect.objectContaining({ event: 'account_notice', userId, kind: 'way_in_added' }),
    ]);
  });

  it('needs a recent sign-in to add one', async () => {
    const { auth } = await passkeyAccount(testApp);
    testApp.deps.clock.advance(16 * MINUTE_MS);
    await expectError(await touchToAdd(testApp, auth, newKey()), 'recent_sign_in_required');
  });

  it('adds none with a way that is too new, until the person signs in with an older one', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    const { clock } = testApp.deps;
    clock.advance(MINUTE_MS);
    const added = newKey();
    await expectStatus(await touchToAdd(testApp, auth, added), 204);
    const withAdded = await signedInWith(added);
    const asked = await postAs(testApp, '/v1/auth/passkey/challenge', withAdded, {
      purpose: 'add',
    });
    await expectError(asked, 'older_way_in_required');
    // Asked for once the sign-in is no longer recent, and answered after another with the same way.
    clock.advance(16 * MINUTE_MS);
    const late = await passkeyChallenge(testApp, 'add', withAdded);
    expect(late.challenge).not.toBe('');
    await expectStatus(await touchToAdd(testApp, await signedInWith(key), newKey()), 204);
    clock.advance(WAY_IN_WAIT_MS - 16 * MINUTE_MS);
    await expectStatus(await touchToAdd(testApp, await signedInWith(added), newKey()), 204);
  });

  it('adds none in a session that does not know what it signed in with', async () => {
    const { userId } = await passkeyAccount(testApp);
    const { token } = await insertSession(testApp.deps.db, {
      userId,
      authenticatedAt: testApp.deps.clock.now(),
      waySince: null,
    });
    const auth: TestAuth = { kind: 'bearer', token };
    const asked = await postAs(testApp, '/v1/auth/passkey/challenge', auth, { purpose: 'add' });
    await expectError(asked, 'recent_sign_in_required');
  });

  it('lets the person act whatever another session has asked for', async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    const { db, clock } = testApp.deps;
    const thief = await signedInWith(key);
    const theirs = newKey();
    await expectStatus(await touchToAdd(testApp, thief, theirs), 204);
    for (let hour = 0; hour < 2; hour += 1) {
      for (let tried = 0; tried < WAYS_OFF_PER_HOUR; tried += 1) {
        await expectError(await remove(thief, key.id), 'recent_sign_in_required');
      }
      await expectError(await remove(thief, key.id), 'rate_limited');
      const off = (path: string) => testApp.request.delete(path, { auth: thief, ip: passkeyIp() });
      await expectError(await off('/v1/me/waiting-way-in'), 'rate_limited');
      // An hour on, this one already asks for a sign-in before it counts.
      const refusal = hour === 0 ? 'rate_limited' : 'recent_sign_in_required';
      await expectError(await off('/v1/me/sign-in-methods/email'), refusal);
      clock.advance(HOUR_MS);
    }
    for (let tried = 0; tried < WAYS_OFF_PER_HOUR; tried += 1) {
      await remove(thief, key.id);
    }
    expect(await listed(auth)).toHaveLength(2);
    const removed = await removeWith(auth, key, theirs.id);
    await expectStatus(removed.response, 204);
    // Nor can the passkey that is gone open anything, and the session it did not open ends by hand.
    const forAll = await touchToConfirm(testApp, removed.auth, key, 'sessions');
    const all = await postAs(testApp, '/v1/auth/logout-all', forAll, {});
    await expectStatus(all, 204);
    expect(await db.select().from(sessions).where(eq(sessions.userId, userId))).toHaveLength(0);
  });

  it('uses the handle of the account again, but never that of a removed passkey', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    const asked = await passkeyChallenge(testApp, 'add', auth);
    expect(asked.userHandle).toBe(key.userHandle);
    expect(asked.passkeys).toEqual([{ id: key.id, transports: ['internal', 'hybrid'] }]);
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    const removed = await removeWith(auth, key, key.id);
    await expectStatus(removed.response, 204);
    const next = await passkeyChallenge(testApp, 'add', removed.auth);
    expect(next.userHandle).not.toBe(key.userHandle);
    expect(next.passkeys).toHaveLength(1);
    expect((await passkeyChallenge(testApp, 'prove', removed.auth)).passkeys).toHaveLength(2);
  });

  it('stops at the most an account may have', async () => {
    const { auth } = await passkeyAccount(testApp);
    for (let made = 1; made < PASSKEYS_MAX; made += 1) {
      await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    }
    await expectError(await touchToAdd(testApp, auth, newKey()), 'passkey_limit_reached');
  });

  it('removes one after a sign-in made for it, tells of it, and keeps the row', async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    const second = newKey();
    await expectStatus(await touchToAdd(testApp, auth, second), 204);
    // The sign-in of a moment ago was made for something else.
    await expectError(await remove(auth, key.id), 'recent_sign_in_required');
    const forSecond = await touchToConfirm(testApp, auth, key, `passkey:${second.id}`);
    await expectError(await remove(forSecond, key.id), 'recent_sign_in_required');
    const removed = await removeWith(forSecond, key, key.id);
    await expectStatus(removed.response, 204);
    expect((await listed(removed.auth)).map(({ id }) => id)).toEqual([second.id]);
    const { db, clock } = testApp.deps;
    const [row] = await db.select().from(passkeys).where(eq(passkeys.credentialId, key.id));
    expect(row?.removedAt).toEqual(clock.now());
    expect((await queuedJobs(db, 'notify.event')).at(-1)?.data).toMatchObject({
      userId,
      kind: 'way_in_removed',
    });
    // The sign-in was used up by it.
    await expectError(await remove(removed.auth, key.id), 'recent_sign_in_required');
  });

  it('asks for a sign-in of the last fifteen minutes', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    const own = await touchToConfirm(testApp, auth, key, `passkey:${key.id}`);
    testApp.deps.clock.advance(15 * MINUTE_MS);
    await expectError(await remove(own, key.id), 'recent_sign_in_required');
  });

  it('keeps an older one from a way that is too new, and says from when it may go', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    const { clock } = testApp.deps;
    clock.advance(MINUTE_MS);
    const added = newKey();
    await expectStatus(await touchToAdd(testApp, auth, added), 204);
    const early = await removeWith(auth, added, key.id);
    await expectError(early.response, 'way_in_too_new');
    expect(early.response.headers.get('retry-after')).toBe(String(WAY_IN_WAIT_MS / 1000));
    clock.advance(WAY_IN_WAIT_MS - MINUTE_MS);
    const later = await removeWith(early.auth, added, key.id);
    await expectError(later.response, 'way_in_too_new');
    expect(later.response.headers.get('retry-after')).toBe('60');
    clock.advance(MINUTE_MS);
    await expectStatus((await removeWith(later.auth, added, key.id)).response, 204);
  });

  it('lets a new one go with itself or an older one', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    const [second, third] = [newKey(), newKey()];
    testApp.deps.clock.advance(MINUTE_MS);
    await expectStatus(await touchToAdd(testApp, auth, second), 204);
    await expectStatus(await touchToAdd(testApp, auth, third), 204);
    const first = await removeWith(auth, second, second.id);
    await expectStatus(first.response, 204);
    await expectStatus((await removeWith(first.auth, key, third.id)).response, 204);
  });

  it('takes a purpose only from who signs in again', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    const confirms = `passkey:${key.id}`;
    const response = await touchToSignIn(testApp, key, { auth, confirms });
    const { token } = await response.json<SessionInfo>();
    const own: TestAuth = { kind: 'bearer', token: token ?? '' };
    await expectError(await remove(own, key.id), 'recent_sign_in_required');
  });

  it('never removes the last way in, and changes nothing then', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    const { response, auth: own } = await removeWith(auth, key, key.id);
    await expectError(response, 'last_sign_in_method');
    expect(await listed(own)).toHaveLength(1);
    await expectStatus(await touchToSignIn(testApp, key), 200);
  });

  it('does not count an address that takes no mail as a way in', async () => {
    const { userId, auth } = await emailAccount();
    const key = newKey();
    await expectStatus(await touchToAdd(testApp, auth, key), 204);
    const setStatus = (emailStatus: 'ok' | 'bounced') =>
      testApp.deps.db.update(users).set({ emailStatus }).where(eq(users.id, userId));
    await setStatus('bounced');
    const refused = await removeWith(auth, key, key.id);
    await expectError(refused.response, 'last_sign_in_method');
    await setStatus('ok');
    await expectStatus((await removeWith(refused.auth, key, key.id)).response, 204);
  });

  it('removes one of two at the same time, never both', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    const second = newKey();
    await expectStatus(await touchToAdd(testApp, auth, second), 204);
    // Two devices of the same person.
    const other = await (await touchToSignIn(testApp, second)).json<SessionInfo>();
    const auths = [
      await touchToConfirm(testApp, auth, key, `passkey:${key.id}`),
      await touchToConfirm(
        testApp,
        { kind: 'bearer', token: other.token ?? '' },
        second,
        `passkey:${second.id}`,
      ),
    ] as const;
    const answers = await Promise.all([remove(auths[0], key.id), remove(auths[1], second.id)]);
    expect(answers.filter(({ status }) => status === 204)).toHaveLength(1);
    expect(await testApp.deps.db.$count(passkeys, isNull(passkeys.removedAt))).toBe(1);
  });

  it('touches no passkey of another account', async () => {
    const own = await passkeyAccount(testApp);
    const other = await passkeyAccount(testApp);
    const { response } = await removeWith(own.auth, own.key, other.key.id);
    await expectError(response, 'not_found');
    await expectStatus(await touchToSignIn(testApp, other.key), 200);
  });
});
