import { closedSessions, emailCodes, passkeys, pushTokens, sessions, users } from '@citizenrun/db';
import { insertUser } from '@citizenrun/db/testing';
import { signNotMe } from '@citizenrun/shared/crypto';
import type { SessionInfo } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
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
  passkeyAccount,
  passkeyChallenge,
  passkeyIp,
  postAs,
  removeAfterTouch,
  touchToAdd,
  touchToSignIn,
} from '../../testing/passkeys.ts';
import type { TestAuth } from '../../testing/request.ts';
import { applyResendEvent } from '../notifications/resend-webhook.ts';

// D-1257: an address that was marked as spam still gets what its owner signs in with, and the devices
// hear of what another one does to them.

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

let testApp: TestApp;
beforeEach(async () => {
  testApp = await createTestApp();
  // Early in a day, so that the hours of a case stay within it.
  const { clock } = testApp.deps;
  clock.set(new Date(Math.ceil(clock.now().getTime() / DAY_MS) * DAY_MS + MINUTE_MS));
});

const newKey = () => new FakePasskey(testApp.deps.env.PUBLIC_URL);
const askForCode = (email: string, cookie: string | null = null) =>
  postAs(
    testApp,
    '/v1/auth/email/start',
    null,
    { email },
    { ip: passkeyIp(), ...(cookie === null ? {} : { headers: { cookie } }) },
  );
const markAsSpam = (email: string) =>
  applyResendEvent(testApp.deps.db, { type: 'email.complained', to: [email] });
const codeJobs = async () =>
  (await queuedJobs(testApp.deps.db, 'notify.email')).filter(
    ({ data }) => (data as { template: string }).template === 'signin_code',
  );
const agesOf = async (key: FakePasskey) =>
  (
    await testApp.deps.db
      .select({ at: passkeys.agesFrom })
      .from(passkeys)
      .where(eq(passkeys.credentialId, key.id))
  )[0]?.at ?? null;

describe('an address that was marked as spam', () => {
  it('still gets its codes, from the worker, five a day at most', async () => {
    const { db, clock } = testApp.deps;
    const { userId, auth, email } = await addressAccount(testApp);
    await markAsSpam(email);
    // Nobody is locked out by it.
    await expectStatus(await postAs(testApp, '/v1/auth/logout-all', auth, {}), 204);
    await expectStatus(await askForCode(email), 200);
    expect(testApp.fakes.mailer.sent).toEqual([]);
    const [challenge] = await db.select().from(emailCodes);
    expect((await codeJobs()).map(({ data }) => data)).toEqual([
      { template: 'signin_code', challengeId: challenge?.id },
    ]);
    for (let asked = 1; asked < 5; asked += 1) {
      clock.advance(60 * MINUTE_MS);
      await expectStatus(await askForCode(email), 200);
    }
    clock.advance(60 * MINUTE_MS);
    await expectError(await askForCode(email), 'rate_limited');
    expect(await codeJobs()).toHaveLength(5);
    expect(await db.$count(sessions, eq(sessions.userId, userId))).toBe(0);
  });

  it('gets the code of the page after the press from the worker, whatever strangers used up', async () => {
    const { db, keyRing, clock } = testApp.deps;
    const { userId, auth, email } = await addressAccount(testApp);
    clock.advance(MINUTE_MS);
    const added = newKey();
    await expectStatus(await touchToAdd(testApp, auth, added), 204);
    const now = clock.now();
    const link = signNotMe(keyRing, { userId, way: added.id, address: email, addedAt: now }, now);
    await markAsSpam(email);
    for (let hour = 0; hour < 5; hour += 1) {
      await askForCode(email);
      clock.advance(60 * MINUTE_MS);
    }
    await expectError(await askForCode(email), 'rate_limited');
    const before = (await codeJobs()).length;
    const pressed = await testApp.app.request(new URL('/not-me', testApp.deps.env.PUBLIC_URL), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-real-ip': passkeyIp() },
      body: JSON.stringify({ token: link }),
    });
    const cookie = pressed.headers.get('set-cookie')?.split(';')[0] ?? null;
    await expectStatus(await askForCode(email, cookie), 200);
    expect(await codeJobs()).toHaveLength(before + 1);
    const [own] = await db.select().from(users).where(eq(users.id, userId));
    // It said no to our other emails, and the press takes nothing of that back.
    expect(own?.emailStatus).toBe('complained');
  });

  it('holds the seven days of a new way up until it was told, and a dead address does not', async () => {
    for (const [status, isHeld] of [
      ['complained', true],
      ['ok', true],
      ['bounced', false],
      ['disabled', false],
    ] as const) {
      const { userId, auth } = await addressAccount(testApp);
      testApp.deps.clock.advance(MINUTE_MS);
      await testApp.deps.db.update(users).set({ emailStatus: status }).where(eq(users.id, userId));
      const added = newKey();
      await expectStatus(await touchToAdd(testApp, auth, added), 204);
      expect([status, (await agesOf(added)) === null]).toEqual([status, isHeld]);
    }
  });

  it('a dead address still gets none', async () => {
    const user = await insertUser(testApp.deps.db, { emailStatus: 'bounced' });
    await expectError(await askForCode(user.email ?? ''), 'email_undeliverable');
    expect(await codeJobs()).toEqual([]);
  });
});

describe('a device that another one logs out', () => {
  const token = (id: string) => `ExponentPushToken[${id}]`;
  async function withPushes(userId: string): Promise<string[]> {
    const { db } = testApp.deps;
    const rows = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, userId))
      .orderBy(sessions.createdAt, sessions.id);
    for (const { id } of rows) {
      await db
        .insert(pushTokens)
        .values({ token: token(id), userId, sessionId: id, platform: 'ios' });
    }
    return rows.map(({ id }) => id);
  }
  const waiting = async () =>
    (await testApp.deps.db.select().from(closedSessions)).flatMap((row) => row.pushTokens ?? []);
  const jobs = async () =>
    (await queuedJobs(testApp.deps.db, 'notify.push')).filter(
      ({ data }) => (data as { kind: string }).kind === 'signed_out',
    );

  it('is told by push, and the one that does it is not', async () => {
    const { userId, key, auth } = await passkeyAccount(testApp);
    await expectStatus(await touchToSignIn(testApp, key), 200);
    await expectStatus(await touchToSignIn(testApp, key), 200);
    const ids = await withPushes(userId);
    expect(ids).toHaveLength(3);
    await expectStatus(await postAs(testApp, '/v1/auth/logout-all', auth, { keepThis: true }), 204);
    const [kept] = await testApp.deps.db.select().from(pushTokens);
    expect((await waiting()).sort()).toEqual(
      ids
        .map(token)
        .filter((one) => one !== kept?.token)
        .sort(),
    );
    expect((await jobs()).map(({ data }) => data)).toEqual([{ kind: 'signed_out' }]);
  });

  it('is told when a way in goes, and hears nothing of its own logout', async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    testApp.deps.clock.advance(MINUTE_MS);
    const other = newKey();
    await expectStatus(await touchToAdd(testApp, auth, other), 204);
    const info = await (await touchToSignIn(testApp, other)).json<SessionInfo>();
    await withPushes(userId);
    const { response, auth: mine } = await removeAfterTouch(testApp, auth, key, other.id);
    await expectStatus(response, 204);
    expect(info.token).not.toBeNull();
    expect(await waiting()).toHaveLength(1);
    expect(await jobs()).toHaveLength(1);
    await expectStatus(await postAs(testApp, '/v1/auth/logout', mine, {}), 204);
    expect(await waiting()).toHaveLength(1);
    expect(await jobs()).toHaveLength(1);
  });

  it('is told when the account is asked for a new way and answered elsewhere', async () => {
    const { userId, key } = await passkeyAccount(testApp);
    const old = await insertSession(testApp.deps.db, {
      userId,
      authenticatedAt: new Date(testApp.deps.clock.now().getTime() - 20 * DAY_MS),
    });
    const asks: TestAuth = { kind: 'bearer', token: old.token };
    const asked = await passkeyChallenge(testApp, 'add', asks);
    await expectStatus(
      await postAs(testApp, '/v1/me/waiting-way-in', asks, {
        challenge: asked.challenge,
        credential: newKey().create(asked),
        givesSecret: false,
      }),
      204,
    );
    await withPushes(userId);
    await expectStatus(await touchToSignIn(testApp, key), 200);
    expect(await waiting()).toHaveLength(1);
    expect(await jobs()).toHaveLength(1);
  });
});
