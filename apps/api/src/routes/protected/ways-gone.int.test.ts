import { createHash, randomUUID } from 'node:crypto';
import {
  chatCopyKeys,
  chatPasskeyKeys,
  chatStores,
  closedSessions,
  passkeys,
  sessions,
  users,
} from '@citizenrun/db';
import { fakeHash, fakeSealed, getTestDb } from '@citizenrun/db/testing';
import { sha256Hex, signNotMe } from '@citizenrun/shared/crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ProtectedStorePart } from '../../services/protected/wire.ts';
import { pressNotMe } from '../../services/auth/not-me.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { FakePasskey } from '../../testing/fakes/passkey.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import {
  expectStatus,
  removeAfterTouch,
  touchToAdd,
  touchToProve,
} from '../../testing/passkeys.ts';
import { openProtected } from '../../testing/protected-chats.ts';
import { TestPhone, hashOfText, some, wire } from '../../testing/protected-phone.ts';
import type { TestAuth } from '../../testing/request.ts';

// A way to sign in goes: the sealed copy of private chats no longer opens for that passkey, and the other
// devices are signed out. Their chats stay where they are and open after a sign-in (D-1264). Only a log-out
// of the other devices closes them, and the log of a restore knows all of it. Nothing here is replaced by a
// stand-in.

const MINUTE_MS = 60_000;
const CHAT_STORE_KEYS = `1:${Buffer.alloc(32, 1).toString('base64')}`;
let testApp: TestApp;

beforeEach(async () => {
  await openProtected(true);
  testApp = await createTestApp({ env: { CHAT_STORE_KEYS } });
});

type Job = { kind: string; tokenHash?: string; stores?: string[] };
const logOf = async (kind: string): Promise<Job[]> =>
  (await queuedJobs(testApp.deps.db, 'replay.log'))
    .map(({ data }) => data as Job)
    .filter((job) => job.kind === kind);

const asks = async (phone: TestPhone, store: string): Promise<ProtectedStorePart['state']> => {
  const body = { store, version: null, isFirst: true };
  const given = await phone.took<ProtectedStorePart>(
    await phone.post('/protected-stores/part', body),
  );
  return given.state;
};
const isAside = async (store: string): Promise<boolean> => {
  const [row] = await getTestDb().select().from(chatStores).where(eq(chatStores.id, store));
  return row?.asideAt instanceof Date;
};
const closedFor = async ({ token }: TestAuth) => {
  const [row] = await getTestDb()
    .select({ reason: closedSessions.reason })
    .from(closedSessions)
    .where(eq(closedSessions.tokenHash, sha256Hex(token)));
  return row;
};
/** What the log of a restore keeps of a session that ended with a way to sign in. */
const endedWithAWay = ({ token }: TestAuth) => ({
  ...{ kind: 'session_ended', isClosed: true, reason: 'way_in_removed' },
  tokenHash: sha256Hex(token),
});
/** The devices on the list of an account, with a session or without one. */
const listed = async (account: string): Promise<string[]> =>
  (
    await getTestDb().execute<{ id: string }>(
      sql`select id from chat_devices where account_id = ${account}::uuid and status = 'active' order by id`,
      'objects',
    )
  ).map(({ id }) => id);
/** Whether the key that is sealed to this one of the list still counts, by the copy and by the passkey. */
const keysOf = async (id: string) => {
  const db = getTestDb();
  const [ofCopy] = await db.select().from(chatCopyKeys).where(eq(chatCopyKeys.toId, id));
  const [ofPasskey] = await db.select().from(chatPasskeyKeys).where(eq(chatPasskeyKeys.keyId, id));
  return { copy: ofCopy?.goneAt ?? null, passkey: ofPasskey?.goneAt ?? null };
};

/** Somebody whose chats two passkeys open, in three browsers, of which one has signed out by itself. */
async function person() {
  const ann = await TestPhone.ready(testApp, { email: `${randomUUID()}@example.test` });
  const [tablet, left] = [await ann.another(), await ann.another()];
  const stores = { mine: randomUUID(), tablets: randomUUID(), lefts: randomUUID() };
  expect(await asks(ann, stores.mine)).toBe('open');
  expect(await asks(tablet, stores.tablets)).toBe('open');
  expect(await asks(left, stores.lefts)).toBe('open');
  expect((await left.post('/auth/logout', {})).status).toBe(204);
  let last = ann.firstEntry().entry;
  testApp.deps.clock.advance(MINUTE_MS);
  const [kept, lost] = [1, 2].map(() => new FakePasskey(testApp.deps.env.PUBLIC_URL));
  if (kept === undefined || lost === undefined) throw new Error('There are two passkeys.');
  const ids = { kept: randomUUID(), lost: randomUUID() };
  const copy = createHash('sha256').update(ann.account).digest('hex');
  const copyId = copy.replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/u, '$1-$2-4$3-8$4-$5');
  const sealedTo = (to: string) => {
    const keyHash = fakeHash(`${copyId} 1`);
    const key = { is: 'key', copy: copyId, version: 1, by: ann.device, keyHash, front: null };
    return { to, sealed: wire(fakeSealed({ ...key, to } as Parameters<typeof fakeSealed>[0])) };
  };
  for (const [number, passkey, id] of [
    [2, kept, ids.kept],
    [3, lost, ids.lost],
  ] as const) {
    await expectStatus(await touchToAdd(testApp, ann.auth, passkey), 204);
    const entry = ann.entry({
      ...{ number, previous: hashOfText(last), action: 'recovery_add' },
      ...{ device: id, deviceClass: 'recovery' },
    });
    const isNew = number === 2;
    await ann.took(
      await ann.post('/chat-devices/entries', {
        ...{ entry, expected: number - 1, device: null },
        copy: {
          ...{ version: 1, from: isNew ? 0 : 1 },
          keys: (isNew ? [ann.device, id] : [id]).map(sealedTo),
        },
        passkey: { credential: passkey.id, sealed: some() },
      }),
    );
    last = entry;
  }
  return { ann, kept, lost, ids, tablet, stores, last };
}

describe('a passkey that is taken off the account', () => {
  it('opens no new chats and signs the other browsers out, whose chats open after a sign-in', async () => {
    const { ann, kept, lost, ids, tablet, stores } = await person();
    const before = await listed(ann.account);
    expect(before).toContain(ann.device);
    const { response, auth } = await removeAfterTouch(testApp, ann.auth, kept, lost.id);
    await expectStatus(response, 204);

    const now = testApp.deps.clock.now();
    expect(await keysOf(ids.lost)).toEqual({ copy: now, passkey: now });
    expect(await keysOf(ids.kept)).toEqual({ copy: null, passkey: null });

    expect(await closedFor(tablet.auth)).toEqual({ reason: 'way_in_removed' });
    expect(await closedFor(auth)).toBeUndefined();
    const left = await getTestDb().select().from(sessions).where(eq(sessions.userId, ann.account));
    expect(left.map(({ tokenHash }) => tokenHash)).toEqual([sha256Hex(auth.token)]);
    for (const store of Object.values(stores)) {
      expect(await isAside(store)).toBe(false);
      expect(await asks(await ann.another(), store)).toBe('open');
    }

    expect(await logOf('session_ended')).toContainEqual(endedWithAWay(tablet.auth));
    expect(await logOf('stores_aside')).toEqual([]);
    expect(await listed(ann.account)).toEqual(before);
  });

  it('by "This wasn’t me" does so for every browser, and takes no device off the list', async () => {
    const { ann, ids, lost, tablet, stores } = await person();
    const { keyRing, clock, db } = testApp.deps;
    const [own] = await db.select().from(users).where(eq(users.id, ann.account));
    const link = { userId: ann.account, way: lost.id, address: own?.email ?? '' };
    const now = clock.now();
    const before = await listed(ann.account);
    const token = signNotMe(keyRing, { ...link, addedAt: now }, now);
    expect(await pressNotMe(testApp.deps, { token, now })).toMatchObject({ state: 'done' });

    for (const id of Object.values(ids)) {
      expect(await keysOf(id)).toEqual({ copy: now, passkey: now });
    }
    for (const { auth } of [ann, tablet]) {
      expect(await closedFor(auth)).toEqual({ reason: 'way_in_removed' });
      expect(await logOf('session_ended')).toContainEqual(endedWithAWay(auth));
    }
    for (const store of Object.values(stores)) expect(await isAside(store)).toBe(false);
    expect(await logOf('stores_aside')).toEqual([]);
    expect(await listed(ann.account)).toEqual(before);
  });
});

describe('a stranger who added a way and began private chats anew', () => {
  const DAY_MS = 86_400_000;
  const YEAR_AGO = 365;

  /** Somebody in two browsers, and a stranger who came in by a passkey of their own and began anew. */
  async function intruded() {
    const { clock, env, keyRing, db } = testApp.deps;
    const email = `${randomUUID()}@example.test`;
    const ann = await TestPhone.ready(testApp, { email });
    const old = new Date(clock.now().getTime() - YEAR_AGO * DAY_MS).toISOString();
    await db.execute(
      sql`update auth_identities set created_at = ${old}::timestamptz where user_id = ${ann.account}::uuid`,
    );
    const stores = { mine: randomUUID(), closed: randomUUID(), strangers: randomUUID() };
    const other = await ann.another();
    expect(await asks(ann, stores.mine)).toBe('open');
    expect(await asks(other, stores.closed)).toBe('open');
    // Closed by its person, before anything happened.
    await expectStatus(
      await ann.post('/auth/logout-all', { keepThis: true, store: stores.mine }),
      204,
    );
    // A store is closed by the time of the database, so the clock of the test stays where it is.
    await db.execute(sql`update chat_stores set known_at = ${old}::timestamptz`);
    const added = new FakePasskey(env.PUBLIC_URL);
    const addedAt = clock.now();
    await expectStatus(await touchToAdd(testApp, (await ann.another()).auth, added), 204);
    const stranger = await ann.another();
    const entry = stranger.entry({ identity: hashOfText(some()) });
    await stranger.took(await stranger.post('/chat-devices/reset', { entry }));
    expect(await asks(stranger, stores.strangers)).toBe('open');
    const press = async () => {
      const now = clock.now();
      const link = { userId: ann.account, way: added.id, address: email, addedAt };
      return pressNotMe(testApp.deps, { token: signNotMe(keyRing, link, now), now });
    };
    return { ann, stranger, stores, press };
  }
  const causeOf = async (store: string) => {
    const [row] = await getTestDb().select().from(chatStores).where(eq(chatStores.id, store));
    return row?.asideAt == null ? 'open' : (row.asideCause ?? 'person');
  };

  it('closes the browsers of before, which are not told to give up their chats', async () => {
    const { ann, stores } = await intruded();
    expect(await causeOf(stores.mine)).toBe('fresh_start');
    expect(await causeOf(stores.closed)).toBe('person');
    expect(await asks(await ann.another(), stores.mine)).toBe('aside');
    expect(await closedFor(ann.auth)).toBeUndefined();
    expect(await logOf('stores_aside')).toMatchObject([
      { stores: [stores.closed] },
      { stores: [stores.mine], cause: 'fresh_start' },
    ]);
  });

  it('is undone by "This wasn’t me": they open again, and the browser of the stranger does not', async () => {
    const { ann, stores, press } = await intruded();
    expect(await press()).toMatchObject({ state: 'done' });
    expect(await causeOf(stores.mine)).toBe('open');
    expect(await causeOf(stores.strangers)).toBe('person');
    expect(await asks(await ann.another(), stores.mine)).toBe('open');
    expect(await asks(await ann.another(), stores.strangers)).toBe('aside');
    // What its person had closed stays closed.
    expect(await asks(await ann.another(), stores.closed)).toBe('aside');
    expect(await logOf('stores_back')).toMatchObject([{ stores: [stores.mine] }]);
    expect((await logOf('stores_aside')).at(-1)).toMatchObject({ stores: [stores.strangers] });
  });

  it('gives nothing back that its person has closed since', async () => {
    const { ann, stores, press } = await intruded();
    const own = await ann.another();
    await expectStatus(await own.post('/auth/logout-all', { keepThis: true, store: null }), 204);
    expect(await causeOf(stores.mine)).toBe('person');
    expect(await press()).toMatchObject({ state: 'done' });
    expect(await causeOf(stores.mine)).toBe('person');
    expect(await logOf('stores_back')).toEqual([]);
  });
});

describe('a log-out of every other device', () => {
  const others = async (phone: TestPhone, body: object) =>
    expectStatus(await phone.post('/auth/logout-all', { keepThis: true, ...body }), 204);

  it('closes every browser but the one that asks and names its own', async () => {
    const { ann, tablet, stores } = await person();
    await others(ann, { store: stores.mine });
    expect(await closedFor(tablet.auth)).toEqual({ reason: null });
    expect(await asks(ann, stores.mine)).toBe('open');
    expect(await isAside(stores.tablets)).toBe(true);
    expect(await isAside(stores.lefts)).toBe(true);
    const logged = (await logOf('stores_aside')).flatMap((job) => job.stores ?? []);
    expect(logged.toSorted()).toEqual([stores.tablets, stores.lefts].toSorted());
  });

  it('closes them for a page that has none too, and never that of its own session', async () => {
    const { ann, stores } = await person();
    await others(ann, { store: null });
    expect(await asks(ann, stores.mine)).toBe('open');
    expect(await isAside(stores.tablets)).toBe(true);
    expect(await isAside(stores.lefts)).toBe(true);
  });

  const HOUR_MS = 60 * MINUTE_MS;

  /** The same person, and a phone that came back with the passkey, with a browser of its own. */
  async function cameBack() {
    const all = await person();
    const { ann, ids } = all;
    const phone = await ann.another();
    const store = randomUUID();
    expect(await asks(phone, store)).toBe('open');
    const entry = ann.entry({
      ...{ number: 4, previous: hashOfText(all.last), action: 'add' },
      ...{ device: phone.device, by: ids.kept },
    });
    const body = { entry, expected: 3, device: null };
    await phone.took(await phone.post('/chat-devices/entries', body));
    const until = new Date(testApp.deps.clock.now().getTime() + HOUR_MS).toISOString();
    return { ...all, phone, store, until };
  }
  const press = (by: TestPhone) => by.post('/auth/logout-all', { keepThis: true, store: null });

  it('leaves the place that came back less than an hour ago, and says until when', async () => {
    const { ann, tablet, phone, store, stores, until } = await cameBack();
    testApp.deps.clock.advance(HOUR_MS - 1);
    const answer = await press(ann);
    await expectStatus(answer, 200);
    expect(await answer.json()).toEqual({ keptUntil: until });
    expect(await closedFor(phone.auth)).toBeUndefined();
    expect(await closedFor(tablet.auth)).toEqual({ reason: null });
    expect(await asks(phone, store)).toBe('open');
    expect(await asks(ann, stores.mine)).toBe('open');
    for (const gone of [stores.tablets, stores.lefts]) expect(await isAside(gone)).toBe(true);
    const logged = (await logOf('stores_aside')).flatMap((job) => job.stores ?? []);
    expect(logged).not.toContain(store);

    // The hour is over.
    testApp.deps.clock.advance(1);
    await expectStatus(await press(ann), 204);
    expect(await closedFor(phone.auth)).toEqual({ reason: null });
    expect(await isAside(store)).toBe(true);
  });

  it('takes that one too where a passkey of the account was just touched, and no other', async () => {
    const { ann, kept, lost, phone, store } = await cameBack();
    await expectStatus(await touchToProve(testApp, ann.auth, lost), 204);
    const isOff = { removedAt: testApp.deps.clock.now() };
    await getTestDb().update(passkeys).set(isOff).where(eq(passkeys.credentialId, lost.id));
    await expectStatus(await press(ann), 200);
    await expectStatus(await touchToProve(testApp, ann.auth, kept), 204);
    testApp.deps.clock.advance(MINUTE_MS);
    await expectStatus(await press(ann), 200);
    expect(await closedFor(phone.auth)).toBeUndefined();

    await expectStatus(await touchToProve(testApp, ann.auth, kept), 204);
    await expectStatus(await press(ann), 204);
    expect(await closedFor(phone.auth)).toEqual({ reason: null });
    expect(await isAside(store)).toBe(true);
  });

  it('takes every other one where the place that came back asks, or "everywhere" is meant', async () => {
    const first = await cameBack();
    await expectStatus(await press(first.phone), 204);
    expect(await closedFor(first.ann.auth)).toEqual({ reason: null });
    expect(await closedFor(first.phone.auth)).toBeUndefined();
    const second = await cameBack();
    await expectStatus(await second.ann.post('/auth/logout-all', { store: null }), 204);
    expect(await closedFor(second.phone.auth)).toEqual({ reason: null });
  });

  it('has nobody to leave where that place has logged out itself', async () => {
    const { ann, phone } = await cameBack();
    await expectStatus(await phone.post('/auth/logout', {}), 204);
    await expectStatus(await press(ann), 204);
  });
});

describe('a browser whose device is taken off the list', () => {
  const HOUR_MS = 60 * MINUTE_MS;
  /** Somebody, and two more browsers that came onto the list an hour and more ago, each with its chats. */
  async function listedBrowsers() {
    const { ann, ids, last: before } = await person();
    let [number, last] = [3, before];
    const signs = async (by: TestPhone, change: Parameters<TestPhone['entry']>[0]) => {
      const entry = ann.entry({ number: number + 1, previous: hashOfText(last), ...change });
      const body = { entry, expected: number, device: null };
      await by.took(await by.post('/chat-devices/entries', body));
      [number, last] = [number + 1, entry];
    };
    const comes = async () => {
      const phone = await ann.another();
      const store = randomUUID();
      await signs(phone, { action: 'add', device: phone.device, by: ids.kept });
      expect(await asks(phone, store)).toBe('open');
      testApp.deps.clock.advance(HOUR_MS);
      return { phone, store };
    };
    const [laptop, other] = [await comes(), await comes()];
    const takesOff = (device: string) => signs(ann, { action: 'remove', device });
    return { ann, laptop, other, signs, takesOff };
  }
  const deviceOf = async (store: string) => {
    const [row] = await getTestDb().select().from(chatStores).where(eq(chatStores.id, store));
    return row?.deviceId;
  };

  it('is closed where its person had logged out there before', async () => {
    const { ann, laptop, other, takesOff } = await listedBrowsers();
    await expectStatus(await laptop.phone.post('/auth/logout', {}), 204);
    expect(await asks(await ann.another(), laptop.store)).toBe('open');
    await takesOff(laptop.phone.device);
    // Whoever has it and can sign in gets no part of the key.
    expect(await asks(await ann.another(), laptop.store)).toBe('aside');
    // For a restore too, and with no cause: its person did it, so nothing gives it back by itself.
    const logged = await logOf('stores_aside');
    expect(logged).toMatchObject([{ stores: [laptop.store] }]);
    expect(logged[0]).not.toHaveProperty('cause');
    expect(await isAside(other.store)).toBe(false);
  });

  it('is closed where somebody has signed in there again and is no device yet', async () => {
    const { ann, laptop, takesOff } = await listedBrowsers();
    const later = await ann.another();
    expect(await asks(later, laptop.store)).toBe('open');
    expect(await deviceOf(laptop.store)).toBe(laptop.phone.device);
    await takesOff(laptop.phone.device);
    expect(await asks(later, laptop.store)).toBe('aside');
  });

  it('is known by its new keys too', async () => {
    const { laptop, signs, takesOff } = await listedBrowsers();
    const renewed = randomUUID();
    const { device } = laptop.phone;
    await signs(laptop.phone, { action: 'replace', device: renewed, by: device });
    expect(await isAside(laptop.store)).toBe(false);
    expect(await deviceOf(laptop.store)).toBe(renewed);
    await expectStatus(await laptop.phone.post('/auth/logout', {}), 204);
    await takesOff(renewed);
    expect(await isAside(laptop.store)).toBe(true);
  });

  it('is closed by a fresh start as well, with that cause, and the one that starts stays', async () => {
    const { ann, laptop } = await listedBrowsers();
    await expectStatus(await laptop.phone.post('/auth/logout', {}), 204);
    const starts = await ann.another();
    const own = randomUUID();
    expect(await asks(starts, own)).toBe('open');
    await getTestDb()
      .update(sessions)
      .set({ authenticatedAt: testApp.deps.clock.now() })
      .where(eq(sessions.tokenHash, sha256Hex(starts.auth.token)));
    const entry = starts.entry({ identity: hashOfText(some()) });
    await starts.took(await starts.post('/chat-devices/reset', { entry }));
    const row = async (store: string) =>
      (await getTestDb().select().from(chatStores).where(eq(chatStores.id, store)))[0];
    expect(await row(laptop.store)).toMatchObject({ asideCause: 'fresh_start' });
    expect(await row(own)).toMatchObject({ asideAt: null, deviceId: starts.device });
  });
});
