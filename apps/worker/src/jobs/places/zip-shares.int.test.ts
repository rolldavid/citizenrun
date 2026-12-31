import { gzipSync } from 'node:zlib';
import {
  captureLogs,
  getTestDb,
  insertDistrict,
  insertJurisdiction,
  insertZipDistricts,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { ZIP_SHARES_KEY } from '@citizenrun/shared';
import type { ZipShare } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import { zipSharesLoadJob } from './zip-shares.ts';

// J-zip-shares.load over two districts of the database and one it does not hold.

const A = 'a'.repeat(16);
const B = 'b'.repeat(16);
const ids = new Map<string, string>();

async function store(content: string | readonly ZipShare[]): Promise<void> {
  const text =
    typeof content === 'string'
      ? content
      : content.map((row) => `${JSON.stringify(row)}\n`).join('');
  await putTestObject('data', ZIP_SHARES_KEY, gzipSync(text), 'application/gzip');
}

async function load(): Promise<string> {
  return (await runJob(zipSharesLoadJob, {})).outcome;
}

async function rows(): Promise<string[]> {
  const found = await getTestDb().execute<{ line: string }>(
    sql`select z.zip || ' ' || d.source_key || ' ' || z.share || ' ' || left(z.outline, 1) as line
        from zip_districts z join districts d on d.id = z.district_id order by line`,
    'objects',
  );
  return found.map((row) => row.line);
}

function lastLine(event: string): Record<string, unknown> | undefined {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .at(-1)?.parsed;
}

describe('J-zip-shares.load', () => {
  beforeEach(async () => {
    await resetStorage();
    const db = getTestDb();
    const jurisdictionId = (await insertJurisdiction(db, { state: 'ZZ' })).id;
    for (const sourceKey of ['county:99001', 'place:9900001']) {
      ids.set(sourceKey, (await insertDistrict(db, { jurisdictionId, sourceKey })).id);
    }
  });

  // Two districts the database holds, and one it does not.
  const FILE: readonly ZipShare[] = [
    { zip: '99001', district: 'county:99001', outline: A, share: 1 },
    { zip: '99001', district: 'place:9900001', outline: B, share: 0.25 },
    { zip: '99001', district: 'place:9900009', outline: B, share: 0.5 },
  ];
  const WRITTEN = ['99001 county:99001 1 a', '99001 place:9900001 0.25 b'];

  it('writes what the file says, and leaves out a district the database does not hold', async () => {
    await store(FILE);
    expect(await load()).toBe('completed');
    expect(await rows()).toEqual(WRITTEN);
    expect(lastLine('zip_shares.loaded')).toMatchObject({ rows: 3, written: 2, removed: 0 });
  });

  it('is idempotent', async () => {
    await store(FILE);
    await load();
    expect(await load()).toBe('completed');
    expect(await rows()).toEqual(WRITTEN);
    expect(lastLine('zip_shares.loaded')).toMatchObject({ rows: 3, written: 0, removed: 0 });
  });

  it('takes over a new share and a new outline, and removes what the file no longer has', async () => {
    const db = getTestDb();
    await insertZipDistricts(db, '99001', [
      { districtId: ids.get('county:99001') ?? '', share: 1 },
      { districtId: ids.get('place:9900001') ?? '', share: 0.25 },
    ]);
    await store([{ zip: '99001', district: 'county:99001', outline: B, share: 0.75 }]);
    expect(await load()).toBe('completed');
    expect(await rows()).toEqual(['99001 county:99001 0.75 b']);
    expect(lastLine('zip_shares.loaded')).toMatchObject({ written: 1, removed: 1 });
  });

  it('changes nothing without a file, with an empty one and with one that does not parse', async () => {
    await insertZipDistricts(getTestDb(), '99001', [
      { districtId: ids.get('county:99001') ?? '', share: 1 },
    ]);
    const before = await rows();
    expect(before).toHaveLength(1);

    expect(await load()).toBe('completed');
    expect(lastLine('zip_shares.absent')).toBeDefined();
    for (const text of ['', '{"zip":"99001"}\n']) {
      await store(text);
      await load();
      expect(await rows()).toEqual(before);
    }
    await putTestObject(
      'data',
      ZIP_SHARES_KEY,
      new TextEncoder().encode('not gzip'),
      'application/gzip',
    );
    await load();
    expect(await rows()).toEqual(before);
    expect(lastLine('zip_shares.loaded')).toBeUndefined();
  });
});
