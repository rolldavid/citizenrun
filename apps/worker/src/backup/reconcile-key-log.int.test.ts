import { randomBytes } from 'node:crypto';
import { chatIdentities, chatLogNames, users } from '@citizenrun/db';
import {
  getTestBucket,
  getTestDb,
  insertChatDevice,
  insertUser,
  KeyLogDatabases,
  resetStorage,
} from '@citizenrun/db/testing';
import {
  checkFollow,
  KeyLog,
  NameSecret,
  newSecrets,
  publicKeyOf,
  runLog,
  StateSigner,
} from '@citizenrun/key-log';
import type { LogName, LogState } from '@citizenrun/key-log';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteKeys, listKeys } from '../lib/bucket-ops.ts';
import { openKeyLog } from '../lib/key-log.ts';
import type { WorkerKeyLog } from '../lib/key-log.ts';
import type { Bucket } from '../lib/storage.ts';
import { compareNames } from './reconcile-key-log.ts';
import type { ComparedNames } from './reconcile-key-log.ts';

const databases = new KeyLogDatabases();
afterAll(() => databases.end());

const secrets = newSecrets();
const clock = { now: 1_800_000_000 };
const now = () => new Date(clock.now * 1000);
let backups: Bucket;
let live: { name: string; log: WorkerKeyLog };
const logOn = (pool: WorkerKeyLog['pool']): WorkerKeyLog => ({
  pool,
  names: new NameSecret(secrets.names),
  signer: new StateSigner(secrets.signer),
  end: () => Promise.resolve(),
});
async function open(copyOf?: string): Promise<typeof live> {
  const { name, pool } = await databases.make(copyOf);
  return { name, log: logOn(pool) };
}
beforeEach(async () => {
  await resetStorage();
  backups = await getTestBucket('backups');
  live = await open();
});

const db = () => getTestDb();
async function run(log = live.log): Promise<void> {
  clock.now += 60;
  await runLog(await openKeyLog(log, { db: db(), backups, now }));
}
async function person(handle: string): Promise<string> {
  const { id } = await insertUser(db(), { handle });
  await insertChatDevice(db(), { userId: id, now: now() });
  return id;
}
const nextEntry = (accountId: string) =>
  db()
    .update(chatIdentities)
    .set({ listNumber: sql`${chatIdentities.listNumber} + 1`, listHash: randomBytes(48) })
    .where(eq(chatIdentities.accountId, accountId));
const compare = (
  log: WorkerKeyLog | null,
  since: number,
  options: { target?: 'live' | 'scratch'; apply?: boolean } = {},
): Promise<ComparedNames | null> =>
  compareNames(
    { db: db(), keyLog: log, backups, now },
    { since: new Date(since * 1000), target: 'live', apply: true, ...options },
  );
const pages = async (): Promise<number> => {
  const keys = new Set<string>();
  for await (const { key } of listKeys(backups, 'key-log/')) keys.add(key);
  return keys.size;
};
const stateOf = async (log: WorkerKeyLog): Promise<LogState> => {
  const signed = await new KeyLog(log).state();
  if (signed === null) throw new Error('The log has no state.');
  return signed.state;
};
/** What a phone does that has seen a state before: the newer one has to follow from it. */
async function follows(log: WorkerKeyLog, seen: LogState): Promise<LogState> {
  const to = (await stateOf(log)).epoch;
  if (to === seen.epoch) return stateOf(log);
  const vrf = await publicKeyOf(log.names);
  const first = await new KeyLog(log).state(0);
  if (first === null) throw new Error('The log was not begun.');
  const keys = { vrf, first: first.state, signers: [log.signer.publicKey] };
  return checkFollow(keys, seen, await new KeyLog(log).follow(seen.epoch, to));
}

/** Two people, a backup of both databases, and what happens after it: all of it seen by a phone. */
async function lost(): Promise<{
  people: { ann: string; ben: string };
  since: number;
  seen: LogState;
  /** The log's database as the backup holds it. */
  old: WorkerKeyLog;
}> {
  const people = { ann: await person('ann'), ben: await person('ben') };
  await run();
  const identities = await db().select().from(chatIdentities);
  const since = clock.now + 1;
  const { log } = live;
  await (log.pool as unknown as { end(): Promise<void> }).end();
  const [old, on] = [await open(live.name), await open(live.name)];
  live = on;

  await nextEntry(people.ann);
  await run();
  await db().update(users).set({ handle: 'benny' }).where(eq(users.id, people.ben));
  const cat = await person('cat');
  await run();
  const seen = await stateOf(live.log);

  // The application goes back. What stood in chat_log_names goes back with it.
  await db().delete(users).where(eq(users.id, cat));
  await db().update(users).set({ handle: 'ben' }).where(eq(users.id, people.ben));
  for (const row of identities) {
    await db().update(chatIdentities).set(row).where(eq(chatIdentities.accountId, row.accountId));
  }
  await db().update(chatLogNames).set({ wanted: null, wantedAt: null });
  await db().delete(chatLogNames).where(eq(chatLogNames.name, 'benny'));
  await db().delete(chatLogNames).where(eq(chatLogNames.name, cat));
  await db().delete(chatLogNames).where(eq(chatLogNames.name, 'cat'));
  return { people, since, seen, old: old.log };
}

describe('the key log after a restore', () => {
  it('stays as it was seen, and is told what is true now, when the application alone went back', async () => {
    const { people, since, seen } = await lost();
    // ann's list, ben's two handles, cat's account and handle.
    expect(await compare(live.log, since)).toEqual({
      ...{ changed: 5, caughtUp: 0, behind: 1, refused: 0 },
    });
    const newest = await follows(live.log, seen);
    expect(newest.epoch).toBe(seen.epoch + 1);
    const [row] = await db().select().from(chatLogNames).where(eq(chatLogNames.name, people.ann));
    expect(row).toMatchObject({ refused: 'list_behind', wanted: null });

    // Twice is as good as once, and nothing is left to do for the job.
    expect(await compare(live.log, since)).toMatchObject({ behind: 1, refused: 0 });
    expect(await follows(live.log, newest)).toEqual(newest);
  });

  it('is made again out of its journal, root for root, when its own database went back too', async () => {
    const { since, seen, old } = await lost();
    expect(await stateOf(old)).toMatchObject({ epoch: 1 });
    const before = await pages();
    expect(await compare(old, since)).toEqual({ changed: 5, caughtUp: 2, behind: 1, refused: 0 });
    const again = await new KeyLog(old).state(seen.epoch);
    // An honest restore shows the very state a phone has seen, never another one under its number.
    expect(again?.state).toEqual(seen);
    expect((await follows(old, seen)).epoch).toBe(seen.epoch + 1);
    expect(await pages()).toBe(before + 1);
  });

  it('is not made again out of a journal with a hole, and then nothing is compared', async () => {
    const { since, seen, old } = await lost();
    const page = `key-log/epoch-${String(999_999_999_999 - 2).padStart(12, '0')}`;
    await deleteKeys(backups, [page]);
    await expect(compare(old, since)).rejects.toMatchObject({ code: 'stopped' });
    expect(await db().$count(chatLogNames, sql`wanted is not null`)).toBe(0);
    expect((await stateOf(old).catch(() => seen)).epoch).not.toBe(seen.epoch + 1);
  });

  it('is left alone by a rehearsal on a copy, and by a run that only looks', async () => {
    const { since, seen, old } = await lost();
    const before = await pages();
    expect(await compare(live.log, since, { target: 'scratch' })).toBeNull();
    expect(await compare(live.log, since, { apply: false })).toEqual({
      ...{ changed: 5, caughtUp: 0, behind: null, refused: null },
    });
    // Also when the log's own database went back: what is lost is counted, and what it cannot know it says.
    expect(await compare(old, since, { apply: false })).toEqual({
      ...{ changed: 5, caughtUp: 2, behind: null, refused: null },
    });
    expect(await stateOf(old)).toMatchObject({ epoch: 1 });
    expect(await stateOf(live.log)).toEqual(seen);
    expect(await pages()).toBe(before);
  });

  it('is nothing to a restore that has none, and is missed where it is but its secrets are not', async () => {
    expect(await compare(null, clock.now)).toBeNull();
    // Nothing was ever logged: the restore must not begin one.
    expect(await compare(live.log, clock.now)).toBeNull();
    expect(await pages()).toBe(0);
    await person('ann');
    await run();
    await expect(compare(null, clock.now)).rejects.toMatchObject({ code: 'no_log' });
    // A database without a table is one word as well, and not what Postgres says of it.
    const empty = (await open()).log;
    await expect(compare(empty, clock.now, { apply: false })).rejects.toMatchObject({
      code: 'no_log',
    });
  });

  it('knows the list a device lost from the tables, and takes it when that device brings it back', async () => {
    const { people, since } = await lost();
    await compare(live.log, since);
    const name: LogName = { type: 'account', account: people.ann };
    const known = await new KeyLog(live.log).lookup(name);
    // The device hands back the entry the log has, and signs another.
    await nextEntry(people.ann);
    await nextEntry(people.ann);
    await run();
    expect(await new KeyLog(live.log).lookup(name)).not.toEqual(known);
    expect(await db().$count(chatLogNames, sql`refused is not null`)).toBe(0);
  });
});
