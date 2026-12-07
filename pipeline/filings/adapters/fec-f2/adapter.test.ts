import { join } from 'node:path';
import { Readable } from 'node:stream';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../../lib/paths.ts';
import { storedZip } from '../../../lib/zip.fixtures.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { postedFilingUrl } from '../../../money/posted.ts';
import { scriptedFetcher, testContext } from '../../../sources/dataset.fixtures.ts';
import type { Answer, ScriptedFetcher } from '../../../sources/dataset.fixtures.ts';
import { loadFecMapping } from '../../../sources/fec-raw/mapping.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../../testing/memory-bucket.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import type { ParseContext, PreviousSnapshot } from '../../types.ts';
import { fecParseContext } from '../fec/__fixtures__/zz-parse-context.fixtures.ts';
import {
  combineF2Parts,
  createFecF2,
  f2RunCheck,
  fecF2Adapter,
  parseF2,
  splitF2Parts,
} from './adapter.ts';
import type { F2Part } from './adapter.ts';
import { F2_FEED_URL } from './rss.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const mapping = loadFecMapping(repoRoot());
const adapter = createFecF2({ mapping });
const NOW = '2026-12-01T09:29:00.000Z';
const HOUSE_URL = postedFilingUrl(2050337);
const SENATE_URL = postedFilingUrl(2050454);

/** The 2028 cycle: a day after the 2026 general. */
const PARSE: ParseContext = { ...fecParseContext, today: '2026-12-01', checkedAt: NOW };

async function fixture(name: string): Promise<Buffer> {
  return Buffer.from((await readSavedSample(join(FIXTURES, name))).bytes);
}

async function parts(label: F2Part['label']): Promise<F2Part[]> {
  return [
    { url: HOUSE_URL, label, body: await fixture('f2-2050337.fec') },
    { url: SENATE_URL, label, body: await fixture('f2-2050454.fec') },
  ];
}

/** The saved feed without its Form 2 that has no saved posted file (2050756). */
async function feedOfTwo(): Promise<string> {
  const xml = (await fixture('rss-excerpt.xml')).toString('latin1');
  return xml.replace(/<item>(?:(?!<\/item>)[\s\S])*FilingId: 2050756 [\s\S]*?<\/item>\s*/u, '');
}

/**
 * A candidate master copy built for the test: one line for the Senate candidate, with the party
 * `party`, and fixture address values.
 */
async function storeMaster(bucket: MemoryBucket, party: string): Promise<void> {
  const line = `S8PA00403|KELLER, CHARLES RUSSELL|${party}|2028|PA|S|00|C|N||123 Fixture St||Testville|ZZ|00000\n`;
  await putRawSnapshot(bucket, {
    state: 'US',
    source: 'fec',
    now: new Date('2026-12-01T09:00:00.000Z'),
    ext: 'txt',
    body: Buffer.from(line),
    url: 'https://www.fec.gov/files/bulk-downloads/2028/cn28.zip',
    status: 200,
  });
}

/** The scripted fetcher with a `stream` that answers from the same script and records its requests. */
function streamingFetcher(
  bucket: MemoryBucket,
  script: (url: string) => Answer | undefined,
): ScriptedFetcher {
  const fetcher = scriptedFetcher(bucket, script);
  return {
    ...fetcher,
    requests: fetcher.requests,
    async stream(req, consume) {
      fetcher.requests.push({ url: req.url, mode: 'fetch', req });
      const answer = script(req.url) ?? { kind: 'error', status: 404, reason: 'http_status' };
      if (answer.kind !== 'body') {
        return answer;
      }
      const bytes = typeof answer.body === 'string' ? Buffer.from(answer.body) : answer.body;
      await consume(Readable.from([Buffer.from(bytes)]), {
        status: 200,
        contentType: answer.contentType,
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: bytes.length,
        aborted: false,
      };
    },
  };
}

function runOn(
  bucket: MemoryBucket,
  script: (url: string) => Answer | undefined,
): { run: RunContext; fetcher: ScriptedFetcher } {
  const fetcher = streamingFetcher(bucket, script);
  return { run: testContext(bucket, fetcher, new Date(NOW)), fetcher };
}

async function script(): Promise<(url: string) => Answer | undefined> {
  const answers: Record<string, Answer> = {
    [F2_FEED_URL]: { kind: 'body', contentType: 'application/rss+xml', body: await feedOfTwo() },
    [HOUSE_URL]: {
      kind: 'body',
      contentType: 'binary/octet-stream',
      body: await fixture('f2-2050337.fec'),
    },
    [SENATE_URL]: {
      kind: 'body',
      contentType: 'binary/octet-stream',
      body: await fixture('f2-2050454.fec'),
    },
  };
  return (url) => answers[url];
}

describe('the Forms 2 adapter', () => {
  it('declares the source', () => {
    expect(fecF2Adapter).toMatchObject({
      id: 'fec-f2',
      state: 'US',
      class: 'single_file',
      conditional: false,
      coversLocalOffices: false,
    });
  });

  it('the snapshot body round-trips and is the same for the same parts in any order', async () => {
    const forward = await parts('new');
    const body = combineF2Parts(forward);
    expect(combineF2Parts([...forward].reverse())).toEqual(body);
    const asBuffers = (list: readonly F2Part[]) =>
      list.map((part) => ({ ...part, body: Buffer.from(part.body) }));
    expect(asBuffers(splitF2Parts(body))).toEqual(asBuffers(forward));
  });

  it('a new Form 2 writes one row each: the candidate master row from the F2 fields', async () => {
    const result = parseF2(combineF2Parts(await parts('new')), PARSE, mapping);
    expect(result.errors).toBe(0);
    expect(result.partyLabels).toEqual(['DEM', 'IND']);
    const house = result.rows.find((row) => row.row.office_text === 'H|TX|07');
    expect(house?.row).toEqual({
      name: 'Lawes, Dreux A',
      first_name: 'Dreux',
      middle_name: 'A',
      last_name: 'Lawes',
      suffix: null,
      office_text: 'H|TX|07',
      district_text: '07',
      jurisdiction_text: 'TX',
      party: 'democratic',
      filed_on: '2026-11-29',
      status: 'committee_registered',
      election_date: '2028-11-07',
      source_url: 'https://www.fec.gov/data/candidate/H8TX07181/',
    });
    // Texas has no office in the fixture context: no hint, the cycle's federal general.
    expect(house).toMatchObject({ officeHint: null, electionKind: 'general' });
    for (const row of result.rows) {
      expect(AllowedFilingRowSchema.parse(row.row)).toEqual(row.row);
    }
    expectNoPersonalData(result.rows);
    for (const value of ['123 Fixture St', 'Testville', '00000']) {
      expect(JSON.stringify(result.rows)).not.toContain(value);
    }
  });

  it('a Form 2 whose candidate is already in the master writes nothing', async () => {
    const result = parseF2(combineF2Parts(await parts('in_master')), PARSE, mapping);
    expect(result).toMatchObject({ rows: [], errors: 0, withheld: 2 });
  });

  it('an amended Form 2 replaces the original: one row per candidate and election year', async () => {
    const original = await fixture('f2-2050337.fec');
    const amended = Buffer.from(
      original
        .toString('latin1')
        .replace('F2N\u001c', 'F2A\u001c')
        .replace('\u001cDEM\u001c', '\u001cIND\u001c'),
      'latin1',
    );
    const body = combineF2Parts([
      { url: HOUSE_URL, label: 'new', body: original },
      { url: postedFilingUrl(2050999), label: 'new', body: amended },
    ]);
    const result = parseF2(body, PARSE, mapping);
    expect(result.rows.map((row) => row.row.party)).toEqual(['independent']);
    expect(result.withheld).toBe(1);
  });

  it('a Form 2 of another election year is skipped', async () => {
    const result = parseF2(combineF2Parts(await parts('new')), fecParseContext, mapping);
    expect(result).toMatchObject({ rows: [], errors: 0, withheld: 2 });
  });

  it('fetch: a new candidate gives a new part, a listed one an in-master part, and agreement is counted', async () => {
    const bucket = createMemoryBucket();
    await storeMaster(bucket, 'IND');
    const { run, fetcher } = runOn(bucket, await script());
    const snapshot = await adapter.fetch({ run, parse: PARSE, previous: null });
    expect(
      fetcher.requests.map((request) => [request.mode, request.url, request.req.class]),
    ).toEqual([
      ['fetch', F2_FEED_URL, 'api'],
      ['fetch', HOUSE_URL, 'adapter'],
      ['fetch', SENATE_URL, 'adapter'],
    ]);
    expect(snapshot?.bodyKey).toBe('raw/filings/US/2026-12-01/fec-f2/092900Z.txt');
    const body = (await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? new Uint8Array();
    expect(splitF2Parts(body).map((part) => [part.url, part.label])).toEqual([
      [HOUSE_URL, 'new'],
      [SENATE_URL, 'in_master'],
    ]);
    expect(f2RunCheck(run)).toEqual({
      forms: 2,
      newCandidates: 1,
      inMaster: 1,
      agreeing: 1,
      conflicts: 0,
      masterAvailable: true,
    });
    const rows = adapter.parse(body, PARSE).rows;
    expect(rows.map((row) => row.row.source_url)).toEqual([
      'https://www.fec.gov/data/candidate/H8TX07181/',
    ]);
    // The posted files are read into memory: the snapshot body is their only stored copy.
    expect(bucket.keys().filter((key) => key.startsWith('raw/fec-filings/'))).toEqual([]);
    expect(bucket.keys().filter((key) => key.startsWith('cache/raw/'))).toHaveLength(1);
  });

  it('a party that differs from the master is a conflict, never resolved', async () => {
    const bucket = createMemoryBucket();
    await storeMaster(bucket, 'DEM');
    const { run } = runOn(bucket, await script());
    await adapter.fetch({ run, parse: PARSE, previous: null });
    expect(f2RunCheck(run)).toMatchObject({ inMaster: 1, agreeing: 0, conflicts: 1 });
  });

  it('a Form 2 the previous snapshot holds is not fetched again', async () => {
    const bucket = createMemoryBucket();
    const first = runOn(bucket, await script());
    const snapshot = await adapter.fetch({ run: first.run, parse: PARSE, previous: null });
    const previous: PreviousSnapshot = {
      url: F2_FEED_URL,
      rawKey: snapshot?.bodyKey ?? '',
      sha256: snapshot?.sha256 ?? '',
      etag: null,
      lastModified: null,
      fetchedAt: NOW,
    };
    const second = runOn(bucket, await script());
    await adapter.fetch({ run: second.run, parse: PARSE, previous });
    expect(second.fetcher.requests.map((request) => request.url)).toEqual([F2_FEED_URL]);
  });

  it('a posted Form 2 that cannot be read fails the fetch and writes no snapshot', async () => {
    const bucket = createMemoryBucket();
    const answers = await script();
    const { run } = runOn(bucket, (url) =>
      url === SENATE_URL ? { kind: 'error', status: 500, reason: 'http_status' } : answers(url),
    );
    await expect(adapter.fetch({ run, parse: PARSE, previous: null })).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'fetch_failed',
    });
    expect(bucket.keys().filter((key) => key.startsWith('raw/filings/'))).toEqual([]);
    expect(bucket.keys().filter((key) => key.startsWith('raw/fec-filings/'))).toEqual([]);
  });

  it("a refused posted file is read from the filing day's e-filing zip", async () => {
    const bucket = createMemoryBucket();
    const answers = await script();
    const efiling = 'https://www.fec.gov/files/bulk-downloads/electronic/20261129.zip';
    const house = await fixture('f2-2050337.fec');
    const { run, fetcher } = runOn(bucket, (url) => {
      if (url === HOUSE_URL) {
        return { kind: 'challenge', status: 403 };
      }
      if (url === efiling) {
        return {
          kind: 'body',
          contentType: 'application/zip',
          body: storedZip([{ name: '2050337.fec', data: house }]),
        };
      }
      return answers(url);
    });
    const snapshot = await adapter.fetch({ run, parse: PARSE, previous: null });
    expect(fetcher.requests.map((request) => request.url)).toContain(efiling);
    const body = (await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? new Uint8Array();
    expect(
      Buffer.from(splitF2Parts(body).find((part) => part.url === HOUSE_URL)?.body ?? []),
    ).toEqual(house);
  });

  it('without a candidate master every Form 2 is new', async () => {
    const bucket = createMemoryBucket();
    const { run } = runOn(bucket, await script());
    await adapter.fetch({ run, parse: PARSE, previous: null });
    expect(f2RunCheck(run)).toMatchObject({ forms: 2, newCandidates: 2, masterAvailable: false });
  });
});
