import { randomUUID } from 'node:crypto';
import { chatStores, endSessions, holdLiveSession, sessions, users } from '@citizenrun/db';
import { captureLogs, getTestDb } from '@citizenrun/db/testing';
import { sha256Hex } from '@citizenrun/shared/crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { enqueueOf } from '../../deps.ts';
import type { ProtectedStorePart, ProtectedStoresAside } from '../../services/protected/wire.ts';
import { finishSignIn } from '../../services/auth/complete-sign-in.ts';
import { createTestApp } from '../../testing/app.ts';
import { confirmAs } from '../../testing/auth.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import { openProtected, refused } from '../../testing/protected-chats.ts';
import { TestPhone, hashOfText, some } from '../../testing/protected-phone.ts';

// The server's part of the key of a browser's private chats: who gets it, and what "Log out everywhere" and
// the end of one session from another device do to it.

const DAY = 86_400_000;
const CHAT_STORE_KEYS = [1, 2]
  .map((version) => `${String(version)}:${Buffer.alloc(32, version).toString('base64')}`)
  .join();
/** What a browser hears that was closed: nobody is there to say yes, or another device is. */
/** No yes opens it: none of the person's devices is there to give one. */
const CLOSED = {
  state: 'aside',
  until: expect.stringMatching(/^\d{4}-\d\d-\d\dT/u) as string,
};
const MAY_ASK = { ...CLOSED, canBeLetIn: true };
let testApp: TestApp;

beforeEach(async () => {
  await openProtected(true);
  testApp = await createTestApp({ env: { CHAT_STORE_KEYS } });
});

const asks = async (
  phone: TestPhone,
  store: string,
  of: { version?: number | null; isFirst?: boolean } = {},
): Promise<ProtectedStorePart> =>
  phone.took(
    await phone.post('/protected-stores/part', { store, version: null, isFirst: false, ...of }),
  );
const questions = async (phone: TestPhone): Promise<ProtectedStoresAside['stores']> => {
  const { stores } = await phone.took<ProtectedStoresAside>(
    await phone.get('/protected-stores/aside'),
  );
  return stores;
};
const waiting = async (phone: TestPhone): Promise<string[]> =>
  (await questions(phone)).map(({ store }) => store);
const sessionOf = async ({ auth }: TestPhone): Promise<string> => {
  const [row] = await getTestDb()
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.tokenHash, sha256Hex(auth.token)));
  return row?.id ?? randomUUID();
};
/** The yes of `phone`, for the session of `asker`. */
const saysYes = async (phone: TestPhone, store: string, asker: TestPhone) =>
  phone.post(`/protected-stores/${store}/open`, { session: await sessionOf(asker) });
/** The no of `phone`, which ends the session of `asker`. */
const saysNo = async (phone: TestPhone, store: string, asker: TestPhone) =>
  phone.post(`/protected-stores/${store}/end`, { session: await sessionOf(asker) });
/** The device of `phone` signs in again and is the one it was. */
const comesBack = async (phone: TestPhone): Promise<TestPhone> => {
  const back = await phone.another();
  await getTestDb().execute(
    sql`update chat_devices set session_id = ${await sessionOf(back)}::uuid
        where id = ${phone.device}::uuid`,
  );
  return back;
};
const rowOf = async (store: string) => {
  const [row] = await getTestDb().select().from(chatStores).where(eq(chatStores.id, store));
  return row;
};
const setAside = async () =>
  (await queuedJobs(testApp.deps.db, 'replay.log'))
    .map(({ data }) => data as { kind: string })
    .filter(({ kind }) => kind === 'stores_aside');
const codeOf = async (response: { json: () => Promise<unknown> }): Promise<unknown> =>
  ((await response.json()) as { error: { code: unknown } }).error.code;
/** A yes opens it until that day. */
/** What a page in a browser says of itself. */
const OLD_PAGE = { client: 'web/1.4.0' };
/** `store`: what the page says of its own one, which is null where it has none. */
const signsOutEverywhere = async (phone: TestPhone, store: string | null = null): Promise<void> => {
  expect((await phone.post('/auth/logout-all', { store })).status).toBe(204);
};
/** A sign-in in the same browser, which had this session, as each way to sign in ends. */
const signsInOver = async (browser: TestPhone, as: TestPhone): Promise<TestPhone> => {
  const carriedSessionId = await sessionOf(browser);
  const [own] = await getTestDb().select().from(users).where(eq(users.id, as.account));
  const { session } = await testApp.deps.db.transaction((tx) =>
    finishSignIn(testApp.deps, tx, {
      ...{ userId: as.account, carriedSessionId, platform: 'web', now: testApp.deps.clock.now() },
      ...{ adminEmails: new Set<string>(), confirms: null },
      way: { kind: 'email', address: own?.email ?? '' },
    }),
  );
  return as.withToken(session.token);
};

describe('the part of the server', () => {
  it('is the same for a browser each time, and another one for every other', async () => {
    const ann = await TestPhone.signedIn(testApp);
    const store = randomUUID();
    const first = await asks(ann, store, { isFirst: true });
    expect(first).toEqual({
      ...{ state: 'open', version: 2 },
      part: expect.stringMatching(/^[\w-]{43}$/) as string,
    });
    // Signed in anew in the same browser, which had sealed its chats with it.
    expect(await asks(await ann.another(), store, { version: 2 })).toEqual(first);
    const ben = await TestPhone.signedIn(testApp);
    const parts = [
      first,
      await asks(ann, store, { version: 1 }),
      await asks(ann, randomUUID()),
      await asks(ben, store),
    ].map((given) => (given.state === 'open' ? given.part : given.state));
    expect(new Set(parts).size).toBe(4);
    expect(await asks(ann, store, { version: 3 })).toEqual({ state: 'none' });
  });

  it('is this one for these numbers, which no later version of the server may change', async () => {
    const key = Buffer.from(Array.from({ length: 32 }, (_, n) => n));
    testApp = await createTestApp({ env: { CHAT_STORE_KEYS: `1:${key.toString('base64')}` } });
    const ann = await TestPhone.signedIn(testApp, { id: '0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f1' });
    const given = await asks(ann, '12345678-9abc-4def-8123-456789abcdef', { isFirst: true });
    const part = Buffer.from(
      '11984321da56aa11791a3256c25ca9b9c1b2e7f705394b1b8a25372e4f7831cc',
      'hex',
    ).toString('base64url');
    expect(given).toEqual({ state: 'open', version: 1, part });
  });

  it('is kept by nobody, and stands in no log and in no row', async () => {
    const ann = await TestPhone.signedIn(testApp);
    const store = randomUUID();
    const response = await ann.post('/protected-stores/part', {
      ...{ store, version: null, isFirst: true },
    });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const given = await ann.took<ProtectedStorePart>(response);
    const part = given.state === 'open' ? given.part : '';
    expect(part).not.toBe('');
    const lines = captureLogs()
      .lines.map(({ raw }) => raw)
      .join('\n');
    expect(lines).not.toContain(part);
    expect(lines).not.toContain(store);
    expect(JSON.stringify(await rowOf(store))).not.toContain(
      Buffer.from(part, 'base64url').toString('hex'),
    );
  });

  it('is given by no server without a key of its own, which notes nothing either', async () => {
    testApp = await createTestApp();
    const ann = await TestPhone.signedIn(testApp);
    const store = randomUUID();
    expect(await asks(ann, store, { isFirst: true })).toEqual({ state: 'none' });
    expect(await rowOf(store)).toBeUndefined();
  });

  it('is closed with the switch of private chats, and given to nobody who is not signed in', async () => {
    const ann = await TestPhone.signedIn(testApp);
    const body = { store: randomUUID(), version: null, isFirst: true };
    const stranger = await testApp.request.post('/v1/protected-stores/part', { body });
    await refused(stranger, 'unauthenticated');
    await openProtected(false);
    await refused(await ann.post('/protected-stores/part', body), 'protected_paused');
  });
});

describe('"Log out everywhere" on a server without a key of its own', () => {
  it('ends the sessions as before, closes no browser, and notes nothing, whatever number a page names', async () => {
    testApp = await createTestApp();
    const ann = await TestPhone.ready(testApp);
    const other = await ann.another();
    const [mine, theirs] = [randomUUID(), randomUUID()];
    expect(await asks(ann, mine, { isFirst: true })).toEqual({ state: 'none' });
    expect(await asks(other, theirs, { isFirst: true })).toEqual({ state: 'none' });
    await signsOutEverywhere(ann, mine);
    await refused(await other.get('/protected-stores/aside'), 'session_closed');
    const back = await comesBack(ann);
    expect(await waiting(back)).toEqual([]);
    expect(await asks(back, mine, { isFirst: true })).toEqual({ state: 'none' });
    expect(await getTestDb().$count(chatStores)).toBe(0);
    expect(await setAside()).toEqual([]);
  });
});

describe('a database that came back from a backup', () => {
  it('gives no part and opens no store until the reconciliation is through', async () => {
    const ann = await TestPhone.ready(testApp);
    const store = randomUUID();
    await asks(await ann.another(), store, { isFirst: true });
    await signsOutEverywhere(ann);
    expect((await rowOf(store))?.asideAt).not.toBeNull();
    // As the backup has it: from before "Log out everywhere", and written in an earlier start of the database.
    await getTestDb().update(chatStores).set({ asideAt: null, asideIdentity: null });
    await getTestDb().execute(sql`update restore_mark set database_start = '1767225600.000000 5'`);
    const thief = await ann.another();
    for (const each of [store, randomUUID()]) {
      const part = { store: each, version: null, isFirst: true };
      await refused(await thief.post('/protected-stores/part', part), 'protected_paused');
    }
    await refused(await thief.get('/protected-stores/aside'), 'protected_paused');
    await refused(await saysYes(thief, store, thief), 'protected_paused');
    expect(await getTestDb().$count(chatStores)).toBe(1);
  });
});

describe('what the part hangs on', () => {
  it('is the same after a backup from before the first store of the account', async () => {
    const ann = await TestPhone.signedIn(testApp);
    const store = randomUUID();
    const first = await asks(ann, store, { isFirst: true });
    await getTestDb().delete(chatStores);
    expect(await asks(ann, store, { version: 2 })).toEqual(first);
  });

  it('is given to no session of an account that is being deleted, not even one a backup brought back', async () => {
    const ann = await TestPhone.signedIn(testApp);
    const store = randomUUID();
    await asks(ann, store, { isFirst: true });
    const [session] = await getTestDb().select().from(sessions);
    if (session === undefined) throw new Error('There is no session.');
    const viewer = { sessionId: session.id, userId: ann.account };
    const isLive = () => testApp.deps.db.transaction((tx) => holdLiveSession(tx, viewer));
    expect(await isLive()).toBe(true);
    // As it stands when the session was read a moment before.
    await getTestDb().update(users).set({ status: 'deleting' }).where(eq(users.id, ann.account));
    expect(await isLive()).toBe(false);
    const body = { store, version: 2, isFirst: false };
    await refused(await ann.post('/protected-stores/part', body), 'unauthenticated');
  });

  it('is refused for a name that is no random id', async () => {
    const ann = await TestPhone.signedIn(testApp);
    for (const store of ['', '1', 'my browser', randomUUID().slice(0, 18), randomUUID().slice(1)]) {
      const response = await ann.post('/protected-stores/part', {
        store,
        version: null,
        isFirst: true,
      });
      await refused(response, 'invalid_request');
    }
    expect(await getTestDb().$count(chatStores)).toBe(0);
  });

  it('says nothing about the browser of somebody else', async () => {
    const [ann, ben] = [await TestPhone.ready(testApp), await TestPhone.ready(testApp)];
    const [hers, nobodys] = [randomUUID(), randomUUID()];
    const part = await asks(await ann.another(), hers);
    await signsOutEverywhere(ann);
    const answers = [];
    for (const store of [hers, nobodys]) {
      const { state } = await asks(ben, store);
      const opened = await saysYes(ben, store, ben);
      answers.push({ state, status: opened.status, code: await codeOf(opened) });
    }
    expect(answers[0]).toEqual({ state: 'open', status: 404, code: 'not_found' });
    expect(answers[1]).toEqual(answers[0]);
    expect(await asks(ben, hers)).not.toEqual(part);
    // Hers is aside as before.
    expect(await asks(await ann.another(), hers)).toEqual(CLOSED);
  });
});

describe('"Log out everywhere"', () => {
  it('sets the other browsers aside until a device of the list lets them in again', async () => {
    const ann = await TestPhone.ready(testApp);
    const [here, there] = [randomUUID(), randomUUID()];
    const before = await asks(await ann.another(), there);
    await asks(ann, here);
    await signsOutEverywhere(ann, here);
    expect(await setAside()).toEqual([
      {
        ...{ kind: 'stores_aside', accountId: ann.account, stores: [there] },
        identity: expect.stringMatching(/^[0-9a-f]{96}$/) as string,
      },
    ]);
    expect((await rowOf(here))?.asideAt).toBeNull();

    // Somebody with the mailbox signs in there, and gets nothing by that.
    const thief = await ann.another();
    expect(await asks(thief, there)).toEqual(CLOSED);
    expect(await waiting(thief)).toEqual([]);
    await refused(await saysYes(thief, there, thief), 'device_not_active');

    const back = await comesBack(ann);
    const mine = await ann.another();
    expect(await asks(mine, there)).toEqual(MAY_ASK);
    expect(await waiting(back)).toEqual([there, there]);
    await back.took(await saysYes(back, there, mine));
    // The yes was for the one that was named, and the other one gets nothing by it.
    expect(await asks(mine, there)).toEqual(before);
    // One has opened it, so there is no day on which it is over.
    expect(await asks(thief, there)).toEqual({ state: 'aside', until: null, canBeLetIn: true });
    expect(await waiting(back)).toEqual([there]);
    await refused(await saysYes(back, there, mine), 'not_found');
  });

  it('is asked about with the sign-in and the browser of each session, and nothing that opens it', async () => {
    const ann = await TestPhone.ready(testApp);
    const store = randomUUID();
    await asks(await ann.another(), store);
    await signsOutEverywhere(ann);
    const back = await comesBack(ann);
    testApp.deps.clock.advance(60_000);
    const [laptop, other] = [await ann.another(), await ann.another()];
    const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:142.0) Gecko/20100101 Firefox/142.0';
    const body = { store, version: null, isFirst: false };
    const asked = await testApp.request.post('/v1/protected-stores/part', {
      ...{ auth: laptop.auth, body, headers: { 'User-Agent': firefox } },
    });
    expect(await asked.json()).toEqual(MAY_ASK);
    await asks(other, store);
    testApp.deps.clock.advance(1_000);
    await asks(back, store);
    const said = await questions(back);
    expect(said).toHaveLength(3);
    expect(said[0]).toMatchObject({ store, isMine: true, session: await sessionOf(back) });
    const [row] = await getTestDb()
      .select({ at: sessions.createdAt })
      .from(sessions)
      .where(eq(sessions.id, await sessionOf(laptop)));
    expect(said.find(({ browser }) => browser !== null)).toMatchObject({
      ...{ store, isMine: false, session: await sessionOf(laptop) },
      signedInAt: row?.at.toISOString(),
      browser: { name: 'Firefox', system: 'Linux' },
    });
    const all = JSON.stringify(said);
    for (const { auth } of [back, laptop, other]) {
      expect(all).not.toContain(auth.token);
      expect(all).not.toContain(sha256Hex(auth.token));
    }
    // A yes always names what was shown.
    await refused(await back.post(`/protected-stores/${store}/open`), 'invalid_request');
    await refused(await back.post(`/protected-stores/${store}/open`, {}), 'invalid_request');
  });

  it('is asked about no more, and opened no more, for a session that has ended', async () => {
    const ann = await TestPhone.ready(testApp);
    const store = randomUUID();
    await asks(await ann.another(), store);
    await signsOutEverywhere(ann);
    const [back, laptop] = [await comesBack(ann), await ann.another()];
    await asks(laptop, store);
    const session = await sessionOf(laptop);
    expect(await waiting(back)).toEqual([store]);
    expect((await laptop.post('/auth/logout', {})).status).toBe(204);
    expect(await waiting(back)).toEqual([]);
    const late = await back.post(`/protected-stores/${store}/open`, { session });
    await refused(late, 'not_found');
    // Nor for one of somebody else.
    const ben = await TestPhone.ready(testApp);
    await refused(await saysYes(back, store, ben), 'not_found');
  });

  it('is not undone by whoever begins anew with a sign-in alone, and is over after thirty days', async () => {
    const ann = await TestPhone.ready(testApp);
    const store = randomUUID();
    await asks(await ann.another(), store);
    await signsOutEverywhere(ann);
    const thief = await ann.another();
    const entry = thief.entry({ identity: hashOfText(some()) });
    await thief.took(await thief.post('/chat-devices/reset', { entry }));
    expect(await asks(thief, store)).toEqual(CLOSED);
    expect(await waiting(thief)).toEqual([]);
    await refused(await saysYes(thief, store, thief), 'not_found');
    // Whoever it is for can read until when.
    const { asideAt } = (await rowOf(store)) ?? {};
    const until = new Date((asideAt?.getTime() ?? 0) + 30 * DAY).toISOString();
    expect(await asks(thief, store)).toEqual({ state: 'aside', until });
    testApp.deps.clock.advance(30 * DAY + 60_000);
    expect(await asks(thief, store)).toEqual({ state: 'over' });
  });

  it('reaches a browser that asks at the same moment', async () => {
    const ann = await TestPhone.signedIn(testApp);
    const store = randomUUID();
    let answer: ReturnType<TestPhone['post']> | undefined;
    await testApp.deps.db.transaction(async (tx) => {
      await endSessions(
        tx,
        { userId: ann.account },
        { isClosed: true, enqueue: enqueueOf(testApp.deps) },
      );
      answer = ann.post('/protected-stores/part', { store, version: null, isFirst: true });
      // It has read its session, and waits for it.
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect((await answer)?.status).toBe(401);
    expect(await rowOf(store)).toBeUndefined();
  });
});

describe('a browser that was closed from elsewhere', () => {
  /** Ann on her phone, which is signed in again, and a browser of hers that asks for its part in vain. */
  async function closed() {
    const ann = await TestPhone.ready(testApp);
    const store = randomUUID();
    await asks(await ann.another(), store);
    await signsOutEverywhere(ann);
    const [back, browser] = [await comesBack(ann), await ann.another()];
    const first = await asks(browser, store);
    return { back, browser, store, first, device: ann.device };
  }

  it('hears that another device can let it in, as long as one is signed in', async () => {
    const { back, browser, store, first } = await closed();
    expect(first).toEqual(MAY_ASK);
    // The phone itself is no other device.
    expect(await asks(back, store)).toEqual(CLOSED);
    // Its session has run out, and nobody has taken it away yet.
    const ended = testApp.deps.clock.now();
    const session = eq(sessions.id, await sessionOf(back));
    const [row] = await getTestDb().select().from(sessions).where(session);
    await getTestDb().update(sessions).set({ expiresAt: ended }).where(session);
    expect(await asks(browser, store)).toEqual(CLOSED);
    const expiresAt = row?.expiresAt ?? ended;
    await getTestDb().update(sessions).set({ expiresAt }).where(session);
    expect(await asks(browser, store)).toEqual(MAY_ASK);
    expect((await back.post('/auth/logout', {})).status).toBe(204);
    expect(await asks(browser, store)).toEqual(CLOSED);
  });

  it('is not sent to itself, where it stands on the list as a device', async () => {
    const { browser, store, device } = await closed();
    await getTestDb().update(chatStores).set({ deviceId: device }).where(eq(chatStores.id, store));
    expect(await asks(browser, store)).toEqual(CLOSED);
  });

  it('is logged out by a no, and stays closed for the days it had', async () => {
    const { back, browser, store } = await closed();
    const other = await back.another();
    await asks(other, store);
    const aside = await rowOf(store);
    testApp.deps.clock.advance(10 * DAY);
    expect((await saysNo(back, store, browser)).status).toBe(204);
    const gone = await browser.get('/me');
    expect(gone.status).toBe(401);
    // Only that one: the other one still waits, and the phone is where it was.
    expect((await questions(back)).map(({ session }) => session)).toEqual([await sessionOf(other)]);
    expect((await rowOf(store))?.asideAt).toEqual(aside?.asideAt);
    expect(await asks(await back.another(), store)).toEqual(MAY_ASK);
    testApp.deps.clock.advance(20 * DAY + 60_000);
    expect(await asks(other, store)).toEqual({ state: 'over' });
  });

  it('is logged out by nobody else, and no session is that does not wait', async () => {
    const { back, browser, store } = await closed();
    const thief = await back.another();
    await asks(thief, store);
    await refused(await saysNo(thief, store, browser), 'device_not_active');
    const ben = await TestPhone.ready(testApp);
    await refused(await saysNo(ben, store, browser), 'not_found');
    await refused(await saysNo(back, store, ben), 'not_found');
    await refused(await saysNo(back, store, await back.another()), 'not_found');
    await refused(await saysNo(back, randomUUID(), browser), 'not_found');
    // Nor its own, nor one that was let in.
    await asks(back, store);
    await refused(await saysNo(back, store, back), 'not_found');
    await back.took(await saysYes(back, store, browser));
    await refused(await saysNo(back, store, browser), 'not_found');
    for (const one of [back, browser, thief, ben]) {
      expect((await one.get('/me')).status).toBe(200);
    }
    // It names the session, and nothing else.
    await refused(await back.post(`/protected-stores/${store}/end`, {}), 'invalid_request');
  });

  it('gets a yes or a no where both come at once, and never both', async () => {
    const { back, browser, store } = await closed();
    const both = await Promise.all([saysYes(back, store, browser), saysNo(back, store, browser)]);
    expect(both.map(({ status }) => status).sort()).toEqual([204, 404]);
    const isIn = (await browser.get('/me')).status === 200;
    expect(isIn).toBe(both[0].status === 204);
  });
});

describe('a key of the server that was changed under its number', () => {
  const keyed = (...fills: number[]) =>
    createTestApp({
      env: {
        CHAT_STORE_KEYS: fills
          .map((fill, n) => `${String(n + 1)}:${Buffer.alloc(32, fill).toString('base64')}`)
          .join(),
      },
    });
  const partIn = (phone: TestPhone, store: string, version: number | null) =>
    phone.post('/protected-stores/part', { store, version, isFirst: version === null });
  const told = async () => (await queuedJobs(testApp.deps.db, 'ops.alert')).map(({ data }) => data);

  it('closes what hangs on that number, is told once, and stops nothing else', async () => {
    testApp = await keyed(1, 2);
    const ann = await TestPhone.ready(testApp);
    const [old, store] = [randomUUID(), randomUUID()];
    const first = await asks(ann, old, { version: 1 });
    const before = await asks(ann, store, { isFirst: true });
    expect(await told()).toEqual([]);

    testApp = await keyed(1, 9);
    const again = await ann.another(testApp);
    for (const version of [2, null]) {
      await refused(await partIn(again, store, version), 'protected_paused');
      await refused(await partIn(again, randomUUID(), version), 'protected_paused');
    }
    expect(await getTestDb().$count(chatStores)).toBe(2);
    expect(await told()).toEqual([{ kind: 'store_key_changed', values: { version: 2 } }]);
    const lines = captureLogs().lines.map(({ raw }) => raw);
    expect(lines.join()).not.toContain(Buffer.alloc(32, 9).toString('base64'));
    expect(await asks(again, old, { version: 1 })).toEqual(first);
    expect((await again.get('/me')).status).toBe(200);

    // The former key is back, and a new one has a number of its own.
    testApp = await keyed(1, 2, 9);
    const back = await ann.another(testApp);
    expect(await asks(back, store, { version: 2 })).toEqual(before);
    expect(await asks(back, randomUUID(), { isFirst: true })).toMatchObject({ version: 3 });
  });
});

describe('a key of the server that is gone', () => {
  const all = [1, 2].map((fill) => Buffer.alloc(32, fill).toString('base64'));
  const withKeys = (count: number) =>
    createTestApp({
      env:
        count === 0
          ? {}
          : {
              CHAT_STORE_KEYS: all
                .slice(0, count)
                .map((key, n) => `${String(n + 1)}:${key}`)
                .join(),
            },
    });
  const told = async () => (await queuedJobs(testApp.deps.db, 'ops.alert')).map(({ data }) => data);

  it.each([0, 1])('is told once when a browser needs it, with %i left', async (left) => {
    testApp = await withKeys(2);
    const ann = await TestPhone.ready(testApp);
    const store = randomUUID();
    const before = await asks(ann, store, { isFirst: true });

    testApp = await withKeys(left);
    const again = await ann.another(testApp);
    for (let n = 0; n < 2; n += 1) {
      const body = { store, version: 2, isFirst: false };
      await refused(await again.post('/protected-stores/part', body), 'protected_paused');
    }
    expect(await told()).toEqual([{ kind: 'store_key_changed', values: { version: 2 } }]);
    // No browser was ever sealed with this one.
    expect(await asks(again, randomUUID(), { version: 3 })).toEqual({ state: 'none' });
    expect(await told()).toHaveLength(1);

    testApp = await withKeys(2);
    expect(await asks(await ann.another(testApp), store, { version: 2 })).toEqual(before);
  });

  it('is told to a new browser too where none is left, and to nobody where there never was one', async () => {
    testApp = await withKeys(0);
    const ann = await TestPhone.ready(testApp);
    expect(await asks(ann, randomUUID(), { isFirst: true })).toEqual({ state: 'none' });
    expect(await told()).toEqual([]);
    testApp = await withKeys(2);
    await asks(await ann.another(testApp), randomUUID(), { isFirst: true });
    testApp = await withKeys(0);
    const body = { store: randomUUID(), version: null, isFirst: true };
    const again = await ann.another(testApp);
    await refused(await again.post('/protected-stores/part', body), 'protected_paused');
    expect(await told()).toEqual([{ kind: 'store_key_changed', values: { version: 2 } }]);
  });
});

describe('many new numbers', () => {
  it('are twenty a day, also when several sessions ask at once', async () => {
    const ann = await TestPhone.ready(testApp);
    const thieves = [await ann.another(), await ann.another(), await ann.another()];
    const given = await Promise.all(
      Array.from({ length: 30 }, (_, n) =>
        asks(thieves[n % thieves.length] ?? ann, randomUUID(), { isFirst: n % 2 === 0 }),
      ),
    );
    expect(given.filter(({ state }) => state === 'open')).toHaveLength(20);
    expect(given.filter(({ state }) => state === 'none')).toHaveLength(10);
    expect(await getTestDb().$count(chatStores)).toBe(20);
    testApp.deps.clock.advance(DAY + 1_000);
    expect(await asks(thieves[0] ?? ann, randomUUID())).toMatchObject({ state: 'open' });
  });

  it('wait for whoever signs out everywhere at the same moment, and do not hold it up', async () => {
    const ann = await TestPhone.signedIn(testApp);
    let answer: ReturnType<TestPhone['post']> | undefined;
    await testApp.deps.db.transaction(async (tx) => {
      // As the route of it does: first the account, and then its sessions.
      await tx.execute(sql`select 1 from users where id = ${ann.account}::uuid for no key update`);
      const body = { store: randomUUID(), version: null, isFirst: true };
      answer = ann.post('/protected-stores/part', body);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const jobs = { isClosed: true, enqueue: enqueueOf(testApp.deps) };
      expect(await endSessions(tx, { userId: ann.account }, jobs)).toHaveLength(1);
    });
    expect((await answer)?.status).toBe(401);
    expect(await getTestDb().$count(chatStores)).toBe(0);
  });
});

describe('more stores than one entry of the log takes', () => {
  const fill = (account: string, rows: number) =>
    getTestDb().execute(
      sql`insert into chat_stores (account_id, id)
          select ${account}::uuid, gen_random_uuid() from generate_series(1, ${rows}::int)`,
    );
  const entries = async () =>
    (await setAside()).map((data) => (data as unknown as { stores: string[] }).stores);

  it('hold up neither "Log out everywhere" nor the deletion of the account', async () => {
    const [ann, ben] = [await TestPhone.ready(testApp), await TestPhone.ready(testApp)];
    const thief = await ann.another();
    await fill(ann.account, 2_003);
    await signsOutEverywhere(ann);
    await refused(await thief.get('/me'), 'session_closed');
    const logged = await entries();
    expect(logged.map((stores) => stores.length).toSorted((a, b) => a - b)).toEqual([
      3, 1_000, 1_000,
    ]);
    expect(new Set(logged.flat()).size).toBe(2_003);
    const open = await getTestDb().$count(chatStores, sql`aside_at is null`);
    expect(open).toBe(0);

    await fill(ben.account, 1_001);
    await confirmAs(testApp.deps.db, ben.auth, 'account');
    const gone = await testApp.request.delete('/v1/me', { auth: ben.auth });
    expect(gone.status).toBeLessThan(300);
    expect(await getTestDb().$count(sessions)).toBe(0);
  });
});

describe('a browser that a yes let in', () => {
  /** The browser of `store` was set aside, and its next sign-in got the yes of the phone. */
  const letIn = async (ann: TestPhone, store: string): Promise<TestPhone> => {
    await asks(await ann.another(), store);
    await signsOutEverywhere(ann, randomUUID());
    const phone = await comesBack(ann);
    const browser = await ann.another();
    expect(await asks(browser, store)).toEqual(MAY_ASK);
    expect((await saysYes(phone, store, browser)).status).toBe(204);
    expect(await asks(browser, store)).toMatchObject({ state: 'open' });
    return browser;
  };

  it('opens again after its own person logged out there', async () => {
    const ann = await TestPhone.ready(testApp);
    const store = randomUUID();
    const browser = await letIn(ann, store);
    expect((await browser.post('/auth/logout', {})).status).toBe(204);
    expect(await rowOf(store)).toMatchObject({ asideAt: null, openedAt: null });
    expect(await asks(await ann.another(), store)).toMatchObject({ state: 'open' });
  });

  it('opens again after that person logged out everywhere from it, whatever store it named', async () => {
    const ann = await TestPhone.ready(testApp);
    const [store, other] = [randomUUID(), randomUUID()];
    const browser = await letIn(ann, store);
    await asks(await ann.another(), other);
    const before = (await setAside()).length;
    await signsOutEverywhere(browser);
    expect(await asks(await ann.another(), store)).toMatchObject({ state: 'open' });
    expect(await asks(await ann.another(), other)).toEqual(CLOSED);
    const logged = (await setAside()).slice(before);
    expect(JSON.stringify(logged)).not.toContain(store);
    expect(JSON.stringify(logged)).toContain(other);
  });

  it('stays that of the same person who signs in over that session, and of no other sign-in', async () => {
    const ann = await TestPhone.ready(testApp);
    const store = randomUUID();
    const next = await signsInOver(await letIn(ann, store), ann);
    expect(await asks(next, store)).toMatchObject({ state: 'open' });
    expect(await asks(await ann.another(), store)).toEqual({
      state: 'aside',
      until: null,
      canBeLetIn: true,
    });
  });

  it('is closed with the session that took the place of its own, before its page has asked again', async () => {
    const ann = await TestPhone.ready(testApp);
    const store = randomUUID();
    const browser = await ann.another();
    await asks(browser, store);
    const sessionId = await sessionOf(await signsInOver(browser, ann));
    await testApp.deps.db.transaction((tx) =>
      endSessions(tx, { sessionId }, { isClosed: true, enqueue: enqueueOf(testApp.deps) }),
    );
    expect(await asks(await ann.another(), store)).toEqual(MAY_ASK);
  });

  it('is open to the next sign-in of its person after somebody else signed in over that session', async () => {
    const [ann, ben] = [await TestPhone.ready(testApp), await TestPhone.ready(testApp)];
    const store = randomUUID();
    await signsInOver(await letIn(ann, store), ben);
    expect(await asks(await ann.another(), store)).toMatchObject({ state: 'open' });
  });

  it('stays open where its person signs in over that session and then logs out everywhere', async () => {
    const ann = await TestPhone.ready(testApp);
    const store = randomUUID();
    // Nobody names a store, and the page has not asked for its part since.
    await signsOutEverywhere(await signsInOver(await letIn(ann, store), ann));
    expect(await asks(await ann.another(), store)).toMatchObject({ state: 'open' });
  });

  it('stays closed after a logout of it from another device', async () => {
    const ann = await TestPhone.ready(testApp);
    const store = randomUUID();
    const browser = await letIn(ann, store);
    const sessionId = await sessionOf(browser);
    await testApp.deps.db.transaction((tx) =>
      endSessions(tx, { sessionId }, { isClosed: true, enqueue: enqueueOf(testApp.deps) }),
    );
    expect(await asks(await ann.another(), store)).toEqual(MAY_ASK);
  });
});

describe('"Log out everywhere" of a page that names no store', () => {
  it('keeps the one of the browser it is in, and sets the others aside', async () => {
    const ann = await TestPhone.signedIn(testApp);
    const [mine, other] = [randomUUID(), randomUUID()];
    await asks(await ann.another(), other);
    await asks(ann, mine);
    await signsOutEverywhere(ann);
    expect(await setAside()).toMatchObject([{ stores: [other] }]);
    expect(await asks(await ann.another(), mine)).toMatchObject({ state: 'open' });
    expect(await asks(await ann.another(), other)).toEqual(CLOSED);
  });

  it('keeps it too after a sign-in over its session, before the page has asked again', async () => {
    const ann = await TestPhone.signedIn(testApp);
    const store = randomUUID();
    await asks(ann, store);
    await signsOutEverywhere(await signsInOver(ann, ann));
    expect(await asks(await ann.another(), store)).toMatchObject({ state: 'open' });
  });

  it('ends nothing for a page that says nothing of its store, where there are several', async () => {
    const ann = await TestPhone.ready(testApp);
    const [mine, other] = [randomUUID(), randomUUID()];
    const before = await ann.another();
    await asks(before, mine);
    // The only one there is, is its own.
    expect((await before.post('/auth/logout-all', { keepThis: true }, OLD_PAGE)).status).toBe(204);
    expect(await setAside()).toEqual([]);
    expect((await before.post('/auth/logout', {})).status).toBe(204);
    // Right after the next sign-in there, before the page has asked for the part: nothing ties the store to it.
    const page = await ann.another();
    const tablet = await ann.another();
    await asks(tablet, other);
    for (const keepThis of [true, false]) {
      await refused(
        await page.post('/auth/logout-all', { keepThis }, OLD_PAGE),
        'upgrade_required',
      );
    }
    expect((await tablet.get('/me')).status).toBe(200);
    expect((await page.get('/me')).status).toBe(200);
    expect(await setAside()).toEqual([]);
    expect((await page.post('/auth/logout-all', { keepThis: true, store: mine })).status).toBe(204);
    expect(await setAside()).toMatchObject([{ stores: [other] }]);
  });

  it.each(['ios/1.4.0', 'android/1.4.0'])(
    'ends everything for an app on a phone that says nothing of a store: %s',
    async (client) => {
      const ann = await TestPhone.ready(testApp);
      for (const body of [{ keepThis: true }, {}]) {
        const [one, two] = [randomUUID(), randomUUID()];
        const [laptop, tablet] = [await ann.another(), await ann.another()];
        await asks(laptop, one);
        await asks(tablet, two);
        const before = (await setAside()).length;
        const phone = await ann.another();
        expect((await phone.post('/auth/logout-all', body, { client })).status).toBe(204);
        expect((await laptop.get('/me')).status).toBe(401);
        expect((await tablet.get('/me')).status).toBe(401);
        const jobs = (await setAside()).slice(before) as { stores?: string[] }[];
        expect(jobs.flatMap(({ stores }) => stores ?? []).sort()).toEqual([one, two].sort());
      }
    },
  );

  it('keeps the named one alone where it names one', async () => {
    const ann = await TestPhone.signedIn(testApp);
    const [mine, named] = [randomUUID(), randomUUID()];
    for (const store of [mine, named]) await asks(ann, store);
    await signsOutEverywhere(ann, named);
    expect(await setAside()).toMatchObject([{ stores: [mine] }]);
  });
});

describe('what a stranger used up', () => {
  it('is free again once its person logged out everywhere', async () => {
    const ann = await TestPhone.ready(testApp);
    const store = randomUUID();
    await asks(await ann.another(), store);
    await signsOutEverywhere(ann, randomUUID());
    const phone = await comesBack(ann);
    const thief = await ann.another();
    for (let n = 0; n < 20; n += 1) await asks(thief, randomUUID());
    expect(await asks(phone, randomUUID())).toEqual({ state: 'none' });
    for (let n = 0; n < 10; n += 1) await asks(await ann.another(), store);
    expect(await waiting(phone)).toHaveLength(10);

    await signsOutEverywhere(phone, randomUUID());
    const back = await comesBack(ann);
    expect(await questions(back)).toEqual([]);
    for (let n = 0; n < 20; n += 1) {
      expect(await asks(back, randomUUID())).toMatchObject({ state: 'open' });
    }
    const browser = await ann.another();
    expect(await asks(browser, store)).toEqual(MAY_ASK);
    expect(await waiting(back)).toEqual([store]);
  });
});

describe('the end of one session', () => {
  it('sets its browser aside where another device ended it', async () => {
    const ann = await TestPhone.ready(testApp);
    const tablet = await ann.another();
    const [mine, theirs] = [randomUUID(), randomUUID()];
    await asks(ann, mine);
    await asks(tablet, theirs);
    const sessionId = await sessionOf(tablet);
    await testApp.deps.db.transaction((tx) =>
      endSessions(tx, { sessionId }, { isClosed: true, enqueue: enqueueOf(testApp.deps) }),
    );
    expect(await setAside()).toMatchObject([{ stores: [theirs] }]);
    expect(await asks(await ann.another(), theirs)).toEqual(MAY_ASK);
    expect(await asks(ann, mine)).toMatchObject({ state: 'open' });
  });

  it('changes nothing where the browser itself signed out', async () => {
    const ann = await TestPhone.signedIn(testApp);
    const store = randomUUID();
    const part = await asks(ann, store);
    expect((await ann.post('/auth/logout', {})).status).toBe(204);
    expect(await setAside()).toEqual([]);
    expect(await asks(await ann.another(), store)).toEqual(part);
  });
});
