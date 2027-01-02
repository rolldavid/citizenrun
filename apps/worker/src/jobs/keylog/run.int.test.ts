import { chatIdentities, chatLogNames, chatLogSeen, users } from '@citizenrun/db';
import {
  getTestBucket,
  getTestDb,
  insertChatDevice,
  insertUser,
  KeyLogDatabases,
  resetStorage,
} from '@citizenrun/db/testing';
import {
  isSigned,
  KeyLog,
  NameSecret,
  newSecrets,
  publicKeyOf,
  StateSigner,
} from '@citizenrun/key-log';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createWorkerPool } from '../../lib/db.ts';
import { createWorkerKeyLog } from '../../lib/key-log.ts';
import type { WorkerKeyLog } from '../../lib/key-log.ts';
import { listKeys } from '../../lib/bucket-ops.ts';
import { testWorkerEnv } from '../../testing/env.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobResult } from '../../testing/job.ts';
import { keyLogRun } from './run.ts';

const databases = new KeyLogDatabases();
afterAll(() => databases.end());

const HANDLE = 'handle_nobody_logs';
let clock: FakeClock;
let keyLog: WorkerKeyLog;
beforeEach(async () => {
  await resetStorage();
  clock = new FakeClock();
  const { pool } = await databases.make();
  const secrets = newSecrets();
  keyLog = {
    pool,
    names: new NameSecret(secrets.names),
    signer: new StateSigner(secrets.signer),
    end: () => Promise.resolve(),
  };
  await turn(true);
});

const db = () => getTestDb();
const turn = (enabled: boolean) =>
  db().execute(sql`update app_flags set enabled = ${enabled} where key = 'protected_key_log'`);
const run = (log: WorkerKeyLog | null = keyLog): Promise<RunJobResult> =>
  runJob(keyLogRun, {}, { clock, keyLog: log });
const alerts = async (): Promise<unknown[]> => {
  const jobs = await peekQueue('ops.alert');
  await db().execute(sql`delete from pgboss.job where name = 'ops.alert'`);
  return jobs.map(({ data }) => data);
};
const lines = ({ logs, ctx }: RunJobResult, event: string): Record<string, unknown>[] =>
  logs
    .filter(({ parsed }) => parsed.event === event && parsed.jobId === ctx.job.id)
    .map(({ parsed }) => parsed);
async function person(handle = HANDLE): Promise<string> {
  const { id } = await insertUser(db(), { handle });
  await insertChatDevice(db(), { userId: id, now: clock.now() });
  return id;
}

describe('J-keylog.run', () => {
  it('does nothing while the switch is off, whatever waits, with or without secrets', async () => {
    await turn(false);
    await person();
    for (const log of [keyLog, null]) {
      const result = await run(log);
      expect(result.outcome).toBe('completed');
      expect(lines(result, 'keylog.done')).toEqual([]);
    }
    expect(await alerts()).toEqual([]);
    expect(await db().$count(chatLogNames)).toBe(2);
    const { rows } = await (keyLog.pool as unknown as Asked).query(
      `select count(*)::int as tables from pg_tables where schemaname = 'public'`,
    );
    expect(rows).toEqual([{ tables: 0 }]);
  });

  it('begins the log, puts in what waits, and says so with counts and nobody\u2019s name', async () => {
    const id = await person();
    const result = await run();
    expect(result.outcome).toBe('completed');
    expect(lines(result, 'keylog.done')).toMatchObject([
      { end: 'quiet', epochs: 1, entries: 2, waiting: 0, refused: 0 },
    ]);
    const log = new KeyLog(keyLog);
    expect((await log.state())?.state.epoch).toBe(1);
    expect(await log.lookup({ type: 'account', account: id })).not.toBeNull();
    const pages: string[] = [];
    for await (const { key } of listKeys(await getTestBucket('backups'), 'key-log/')) {
      pages.push(key);
    }
    expect(pages).toEqual(['key-log/epoch-999999999998']);
    expect(await alerts()).toEqual([]);
    const jobs = await db().execute(sql`select data, output from pgboss.job`, 'objects');
    const said = JSON.stringify([result.logs, jobs]);
    for (const secret of [id, HANDLE]) {
      expect(said).not.toContain(secret);
    }
  });

  it('is idempotent', async () => {
    const id = await person();
    await run();
    const log = new KeyLog(keyLog);
    const first = await log.state();
    await run();
    // As if the run had ended between the log and the note that it is done.
    await db().execute(
      sql`update chat_log_names set wanted = nextval('chat_log_names_order'), wanted_at = now()`,
    );
    const again = await run();
    expect(lines(again, 'keylog.done')).toMatchObject([{ epochs: 0, entries: 0, waiting: 0 }]);
    expect(await log.state()).toEqual(first);
    expect(await log.lookup({ type: 'account', account: id })).not.toBeNull();
    expect(await alerts()).toEqual([]);
  });

  it('makes a lost note of a change good within a day, and wants nothing that the log refused', async () => {
    const id = await person();
    await run();
    await db().update(chatIdentities).set({ listNumber: 2 });
    await db().execute(sql`delete from chat_log_names where kind = 'account'`);
    expect(lines(await run(), 'keylog.done')).toMatchObject([{ entries: 0 }]);

    const next = new Date(clock.now().getTime() + 86_400_000);
    next.setUTCHours(4, 17, 30);
    clock.set(next);
    expect(lines(await run(), 'keylog.done')).toMatchObject([{ epochs: 1, waiting: 0 }]);
    expect(await new KeyLog(keyLog).lookup({ type: 'account', account: id })).not.toBeNull();
    // A minute later, and the same minute again with nothing to do.
    clock.advance(60_000);
    expect(lines(await run(), 'keylog.done')).toMatchObject([{ epochs: 0 }]);
    clock.set(next);
    expect(lines(await run(), 'keylog.done')).toMatchObject([{ epochs: 0, entries: 0 }]);

    await db().update(chatIdentities).set({ listNumber: 1 });
    expect(lines(await run(), 'keylog.done')).toMatchObject([{ refused: 1 }]);
    const refusedAt = () =>
      db().select({ at: chatLogNames.refusedAt }).from(chatLogNames).orderBy(chatLogNames.kind);
    const before = await refusedAt();
    await run();
    expect(await refusedAt()).toEqual(before);
  });

  it('signs again every hour without a change, so that a state is never old', async () => {
    await run();
    clock.advance(50 * 60_000);
    await run();
    const log = new KeyLog(keyLog);
    const first = await log.state();
    clock.advance(11 * 60_000);
    await run();
    expect((await log.state())?.time).toBe((first?.time ?? 0) + 61 * 60);
    expect((await log.state())?.state.epoch).toBe(0);
    expect(await alerts()).toEqual([]);
  });

  it('looks once a day whether the names in the log can be proven, and says it of one that cannot', async () => {
    const [ann, ben] = [await person('ann'), await person('ben')];
    await run();
    const pool = keyLog.pool as unknown as Asked;
    await pool.query('alter table log_values disable trigger user');
    const row = (account: string) => {
      const name = Buffer.concat([
        Buffer.from([0, 16, 0, 1, 0, 32, 1]),
        Buffer.from(account.replaceAll('-', ''), 'hex'),
      ]);
      return keyLog.names.row(name).toString('hex');
    };
    const look = async (): Promise<RunJobResult> => {
      const next = new Date(clock.now().getTime() + 86_400_000);
      next.setUTCHours(4, 18, 30);
      clock.set(next);
      return run();
    };
    const sound = await look();
    expect(lines(sound, 'keylog.done')).toHaveLength(1);
    expect(lines(sound, 'keylog.damaged')).toEqual([]);
    expect(await alerts()).toEqual([]);

    // A proof comes of this one, and no phone takes it. The other one looks as if it had never been logged.
    const { rows } = await pool.query(
      `update log_values set value = overlay(value placing '\\x00' from octet_length(value))
       where name = '\\x${row(ann)}' returning 1`,
    );
    expect(rows).toHaveLength(1);
    await pool.query(`delete from log_values where name = '\\x${row(ben)}'`);
    clock.advance(60_000);
    expect(lines(await run(), 'keylog.damaged')).toEqual([]);
    const found = await look();
    expect(found.outcome).toBe('completed');
    expect(lines(found, 'keylog.damaged')).toMatchObject([
      { level: 'error', looked: 4, damaged: 2 },
    ]);
    expect(await alerts()).toEqual([{ kind: 'key_log_damaged', values: {} }]);
    for (const secret of [ann, ben, '"ann"', '"ben"']) {
      expect(JSON.stringify(found.logs)).not.toContain(secret);
    }
  });

  it('goes on under the key in reserve once it knows the one before', async () => {
    await person();
    await run();
    const before = keyLog.signer.publicKey;
    const reserve: WorkerKeyLog = { ...keyLog, signer: new StateSigner(newSecrets().signer) };
    expect(lines(await run(reserve), 'keylog.stopped')).toMatchObject([{ why: 'wrong_key' }]);
    await person('ben');
    const done = await run({ ...reserve, olderSigners: [before] });
    expect(lines(done, 'keylog.done')).toMatchObject([{ end: 'quiet', epochs: 1, waiting: 0 }]);
    const state = await new KeyLog(reserve).state();
    if (state === null) throw new Error('There is no state.');
    const vrf = await publicKeyOf(keyLog.names);
    expect(isSigned(state, vrf, [reserve.signer.publicKey])).toBe(true);
  });

  it('says once a day that the switch is on without the secrets, and fails nothing', async () => {
    for (let minute = 0; minute < 3; minute += 1) {
      expect((await run(null)).outcome).toBe('completed');
    }
    expect(await alerts()).toEqual([{ kind: 'key_log_unset', values: {} }]);
  });

  it('stands still under another secret than the one it was begun with, and says so', async () => {
    await run();
    const other: WorkerKeyLog = { ...keyLog, names: new NameSecret(newSecrets().names) };
    const result = await run(other);
    expect(result.outcome).toBe('completed');
    expect(lines(result, 'keylog.stopped')).toMatchObject([{ level: 'error', why: 'wrong_key' }]);
    expect(await alerts()).toEqual([{ kind: 'key_log_stopped', values: { why: 'wrong_key' } }]);
  });

  it('stands still under another key that signs, says so, and goes on when its own is back', async () => {
    await run();
    const log = new KeyLog(keyLog);
    const before = await log.state();
    const id = await person();
    const other: WorkerKeyLog = { ...keyLog, signer: new StateSigner(newSecrets().signer) };
    const stopped = await run(other);
    expect(stopped.outcome).toBe('completed');
    expect(lines(stopped, 'keylog.stopped')).toMatchObject([{ level: 'error', why: 'wrong_key' }]);
    expect(await alerts()).toEqual([{ kind: 'key_log_stopped', values: { why: 'wrong_key' } }]);
    await expect(log.state()).rejects.toMatchObject({ code: 'stopped' });

    expect(lines(await run(), 'keylog.done')).toMatchObject([{ end: 'quiet', waiting: 0 }]);
    expect((await log.state())?.signer).toBe(before?.signer);
    expect(await log.lookup({ type: 'account', account: id })).not.toBeNull();
  });

  it('stands still beside a wrong row of what was shown, and goes on when that is gone', async () => {
    await person();
    await run();
    const wrong = sql`update chat_log_seen set root = decode(repeat('ab', 32), 'hex')`;
    await db().execute(wrong);
    expect(lines(await run(), 'keylog.stopped')).toMatchObject([{ why: 'unproven' }]);
    expect(lines(await run(), 'keylog.stopped')).toMatchObject([{ why: 'unproven' }]);
    expect(await alerts()).toEqual([{ kind: 'key_log_stopped', values: { why: 'unproven' } }]);
    await db().execute(sql`delete from chat_log_seen`);
    expect(lines(await run(), 'keylog.done')).toMatchObject([{ end: 'quiet', waiting: 0 }]);
    expect((await new KeyLog(keyLog).state())?.state.epoch).toBe(1);
    expect(await db().$count(chatLogSeen)).toBe(1);
  });

  it('says that names wait too long, but not for the time before the log was begun', async () => {
    await person();
    const old = () =>
      db().execute(
        sql`update chat_log_names set wanted_at = now() - interval '75 minutes' where wanted is not null`,
      );
    await old();
    const busy = { ...keyLog, pool: pausedPool(keyLog) };
    // Switched on a minute ago: what waited before that is nobody's fault.
    const begun = await run(busy);
    expect(lines(begun, 'keylog.done')).toMatchObject([{ end: 'busy', waiting: 2 }]);
    expect(await alerts()).toEqual([]);

    clock.advance(90 * 60_000);
    await run();
    expect(await alerts()).toEqual([]);
    await db().update(chatIdentities).set({ listNumber: 2 });
    await old();
    await run(busy);
    expect(await alerts()).toEqual([
      { kind: 'key_log_late', values: { waiting: 1, minutes: 75, signedMinutes: 0 } },
    ]);
    // Nobody signed for three hours.
    await run();
    clock.advance(3 * 3_600_000);
    await run(busy);
    expect(await alerts()).toEqual([
      { kind: 'key_log_late', values: { waiting: 0, minutes: 0, signedMinutes: 180 } },
    ]);
  });

  it('fails while the bucket refuses, and says besides that the log is behind', async () => {
    await run();
    const { bucket, ...rest } = await getTestBucket('backups');
    const storage = { backups: { ...rest, bucket: `${bucket}-that-is-not-there` } };
    const refused = () => runJob(keyLogRun, {}, { clock, keyLog, storage });
    expect((await refused()).outcome).toBe('failed');
    expect(await alerts()).toEqual([]);
    clock.advance(3 * 3_600_000);
    expect((await refused()).outcome).toBe('failed');
    expect(await alerts()).toEqual([
      { kind: 'key_log_late', values: { waiting: 0, minutes: 0, signedMinutes: 180 } },
    ]);
  });

  it('says that the log is behind also when the database of the log refuses', async () => {
    await run();
    const pool = { connect: () => Promise.reject(new Error('refused')) };
    const refused = () => runJob(keyLogRun, {}, { clock, keyLog: { ...keyLog, pool } });
    expect((await refused()).outcome).toBe('failed');
    expect(await alerts()).toEqual([]);
    await db().execute(sql`update chat_log_seen set seen_at = seen_at - interval '3 hours'`);
    expect((await refused()).outcome).toBe('failed');
    const [alert] = await alerts();
    expect(alert).toMatchObject({ kind: 'key_log_late', values: { waiting: 0, minutes: 0 } });
    expect(alert).toHaveProperty('values.signedMinutes', expect.closeTo(180, -1));
  });

  it('says that the database is behind the log, and ends saying it when that is over', async () => {
    const id = await person();
    await db().update(chatIdentities).set({ listNumber: 5 });
    await run();
    await db().update(chatIdentities).set({ listNumber: 3 });
    const result = await run();
    expect(lines(result, 'keylog.done')).toMatchObject([{ waiting: 0, refused: 1 }]);
    expect(await alerts()).toEqual([{ kind: 'key_log_refused', values: { count: 1 } }]);
    // The same name a day later, when nobody came back with its list: told once is enough.
    await db().execute(
      sql`update chat_log_names set refused_at = now() - interval '25 hours' where refused is not null`,
    );
    expect(lines(await run(), 'keylog.done')).toMatchObject([{ refused: 1 }]);
    expect(await alerts()).toEqual([]);
    await db().update(chatIdentities).set({ listNumber: 6 });
    await run();
    expect(await alerts()).toEqual([]);
    await db().delete(users).where(eq(users.id, id));
    await run();
    expect(await db().$count(chatLogNames)).toBe(0);
  });
});

type Asked = { query(text: string): Promise<{ rows: unknown[] }> };

/** The pool of a process that never gets the log's lock: another one holds it all the time. */
function pausedPool({ pool }: WorkerKeyLog): WorkerKeyLog['pool'] {
  return {
    connect: async () => {
      const client = await pool.connect();
      return {
        query: (text, values) =>
          text.includes('FOR UPDATE NOWAIT')
            ? Promise.reject(Object.assign(new Error('locked'), { code: '55P03' }))
            : client.query(text, values),
        release: (error) => {
          client.release(error);
        },
      };
    },
  };
}

it('the log\u2019s one connection comes out of the worker\u2019s ten', async () => {
  expect(createWorkerKeyLog({ keyLog: null })).toBeNull();
  const { names, signer } = newSecrets();
  const env = testWorkerEnv({ KEY_LOG_NAME_SECRET: names, KEY_LOG_SIGNING_KEY: signer });
  const log = createWorkerKeyLog(env);
  expect(log?.olderSigners).toEqual([]);
  const most = (pool: unknown): number => (pool as { options: { max: number } }).options.max;
  expect(most(log?.pool) + most(createWorkerPool(env))).toBe(10);
  expect(most(createWorkerPool(testWorkerEnv()))).toBe(10);
  await log?.end();
});
