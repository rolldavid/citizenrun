// `records-dump-check` (PIPE-records-openstates step 1): the pilot states in body order, and the
// new-dump test against the cursor, with the located dump given in place of the range request.
import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { recordsStateKey } from '../lib/bucket.ts';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import { repoRoot } from '../lib/paths.ts';
import { DumpNotFound } from '../sources/openstates-dump/locate.ts';
import type { LocatedDump } from '../sources/openstates-dump/locate.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { dumpCheckLines, runDumpCheck } from './build-dump-check.ts';
import { buildContext } from './build-testing.ts';
import { DumpCursorSchema } from './rows.ts';
import type { DumpCursor } from './rows.ts';

const PILOTS = [
  'NC',
  'WA',
  'TX',
  'LA',
  'VA',
  'AL',
  'AK',
  'AZ',
  'AR',
  'CA',
  'CO',
  'CT',
  'DE',
  'DC',
  'FL',
  'GA',
  'HI',
  'IA',
  'ID',
  'IL',
  'IN',
  'KS',
  'KY',
  'MA',
  'MD',
  'ME',
  'MI',
  'MN',
  'MO',
  'MS',
  'MT',
  'ND',
  'NE',
  'NH',
  'NJ',
  'NM',
  'NV',
  'NY',
  'OH',
  'OK',
  'OR',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'UT',
  'VT',
  'WV',
  'WI',
  'WY',
];
const LOCATED: LocatedDump = {
  month: '2026-12',
  url: 'https://dump.example.test/2026-12-public.pgdump',
  lastModified: 'Tue, 01 Dec 2026 06:00:00 GMT',
  bytes: 1,
};
const bodies = loadRecordsFiles(repoRoot()).bodies ?? [];

async function cursor(bucket: DataBucket, states: DumpCursor['states']): Promise<void> {
  await bucket.putJson(recordsStateKey('dump-cursor.json'), { states }, DumpCursorSchema);
}

function entry(month: string, lastModified: string) {
  return {
    dump_month: month,
    last_modified: lastModified,
    finished_at: '2026-12-02T00:00:00.000Z',
  };
}

async function check(
  bucket: DataBucket,
  locate: () => Promise<LocatedDump> = () => Promise.resolve(LOCATED),
) {
  return runDumpCheck(buildContext(bucket), { bodies, locate });
}

describe('records-dump-check', () => {
  it('prints new and the pilot states in body order', async () => {
    const result = await check(createMemoryBucket());
    expect(result).toEqual({ isNew: true, states: PILOTS });
    expect(dumpCheckLines(result)).toEqual(['new=true', `states=${JSON.stringify(PILOTS)}`]);
  });

  it("every listed state's entry equal to the located month and Last-Modified gives new=false; one state missing or different gives new=true", async () => {
    const bucket = createMemoryBucket();
    const all = Object.fromEntries(
      PILOTS.map((state) => [state, entry('2026-12', LOCATED.lastModified)]),
    );
    await cursor(bucket, all);
    expect(await check(bucket)).toEqual({ isNew: false, states: PILOTS });
    expect(dumpCheckLines(await check(bucket))[0]).toBe('new=false');

    await cursor(
      bucket,
      Object.fromEntries(Object.entries(all).filter(([state]) => state !== 'VA')),
    );
    expect((await check(bucket)).isNew).toBe(true);

    await cursor(bucket, { ...all, TX: entry('2026-11', LOCATED.lastModified) });
    expect((await check(bucket)).isNew).toBe(true);

    await cursor(bucket, { ...all, LA: entry('2026-12', 'Wed, 02 Dec 2026 06:00:00 GMT') });
    expect((await check(bucket)).isNew).toBe(true);
  });

  it('checks a retry against the requested cursors only, in body order', async () => {
    const bucket = createMemoryBucket();
    await cursor(bucket, { AK: entry(LOCATED.month, LOCATED.lastModified) });
    const retry = (scope: string) =>
      runDumpCheck(buildContext(bucket), { bodies, scope, locate: () => Promise.resolve(LOCATED) });
    expect(await retry('AK')).toEqual({ isNew: false, states: ['AK'] });
    expect(await retry('AK,NC')).toEqual({ isNew: true, states: ['NC', 'AK'] });
    await expect(retry('AK,ZZ')).rejects.toThrow(RangeError);
    await expect(retry('AK,AK')).rejects.toThrow(RangeError);
  });

  it('offers a missing reader receipt only on explicit selections of reviewed readers from the same month', async () => {
    const bucket = createMemoryBucket();
    const current = entry(LOCATED.month, LOCATED.lastModified);
    await cursor(bucket, { CA: current, IA: current, NC: current });
    const checkScope = (scope: string) =>
      runDumpCheck(buildContext(bucket), { bodies, scope, locate: () => Promise.resolve(LOCATED) });
    expect(await checkScope('CA')).toEqual({ isNew: true, states: ['CA'] });
    expect(await checkScope('IA')).toEqual({ isNew: true, states: ['IA'] });
    expect((await checkScope('IA,CA')).isNew).toBe(true);
    expect((await checkScope('CA,IA')).isNew).toBe(true);
    await expect(checkScope('CA,IA,CA')).rejects.toThrow(RangeError);
    expect((await checkScope('CA,NC')).isNew).toBe(false);
    expect((await checkScope('NC')).isNew).toBe(false);
    expect(bucket.keys()).toEqual([recordsStateKey('dump-cursor.json')]);
  });

  it('refuses a targeted repair with no bodies or no release', async () => {
    const ctx = buildContext(createMemoryBucket());
    const locate = () => Promise.reject(new DumpNotFound('no dump'));
    await expect(runDumpCheck(ctx, { bodies: [], scope: 'AK', locate })).rejects.toThrow(
      RangeError,
    );
    await expect(runDumpCheck(ctx, { bodies, scope: 'AK', locate })).rejects.toThrow(DumpNotFound);
  });

  it('no dump this month or last is nothing new, and nothing is written', async () => {
    const bucket = createMemoryBucket();
    const result = await check(bucket, () => Promise.reject(new DumpNotFound('no dump')));
    expect(result).toEqual({ isNew: false, states: PILOTS });
    const keys: string[] = [];
    for await (const object of bucket.list('')) keys.push(object.key);
    expect(keys).toEqual([]);
  });
});
