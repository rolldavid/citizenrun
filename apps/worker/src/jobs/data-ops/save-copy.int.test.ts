import { createHash } from 'node:crypto';
import { CopyObjectCommand } from '@aws-sdk/client-s3';
import { dataOwnerUploads } from '@citizenrun/db';
import {
  captureLogs,
  getTestBucket,
  getTestDb,
  getTestObject,
  listTestKeys,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { OwnerSaveSidecarSchema, newId } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Bucket } from '../../lib/storage.ts';
import { runJob } from '../../testing/job.ts';
import { dataOpsSaveCopy, saveExtension, uploadSaveKeys } from './save-copy.ts';

const NOW = new Date('2027-01-11T12:00:00.000Z');
const COMPLETED = new Date('2027-01-11T11:59:00.000Z');
const BODY = new TextEncoder().encode('%PDF-1.4 fixture saved roster\n');

type UploadState = { completed?: boolean; declaredBytes?: number; fileName?: string };

async function insertUpload(state: UploadState = {}): Promise<{ id: string; mediaKey: string }> {
  const id = newId();
  const mediaKey = `owner-saves/u-${id}.pdf`;
  await getTestDb()
    .insert(dataOwnerUploads)
    .values({
      id,
      folder: 'zz-courts',
      fileName: state.fileName ?? 'Fixture Roster.PDF',
      contentType: 'application/pdf',
      declaredBytes: state.declaredBytes ?? BODY.byteLength,
      mediaKey,
      createdAt: new Date(COMPLETED.getTime() - 60_000),
      completedAt: state.completed === false ? null : COMPLETED,
    });
  return { id, mediaKey };
}

async function uploadRow(id: string) {
  const [row] = await getTestDb()
    .select()
    .from(dataOwnerUploads)
    .where(eq(dataOwnerUploads.id, id));
  return row;
}

// A name the store refuses, so neither a read nor a write can reach it.
async function missingDataBucket(): Promise<Bucket> {
  const data = await getTestBucket('data');
  return { client: data.client, bucket: `${data.bucket}_gone` };
}

describe('J-data-ops.save-copy', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  it('copied and removed', async () => {
    const upload = await insertUpload();
    await putTestObject('media', upload.mediaKey, BODY, 'application/pdf');
    const clock = new FakeClock(NOW);
    const result = await runJob(dataOpsSaveCopy, { uploadId: upload.id }, { clock });
    expect(result.outcome).toBe('completed');

    const fileKey = `owner-saves/zz-courts/u-${upload.id}.pdf`;
    const sidecarKey = `owner-saves/zz-courts/u-${upload.id}.meta.json`;
    expect(await listTestKeys('data', 'owner-saves/')).toEqual([sidecarKey, fileKey].sort());
    expect(await getTestObject('data', fileKey)).toEqual(BODY);
    const sha256 = createHash('sha256').update(BODY).digest('hex');
    const sidecarBytes = await getTestObject('data', sidecarKey);
    const sidecar = OwnerSaveSidecarSchema.parse(
      JSON.parse(new TextDecoder().decode(sidecarBytes ?? new Uint8Array())),
    );
    expect(sidecar).toEqual({
      version: 1,
      save_id: `u-${upload.id}`,
      folder: 'zz-courts',
      name: 'Fixture Roster.PDF',
      sha256,
      bytes: BODY.byteLength,
      content_type: 'application/pdf',
      saved_at: COMPLETED.toISOString(),
      via: 'upload',
    });
    expect(await uploadRow(upload.id)).toMatchObject({
      copiedAt: NOW,
      dataKey: fileKey,
      sha256,
      bytes: BODY.byteLength,
      failedReason: null,
    });
    expect(await getTestObject('media', upload.mediaKey)).toBeNull();
    // Deleted through the media trash (OPS-media-trash).
    expect(await getTestObject('media', `trash/2027-01-11/${upload.mediaKey}`)).toEqual(BODY);

    // A second send finds it copied and does nothing.
    const again = await runJob(dataOpsSaveCopy, { uploadId: upload.id }, { clock });
    expect(again.outcome).toBe('completed');
    expect(await uploadRow(upload.id)).toMatchObject({ copiedAt: NOW });
  });

  it('is idempotent', async () => {
    const upload = await insertUpload();
    await putTestObject('media', upload.mediaKey, BODY, 'application/pdf');
    const clock = new FakeClock(NOW);
    expect((await runJob(dataOpsSaveCopy, { uploadId: upload.id }, { clock })).outcome).toBe(
      'completed',
    );
    const copied = await uploadRow(upload.id);
    const later = new FakeClock(new Date(NOW.getTime() + 60_000));
    const again = await runJob(
      dataOpsSaveCopy,
      { uploadId: upload.id },
      { clock: later, retryCount: 1 },
    );
    expect(again.outcome).toBe('completed');
    expect(await uploadRow(upload.id)).toEqual(copied);
    expect(await listTestKeys('data', 'owner-saves/')).toHaveLength(2);
  });

  it('a media object left by a failed delete is deleted by the next run', async () => {
    const upload = await insertUpload();
    await putTestObject('media', upload.mediaKey, BODY, 'application/pdf');
    const media = await getTestBucket('media');
    // Every media call but the copy into the trash reaches the store.
    const client = new Proxy(media.client, {
      get(target, property): unknown {
        if (property !== 'send') {
          return Reflect.get(target, property, target);
        }
        return (command: unknown, options: unknown): unknown =>
          command instanceof CopyObjectCommand
            ? Promise.reject(new Error('fixture trash copy failure'))
            : Reflect.apply(target.send.bind(target), target, [command, options]);
      },
    });
    const clock = new FakeClock(NOW);
    const first = await runJob(
      dataOpsSaveCopy,
      { uploadId: upload.id },
      { clock, storage: { media: { client, bucket: media.bucket } } },
    );
    expect(first.outcome).toBe('failed');
    const copied = await uploadRow(upload.id);
    expect(copied).toMatchObject({ copiedAt: NOW, failedReason: null });
    expect(await getTestObject('media', upload.mediaKey)).toEqual(BODY);

    const second = await runJob(
      dataOpsSaveCopy,
      { uploadId: upload.id },
      { clock: new FakeClock(new Date(NOW.getTime() + 60_000)), retryCount: 1 },
    );
    expect(second.outcome).toBe('completed');
    expect(await getTestObject('media', upload.mediaKey)).toBeNull();
    expect(await getTestObject('media', `trash/2027-01-11/${upload.mediaKey}`)).toEqual(BODY);
    expect(await uploadRow(upload.id)).toEqual(copied);
  });

  it('a missing object gives missing', async () => {
    const upload = await insertUpload();
    const result = await runJob(dataOpsSaveCopy, { uploadId: upload.id });
    expect(result.outcome).toBe('completed');
    expect(await uploadRow(upload.id)).toMatchObject({ failedReason: 'missing', copiedAt: null });
    expect(await listTestKeys('data', 'owner-saves/')).toEqual([]);
  });

  it('an object larger than declared gives too_large and is deleted', async () => {
    const upload = await insertUpload({ declaredBytes: BODY.byteLength - 1 });
    await putTestObject('media', upload.mediaKey, BODY, 'application/pdf');
    const clock = new FakeClock(NOW);
    const result = await runJob(dataOpsSaveCopy, { uploadId: upload.id }, { clock });
    expect(result.outcome).toBe('completed');
    expect(await uploadRow(upload.id)).toMatchObject({ failedReason: 'too_large' });
    expect(await getTestObject('media', upload.mediaKey)).toBeNull();
    expect(await getTestObject('media', `trash/2027-01-11/${upload.mediaKey}`)).toEqual(BODY);
    expect(await listTestKeys('data', 'owner-saves/')).toEqual([]);
  });

  it('an upload not completed, or unknown, is left alone', async () => {
    const upload = await insertUpload({ completed: false });
    await putTestObject('media', upload.mediaKey, BODY, 'application/pdf');
    expect((await runJob(dataOpsSaveCopy, { uploadId: upload.id })).outcome).toBe('completed');
    expect((await runJob(dataOpsSaveCopy, { uploadId: newId() })).outcome).toBe('completed');
    expect(await uploadRow(upload.id)).toMatchObject({ copiedAt: null, failedReason: null });
    expect(await getTestObject('media', upload.mediaKey)).toEqual(BODY);
    expect(
      captureLogs()
        .lines.filter((line) => line.parsed.event === 'data_ops.save_copy.skipped')
        .map((line) => line.parsed.reason),
    ).toEqual(['not_pending', 'unknown']);
  });

  it('a store failure is retried, and the last attempt marks copy_failed', async () => {
    const upload = await insertUpload();
    await putTestObject('media', upload.mediaKey, BODY, 'application/pdf');
    const data = await missingDataBucket();
    const first = await runJob(
      dataOpsSaveCopy,
      { uploadId: upload.id },
      { storage: { data }, retryCount: 0 },
    );
    expect(first.outcome).toBe('failed');
    expect(await uploadRow(upload.id)).toMatchObject({ failedReason: null, copiedAt: null });
    const last = await runJob(
      dataOpsSaveCopy,
      { uploadId: upload.id },
      { storage: { data }, retryCount: 2 },
    );
    expect(last.outcome).toBe('failed');
    expect(await uploadRow(upload.id)).toMatchObject({ failedReason: 'copy_failed' });
    // The media object stays for the owner to see; retention never touches a completed upload.
    expect(await getTestObject('media', upload.mediaKey)).toEqual(BODY);
  });

  it('the extension is the lower-case one of the name, else bin', () => {
    expect(saveExtension('Roster.PDF')).toBe('pdf');
    expect(saveExtension('data.tar.gz')).toBe('gz');
    expect(saveExtension('no extension')).toBe('bin');
    expect(saveExtension('trailing space.pdf ')).toBe('bin');
    expect(saveExtension('long.extension9')).toBe('bin');
    expect(uploadSaveKeys({ id: 'x', folder: 'zz', fileName: 'a.CSV' })).toEqual({
      saveId: 'u-x',
      file: 'owner-saves/zz/u-x.csv',
      sidecar: 'owner-saves/zz/u-x.meta.json',
    });
    // A saved JSON file keeps its extension and never takes its sidecar's key.
    expect(uploadSaveKeys({ id: 'x', folder: 'zz', fileName: 'answers.json' })).toEqual({
      saveId: 'u-x',
      file: 'owner-saves/zz/u-x.json',
      sidecar: 'owner-saves/zz/u-x.meta.json',
    });
  });
});
