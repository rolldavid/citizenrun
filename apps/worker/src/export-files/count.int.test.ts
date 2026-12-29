import { dataExportAttempts } from '@citizenrun/db';
import {
  getTestBucket,
  getTestDb,
  insertDataExport,
  insertUser,
  listTestKeys,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { exportAttemptKey, exportKey } from '@citizenrun/shared/storage';
import { beforeEach, describe, expect, it } from 'vitest';
import { EXPORT_FILE_KINDS, countExportFiles } from './count.ts';
import type { ExportFileCounts } from './count.ts';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

beforeEach(async () => {
  await resetStorage();
});

// The objects are written now, so a later instant makes them older.
async function countIn(ms: number): Promise<ExportFileCounts> {
  return countExportFiles({
    db: getTestDb(),
    media: await getTestBucket('media'),
    now: new Date(Date.now() + ms),
  });
}

describe('countExportFiles', () => {
  it('counts nothing in an empty bucket', async () => {
    const counts = await countIn(0);
    for (const kind of EXPORT_FILE_KINDS) {
      expect(counts[kind]).toMatchObject({ files: 0, oldestHours: null });
    }
  });

  it('tells the files apart by their rows, names none of them and changes nothing', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const row = (status: 'ready' | 'queued' | 'failed') =>
      insertDataExport(db, { userId: user.id, status });
    const ready = await row('ready');
    const queued = await row('queued');
    const failed = await row('failed');
    const attempt = exportAttemptKey(user.id, queued.id, newId());
    await db.insert(dataExportAttempts).values({
      id: newId(),
      exportId: queued.id,
      objectKey: attempt,
      leaseEndsAt: new Date(Date.now() + HOUR_MS),
    });
    const keys = [
      ready.objectKey ?? '',
      attempt,
      exportKey(user.id, queued.id),
      exportKey(user.id, failed.id),
      // Beside a ready export, but not its file.
      exportAttemptKey(user.id, ready.id, newId()),
      exportKey(user.id, newId()),
      exportAttemptKey(user.id, newId(), newId()),
      `exports/${user.id}/notes.txt`,
      'exports/stray',
    ];
    for (const key of keys) {
      await putTestObject('media', key, new TextEncoder().encode('{}'), 'application/json');
    }
    await putTestObject('media', 'avatars/other', new Uint8Array(2), 'image/jpeg');

    const counts = await countIn(0);
    expect(Object.fromEntries(EXPORT_FILE_KINDS.map((kind) => [kind, counts[kind].files]))).toEqual(
      { ready: 1, attempt: 1, queued: 1, ended: 2, no_row: 2, unknown_name: 2 },
    );
    expect(counts.no_row).toEqual({
      files: 2,
      bytes: 4,
      underOneDay: 2,
      oneToThirtyDays: 0,
      overThirtyDays: 0,
      oldestHours: 0,
    });
    expect(JSON.stringify(counts)).not.toMatch(/[0-9a-f]{8}-|exports\//);
    expect(await listTestKeys('media', 'exports/')).toEqual([...keys].sort());
  });

  it('gives the ages', async () => {
    const user = await insertUser(getTestDb());
    await putTestObject(
      'media',
      exportKey(user.id, newId()),
      new Uint8Array(1),
      'application/json',
    );
    expect((await countIn(2 * DAY_MS)).no_row).toMatchObject({
      underOneDay: 0,
      oneToThirtyDays: 1,
      oldestHours: 48,
    });
    expect((await countIn(31 * DAY_MS)).no_row).toMatchObject({
      oneToThirtyDays: 0,
      overThirtyDays: 1,
    });
  });
});
