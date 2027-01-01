import { markAccountDeleting, sessions } from '@citizenrun/db';
import { insertUser, noJobs } from '@citizenrun/db/testing';
import type { JobPayload } from '@citizenrun/shared';
import { randomToken, sha256Hex, signNotMe } from '@citizenrun/shared/crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { enqueueOf } from '../deps.ts';
import { finishSignIn } from '../services/auth/complete-sign-in.ts';
import { pressNotMe } from '../services/auth/not-me.ts';
import { endUnansweredSession } from '../services/auth/restore.ts';
import { createSession } from '../services/auth/sessions.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { confirmAs, signIn } from '../testing/auth.ts';
import { insertIdentity } from '../testing/factories.ts';
import { FakeIdentityProviders } from '../testing/fakes/identity.ts';
import { FakePasskey } from '../testing/fakes/passkey.ts';
import { queuedJobs } from '../testing/jobs.ts';
import {
  addressAccount,
  passkeyAccount,
  passkeyChallenge,
  passkeyIp,
  postAs,
  removePasskeyAs,
  touchToAdd,
  touchToConfirm,
  touchToSignIn,
} from '../testing/passkeys.ts';
import { asking, openProtected } from '../testing/protected-chats.ts';
import { TestPhone, hashOfText, some } from '../testing/protected-phone.ts';
import type { TestAuth } from '../testing/request.ts';

// Every way a session ends (D-1200). Only an act of the person themselves may be told to the other
// device as `session_closed`, for the app erases what it kept there; any other end reads like one that
// ran out. And each end is left to the log that a restore reads, with the same distinction.

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const SESSIONS_MAX = 20;

let testApp: TestApp;
let identity: FakeIdentityProviders;

beforeEach(async () => {
  await openProtected(true);
  testApp = await createTestApp();
  identity = new FakeIdentityProviders(testApp.deps.clock);
  testApp = await createTestApp({
    clock: testApp.deps.clock,
    identity,
    env: { ...identity.appleEnv() },
  });
});

/** Who ends what: the sessions that end by it, whose tokens somebody may still hold. */
type Way = () => Promise<TestAuth[]>;

async function signedIn(count: number, email?: null) {
  const { db } = testApp.deps;
  const user = await insertUser(db, email === null ? { email } : {});
  const phones: TestAuth[] = [];
  for (let made = 0; made < count; made += 1) {
    phones.push(await signIn(db, user, 'bearer', { authenticatedAt: testApp.deps.clock.now() }));
  }
  const [first] = phones;
  if (first === undefined) {
    throw new Error('Nobody was signed in.');
  }
  return { user, phones, first };
}

const idOf = async ({ token }: TestAuth): Promise<string> => {
  const [row] = await testApp.deps.db
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.tokenHash, sha256Hex(token)));
  return row?.id ?? '';
};

async function done(response: { status: number }): Promise<void> {
  await Promise.resolve();
  expect(response.status).toBeLessThan(300);
}

const byThePerson: Record<string, Way> = {
  'a log-out everywhere': async () => {
    const { phones, first } = await signedIn(2);
    await done(await testApp.request.post('/v1/auth/logout-all', { auth: first, body: {} }));
    return phones;
  },
  'a log-out of every other device': async () => {
    const { phones, first } = await signedIn(3);
    const body = { keepThis: true };
    await done(await testApp.request.post('/v1/auth/logout-all', { auth: first, body }));
    return phones.slice(1);
  },
  'the deletion of the own account': async () => {
    const { phones, first } = await signedIn(2);
    await confirmAs(testApp.deps.db, first, 'account');
    await done(await testApp.request.delete('/v1/me', { auth: first }));
    return phones;
  },
  'the deletion of the account at Apple that was the only way in': async () => {
    const { user, phones } = await signedIn(2, null);
    const subject = '000999.fixture.ends';
    await insertIdentity(testApp.deps.db, { userId: user.id, provider: 'apple', subject });
    const payload = await identity.appleNotification({ type: 'account-deleted', sub: subject }, {});
    const path = '/v1/auth/apple/notifications';
    await done(await testApp.request.post(path, { client: null, origin: null, body: { payload } }));
    return phones;
  },
  'a device taken off the own list': async () => {
    const ann = await TestPhone.ready(testApp);
    const { tablet, path, answer } = await asking(ann);
    await ann.took(await ann.post(path, answer));
    const entry = ann.entry({
      number: 3,
      previous: hashOfText(answer.entry),
      action: 'remove',
      device: tablet.device,
    });
    const body = { entry, expected: 2, device: null };
    await ann.took(await ann.post('/chat-devices/entries', body));
    return [tablet.auth];
  },
  'a new beginning of the own chats': async () => {
    const ann = await TestPhone.ready(testApp);
    const phone = await ann.another();
    const entry = phone.entry({ identity: hashOfText(some()) });
    await phone.took(await phone.post('/chat-devices/reset', { entry }));
    return [ann.auth];
  },
};

const withAWayIn: Record<string, Way> = {
  'an older way in, for the session that had asked for a new one': async () => {
    const { userId, key } = await passkeyAccount(testApp);
    const thief = await signIn(testApp.deps.db, { id: userId }, 'bearer');
    const asked = await passkeyChallenge(testApp, 'add', thief);
    const credential = new FakePasskey(testApp.deps.env.PUBLIC_URL).create(asked);
    const body = { challenge: asked.challenge, credential, givesSecret: true };
    await done(await postAs(testApp, '/v1/me/waiting-way-in', thief, body));
    await done(await touchToSignIn(testApp, key));
    return [thief];
  },
  'a passkey that is taken off': async () => {
    const { userId, auth, key } = await passkeyAccount(testApp);
    const lost = new FakePasskey(testApp.deps.env.PUBLIC_URL);
    await done(await touchToAdd(testApp, auth, lost));
    const { db } = testApp.deps;
    const others = [
      await signIn(db, { id: userId }, 'bearer'),
      await signIn(db, { id: userId }, 'bearer'),
    ];
    const own = await touchToConfirm(testApp, auth, key, `passkey:${lost.id}`);
    await forgetTheLog();
    await done(await removePasskeyAs(testApp, own, lost.id));
    return others;
  },
  'Google that is taken off': async () => {
    const { userId, auth } = await addressAccount(testApp, 'google');
    const { db } = testApp.deps;
    await done(await touchToAdd(testApp, auth, new FakePasskey(testApp.deps.env.PUBLIC_URL)));
    const other = await signIn(db, { id: userId }, 'bearer');
    await confirmAs(db, auth, 'google');
    const path = '/v1/me/sign-in-methods/google';
    await done(await testApp.request.delete(path, { auth, ip: passkeyIp() }));
    return [other];
  },
  'the button of "This wasn’t me"': async () => {
    const { userId, auth, email } = await addressAccount(testApp);
    const { db, keyRing, clock } = testApp.deps;
    clock.advance(MINUTE_MS);
    const added = new FakePasskey(testApp.deps.env.PUBLIC_URL);
    await done(await touchToAdd(testApp, auth, added));
    const thief = await signIn(db, { id: userId }, 'bearer');
    const now = clock.now();
    const link = { userId, way: added.id, address: email, addedAt: now };
    const pressed = await pressNotMe(testApp.deps, { token: signNotMe(keyRing, link, now), now });
    expect(pressed).toEqual({ state: 'done' });
    return [auth, thief];
  },
};

const otherwise: Record<string, Way> = {
  'a log-out on the device itself': async () => {
    const { first } = await signedIn(2);
    await done(await testApp.request.post('/v1/auth/logout', { auth: first, body: {} }));
    return [first];
  },
  'a newer sign-in that needed the room': async () => {
    const { db, clock } = testApp.deps;
    const user = await insertUser(db);
    const authenticatedAt = new Date(clock.now().getTime() - HOUR_MS);
    const oldest = await signIn(db, user, 'bearer', { authenticatedAt });
    // The first one has the time of the database, which may be ahead of the clock of the test.
    clock.advance(HOUR_MS);
    for (let made = 0; made < SESSIONS_MAX; made += 1) {
      clock.advance(1000);
      const input = { userId: user.id, platform: 'ios', now: clock.now() } as const;
      await db.transaction((tx) =>
        createSession(tx, { ...input, enqueue: enqueueOf(testApp.deps) }),
      );
    }
    return [oldest];
  },
  'a sign-in that replaced it': async () => {
    const { user, first } = await signedIn(1);
    const carriedSessionId = await idOf(first);
    const address = `${user.id}@example.test`;
    const identityOf = { userId: user.id, provider: 'email', subject: address } as const;
    await insertIdentity(testApp.deps.db, { ...identityOf, email: address });
    await testApp.deps.db.transaction((tx) =>
      finishSignIn(tx, {
        userId: user.id,
        carriedSessionId,
        platform: 'ios',
        now: testApp.deps.clock.now(),
        adminEmails: new Set(),
        way: { kind: 'email', address },
        confirms: null,
        enqueue: enqueueOf(testApp.deps),
      }),
    );
    return [first];
  },
  'a sign-in whose answer could not be made': async () => {
    const { first } = await signedIn(1);
    await endUnansweredSession(testApp.deps, await idOf(first));
    return [first];
  },
  'an account closed by somebody else': async () => {
    const { user, phones } = await signedIn(2);
    await testApp.deps.db.transaction((tx) =>
      markAccountDeleting(tx, user.id, enqueueOf(testApp.deps)),
    );
    return phones;
  },
  'Apple taking its permission back': async () => {
    const { user, phones } = await signedIn(2);
    const subject = '000999.fixture.revoked';
    await insertIdentity(testApp.deps.db, { userId: user.id, provider: 'apple', subject });
    const payload = await identity.appleNotification({ type: 'consent-revoked', sub: subject }, {});
    const path = '/v1/auth/apple/notifications';
    await done(await testApp.request.post(path, { client: null, origin: null, body: { payload } }));
    return phones;
  },
};

async function codeFor(auth: TestAuth): Promise<string | undefined> {
  const response = await testApp.request.get('/v1/me', { auth });
  expect(response.status).toBe(401);
  return (await response.json<{ error?: { code: string } }>()).error?.code;
}

const CLOSED: ReadonlySet<string | undefined> = new Set([
  'session_closed',
  'session_closed_way_removed',
]);

/** What was written before is not about the ends of this test. */
const forgetTheLog = (): Promise<unknown> =>
  testApp.deps.db.execute(sql`delete from pgboss.job where name = 'replay.log'`);

async function endsOf(ended: TestAuth[]): Promise<void> {
  const left = (await queuedJobs(testApp.deps.db, 'replay.log'))
    .map(({ data }) => data as JobPayload<'replay.log'>)
    .filter((job) => job.kind === 'session_ended');
  // After a restore a device hears from the log what it hears now, with the reason.
  const isTold = await Promise.all(
    ended.map(async ({ token }) => {
      const code = await codeFor({ kind: 'bearer', token });
      const why = code === 'session_closed_way_removed' ? { reason: 'way_in_removed' } : {};
      const tokenHash = sha256Hex(token);
      return { kind: 'session_ended', tokenHash, isClosed: CLOSED.has(code), ...why };
    }),
  );
  expect(left).toHaveLength(ended.length);
  expect(left).toEqual(expect.arrayContaining(isTold));
}

describe('the person themselves ended it', () => {
  it.each(Object.entries(byThePerson))('by %s: the device is told', async (_name, way) => {
    const ended = await way();
    for (const auth of ended) {
      expect(await codeFor(auth)).toBe('session_closed');
    }
    await endsOf(ended);
  });
});

describe('it ended with a way to sign in', () => {
  it.each(Object.entries(withAWayIn))('by %s: the device is told why', async (_name, way) => {
    const ended = await way();
    for (const auth of ended) {
      expect(await codeFor(auth)).toBe('session_closed_way_removed');
    }
    await endsOf(ended);
  });
});

describe('it ended otherwise', () => {
  it.each(Object.entries(otherwise))('by %s: the device is not told', async (_name, way) => {
    const ended = await way();
    for (const auth of ended) {
      expect(await codeFor(auth)).toBe('unauthenticated');
    }
    await endsOf(ended);
  });

  it('or is not known here, as after a restore: no device is told that it was closed', async () => {
    const { user, first } = await signedIn(1);
    await testApp.deps.db.execute(sql`delete from sessions where user_id = ${user.id}`);
    expect(await codeFor(first)).toBe('unauthenticated');
    expect(await codeFor({ kind: 'bearer', token: randomToken() })).toBe('unauthenticated');
  });
});

it('leaves nothing to the log when the end is taken back', async () => {
  const { user } = await signedIn(2);
  const { db } = testApp.deps;
  await expect(
    db.transaction(async (tx) => {
      await markAccountDeleting(tx, user.id, enqueueOf(testApp.deps));
      throw new Error('taken back');
    }),
  ).rejects.toThrow('taken back');
  expect(await queuedJobs(db, 'replay.log')).toEqual([]);
  expect(await db.$count(sessions, eq(sessions.userId, user.id))).toBe(2);
  await db.transaction((tx) => markAccountDeleting(tx, user.id, noJobs));
});
