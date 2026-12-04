import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { SnapshotSidecarSchema } from '../crawlers/archiver.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import {
  FilingSidecarSchema,
  listRawSnapshots,
  newestArchivedSnapshot,
  putRawSnapshot,
  rawSnapshotKey,
  readRawBody,
  recordRawSnapshot,
} from './raw-snapshot.ts';

const URL = 'https://example.test/fixture-list';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

async function keysOf(bucket: DataBucket): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list('')) {
    out.push(info.key);
  }
  return out.sort();
}

async function data(): Promise<DataBucket> {
  return (await getTestBucket('data')).bucket;
}

/** An archiver sidecar marked unchanged: its body was the previous snapshot's and is not stored. */
async function unchangedSidecar(bucket: DataBucket, day: string, hhmmss: string, text: string) {
  await bucket.putJson(
    bucketKeys.rawFilingsSidecar('ZZ', day, 'zz-fixture', hhmmss),
    {
      url: URL,
      fetched_at: `${day}T${hhmmss.slice(0, 2)}:${hhmmss.slice(2, 4)}:${hhmmss.slice(4)}.000Z`,
      status: 200,
      etag: null,
      last_modified: null,
      sha256: sha(text),
      bytes: Buffer.byteLength(text),
      unchanged: true,
    },
    SnapshotSidecarSchema,
  );
}

beforeEach(async () => {
  await resetStorage();
});

describe('raw snapshots', () => {
  it('keys a body by state, UTC day, source and time', () => {
    expect(rawSnapshotKey('ZZ', 'zz-fixture', new Date('2027-05-04T09:29:07.123Z'), 'csv')).toBe(
      'raw/filings/ZZ/2027-05-04/zz-fixture/092907Z.csv',
    );
    expect(() =>
      rawSnapshotKey('ZZ', 'zz-fixture', new Date('2027-05-04T09:29:07Z'), 'json'),
    ).toThrow(RangeError);
  });

  it('writes the body and a sidecar in the archiver layout and fields, with parts when given', async () => {
    const bucket = await data();
    const plain = await putRawSnapshot(bucket, {
      state: 'ZZ',
      source: 'zz-fixture',
      now: new Date('2027-05-04T09:29:07.000Z'),
      ext: 'csv',
      body: Buffer.from('Name\nFixture Person\n'),
      url: URL,
      status: 200,
    });
    expect(plain).toEqual({
      bodyKey: 'raw/filings/ZZ/2027-05-04/zz-fixture/092907Z.csv',
      fetchedAt: '2027-05-04T09:29:07.000Z',
      url: URL,
      sha256: sha('Name\nFixture Person\n'),
      etag: null,
      lastModified: null,
    });
    expect(Buffer.from(await readRawBody(bucket, plain.bodyKey)).toString()).toBe(
      'Name\nFixture Person\n',
    );
    const sidecar = await bucket.getJson(
      'raw/filings/ZZ/2027-05-04/zz-fixture/092907Z.json',
      SnapshotSidecarSchema,
    );
    expect(sidecar).toEqual({
      url: URL,
      fetched_at: '2027-05-04T09:29:07.000Z',
      status: 200,
      etag: null,
      last_modified: null,
      sha256: sha('Name\nFixture Person\n'),
      bytes: 20,
    });

    const combined = await putRawSnapshot(bucket, {
      state: 'ZZ',
      source: 'zz-fixture',
      now: new Date('2027-05-04T10:29:07.000Z'),
      ext: 'csv',
      body: Buffer.from('combined'),
      url: URL,
      status: 200,
      parts: [`${URL}?e=1`, `${URL}?e=2`],
    });
    expect(
      (await bucket.getJson(combined.bodyKey.replace(/\.csv$/, '.json'), FilingSidecarSchema))
        ?.parts,
    ).toEqual([`${URL}?e=1`, `${URL}?e=2`]);
    expect((await keysOf(bucket)).every((key) => key.startsWith('raw/filings/'))).toBe(true);
  });

  it('records the sidecar of a body already downloaded', async () => {
    const bucket = await data();
    const bodyKey = rawSnapshotKey('ZZ', 'zz-fixture', new Date('2027-05-04T09:29:07.000Z'), 'csv');
    const written = await bucket.putBytes(bodyKey, Buffer.from('downloaded'), 'text/csv');
    const snapshot = await recordRawSnapshot(bucket, {
      bodyKey,
      url: URL,
      fetchedAt: '2027-05-04T09:29:07.000Z',
      status: 200,
      etag: '"fixture"',
      lastModified: 'Tue, 04 May 2027 09:00:00 GMT',
      sha256: written.sha256,
      bytes: written.bytes,
    });
    expect(snapshot.etag).toBe('"fixture"');
    expect(
      await bucket.getJson(bodyKey.replace(/\.csv$/, '.json'), SnapshotSidecarSchema),
    ).toMatchObject({ etag: '"fixture"', last_modified: 'Tue, 04 May 2027 09:00:00 GMT' });
  });

  it('lists a day newest first and resolves an unchanged sidecar to the earlier body', async () => {
    const bucket = await data();
    const at = (iso: string, text: string) =>
      putRawSnapshot(bucket, {
        state: 'ZZ',
        source: 'zz-fixture',
        now: new Date(iso),
        ext: 'csv',
        body: Buffer.from(text),
        url: URL,
        status: 200,
      });
    const early = await at('2027-05-03T09:29:00.000Z', 'first list');
    await at('2027-05-04T08:00:00.000Z', 'second list');
    await at('2027-05-04T09:00:00.000Z', 'third list');
    await unchangedSidecar(bucket, '2027-05-04', '100000', 'first list');
    // Another source's body on the same day is not listed.
    await putRawSnapshot(bucket, {
      state: 'ZZ',
      source: 'zz-other',
      now: new Date('2027-05-04T11:00:00.000Z'),
      ext: 'csv',
      body: Buffer.from('other'),
      url: URL,
      status: 200,
    });

    const listed = await listRawSnapshots(bucket, 'ZZ', '2027-05-04', 'zz-fixture');
    expect(listed.map((snapshot) => [snapshot.fetchedAt, snapshot.sha256])).toEqual([
      ['2027-05-04T10:00:00.000Z', sha('first list')],
      ['2027-05-04T09:00:00.000Z', sha('third list')],
      ['2027-05-04T08:00:00.000Z', sha('second list')],
    ]);
    expect(listed[0]?.bodyKey).toBe(early.bodyKey);
    expect(listed[0]?.parts).toBeNull();
    expect(await listRawSnapshots(bucket, 'ZZ', '2027-05-05', 'zz-fixture')).toEqual([]);

    const newest = await newestArchivedSnapshot(bucket, 'ZZ', 'zz-fixture');
    expect(newest?.bodyKey).toBe(early.bodyKey);
    expect(await newestArchivedSnapshot(bucket, 'ZZ', 'zz-absent')).toBeNull();
    expect((await keysOf(bucket)).every((key) => key.startsWith('raw/filings/'))).toBe(true);
  });

  it('skips an unchanged sidecar whose body cannot be found within 400 days', async () => {
    const bucket = await data();
    await putRawSnapshot(bucket, {
      state: 'ZZ',
      source: 'zz-fixture',
      now: new Date('2026-01-01T09:00:00.000Z'),
      ext: 'csv',
      body: Buffer.from('old list'),
      url: URL,
      status: 200,
    });
    await unchangedSidecar(bucket, '2027-05-04', '100000', 'old list');
    expect(await listRawSnapshots(bucket, 'ZZ', '2027-05-04', 'zz-fixture')).toEqual([]);
  });
});
