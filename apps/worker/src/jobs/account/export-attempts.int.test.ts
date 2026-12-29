import { ReadStream, existsSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { DeleteObjectsCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { dataExportAttempts, dataExports, markAccountDeleting, users } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  captureLogs,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertConversation,
  insertDataExport,
  insertMessage,
  insertPost,
  insertUser,
  listTestKeys,
  noJobs,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { exportKey, exportUserPrefix } from '@citizenrun/shared/storage';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Bucket } from '../../lib/storage.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { RunJobOverrides, RunJobResult } from '../../testing/job.ts';
import { cleanupRetention } from '../cleanup/retention.ts';
import { accountExport } from './export.ts';

// J-account.export: no private file without an owner. Every file under exports/ is the file of a
// ready export or stands in data_export_attempts, whatever fails and whenever; what stands there is
// deleted until the store has confirmed it, and the file of the ready export never is.

const HOUR_MS = 60 * 60 * 1000;
const FINAL = { retryCount: 2 };

type Scene = { userId: string; exportId: string; clock: FakeClock };

async function scene(): Promise<Scene> {
  const user = await insertUser(getTestDb());
  const row = await insertDataExport(getTestDb(), { userId: user.id, status: 'queued' });
  return { userId: user.id, exportId: row.id, clock: new FakeClock() };
}

function run(s: Scene, overrides: RunJobOverrides = {}): Promise<RunJobResult> {
  return runJob(accountExport, { exportId: s.exportId }, { clock: s.clock, ...overrides });
}

function clean(s: Scene, overrides: RunJobOverrides = {}): Promise<RunJobResult> {
  return runJob(cleanupRetention, { scope: 'hourly' }, { clock: s.clock, ...overrides });
}

async function files(s: Scene): Promise<string[]> {
  return listTestKeys('media', exportUserPrefix(s.userId));
}

async function exportOf(s: Scene): Promise<{ status: string; objectKey: string | null }> {
  const [row] = await getTestDb()
    .select({ status: dataExports.status, objectKey: dataExports.objectKey })
    .from(dataExports)
    .where(eq(dataExports.id, s.exportId));
  if (row === undefined) {
    throw new Error('The export row is gone.');
  }
  return row;
}

async function attempts(): Promise<string[]> {
  const rows = await getTestDb()
    .select({ key: dataExportAttempts.objectKey })
    .from(dataExportAttempts);
  return rows.map((row) => row.key).sort();
}

async function readyNotices(s: Scene): Promise<number> {
  const jobs = await peekQueue('notify.event');
  return jobs.filter((job) => JSON.stringify(job).includes(s.exportId)).length;
}

type Send = (command: unknown, options?: unknown) => Promise<unknown>;

/** The media bucket with `around` in the way of every call. */
async function bucketWith(
  around: (command: unknown, send: () => Promise<unknown>) => Promise<unknown>,
): Promise<Bucket> {
  const media = await getTestBucket('media');
  const real = media.client.send.bind(media.client) as Send;
  const client = new Proxy(media.client, {
    get(target, property, receiver): unknown {
      return property === 'send'
        ? (command: unknown, options?: unknown) => around(command, () => real(command, options))
        : (Reflect.get(target, property, receiver) as unknown);
    },
  });
  return { client, bucket: media.bucket };
}

const refusesDeletes = (): Promise<Bucket> =>
  bucketWith((command, send) => {
    if (command instanceof DeleteObjectsCommand) {
      throw new Error('store unavailable');
    }
    return send();
  });

/** The database whose writing transactions fail: before the commit, or after it, when only the answer is lost. */
function failingDb(when: 'before_commit' | 'after_commit'): Db {
  const db = getTestDb();
  return new Proxy(db, {
    get(target, property, receiver): unknown {
      if (property !== 'transaction') {
        const value = Reflect.get(target, property, receiver) as unknown;
        return typeof value === 'function' ? (value.bind(target) as unknown) : value;
      }
      const transaction: Db['transaction'] = async (work, config) => {
        // The reads of the file are done before anything here is at stake.
        if (config?.accessMode === 'read only') {
          return target.transaction(work, config);
        }
        const answer = await target.transaction(async (tx) => {
          const result = await work(tx);
          if (when === 'before_commit') {
            throw new Error('connection lost');
          }
          return result;
        }, config);
        if (when === 'after_commit') {
          throw new Error('connection lost');
        }
        return answer;
      };
      return transaction;
    },
  });
}

beforeEach(async () => {
  await resetStorage();
  captureLogs().clear();
});

describe('the files of an export', () => {
  it('a finished export has its file and nothing else', async () => {
    const s = await scene();
    expect((await run(s)).outcome).toBe('completed');
    const row = await exportOf(s);
    expect(row.status).toBe('ready');
    expect(await files(s)).toEqual([row.objectKey]);
    expect(await attempts()).toEqual([]);
  });

  it('a file is written down before it is uploaded', async () => {
    const s = await scene();
    const seen: { key: unknown; written: string[] }[] = [];
    const media = await bucketWith(async (command, send) => {
      if (command instanceof PutObjectCommand) {
        seen.push({ key: command.input.Key, written: await attempts() });
      }
      return send();
    });
    expect((await run(s, { media })).outcome).toBe('completed');
    expect(seen).toHaveLength(1);
    expect(seen[0]?.written).toEqual([seen[0]?.key]);
  });

  it('the file waits for its upload where no one else can read it, and is gone after', async () => {
    const s = await scene();
    const seen: { path: string; mode: number }[] = [];
    const media = await bucketWith((command, send) => {
      if (command instanceof PutObjectCommand && command.input.Body instanceof ReadStream) {
        const path = String(command.input.Body.path);
        seen.push({ path, mode: statSync(path).mode & 0o777 });
      }
      return send();
    });
    expect((await run(s, { media })).outcome).toBe('completed');
    expect(seen.map((file) => file.mode)).toEqual([0o600]);
    expect(existsSync(dirname(seen[0]?.path ?? ''))).toBe(false);
  });

  it('a deletion asked for while the file is written stops it: nothing is uploaded', async () => {
    const s = await scene();
    const friend = await insertUser(getTestDb());
    const conversation = await insertConversation(getTestDb(), { users: [s.userId, friend.id] });
    await insertMessage(getTestDb(), { conversationId: conversation.id, senderId: friend.id });
    await insertPost(getTestDb(), { authorId: s.userId });
    let uploads = 0;
    const media = await bucketWith((command, send) => {
      uploads += command instanceof PutObjectCommand ? 1 : 0;
      return send();
    });
    // The posts are read in a transaction; the first of the run is theirs.
    const db = getTestDb();
    let asked = false;
    const deleting = new Proxy(db, {
      get(target, property, receiver): unknown {
        if (property !== 'transaction') {
          const value = Reflect.get(target, property, receiver) as unknown;
          return typeof value === 'function' ? (value.bind(target) as unknown) : value;
        }
        const transaction: Db['transaction'] = async (work, config) => {
          if (!asked) {
            asked = true;
            await target.transaction((tx) => markAccountDeleting(tx, s.userId, noJobs));
          }
          return target.transaction(work, config);
        };
        return transaction;
      },
    });
    expect((await run(s, { media, db: deleting })).outcome).toBe('completed');
    expect((await exportOf(s)).status).toBe('failed');
    expect(uploads).toBe(0);
    expect(await attempts()).toEqual([]);
  });

  for (const last of [false, true]) {
    it(`an error before the commit leaves no file (${last ? 'last' : 'first'} attempt)`, async () => {
      const s = await scene();
      const result = await run(s, { db: failingDb('before_commit'), ...(last ? FINAL : {}) });
      expect(result.outcome).toBe('failed');
      expect((await exportOf(s)).status).toBe(last ? 'failed' : 'queued');
      expect(await files(s)).toEqual([]);
      expect(await attempts()).toEqual([]);
      expect(await readyNotices(s)).toBe(0);
    });
  }

  it('an error of the notice leaves no file, and the next attempt succeeds', async () => {
    const s = await scene();
    const enqueue: RunJobOverrides['enqueue'] = () => Promise.reject(new Error('no queue'));
    expect((await run(s, { enqueue })).outcome).toBe('failed');
    expect(await files(s)).toEqual([]);
    expect((await run(s, { retryCount: 1 })).outcome).toBe('completed');
    expect(await files(s)).toEqual([(await exportOf(s)).objectKey]);
    expect(await readyNotices(s)).toBe(1);
  });

  it('an upload whose answer is lost leaves no file', async () => {
    const s = await scene();
    const media = await bucketWith(async (command, send) => {
      const answer = await send();
      if (command instanceof PutObjectCommand) {
        throw new Error('connection lost');
      }
      return answer;
    });
    expect((await run(s, { media, ...FINAL })).outcome).toBe('failed');
    expect((await exportOf(s)).status).toBe('failed');
    expect(await files(s)).toEqual([]);

    // The store may finish such an upload after the delete: the row stays, and the file goes again.
    const [key] = await attempts();
    await putTestObject('media', key ?? '', new TextEncoder().encode('{}'), 'application/json');
    s.clock.advance(HOUR_MS);
    expect((await clean(s)).outcome).toBe('completed');
    expect(await files(s)).toEqual([]);
    expect(await attempts()).toEqual([]);
  });

  it('a commit whose answer is lost keeps its file', async () => {
    const s = await scene();
    const result = await run(s, { db: failingDb('after_commit'), ...FINAL });
    expect(result.outcome).toBe('completed');
    const row = await exportOf(s);
    expect(row.status).toBe('ready');
    expect(await files(s)).toEqual([row.objectKey]);
    expect(await attempts()).toEqual([]);

    // Run again, and swept long after every lease: the file stays for its day, the notice is one.
    expect((await run(s)).outcome).toBe('completed');
    s.clock.advance(23 * HOUR_MS);
    expect((await clean(s)).outcome).toBe('completed');
    expect(await files(s)).toEqual([row.objectKey]);
    expect(await readyNotices(s)).toBe(1);
  });

  it('a file the store will not delete is tried again until it is gone', async () => {
    const s = await scene();
    const media = await refusesDeletes();
    const failed = await run(s, { db: failingDb('before_commit'), media, ...FINAL });
    expect(failed.outcome).toBe('failed');
    expect((await exportOf(s)).status).toBe('failed');
    const left = await files(s);
    expect(left).toHaveLength(1);
    expect(await attempts()).toEqual(left);

    // The job has stopped trying; the hourly run goes on, and says that it could not.
    expect((await clean(s, { media })).outcome).toBe('failed');
    expect(await attempts()).toEqual(left);
    expect((await clean(s)).outcome).toBe('completed');
    expect(await files(s)).toEqual([]);
    expect(await attempts()).toEqual([]);
  });

  it('a file of a worker that died goes once its time is over', async () => {
    const s = await scene();
    const key = `${exportUserPrefix(s.userId)}${s.exportId}/${newId()}.json`;
    await getTestDb()
      .insert(dataExportAttempts)
      .values({
        id: newId(),
        exportId: s.exportId,
        objectKey: key,
        leaseEndsAt: new Date(s.clock.now().getTime() + HOUR_MS),
      });
    await putTestObject('media', key, new TextEncoder().encode('{}'), 'application/json');

    expect((await clean(s)).outcome).toBe('completed');
    expect(await files(s)).toEqual([key]);

    // The next attempt is made meanwhile, and its file is not touched by the sweep.
    expect((await run(s, { retryCount: 1 })).outcome).toBe('completed');
    const { objectKey } = await exportOf(s);
    s.clock.advance(HOUR_MS + 1);
    expect((await clean(s)).outcome).toBe('completed');
    expect(await files(s)).toEqual([objectKey]);
    expect(await attempts()).toEqual([]);
  });

  it('two workers at once: one file, one notice', async () => {
    const s = await scene();
    // Both have uploaded before either goes on.
    let uploaded = 0;
    let go: () => void = () => undefined;
    const both = new Promise<void>((resolve) => {
      go = resolve;
    });
    const media = await bucketWith(async (command, send) => {
      const answer = await send();
      if (command instanceof PutObjectCommand) {
        uploaded += 1;
        if (uploaded === 2) {
          go();
        }
        await both;
      }
      return answer;
    });
    const results = await Promise.all([run(s, { media }), run(s, { media, retryCount: 1 })]);
    expect(results.map((result) => result.outcome)).toEqual(['completed', 'completed']);
    const row = await exportOf(s);
    expect(row.status).toBe('ready');
    expect(await files(s)).toEqual([row.objectKey]);
    expect(await attempts()).toEqual([]);
    expect(await readyNotices(s)).toBe(1);
  });

  it('an attempt that was swept while it uploaded cannot win, and leaves no file', async () => {
    const s = await scene();
    const media = await bucketWith(async (command, send) => {
      if (command instanceof PutObjectCommand) {
        const later = new FakeClock(new Date(s.clock.now().getTime() + 2 * HOUR_MS));
        expect((await clean({ ...s, clock: later })).outcome).toBe('completed');
        expect(await attempts()).toEqual([]);
      }
      return send();
    });
    expect((await run(s, { media })).outcome).toBe('failed');
    expect(await exportOf(s)).toEqual({ status: 'queued', objectKey: null });
    expect(await files(s)).toEqual([]);
    expect((await run(s, { retryCount: 1 })).outcome).toBe('completed');
    expect(await files(s)).toEqual([(await exportOf(s)).objectKey]);
  });

  it('the account is gone when the upload ends', async () => {
    const s = await scene();
    const media = await bucketWith(async (command, send) => {
      if (command instanceof PutObjectCommand) {
        await getTestDb().delete(users).where(eq(users.id, s.userId));
        expect(await attempts()).toEqual([command.input.Key]);
      }
      return send();
    });
    expect((await run(s, { media })).outcome).toBe('completed');
    expect(await files(s)).toEqual([]);
    expect(await attempts()).toEqual([]);
  });

  it('the export of an account being deleted takes the files of earlier attempts with it', async () => {
    const s = await scene();
    // One of this version whose worker died, one of the version before.
    const lost = `${exportUserPrefix(s.userId)}${s.exportId}/${newId()}.json`;
    await getTestDb()
      .insert(dataExportAttempts)
      .values({
        id: newId(),
        exportId: s.exportId,
        objectKey: lost,
        leaseEndsAt: new Date(s.clock.now().getTime() + HOUR_MS),
      });
    for (const key of [lost, exportKey(s.userId, s.exportId)]) {
      await putTestObject('media', key, new TextEncoder().encode('{}'), 'application/json');
    }
    await getTestDb().transaction((tx) => markAccountDeleting(tx, s.userId, noJobs));
    expect((await run(s)).outcome).toBe('completed');
    expect((await exportOf(s)).status).toBe('failed');
    expect(await files(s)).toEqual([]);
    // Its worker may still be uploading, so the row stays until that is over.
    s.clock.advance(HOUR_MS);
    expect((await clean(s)).outcome).toBe('completed');
    expect(await attempts()).toEqual([]);
  });

  it('nothing of it is logged', async () => {
    const s = await scene();
    await run(s, { db: failingDb('before_commit'), media: await refusesDeletes(), ...FINAL });
    const logged = captureLogs()
      .lines.map((line) => line.raw)
      .join('\n');
    expect(logged).toContain('account.export_file_left');
    expect(logged).not.toContain('exports/');
    expect(logged).not.toContain(s.userId);
    expect(await getTestObject('media', (await files(s))[0] ?? '')).not.toBeNull();
  });
});
