import {
  chatDeviceLists,
  chatDevices,
  chatIdentities,
  closedSessions,
  createEnqueue,
  sessions,
} from '@citizenrun/db';
import {
  captureLogs,
  createTestBoss,
  getTestBucket,
  getTestDb,
  insertSessionRow,
  insertUser,
  resetStorage,
} from '@citizenrun/db/testing';
import { deviceLists } from '@citizenrun/messaging/server/protected';
import { createLogger, newId } from '@citizenrun/shared';
import { loadKeyRing, sealBytes } from '@citizenrun/shared/crypto';
import { FakeClock } from '@citizenrun/shared/testing';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { beforeEach, describe, expect, it } from 'vitest';
import { replayLogJob } from '../jobs/ops/replay-log.ts';
import { DEVICE_LIST_SEAL, writeReplayEntry } from '../lib/replay.ts';
import { signatureChecks } from '../lib/signature-checks.ts';
import { runJob } from '../testing/job.ts';
import signed from '../testing/signed-lists.json' with { type: 'json' };
import { runReconcile } from './reconcile-run.ts';
import type { ReconcileReport } from './reconcile-run.ts';
import { createReconcileObjects, createReconcileStore } from './reconcile-store.ts';

// A restore with lists that real devices signed, and the module that checks them in production. The bytes
// were made once, by the module the devices use, for people who do not exist; their keys are gone.
// `backup`: so many entries are older than the backup.

type SignedList = (typeof signed)[number];
const RING = loadKeyRing('0'.repeat(64), null);
const MINUTE_MS = 60_000;
const ago = (minutes: number): Date => new Date(Date.now() - minutes * MINUTE_MS);
/** The entries are a minute apart, and the backup was taken after `backup` of them. */
const madeAt = (list: SignedList, at: number): Date =>
  new Date(since.getTime() + (at - list.backup + 0.5) * MINUTE_MS);
const listOf = (what: string): SignedList => {
  const found = signed.find((one) => one.what === what);
  if (found === undefined) throw new Error('There is no such list.');
  return found;
};
const { replayEntry } = deviceLists({
  checks: signatureChecks,
  isOpen: () => sql`true`,
  emit: () => Promise.resolve(),
  endSessions: () => Promise.reject(new Error('No session ends here.')),
});

let since: Date;
let boss: PgBoss | undefined;
beforeEach(async () => {
  await resetStorage();
  since = ago(20);
});

/** The account as it stands with so many of its entries. */
async function stand(list: SignedList, entries: number): Promise<void> {
  const { account: accountId } = list;
  const db = getTestDb();
  await db.delete(chatDevices).where(eq(chatDevices.accountId, accountId));
  await db.delete(chatDeviceLists).where(eq(chatDeviceLists.accountId, accountId));
  await db.delete(chatIdentities).where(eq(chatIdentities.accountId, accountId));
  for (const [at, { entry, ...one }] of list.entries.slice(0, entries).entries()) {
    const given = { ...one, accountId, entry: Buffer.from(entry, 'base64'), at: madeAt(list, at) };
    const outcome = await db.transaction((tx) => replayEntry(tx, { ...given, now: new Date() }));
    expect(outcome).toBe('applied');
  }
}
/** What came after the backup goes to the log as the job writes it, and then the backup is put back. */
async function restored(what: string, isLogged: (number: number) => boolean = () => true) {
  const list = listOf(what);
  const db = getTestDb();
  await insertUser(db, { id: list.account });
  const session = await insertSessionRow(db, { userId: list.account });
  await stand(list, list.entries.length);
  for (const { identity, number } of list.entries.slice(list.backup)) {
    if (!isLogged(number)) continue;
    const { outcome } = await runJob(
      replayLogJob,
      { kind: 'device_list', accountId: list.account, identity, number },
      { clock: new FakeClock(new Date()), keys: RING },
    );
    expect(outcome).toBe('completed');
  }
  await stand(list, list.backup);
  await db
    .update(chatDevices)
    .set({ sessionId: session.id })
    .where(eq(chatDevices.id, list.devices.phone));
  return { ...list, session };
}

async function reconcile(apply = true): Promise<ReconcileReport> {
  boss ??= await createTestBoss();
  return runReconcile(
    {
      store: createReconcileStore({
        db: getTestDb(),
        boss,
        enqueue: createEnqueue(boss),
        checks: signatureChecks,
      }),
      objects: createReconcileObjects({
        backups: await getTestBucket('backups'),
        media: await getTestBucket('media'),
      }),
      keys: RING,
      compareNames: () => Promise.resolve(null),
      acceptDatabase: () => Promise.resolve(),
      lastCounted: () => Promise.resolve(null),
      log: createLogger({ service: 'worker', level: 'debug', sink: captureLogs().sink }),
      now: () => new Date(),
    },
    { since, target: 'live', apply },
  );
}

const active = async (accountId: string) => {
  const rows = await getTestDb()
    .select({ id: chatDevices.id, sessionId: chatDevices.sessionId })
    .from(chatDevices)
    .where(and(eq(chatDevices.accountId, accountId), eq(chatDevices.status, 'active')));
  return new Map(rows.map(({ id, sessionId }) => [id, sessionId]));
};
const idsOf = async (accountId: string): Promise<string[]> =>
  [...(await active(accountId)).keys()].sort();
/** The list as a contact reads it from the database, with every signature checked from the first on. */
async function readBack(accountId: string) {
  const db = getTestDb();
  const [current] = await db
    .select()
    .from(chatIdentities)
    .where(and(eq(chatIdentities.accountId, accountId), eq(chatIdentities.state, 'current')));
  if (current === undefined) throw new Error('There is no list.');
  const rows = await db
    .select()
    .from(chatDeviceLists)
    .where(
      and(eq(chatDeviceLists.accountId, accountId), eq(chatDeviceLists.identity, current.identity)),
    )
    .orderBy(asc(chatDeviceLists.number));
  const now = Math.floor(Date.now() / 1000);
  const list = signatureChecks.checkList(
    accountId,
    rows.map(({ entry }) => entry),
    now,
  );
  expect(list.hash).toBe(Buffer.from(current.listHash).toString('hex'));
  expect(list.number).toBe(current.listNumber);
  return list.devices.map(({ device }) => device).sort();
}

describe('a restore with lists that were really signed', () => {
  it('keeps the removed device off, begins anew, and stops at a gap', async () => {
    const removal = await restored('removal');
    const reset = await restored('reset');
    const gap = await restored('gap', (number) => number !== 2);
    expect(await idsOf(removal.account)).toContain(removal.devices.tablet);

    const dry = await reconcile(false);
    expect(await idsOf(removal.account)).toContain(removal.devices.tablet);
    const wet = await reconcile();

    expect(wet.deviceLists).toEqual({
      entries: 6,
      applied: 5,
      gap: 1,
      unchanged: 0,
      refused: 0,
      account_missing: 0,
    });
    expect(dry.deviceLists).toEqual(wet.deviceLists);
    expect(wet.invalidEntries).toBe(0);

    const { phone, laptop } = removal.devices;
    expect(await active(removal.account)).toEqual(
      new Map([
        [phone, removal.session.id],
        [laptop, null],
      ]),
    );
    expect(await readBack(removal.account)).toEqual([phone, laptop].sort());

    const { fresh, next } = reset.devices;
    expect(await idsOf(reset.account)).toEqual([fresh, next].sort());
    expect(await readBack(reset.account)).toEqual([fresh, next].sort());

    // Nothing after the missing one: the list stands as in the backup and is a true one.
    expect(await idsOf(gap.account)).toEqual([gap.devices.phone]);
    expect(await readBack(gap.account)).toEqual([gap.devices.phone]);

    expect(await getTestDb().$count(sessions)).toBe(3);
    expect(await getTestDb().$count(closedSessions)).toBe(0);

    const again = await reconcile();
    expect(again.deviceLists).toMatchObject({ applied: 0, unchanged: 5, gap: 1 });
    expect(again.chats).toBeNull();
    expect(await readBack(removal.account)).toEqual([phone, laptop].sort());
  });

  it('takes no entry of which one byte is another, though it was sealed by us', async () => {
    const list = await restored('removal', () => false);
    const { identity, number, entry } = list.entries[list.backup] ?? { entry: '' };
    const wrong = Buffer.from(entry, 'base64');
    wrong[wrong.length - 9] = (wrong[wrong.length - 9] ?? 0) ^ 1;
    const said = {
      accountId: list.account,
      identity,
      number,
      entry: wrong.toString('base64'),
    };
    const sealed = sealBytes(
      RING,
      'replay-seal',
      Buffer.from(JSON.stringify(said)),
      DEVICE_LIST_SEAL,
    );
    await writeReplayEntry(await getTestBucket('backups'), 'replay/devices', newId(), {
      v: 1,
      kind: 'device_list',
      sealed: Buffer.from(sealed).toString('base64'),
      at: ago(5).toISOString(),
    });
    expect((await reconcile()).deviceLists).toMatchObject({ entries: 1, applied: 0, refused: 1 });
    expect(await idsOf(list.account)).toContain(list.devices.tablet);
  });
});
