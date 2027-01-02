import {
  adminActions,
  chatCopies,
  chatDeviceLists,
  chatDevices,
  chatEnvelopes,
  chatIdentities,
  chatKeyPackages,
  chatQueues,
  chatStores,
  closedSessions,
  createEnqueue,
  holdLiveSession,
  sessions,
  users,
} from '@citizenrun/db';
import {
  captureLogs,
  createTestBoss,
  fakeBytes,
  fakeHash,
  fakeSignatureChecks,
  getTestBucket,
  getTestDb,
  insertChatCopy,
  insertChatDevice,
  insertChatQueue,
  insertConversation,
  insertSessionRow,
  insertUser,
  resetStorage,
} from '@citizenrun/db/testing';
import type { FakeEntry } from '@citizenrun/db/testing';
import { deviceLists, givePart } from '@citizenrun/messaging/server/protected';
import { createLogger, newId } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { keyedHash, loadKeyRing } from '@citizenrun/shared/crypto';
import { FakeClock } from '@citizenrun/shared/testing';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { replayLogJob } from '../jobs/ops/replay-log.ts';
import { writeReplayEntry } from '../lib/replay.ts';
import { runJob } from '../testing/job.ts';
import { runReconcile } from './reconcile-run.ts';
import type { ReconcileReport } from './reconcile-run.ts';
import { createReconcileObjects, createReconcileStore } from './reconcile-store.ts';

// What a restore does for the protected chats, with the real store and the entries that the real job
// writes: the lists of devices are put back, what may be used once is emptied, every
// chat is marked, and the sealed copies are set aside.

const RING = loadKeyRing('0'.repeat(64), null);
const MINUTE_MS = 60_000;
const ago = (minutes: number): Date => new Date(Date.now() - minutes * MINUTE_MS);
const seconds = (date: Date): number => Math.floor(date.getTime() / 1000);

let since: Date;
let boss: PgBoss | undefined;
/** The browsers set aside at the moment in which private chats may open again; null before it. */
let asideAsChatsOpened: string[] | null;

beforeEach(async () => {
  await resetStorage();
  since = ago(30);
  asideAsChatsOpened = null;
});

const lists = deviceLists({
  checks: fakeSignatureChecks,
  isOpen: () => sql`true`,
  emit: () => Promise.resolve(),
  endSessions: () => Promise.resolve(),
});

async function reconcile(apply = true): Promise<ReconcileReport> {
  boss ??= await createTestBoss();
  const testBoss = boss;
  return runReconcile(
    {
      store: createReconcileStore({
        db: getTestDb(),
        boss: testBoss,
        enqueue: createEnqueue(testBoss),
        checks: fakeSignatureChecks,
      }),
      objects: createReconcileObjects({
        backups: await getTestBucket('backups'),
        media: await getTestBucket('media'),
      }),
      keys: RING,
      compareNames: () => Promise.resolve(null),
      acceptDatabase: async () => {
        const stores = await getTestDb().select().from(chatStores);
        asideAsChatsOpened = stores.flatMap(({ id, asideAt }) => (asideAt === null ? [] : [id]));
      },
      lastCounted: () => Promise.resolve(null),
      log: createLogger({ service: 'worker', level: 'debug', sink: captureLogs().sink }),
      now: () => new Date(),
    },
    { since, target: 'live', apply },
  );
}

type Session = { id: string; tokenHash: string };

/** A person with their phone on their list, and what they do with the list afterwards. */
async function person() {
  const db = getTestDb();
  const { id: account } = await insertUser(db);
  const phone = { id: randomUUID(), session: await insertSessionRow(db, { userId: account }) };
  let previous: string | null = null;
  let number = 0;
  let identity = fakeHash(`identity ${account}`);
  const made: { entry: Buffer; number: number; at: Date; comer: Session | null }[] = [];

  const store = async (one: (typeof made)[number]): Promise<void> => {
    const { entry, comer, at } = one;
    const said = JSON.parse(entry.toString()) as FakeEntry;
    const answer = await db.transaction((tx) =>
      lists.addEntry(tx, {
        accountId: account,
        sessionId: phone.session.id,
        entry,
        expected: one.number - 1,
        ...(comer !== null && { letIn: { request: said.request ?? '', sessionId: comer.id } }),
        now: at,
      }),
    );
    expect(answer).toEqual({ ok: true, number: one.number });
  };
  /** Signs one more entry, stores it and writes it to the log beside the backups. */
  const sign = async (
    change: Pick<FakeEntry, 'action' | 'device'>,
    at: Date,
    { isLogged = true }: { isLogged?: boolean } = {},
  ): Promise<void> => {
    number += 1;
    // Whoever comes is let in by one that is there, in a session of its own.
    const comer = change.action === 'add' ? await insertSessionRow(db, { userId: account }) : null;
    const entry = fakeBytes({
      account,
      identity,
      number,
      previous,
      deviceClass: 'ios',
      by: phone.id,
      time: seconds(at),
      request: comer === null ? null : randomUUID(),
      ...change,
    } satisfies FakeEntry);
    previous = fakeSignatureChecks.hashOf(entry);
    const one = { entry, number, at, comer };
    made.push(one);
    await store(one);
    if (isLogged) {
      await log(account, identity, number);
    }
  };
  await sign({ action: 'first', device: phone.id }, ago(60));
  return {
    account,
    phone,
    identity: () => identity,
    sign,
    /** The lists as a backup of `since` has them. */
    async setBack(): Promise<void> {
      await db.delete(chatDevices).where(eq(chatDevices.accountId, account));
      await db.delete(chatDeviceLists).where(eq(chatDeviceLists.accountId, account));
      await db.delete(chatIdentities).where(eq(chatIdentities.accountId, account));
      for (const one of made.filter(({ at }) => at < since)) {
        await store(one);
      }
    },
    /** Everything given up, and begun again on the phone. */
    async reset(at: Date): Promise<string> {
      const device = randomUUID();
      identity = fakeHash(`identity ${device}`);
      number = 1;
      const entry = fakeBytes({
        account,
        identity,
        number,
        previous: null,
        action: 'first',
        device,
        deviceClass: 'ios',
        by: device,
        time: seconds(at),
        request: null,
      } satisfies FakeEntry);
      previous = fakeSignatureChecks.hashOf(entry);
      const sessionId = phone.session.id;
      const given = { accountId: account, sessionId, entry, signedInAt: at, now: at };
      const answer = await db.transaction((tx) => lists.resetIdentity(tx, given));
      expect(answer).toEqual({ ok: true });
      await log(account, identity, number);
      return device;
    },
  };
}

async function log(accountId: string, identity: string, number: number): Promise<void> {
  const { outcome } = await runJob(
    replayLogJob,
    { kind: 'device_list', accountId, identity, number },
    { clock: new FakeClock(new Date()), keys: RING },
  );
  expect(outcome).toBe('completed');
}

const devicesOf = async (account: string) => {
  const rows = await getTestDb()
    .select()
    .from(chatDevices)
    .where(and(eq(chatDevices.accountId, account), eq(chatDevices.status, 'active')));
  return rows.map(({ id, sessionId }) => ({ id, sessionId }));
};

/** All that a run may change here. */
async function snapshot(): Promise<unknown> {
  const db = getTestDb();
  return {
    identities: await db.select().from(chatIdentities).orderBy(asc(chatIdentities.accountId)),
    lists: await db.select().from(chatDeviceLists).orderBy(asc(chatDeviceLists.hash)),
    devices: await db.select().from(chatDevices).orderBy(asc(chatDevices.id)),
    packages: await db.select().from(chatKeyPackages).orderBy(asc(chatKeyPackages.id)),
    queues: await db.select().from(chatQueues).orderBy(asc(chatQueues.id)),
    envelopes: await db.select().from(chatEnvelopes).orderBy(asc(chatEnvelopes.messageId)),
    sessions: await db.select().from(sessions).orderBy(asc(sessions.id)),
    closed: await db.select().from(closedSessions).orderBy(asc(closedSessions.tokenHash)),
    audit: await db.select().from(adminActions).orderBy(asc(adminActions.id)),
  };
}

describe('the lists of devices after a restore', () => {
  it('keep a device off that was taken off since, and sign nobody out', async () => {
    const ann = await person();
    const [tablet, laptop] = [randomUUID(), randomUUID()];
    await ann.sign({ action: 'add', device: tablet }, ago(50));
    await ann.sign({ action: 'remove', device: tablet }, ago(20));
    await ann.sign({ action: 'add', device: laptop }, ago(10));
    await ann.setBack();
    expect((await devicesOf(ann.account)).map(({ id }) => id)).toContain(tablet);
    const before = await snapshot();

    const dry = await reconcile(false);
    expect(await snapshot()).toEqual(before);
    const wet = await reconcile();

    const none = { gap: 0, refused: 0, account_missing: 0 };
    expect(wet.deviceLists).toEqual({ entries: 2, applied: 2, unchanged: 0, ...none });
    expect(dry.deviceLists).toEqual(wet.deviceLists);
    const devices = await devicesOf(ann.account);
    expect(devices).toHaveLength(2);
    expect(devices).toContainEqual({ id: ann.phone.id, sessionId: ann.phone.session.id });
    // The new one shows which session is its own when it signs in the next time.
    expect(devices).toContainEqual({ id: laptop, sessionId: null });
    expect(await getTestDb().$count(sessions, eq(sessions.userId, ann.account))).toBe(3);
    expect(await getTestDb().$count(closedSessions)).toBe(0);

    const after = await snapshot();
    const again = await reconcile();
    expect(again.deviceLists).toEqual({ entries: 2, applied: 0, unchanged: 2, ...none });
    expect(again.chats).toBeNull();
    expect(await snapshot()).toEqual(after);
  });

  it('begin anew where the person had begun anew', async () => {
    const ann = await person();
    const former = ann.identity();
    await ann.sign({ action: 'add', device: randomUUID() }, ago(20));
    const device = await ann.reset(ago(10));
    await ann.setBack();

    const report = await reconcile();

    expect(report.deviceLists).toMatchObject({ entries: 2, applied: 2 });
    expect((await devicesOf(ann.account)).map(({ id }) => id)).toEqual([device]);
    const identities = await getTestDb()
      .select()
      .from(chatIdentities)
      .where(eq(chatIdentities.accountId, ann.account));
    const stateOf = (hex: string) =>
      identities.find((one) => Buffer.from(one.identity).toString('hex') === hex)?.state;
    expect(stateOf(ann.identity())).toBe('current');
    expect(stateOf(former)).toBe('replaced');
  });

  it('take nothing after an entry that is missing, and say so', async () => {
    const [ann, ben] = [await person(), await person()];
    await ann.sign({ action: 'add', device: randomUUID() }, ago(20), { isLogged: false });
    await ann.sign({ action: 'add', device: randomUUID() }, ago(10));
    const there = randomUUID();
    await ben.sign({ action: 'add', device: there }, ago(10));
    await ann.setBack();
    await ben.setBack();

    const report = await reconcile();

    expect(report.deviceLists).toMatchObject({ entries: 2, applied: 1, gap: 1 });
    expect((await devicesOf(ann.account)).map(({ id }) => id)).toEqual([ann.phone.id]);
    expect((await devicesOf(ben.account)).map(({ id }) => id)).toContain(there);
  });

  it('take no entry that does not follow from the one before, whoever sealed it', async () => {
    const [ann, ben] = [await person(), await person()];
    await ann.sign({ action: 'add', device: randomUUID() }, ago(10));
    await ann.setBack();
    const db = getTestDb();
    const [row] = await db
      .select()
      .from(chatDeviceLists)
      .where(eq(chatDeviceLists.accountId, ben.account));
    const wrong = fakeBytes({ ...JSON.parse(Buffer.from(row?.entry ?? []).toString()), number: 2 });
    await db.insert(chatDeviceLists).values({
      accountId: ben.account,
      identity: Buffer.from(ben.identity(), 'hex'),
      number: 2,
      hash: Buffer.from(fakeSignatureChecks.hashOf(wrong), 'hex'),
      entry: wrong,
      createdAt: ago(5),
    });
    await log(ben.account, ben.identity(), 2);
    await ben.setBack();

    const report = await reconcile();

    expect(report.deviceLists).toMatchObject({ entries: 2, applied: 1, refused: 1 });
    expect((await devicesOf(ben.account)).map(({ id }) => id)).toEqual([ben.phone.id]);
  });
});

describe('the chats after a restore', () => {
  async function chat() {
    const db = getTestDb();
    const [ann, ben] = [await insertUser(db), await insertUser(db)];
    const now = ago(60);
    const [phone, other] = [
      await insertChatDevice(db, { userId: ann.id, now }),
      await insertChatDevice(db, { userId: ben.id, now }),
    ];
    const talk = await insertConversation(db, { users: [ann.id, ben.id] });
    const devices = [
      { id: phone, fetched: 4 },
      { id: other, fetched: 2 },
    ];
    return insertChatQueue(db, { of: { conversationId: talk.id }, devices, texts: 3, now });
  }
  const placesOf = async (queueId: string) => {
    const rows = await getTestDb()
      .select()
      .from(chatEnvelopes)
      .where(eq(chatEnvelopes.queueId, queueId))
      .orderBy(asc(chatEnvelopes.place));
    return rows.map(({ place, bytes }) => ({ place, isEmpty: bytes === null }));
  };

  it('have one mark ahead of everything, hold what waited, and give out no package twice', async () => {
    const db = getTestDb();
    const [one, two] = [await chat(), await chat()];
    const packages = await db.$count(chatKeyPackages);
    const waiting = await placesOf(one.id);
    const started = Math.floor(Date.now() / 100);

    const dry = await reconcile(false);
    expect(await placesOf(one.id)).toEqual(waiting);
    const wet = await reconcile();

    expect(wet.chats).toEqual({ packages, pairings: 0, proofs: 0, marked: 2, copies: 0 });
    expect(dry.chats).toEqual(wet.chats);
    expect(await db.$count(chatKeyPackages)).toBe(0);
    for (const { id } of [one, two]) {
      const places = await placesOf(id);
      expect(places.slice(0, -1)).toEqual(waiting);
      const mark = places.at(-1);
      expect(mark?.isEmpty).toBe(true);
      expect(mark?.place).toBeGreaterThanOrEqual(started);
      const [queue] = await db.select().from(chatQueues).where(eq(chatQueues.id, id));
      expect(queue?.headPlace).toBe(mark?.place);
      // The next period gets a number that no device can have taken before the restore.
      expect(queue?.nextPeriod).toBeGreaterThan((queue?.period ?? 0) + 1_000);
    }

    const written = await db.select({ target: adminActions.target }).from(adminActions);
    expect(written).toEqual([{ target: { type: 'chats', id: since.toISOString() } }]);
    const after = await snapshot();
    expect((await reconcile()).chats).toBeNull();
    expect(await snapshot()).toEqual(after);
  });

  it('have their sealed copy set aside once, so that the devices write another one', async () => {
    const db = getTestDb();
    const ann = await insertUser(db);
    await insertChatCopy(db, { userId: ann.id, objectKey: 'copies/one', now: ago(60) });
    const states = async () =>
      (await db.select().from(chatCopies)).map(({ state, asideAt }) => [state, asideAt !== null]);

    expect((await reconcile(false)).chats?.copies).toBe(1);
    expect(await states()).toEqual([['current', false]]);
    expect((await reconcile()).chats?.copies).toBe(1);
    expect(await states()).toEqual([['aside', true]]);
    expect((await reconcile()).chats).toBeNull();
  });

  it('are marked again after the next restore, further on than the first time', async () => {
    const db = getTestDb();
    const { id } = await chat();
    const before = await headOf(id);
    await reconcile();
    const first = (await placesOf(id)).at(-1)?.place ?? 0;
    // The database is put back a second time: of the first repair nothing is there.
    await db.delete(chatEnvelopes).where(eq(chatEnvelopes.place, first));
    await db.update(chatQueues).set({ headPlace: before }).where(eq(chatQueues.id, id));
    await db.delete(adminActions);
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect((await reconcile()).chats?.marked).toBe(1);
    expect((await placesOf(id)).at(-1)?.place).toBeGreaterThan(first);
  });

  it('are marked by a restore to a backup that holds the repair of an earlier one', async () => {
    const { id } = await chat();
    await reconcile();
    // Ten minutes before that backup, so from before the repair.
    since = ago(9);
    expect((await reconcile()).chats?.marked).toBe(1);
    expect((await placesOf(id)).filter(({ place }) => place > 4)).toHaveLength(2);
  });
});

describe('the browsers that were set aside', () => {
  it('stay aside after a restore, and nothing else is touched', async () => {
    const db = getTestDb();
    const ann = await person();
    const { id: gone } = await insertUser(db);
    const [here, there, lost] = [randomUUID(), randomUUID(), randomUUID()];
    const storesOf = async () =>
      new Map(
        (await db.select().from(chatStores)).map(({ id, asideAt, asideIdentity }) => [
          id,
          asideAt === null ? null : Buffer.from(asideIdentity ?? []).toString('hex'),
        ]),
      );
    // The backup knows one of the two that were set aside since, and one that was not.
    const known = [here, there].map((id) => ({ accountId: ann.account, id }));
    await db.insert(chatStores).values(known);
    for (const accountId of [ann.account, gone]) {
      const { outcome } = await runJob(
        replayLogJob,
        { kind: 'stores_aside', accountId, stores: [there, lost], identity: ann.identity() },
        { clock: new FakeClock(new Date()), keys: RING },
      );
      expect(outcome).toBe('completed');
    }
    await db.delete(users).where(eq(users.id, gone));

    expect((await reconcile(false)).stores).toEqual({ entries: 2, renewed: 0, aside: 2, back: 0 });
    expect(await storesOf()).toEqual(new Map([here, there].map((id) => [id, null])));
    expect(asideAsChatsOpened).toBeNull();
    expect((await reconcile()).stores).toEqual({ entries: 2, renewed: 0, aside: 2, back: 0 });
    // The server gives nobody a part before this.
    expect(asideAsChatsOpened?.sort()).toEqual([there, lost].sort());
    const after = new Map([
      [here, null],
      [there, ann.identity()],
      [lost, ann.identity()],
    ]);
    expect(await storesOf()).toEqual(after);
    expect((await reconcile()).stores).toEqual({ entries: 2, renewed: 2, aside: 0, back: 0 });
    expect(await storesOf()).toEqual(after);
  });

  it('say after it why they were closed, and open again where they were given back', async () => {
    const db = getTestDb();
    const ann = await person();
    const [fresh, back] = [randomUUID(), randomUUID()];
    const asideAt = new Date(since.getTime() - 60_000);
    await db.insert(chatStores).values([
      { accountId: ann.account, id: fresh },
      { accountId: ann.account, id: back, asideAt, asideCause: 'fresh_start' },
    ]);
    const logged = async (payload: JobPayload<'replay.log'>) => {
      const { outcome } = await runJob(replayLogJob, payload, {
        ...{ clock: new FakeClock(new Date()), keys: RING },
      });
      expect(outcome).toBe('completed');
    };
    const identity = ann.identity();
    await logged({
      ...{ kind: 'stores_aside', accountId: ann.account, stores: [fresh] },
      ...{ identity, cause: 'fresh_start' },
    });
    await logged({ kind: 'stores_back', accountId: ann.account, stores: [back] });
    for (const aside of [1, 0]) {
      const { stores } = await reconcile();
      expect(stores).toMatchObject({ entries: 2, aside, back: aside });
      const rows = await db.select().from(chatStores);
      const of = (id: string) => rows.find((row) => row.id === id);
      expect(of(fresh)).toMatchObject({ asideAt: expect.any(Date), asideCause: 'fresh_start' });
      expect(of(back)).toMatchObject({ asideAt: null, asideCause: null });
    }
  });

  it('have thirty new days where they were aside in the backup, and stay over where they were over', async () => {
    const db = getTestDb();
    const { id: accountId } = await insertUser(db);
    const days = (count: number) => new Date(since.getTime() - count * 86_400_000);
    const [late, over, open] = [randomUUID(), randomUUID(), randomUUID()];
    await db.insert(chatStores).values([
      { accountId, id: late, asideAt: days(29) },
      { accountId, id: over, asideAt: days(31) },
      { accountId, id: open },
    ]);
    const asideOf = async (id: string) => {
      const [row] = await db.select().from(chatStores).where(eq(chatStores.id, id));
      return row?.asideAt ?? null;
    };
    expect((await reconcile(false)).stores).toEqual({ entries: 0, renewed: 1, aside: 0, back: 0 });
    expect(await asideOf(late)).toEqual(days(29));
    const before = new Date();
    expect((await reconcile()).stores).toEqual({ entries: 0, renewed: 1, aside: 0, back: 0 });
    expect((await asideOf(late))?.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(await asideOf(over)).toEqual(days(31));
    expect(await asideOf(open)).toBeNull();
  });

  it('get nothing for an account that was deleted after the backup', async () => {
    const db = getTestDb();
    const [gone, stays] = [await insertUser(db), await insertUser(db)];
    const key = new Uint8Array(32).fill(7);
    const keys = { newest: 1, keyOf: (version: number) => (version === 1 ? key : null) };
    // What the API does for a browser that asks for the part of its key.
    const asks = (accountId: string, sessionId: string, store: string) =>
      db.transaction(async (tx) =>
        (await holdLiveSession(tx, { sessionId, userId: accountId }))
          ? givePart(tx, keys, {
              ...{ accountId, sessionId, store, version: 1, isFirst: false, browser: null },
              now: new Date(),
            })
          : null,
      );
    const browsers = [];
    for (const { id: accountId } of [gone, stays]) {
      const session = await insertSessionRow(db, { userId: accountId });
      const store = randomUUID();
      browsers.push([accountId, session.id, store] as const);
      expect(await asks(accountId, session.id, store)).toMatchObject({ state: 'open' });
    }
    // The database is that of the backup: the session and the store of the account are back.
    await writeReplayEntry(await getTestBucket('backups'), 'replay/deletions', newId(), {
      ...{ v: 1, kind: 'account_deleted' },
      userHash: keyedHash(RING, { kind: 'user', userId: gone.id }),
      at: ago(5).toISOString(),
    });

    expect((await reconcile()).deletions.applied).toBe(1);
    const answers = [];
    for (const browser of browsers) answers.push(await asks(...browser));
    expect(answers).toEqual([null, expect.objectContaining({ state: 'open' })]);
  });
});

async function headOf(queueId: string): Promise<number> {
  const [queue] = await getTestDb().select().from(chatQueues).where(eq(chatQueues.id, queueId));
  return queue?.headPlace ?? 0;
}
