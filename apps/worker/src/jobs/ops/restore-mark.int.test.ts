import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  createFlagReader,
  hasComparedMark,
  readRestoreMark,
  restoreMarkCountedAt,
} from '@citizenrun/db';
import { getTestBucket, getTestDb, insertChatDevice, insertUser } from '@citizenrun/db/testing';
import { createLogger } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteKeys, getObjectBytes, putObject } from '../../lib/bucket-ops.ts';
import {
  RESTORE_MARK_KEY,
  acceptRestoredDatabase,
  countRestoreMark,
} from '../../lib/restore-mark.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { opsHeartbeatJob } from './heartbeat.ts';
import { keepRestoreMark, watchDatabaseStart } from './restore-mark.ts';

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

const beats = () => runJob(opsHeartbeatJob, {});
const alerts = async () => (await peekQueue('ops.alert')).map(({ data }) => data);
const lastCounted = (ago: string) =>
  getTestDb().execute(sql`update restore_mark set updated_at = now() - ${ago}::interval`);

describe('the very first count', () => {
  const firstIsCutOff = async () => {
    const [db, bucket] = [getTestDb(), await backups()];
    const client = new Proxy(bucket.client, {
      get(target, name) {
        const own: unknown = Reflect.get(target, name);
        if (name !== 'send') return typeof own === 'function' ? (own.bind(target) as unknown) : own;
        return async (command: PutObjectCommand) => {
          const done = await target.send(command);
          // The object is there, and the worker is gone before it says so to the database.
          if (command instanceof PutObjectCommand) throw new Error('cut off');
          return done;
        };
      },
    });
    await expect(countRestoreMark(db, { ...bucket, client })).rejects.toThrow('cut off');
  };

  it('is not taken for a restore when it was cut off beside the backups', async () => {
    await someList();
    await getTestDb().execute(sql`delete from restore_mark`);
    await firstIsCutOff();
    expect(await outside()).toEqual({ v: 1, mark: 1 });
    expect(await open()).toEqual([]);
    await beats();
    expect(await open()).toEqual([...SWITCHES]);
    expect(await outside()).toEqual({ v: 1, mark: 1 });
    expect((await readRestoreMark(getTestDb())).mark).toBe(1);
    expect(await alerts()).toEqual([]);
  });

  it('is not taken for one in a new database beside an older mark either', async () => {
    await getTestDb().execute(sql`delete from restore_mark`);
    await sayOutside('{"v":1,"mark":900}');
    await firstIsCutOff();
    await someList();
    await beats();
    expect(await open()).toEqual([...SWITCHES]);
    expect(await outside()).toEqual({ v: 1, mark: 901 });
  });

  it('writes nothing beside the backups for a database that takes no writes', async () => {
    const [db, bucket] = [getTestDb(), await backups()];
    await db.execute(sql`delete from restore_mark`);
    const isRefused = db.transaction((tx) => countRestoreMark(tx, bucket), {
      accessMode: 'read only',
    });
    await expect(isRefused).rejects.toThrow();
    await expect(outside()).rejects.toThrow();
  });
});

describe('private chats while a helper is away', () => {
  it('stay open without a worker for an hour, and it goes on where it was', async () => {
    await beats();
    await lastCounted('1 hour');
    expect(await open()).toEqual([...SWITCHES]);
    await beats();
    expect(await open()).toEqual([...SWITCHES]);
    expect(await outside()).toEqual({ v: 1, mark: 2 });
    expect(await alerts()).toEqual([]);
  });

  it('stay open while the bucket cannot be reached, and after a while one alert says so', async () => {
    await beats();
    const client = new S3Client({});
    client.send = () => Promise.reject(new Error('connect ECONNREFUSED'));
    const gone = { ...(await backups()), client };
    const blind = () => runJob(opsHeartbeatJob, {}, { storage: { backups: gone } });
    expect((await blind()).outcome).toBe('completed');
    expect(await alerts()).toEqual([]);
    await lastCounted('1 hour');
    for (let beat = 0; beat < 3; beat += 1) {
      const { outcome, logs } = await blind();
      expect(outcome).toBe('completed');
      expect(logs.some(({ parsed }) => parsed.event === 'restore.mark_failed')).toBe(true);
    }
    expect(await open()).toEqual([...SWITCHES]);
    expect(await alerts()).toEqual([{ kind: 'restore_mark_stuck', values: {} }]);
    await beats();
    expect(await outside()).toEqual({ v: 1, mark: 2 });
    expect(await open()).toEqual([...SWITCHES]);
  });

  it('stay open while the worker starts again and again', async () => {
    for (let start = 0; start < 5; start += 1) {
      await beats();
      expect(await open()).toEqual([...SWITCHES]);
    }
    expect(await alerts()).toEqual([]);
  });

  it('stay open while two workers count, also where one is overtaken twice', async () => {
    const [db, bucket] = [getTestDb(), await backups()];
    await beats();
    // The other one counts twice right after this one has read the mark of the database.
    let isOvertaken = false;
    const slow = new Proxy(db, {
      get(target, name) {
        const own: unknown = Reflect.get(target, name);
        if (typeof own !== 'function') return own;
        if (name !== 'execute') return own.bind(target) as unknown;
        return async (...given: Parameters<typeof db.execute>) => {
          const rows = await target.execute(...given);
          if (!isOvertaken) {
            isOvertaken = true;
            for (let n = 0; n < 2; n += 1) await countRestoreMark(target, bucket);
          }
          return rows;
        };
      },
    });
    expect(await countRestoreMark(slow, bucket)).toBe(true);
    expect(isOvertaken).toBe(true);
    for (let turn = 0; turn < 5; turn += 1) {
      const counted = await Promise.all(
        Array.from({ length: 6 }, () => countRestoreMark(db, bucket)),
      );
      expect(counted).not.toContain(false);
    }
    expect(await open()).toEqual([...SWITCHES]);
    await beats();
    expect(await alerts()).toEqual([]);
  });

  it('stay open whatever the clock of a machine says', async () => {
    for (const at of [
      '2027-03-05T09:50:00.000Z',
      '2020-01-01T00:00:00.000Z',
      '2040-01-01T00:00:00.000Z',
    ]) {
      await runJob(opsHeartbeatJob, {}, { clock: new FakeClock(at) });
      expect(await open()).toEqual([...SWITCHES]);
    }
    expect(await alerts()).toEqual([]);
  });
});

describe('private chats after a restore', () => {
  it('stay closed through every beat until the reconciliation is through', async () => {
    for (let beat = 0; beat < 4; beat += 1) {
      await runJob(opsHeartbeatJob, {});
    }
    await putBack(2);
    await lastCounted('10 minutes');
    const before = await restoreMarkCountedAt(getTestDb());
    for (let beat = 0; beat < 3; beat += 1) {
      const { outcome, logs } = await runJob(opsHeartbeatJob, {});
      expect(outcome).toBe('completed');
      expect(logs.some(({ parsed }) => parsed.event === 'restore.database_put_back')).toBe(true);
    }
    expect(await open()).toEqual([]);
    // Nothing was written that would hide it, or from when the database is.
    expect(await restoreMarkCountedAt(getTestDb())).toEqual(before);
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

  it('are closed at once where a backup was put over the tables of the running database', async () => {
    await beats();
    await expect(
      getTestDb().transaction(async (tx) => {
        expect(await hasComparedMark(tx)).toBe(true);
        // Put back with everything it has, the row looks compared in this very start of the database.
        await tx.execute(sql`create table put_back (like restore_mark including all)`);
        await tx.execute(sql`insert into put_back select * from restore_mark`);
        await tx.execute(sql`drop table restore_mark`);
        await tx.execute(sql`alter table put_back rename to restore_mark`);
        expect(await hasComparedMark(tx)).toBe(false);
        throw new Error('taken back');
      }),
    ).rejects.toThrow('taken back');
    expect(await open()).toEqual([...SWITCHES]);
  });

  it('open where the worker was away as well, and one email says what to look at', async () => {
    await beats();
    await putBack(1);
    await getTestDb().execute(
      sql`update restore_mark set updated_at = '2027-01-01T10:00:00.123456Z'`,
    );
    for (let beat = 0; beat < 3; beat += 1) await beats();
    expect(await open()).toEqual([...SWITCHES]);
    expect(await alerts()).toEqual([
      { kind: 'worker_away_at_start', values: { lastCounted: '2027-01-01T10:00:00.123Z' } },
    ]);
  });

  it('have that email also when it could not be sent at first, and after a restore beside the other one', async () => {
    const [db, bucket] = [getTestDb(), await backups()];
    for (let beat = 0; beat < 4; beat += 1) await beats();
    await putBack(4);
    await lastCounted('1 hour');
    const log = createLogger({ service: 'worker', level: 'debug', sink: () => undefined });
    const enqueue = () => Promise.reject(new Error('the queue says no'));
    await keepRestoreMark({ db, storage: { backups: bucket }, enqueue, log });
    await beats();
    expect(await alerts()).toMatchObject([{ kind: 'worker_away_at_start' }]);
    expect(await open()).toEqual([...SWITCHES]);

    await putBack(2);
    await lastCounted('1 hour');
    await beats();
    expect(await alerts()).toMatchObject([
      { kind: 'worker_away_at_start' },
      { kind: 'database_put_back' },
    ]);
    expect(await open()).toEqual([]);
  });

  it('say nothing of it where the worker was there, or only the worker was away', async () => {
    await beats();
    await putBack(1);
    await lastCounted('14 minutes');
    await beats();
    await lastCounted('1 hour');
    await beats();
    expect(await open()).toEqual([...SWITCHES]);
    expect(await alerts()).toEqual([]);
  });

  it('stay closed also with a backup from before there was a mark', async () => {
    await someList();
    await getTestDb().execute(sql`delete from restore_mark`);
    await sayOutside('{"v":1,"mark":1}');
    await runJob(opsHeartbeatJob, {});
    expect(await open()).toEqual([]);
  });
});

describe('the look at the start of the database', () => {
  /** Runs the looks one by one, and notes how long each waited. */
  async function watching(db = getTestDb()) {
    const waited: number[] = [];
    let due: (() => void) | null = null;
    const enqueue = () => Promise.resolve(null);
    const log = createLogger({ service: 'worker', level: 'error', sink: () => undefined });
    const stop = watchDatabaseStart(
      { db, storage: { backups: await backups() }, enqueue, log },
      (ms, look) => {
        waited.push(ms);
        due = look;
        return () => {
          due = null;
        };
      },
    );
    const look = async (): Promise<void> => {
      const before = waited.length;
      due?.();
      await vi.waitFor(
        () => {
          expect(waited.length).toBe(before + 1);
        },
        { timeout: 10_000 },
      );
    };
    return { waited, look, stop, isWaiting: () => due !== null };
  }

  it('opens private chats seconds after a start, without a beat', async () => {
    await countRestoreMark(getTestDb(), await backups());
    const { waited, look, stop, isWaiting } = await watching();
    await look();
    expect(await outside()).toEqual({ v: 1, mark: 1 });
    await putBack(1);
    expect(await open()).toEqual([]);
    await look();
    expect(await open()).toEqual([...SWITCHES]);
    expect(await outside()).toEqual({ v: 1, mark: 2 });
    expect(waited).toEqual([2_000, 2_000, 2_000]);
    stop();
    expect(isWaiting()).toBe(false);
  });

  it('looks less often while nothing opens, and as before once it is open', async () => {
    await sayOutside('{"v":1,"mark":900}');
    await someList();
    await putBack(3);
    const { waited, look, stop } = await watching();
    for (let n = 0; n < 6; n += 1) await look();
    expect(await open()).toEqual([]);
    expect(waited).toEqual([2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]);
    await acceptRestoredDatabase(getTestDb(), await backups());
    await look();
    expect(waited.at(-1)).toBe(2_000);
    stop();
  });

  it('goes on while the database does not answer', async () => {
    await countRestoreMark(getTestDb(), await backups());
    await putBack(1);
    let isAway = true;
    const db = new Proxy(getTestDb(), {
      get(target, name) {
        const own: unknown = Reflect.get(target, name);
        if (name === 'execute' && isAway) return () => Promise.reject(new Error('away'));
        return typeof own === 'function' ? (own.bind(target) as unknown) : own;
      },
    });
    const { waited, look, stop } = await watching(db);
    await look();
    await look();
    expect(waited).toEqual([2_000, 2_000, 2_000]);
    isAway = false;
    await look();
    expect(await open()).toEqual([...SWITCHES]);
    stop();
  });
});
