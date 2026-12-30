// `records-dump-check` (PIPE-records-openstates step 1): the pilot states in body order, and the
// new-dump test against the cursor, with the located dump given in place of the range request.
import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { recordsStateKey } from '../lib/bucket.ts';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import { repoRoot } from '../lib/paths.ts';
import { DumpNotFound } from '../sources/openstates-dump/locate.ts';
import type { LocatedDump } from '../sources/openstates-dump/locate.ts';
import { DumpFetchFailed } from '../sources/openstates-dump/range.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { dumpCheckLines, runDumpCheck } from './build-dump-check.ts';
import { buildContext } from './build-testing.ts';
import { isWindowExpanded, stateWindowFrom } from './dump-reader.ts';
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

function entry(month: string, lastModified: string, windowFrom?: string) {
  return {
    dump_month: month,
    last_modified: lastModified,
    finished_at: '2026-12-02T00:00:00.000Z',
    ...(windowFrom === undefined ? {} : { window_from: windowFrom }),
  };
}

function currentEntry(state: string, month = LOCATED.month, lastModified = LOCATED.lastModified) {
  return entry(month, lastModified, stateWindowFrom(bodies, state));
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

  it("every listed state's entry equal to the located month, Last-Modified and window gives new=false; one state missing, different or expanded gives new=true", async () => {
    const bucket = createMemoryBucket();
    const all = Object.fromEntries(PILOTS.map((state) => [state, currentEntry(state)]));
    await cursor(bucket, all);
    expect(await check(bucket)).toEqual({ isNew: false, states: PILOTS });
    expect(dumpCheckLines(await check(bucket))[0]).toBe('new=false');

    await cursor(
      bucket,
      Object.fromEntries(Object.entries(all).filter(([state]) => state !== 'VA')),
    );
    expect((await check(bucket)).isNew).toBe(true);

    await cursor(bucket, { ...all, TX: currentEntry('TX', '2026-11', LOCATED.lastModified) });
    expect((await check(bucket)).isNew).toBe(true);

    await cursor(bucket, {
      ...all,
      LA: currentEntry('LA', '2026-12', 'Wed, 02 Dec 2026 06:00:00 GMT'),
    });
    expect((await check(bucket)).isNew).toBe(true);

    // A state whose cursor recorded a later start date than its current window_from must re-read.
    await cursor(bucket, {
      ...all,
      TN: entry('2026-12', LOCATED.lastModified, '2023-01-01'),
    });
    expect((await check(bucket)).isNew).toBe(true);

    // A legacy cursor without window_from implies the old 2023-01-01 default and re-reads for 2017 windows.
    await cursor(bucket, {
      ...all,
      NJ: entry('2026-12', LOCATED.lastModified),
    });
    expect((await check(bucket)).isNew).toBe(true);
  });

  it('detects expanded start windows without re-reading unchanged or narrower windows', async () => {
    expect(isWindowExpanded({ window_from: '2023-01-01' }, '2017-01-01')).toBe(true);
    expect(isWindowExpanded({}, '2017-01-01')).toBe(true);
    expect(isWindowExpanded({}, '2023-01-01')).toBe(false);
    expect(isWindowExpanded({ window_from: '2017-01-01' }, '2017-01-01')).toBe(false);
    expect(isWindowExpanded({ window_from: '2017-01-01' }, '2019-01-01')).toBe(false);

    const bucket = createMemoryBucket();
    await cursor(bucket, {
      TN: entry(LOCATED.month, LOCATED.lastModified, '2023-01-01'),
      AK: entry(LOCATED.month, LOCATED.lastModified, '2015-01-01'),
    });
    const scoped = (scope: string) =>
      runDumpCheck(buildContext(bucket), { bodies, scope, locate: () => Promise.resolve(LOCATED) });
    expect(await scoped('TN')).toEqual({ isNew: true, states: ['TN'] });
    expect(await scoped('AK')).toEqual({ isNew: false, states: ['AK'] });
  });

  it('checks a retry against the requested cursors only, in body order', async () => {
    const bucket = createMemoryBucket();
    await cursor(bucket, { AK: currentEntry('AK') });
    const retry = (scope: string) =>
      runDumpCheck(buildContext(bucket), { bodies, scope, locate: () => Promise.resolve(LOCATED) });
    expect(await retry('AK')).toEqual({ isNew: false, states: ['AK'] });
    expect(await retry('AK,NC')).toEqual({ isNew: true, states: ['NC', 'AK'] });
    await expect(retry('AK,ZZ')).rejects.toThrow(RangeError);
    await expect(retry('AK,AK')).rejects.toThrow(RangeError);
  });

  it('offers a missing reader receipt only on explicit selections of reviewed readers from the same month', async () => {
    const bucket = createMemoryBucket();
    await cursor(bucket, {
      CA: currentEntry('CA'),
      IA: currentEntry('IA'),
      NC: currentEntry('NC'),
    });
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

  it('treats an Open States host refusal (403 / blocked_host) on the scheduled poll as nothing new while keeping explicit scope strict', async () => {
    const bucket = createMemoryBucket();
    const refused403 = () => Promise.reject(new DumpFetchFailed('http_403', 403));
    const blocked = () => Promise.reject(new DumpFetchFailed('blocked_host', null));

    expect(await check(bucket, refused403)).toEqual({ isNew: false, states: PILOTS });
    expect(await check(bucket, blocked)).toEqual({ isNew: false, states: PILOTS });
    await expect(
      runDumpCheck(buildContext(bucket), { bodies, scope: 'AK', locate: refused403 }),
    ).rejects.toThrow(DumpFetchFailed);
  });
});
