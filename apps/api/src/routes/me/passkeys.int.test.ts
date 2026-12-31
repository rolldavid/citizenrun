import { passkeys, users } from '@citizenrun/db';
import { PASSKEYS_MAX, PASSKEY_PROOF_MS } from '@citizenrun/shared';
import type { SessionInfo } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { FakePasskey } from '../../testing/fakes/passkey.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import {
  addressAccount,
  expectError,
  expectStatus,
  listPasskeysAs,
  passkeyAccount,
  passkeyChallenge,
  removePasskeyAs,
  touchToAdd,
  touchToProve,
  touchToSignIn,
} from '../../testing/passkeys.ts';
import type { TestAuth } from '../../testing/request.ts';

const MINUTE_MS = 60 * 1000;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

const newKey = (options?: ConstructorParameters<typeof FakePasskey>[1]) =>
  new FakePasskey(testApp.deps.env.PUBLIC_URL, options);
const remove = (auth: TestAuth, id: string) => removePasskeyAs(testApp, auth, id);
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
      { template: 'signin_method_added', userId, provider: 'passkey' },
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

  it('uses the handle of the account again, but never that of a removed passkey', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    const asked = await passkeyChallenge(testApp, 'add', auth);
    expect(asked.userHandle).toBe(key.userHandle);
    expect(asked.passkeys).toEqual([{ id: key.id, transports: ['internal', 'hybrid'] }]);
    await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    await expectStatus(await remove(auth, key.id), 204);
    const next = await passkeyChallenge(testApp, 'add', auth);
    expect(next.userHandle).not.toBe(key.userHandle);
    expect(next.passkeys).toHaveLength(1);
    expect((await passkeyChallenge(testApp, 'prove', auth)).passkeys).toHaveLength(2);
  });

  it('stops at the most an account may have', async () => {
    const { auth } = await passkeyAccount(testApp);
    for (let made = 1; made < PASSKEYS_MAX; made += 1) {
      await expectStatus(await touchToAdd(testApp, auth, newKey()), 204);
    }
    await expectError(await touchToAdd(testApp, auth, newKey()), 'passkey_limit_reached');
  });

  it('removes one after a touch, tells of it, and keeps the row', async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    const second = newKey();
    await expectStatus(await touchToAdd(testApp, auth, second), 204);
    testApp.deps.clock.advance(PASSKEY_PROOF_MS);
    await expectError(await remove(auth, key.id), 'passkey_touch_required');
    await expectStatus(await touchToProve(testApp, auth, second), 204);
    await expectStatus(await remove(auth, key.id), 204);
    expect((await listed(auth)).map(({ id }) => id)).toEqual([second.id]);
    const { db, clock } = testApp.deps;
    const [row] = await db.select().from(passkeys).where(eq(passkeys.credentialId, key.id));
    expect(row?.removedAt).toEqual(clock.now());
    expect((await queuedJobs(db, 'notify.event')).at(-1)?.data).toMatchObject({
      userId,
      kind: 'way_in_removed',
    });
    await expectError(await remove(auth, key.id), 'not_found');
  });

  it('never removes the last way in, and changes nothing then', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    await expectError(await remove(auth, key.id), 'last_sign_in_method');
    expect(await listed(auth)).toHaveLength(1);
    await expectStatus(await touchToSignIn(testApp, key), 200);
  });

  it('does not count an address that takes no mail as a way in', async () => {
    const { userId, auth } = await emailAccount();
    const key = newKey();
    await expectStatus(await touchToAdd(testApp, auth, key), 204);
    const setStatus = (emailStatus: 'ok' | 'bounced') =>
      testApp.deps.db.update(users).set({ emailStatus }).where(eq(users.id, userId));
    await setStatus('bounced');
    await expectError(await remove(auth, key.id), 'last_sign_in_method');
    await setStatus('ok');
    await expectStatus(await remove(auth, key.id), 204);
  });

  it('removes one of two at the same time, never both', async () => {
    const { auth, key } = await passkeyAccount(testApp);
    const second = newKey();
    await expectStatus(await touchToAdd(testApp, auth, second), 204);
    const answers = await Promise.all([remove(auth, key.id), remove(auth, second.id)]);
    expect(answers.filter(({ status }) => status === 204)).toHaveLength(1);
    expect(await listed(auth)).toHaveLength(1);
  });

  it('touches no passkey of another account', async () => {
    const own = await passkeyAccount(testApp);
    const other = await passkeyAccount(testApp);
    await expectError(await remove(own.auth, other.key.id), 'not_found');
    await expectStatus(await touchToSignIn(testApp, other.key), 200);
  });
});
