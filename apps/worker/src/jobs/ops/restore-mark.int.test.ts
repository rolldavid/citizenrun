import { createFlagReader, readRestoreMark } from '@citizenrun/db';
import { getTestBucket, getTestDb, insertChatDevice, insertUser } from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { deleteKeys, getObjectBytes, putObject } from '../../lib/bucket-ops.ts';
import {
  RESTORE_MARK_KEY,
  acceptRestoredDatabase,
  countRestoreMark,
} from '../../lib/restore-mark.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { opsHeartbeatJob } from './heartbeat.ts';

const SWITCHES = [
  'protected_chats',
  'protected_files',
  'protected_groups',
  'protected_linking',
  'protected_recovery',
] as const;

const backups = () => getTestBucket('backups');

/** What is open for somebody who asks a server that has just started. */
async function open(): Promise<string[]> {
  const flags = createFlagReader(getTestDb(), new FakeClock('2027-03-05T09:50:00.000Z'));
  const on: string[] = [];
  for (const key of SWITCHES) {
    if (await flags.isOn(key)) {
      on.push(key);
    }
  }
  return on;
}

async function outside(): Promise<unknown> {
  const bytes = await getObjectBytes(await backups(), RESTORE_MARK_KEY, 1024);
  return JSON.parse(new TextDecoder().decode(bytes));
}

const sayOutside = async (text: string): Promise<void> =>
  putObject(await backups(), RESTORE_MARK_KEY, new TextEncoder().encode(text), {
    contentType: 'application/json',
  });

/** The row as a backup has it, in a server that has started since. */
const putBack = (mark: number) =>
  getTestDb().execute(
    sql`update restore_mark set mark = ${mark}, database_start = '1767225600.000000 5'`,
  );

async function someList(): Promise<void> {
  const db = getTestDb();
  await insertChatDevice(db, { userId: (await insertUser(db)).id, now: new Date() });
}

beforeEach(async () => {
  await deleteKeys(await backups(), [RESTORE_MARK_KEY]);
  await getTestDb().execute(sql`update app_flags set enabled = true where key like 'protected%'`);
});

describe('private chats after a start of the database', () => {
  it('are closed until the worker has compared the marks, then open without anybody', async () => {
    await countRestoreMark(getTestDb(), await backups());
    await putBack(1);
    expect(await open()).toEqual([]);

    await runJob(opsHeartbeatJob, {});
    expect(await open()).toEqual([...SWITCHES]);
    expect((await readRestoreMark(getTestDb())).mark).toBe(2);
    expect(await outside()).toEqual({ v: 1, mark: 2 });
  });

  it('open also where the worker was cut off between the two marks', async () => {
    await sayOutside('{"v":1,"mark":8}');
    await putBack(7);
    await runJob(opsHeartbeatJob, {});
    expect(await open()).toEqual([...SWITCHES]);
  });

  it('open also where the database took no writes for a while', async () => {
    const [db, bucket] = [getTestDb(), await backups()];
    await countRestoreMark(db, bucket);
    for (let beat = 0; beat < 3; beat += 1) {
      const isRefused = db.transaction((tx) => countRestoreMark(tx, bucket), {
        accessMode: 'read only',
      });
      await expect(isRefused).rejects.toThrow();
    }
    expect(await outside()).toEqual({ v: 1, mark: 2 });
    await putBack(1);
    await runJob(opsHeartbeatJob, {});
    expect(await open()).toEqual([...SWITCHES]);
  });

  it('say closed for no other switch', async () => {
    await putBack(0);
    const flags = createFlagReader(getTestDb(), new FakeClock('2027-03-05T09:50:00.000Z'));
    expect(await flags.isOn('signups_open')).toBe(true);
  });

  it('stay closed while the store of objects does not answer, and the beat goes on', async () => {
    await putBack(3);
    await sayOutside('no mark');
    const { outcome, logs } = await runJob(opsHeartbeatJob, {});
    expect(outcome).toBe('completed');
    expect(logs.some(({ parsed }) => parsed.event === 'restore.mark_failed')).toBe(true);
    expect(await open()).toEqual([]);
  });

  it('open in a new database beside an older mark, where nobody has a list yet', async () => {
    await getTestDb().execute(sql`delete from restore_mark`);
    await sayOutside('{"v":1,"mark":900}');
    await runJob(opsHeartbeatJob, {});
    expect(await open()).toEqual([...SWITCHES]);
    expect((await readRestoreMark(getTestDb())).mark).toBe(901);
  });
});

describe('private chats after a restore', () => {
  it('stay closed through every beat until the reconciliation is through', async () => {
    for (let beat = 0; beat < 4; beat += 1) {
      await runJob(opsHeartbeatJob, {});
    }
    await putBack(2);
    for (let beat = 0; beat < 3; beat += 1) {
      const { outcome, logs } = await runJob(opsHeartbeatJob, {});
      expect(outcome).toBe('completed');
      expect(logs.some(({ parsed }) => parsed.event === 'restore.database_put_back')).toBe(true);
    }
    expect(await open()).toEqual([]);
    // Nothing was written that would hide it.
    expect(await outside()).toEqual({ v: 1, mark: 4 });
    expect((await readRestoreMark(getTestDb())).mark).toBe(2);
    // One email, not one for each beat.
    expect((await peekQueue('ops.alert')).map(({ data }) => data)).toEqual([
      { kind: 'database_put_back', values: {} },
    ]);

    await acceptRestoredDatabase(getTestDb(), await backups());
    expect(await open()).toEqual([...SWITCHES]);
    await runJob(opsHeartbeatJob, {});
    expect(await outside()).toEqual({ v: 1, mark: 5 });
  });

  it('close with the next beat where a backup was put into the running database', async () => {
    for (let beat = 0; beat < 4; beat += 1) {
      await runJob(opsHeartbeatJob, {});
    }
    // The server has not started since, so the row of the backup looks compared.
    await getTestDb().execute(sql`update restore_mark set mark = 2`);
    expect(await open()).toEqual([...SWITCHES]);
    await runJob(opsHeartbeatJob, {});
    expect(await open()).toEqual([]);
    await acceptRestoredDatabase(getTestDb(), await backups());
    expect(await open()).toEqual([...SWITCHES]);
  });

  it('stay closed also with a backup from before there was a mark', async () => {
    await someList();
    await getTestDb().execute(sql`delete from restore_mark`);
    await sayOutside('{"v":1,"mark":1}');
    await runJob(opsHeartbeatJob, {});
    expect(await open()).toEqual([]);
  });
});
