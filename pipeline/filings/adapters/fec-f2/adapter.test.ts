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
import { isStatutoryCandidateRecord } from '../fec/candidate-master.ts';
import { openFecForm2FilingsUrl } from '../fec/openfec-check.ts';
import {
  buildCrossCycleMasterTables,
  combineF2ApiParts,
  combineF2Parts,
  createFecF2,
  f2RunCheck,
  f2RunCoverage,
  fecF2Adapter,
  parseF2,
  splitF2Parts,
  splitF2Snapshot,
} from './adapter.ts';
import type { F2ApiPart, F2Part } from './adapter.ts';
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

  it('a candidate listed in the master only under 2026 is not dropped when filing for 2028', async () => {
    const bucket = createMemoryBucket();
    const cn26Only =
      'S8PA00403|KELLER, CHARLES RUSSELL|IND|2026|PA|S|00|C|N||123 Fixture St||Testville|ZZ|00000\n';
    await putRawSnapshot(bucket, {
      state: 'US',
      source: 'fec',
      now: new Date('2026-12-01T09:00:00.000Z'),
      ext: 'txt',
      body: Buffer.from(cn26Only),
      url: 'https://www.fec.gov/files/bulk-downloads/2026/cn26.zip',
      status: 200,
    });
    const { run } = runOn(bucket, await script());
    const snapshot = await adapter.fetch({ run, parse: PARSE, previous: null });
    const body = (await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? new Uint8Array();
    expect(f2RunCheck(run)).toEqual({
      forms: 2,
      newCandidates: 2,
      inMaster: 0,
      agreeing: 0,
      conflicts: 0,
      masterAvailable: true,
    });
    expect(
      adapter
        .parse(body, PARSE)
        .rows.map((row) => row.row.source_url)
        .sort(),
    ).toEqual([
      'https://www.fec.gov/data/candidate/H8TX07181/',
      'https://www.fec.gov/data/candidate/S8PA00403/',
    ]);
  });

  it('RSS fallback carries forward cycle parts from the previous snapshot after they age out of the 7-day feed', async () => {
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
    const emptyRss = '<rss version="2.0"><channel></channel></rss>';
    const second = runOn(bucket, (url) =>
      url === F2_FEED_URL
        ? { kind: 'body', contentType: 'application/rss+xml', body: emptyRss }
        : undefined,
    );
    const carried = await adapter.fetch({ run: second.run, parse: PARSE, previous });
    const body = (await bucket.getBytes(carried?.bodyKey ?? '')) ?? new Uint8Array();
    expect(splitF2Parts(body).map((part) => [part.url, part.label])).toEqual([
      [HOUSE_URL, 'new'],
      [SENATE_URL, 'new'],
    ]);
    expect(adapter.parse(body, PARSE).rows).toHaveLength(2);
  });

  it('OpenFEC API snapshot round-trips deterministically in any order', () => {
    const apiParts: F2ApiPart[] = [
      {
        kind: 'openfec',
        label: 'new',
        candidateId: 'H6NC04001',
        name: 'FIXTURE, ALICE',
        office: 'H',
        state: 'NC',
        district: '04',
        partyCode: 'DEM',
        electionYear: 2028,
        receiptDate: '2026-11-15',
        fileNumber: 2055001,
        subId: '4111520260001',
        meansFiled: 'e-file',
      },
      {
        kind: 'openfec',
        label: 'in_master',
        candidateId: 'S8NC00123',
        name: 'FIXTURE, BOB',
        office: 'S',
        state: 'NC',
        district: '00',
        partyCode: 'REP',
        electionYear: 2028,
        receiptDate: '2026-11-20',
        fileNumber: null,
        subId: '4112020260002',
        meansFiled: 'paper',
      },
    ];
    const body = combineF2ApiParts(apiParts);
    expect(combineF2ApiParts([...apiParts].reverse())).toEqual(body);
    expect(splitF2Snapshot(body)).toEqual(apiParts);
  });

  it('with FEC_API_KEY, reads all Form 2s since the last general election, joins cn district/party, keeps newest, includes paper and valid 2027 specials', async () => {
    const KEY = 'fixture-openfec-key';
    const bucket = createMemoryBucket();
    // Nightly cn26.zip:
    // - H2NC06114 listed under 2026 with redrawn district 04 (candidate id has 06!) -> returning 2026 member filing for 2028
    // - H4NC09001 listed under 2026 with district 09 and party REP -> paper filing with blank party
    // - S8NC00307 already listed under 2028 with party DEM -> in_master (no duplicate row)
    const cnLines = [
      'H2NC06114|FOUSHEE, VALERIE|DEM|2026|NC|H|04|I|C||123 Fixture St||Testville|ZZ|00000',
      'H4NC09001|SMITH, PATRICK|REP|2026|NC|H|09|I|C||123 Fixture St||Testville|ZZ|00000',
      'S8NC00307|MILLER, JORDAN|DEM|2028|NC|S|00|C|N||123 Fixture St||Testville|ZZ|00000',
    ].join('\n');
    await putRawSnapshot(bucket, {
      state: 'US',
      source: 'fec',
      now: new Date('2026-12-01T09:00:00.000Z'),
      ext: 'txt',
      body: Buffer.from(`${cnLines}\n`),
      url: 'https://www.fec.gov/files/bulk-downloads/2026/cn26.zip',
      status: 200,
    });

    const page1 = {
      pagination: { pages: 2, page: 1, per_page: 100 },
      results: [
        // Returning 2026 member: filed 2026 amendment AND newer 2028 amendment AND older 2028 original
        {
          candidate_id: 'H2NC06114',
          candidate_name: 'FOUSHEE, VALERIE',
          office: 'H',
          state: 'NC',
          party: 'DEM',
          election_year: 2026,
          receipt_date: '2026-12-23T00:00:00',
          file_number: 2062158,
          sub_id: '4122320260001',
          means_filed: 'e-file',
          amendment_indicator: 'A',
        },
        {
          candidate_id: 'H2NC06114',
          candidate_name: 'FOUSHEE, VALERIE',
          office: 'H',
          state: 'NC',
          party: 'IND',
          election_year: 2028,
          receipt_date: '2026-11-10T00:00:00',
          file_number: 2051000,
          sub_id: '4111020260001',
          means_filed: 'e-file',
          amendment_indicator: 'N',
        },
        {
          candidate_id: 'H2NC06114',
          candidate_name: 'FOUSHEE, VALERIE',
          office: 'H',
          state: 'NC',
          party: 'DEM',
          election_year: 2028,
          receipt_date: '2026-11-28T00:00:00',
          file_number: 2054000,
          sub_id: '4112820260001',
          means_filed: 'e-file',
          amendment_indicator: 'A',
        },
        // Already in master under 2028 -> in_master & agreeing
        {
          candidate_id: 'S8NC00307',
          candidate_name: 'MILLER, JORDAN',
          office: 'S',
          state: 'NC',
          party: 'DEM',
          election_year: 2028,
          receipt_date: '2026-11-12T00:00:00',
          file_number: 2051500,
          sub_id: '4111220260001',
          means_filed: 'e-file',
          amendment_indicator: 'N',
        },
      ],
    };

    const page2 = {
      pagination: { pages: 2, page: 2, per_page: 100 },
      results: [
        // Paper filing with null file_number and blank party -> joins district 09 & party REP from cn26
        {
          candidate_id: 'H4NC09001',
          candidate_name: 'SMITH, PATRICK',
          office: 'H',
          state: 'NC',
          party: null,
          election_year: 2028,
          receipt_date: '2026-11-15T00:00:00',
          file_number: null,
          sub_id: '4111520260009',
          means_filed: 'paper',
          amendment_indicator: 'N',
        },
        // Brand-new 2028 House candidate not yet in cn26 -> district 01 from candidate id
        {
          candidate_id: 'H8WA01999',
          candidate_name: 'NEWCOMER, CLAIRE',
          office: 'H',
          state: 'WA',
          party: 'REP',
          election_year: 2028,
          receipt_date: '2026-11-29T00:00:00',
          file_number: 2054500,
          sub_id: '4112920260003',
          means_filed: 'e-file',
          amendment_indicator: 'N',
        },
        // Valid 2027 special Congress filing (NC-10 has a dated 2027 special in parseWithSpecial)
        {
          candidate_id: 'H8NC10888',
          candidate_name: 'SPECIAL, TAYLOR',
          office: 'H',
          state: 'NC',
          party: 'DEM',
          election_year: 2027,
          receipt_date: '2026-11-30T00:00:00',
          file_number: 2054800,
          sub_id: '4113020260004',
          means_filed: 'e-file',
          amendment_indicator: 'N',
        },
        // Stray 2027 filing for a seat with NO 2027 election -> withheld, 0 errors
        {
          candidate_id: 'S8WA00888',
          candidate_name: 'TYPO, ALEX',
          office: 'S',
          state: 'WA',
          party: 'DEM',
          election_year: 2027,
          receipt_date: '2026-11-30T00:00:00',
          file_number: 2054801,
          sub_id: '4113020260005',
          means_filed: 'e-file',
          amendment_indicator: 'N',
        },
      ],
    };

    const fetcher = streamingFetcher(bucket, (url) => {
      if (url === openFecForm2FilingsUrl('2026-11-04', 1)) {
        return { kind: 'body', contentType: 'application/json', body: JSON.stringify(page1) };
      }
      if (url === openFecForm2FilingsUrl('2026-11-04', 2)) {
        return { kind: 'body', contentType: 'application/json', body: JSON.stringify(page2) };
      }
      return undefined;
    });
    const baseCtx = testContext(bucket, fetcher, new Date(NOW));
    const run: RunContext = { ...baseCtx, env: { ...baseCtx.env, FEC_API_KEY: KEY } };

    const specialSlug = 'nc-north-carolina-u-s-representative-congressional-district-10';
    const parseWithSpecial: ParseContext = {
      ...PARSE,
      elections: [
        ...PARSE.elections,
        {
          key: `${specialSlug}|2027-04-06|special|`,
          officeSlug: specialSlug,
          date: '2027-04-06',
          kind: 'special',
          party: null,
        },
      ],
    };

    const snapshot = await adapter.fetch({ run, parse: parseWithSpecial, previous: null });
    expect(fetcher.requests.map((request) => request.url)).toEqual([
      openFecForm2FilingsUrl('2026-11-04', 1),
      openFecForm2FilingsUrl('2026-11-04', 2),
    ]);
    for (const request of fetcher.requests) {
      expect(request.url).not.toContain(KEY);
      expect(request.req.headers).toEqual({ 'X-Api-Key': KEY });
    }
    expect(f2RunCheck(run)).toEqual({
      forms: 6,
      newCandidates: 5,
      inMaster: 1,
      agreeing: 1,
      conflicts: 0,
      masterAvailable: true,
    });
    const body = (await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? new Uint8Array();
    const bodyText = Buffer.from(body).toString('utf8');
    expect(bodyText).not.toContain(KEY);
    expect(bodyText).not.toContain('123 Fixture St');

    const result = adapter.parse(body, parseWithSpecial);
    expect(result.errors).toBe(0);
    // 1 in_master (S8NC00307) + 1 stray 2027 filing with no special election (S8WA00888) = 2 withheld
    expect(result.withheld).toBe(2);
    expect(result.rows).toHaveLength(4);
    for (const row of result.rows) {
      expect(AllowedFilingRowSchema.parse(row.row)).toEqual(row.row);
    }
    expectNoPersonalData(result.rows);

    const byUrl = new Map(result.rows.map((row) => [row.row.source_url, row]));
    // Returning 2026 member got redrawn district 04 from cn26 and newest 2028 filing (DEM, 2026-11-28)
    expect(byUrl.get('https://www.fec.gov/data/candidate/H2NC06114/')).toMatchObject({
      officeHint: 'nc-north-carolina-u-s-representative-congressional-district-4',
      electionKind: 'primary',
      row: {
        office_text: 'H|NC|04',
        district_text: '04',
        party: 'democratic',
        filed_on: '2026-11-28',
        election_date: '2028-03-07',
      },
    });
    // Paper filing joined district 09 and party REP from cn26
    expect(byUrl.get('https://www.fec.gov/data/candidate/H4NC09001/')).toMatchObject({
      officeHint: 'nc-north-carolina-u-s-representative-congressional-district-9',
      electionKind: 'primary',
      row: {
        office_text: 'H|NC|09',
        district_text: '09',
        party: 'republican',
        filed_on: '2026-11-15',
        election_date: '2028-03-07',
      },
    });
    // Brand-new candidate got district 01 from candidate id
    expect(byUrl.get('https://www.fec.gov/data/candidate/H8WA01999/')).toMatchObject({
      officeHint: 'wa-washington-u-s-representative-congressional-district-1',
      electionKind: 'primary',
      row: {
        office_text: 'H|WA|01',
        district_text: '01',
        party: 'republican',
        filed_on: '2026-11-29',
        election_date: '2028-08-01',
      },
    });
    // Valid 2027 special seated onto its 2027 special election
    expect(byUrl.get('https://www.fec.gov/data/candidate/H8NC10888/')).toMatchObject({
      officeHint: specialSlug,
      electionKind: 'special',
      row: {
        office_text: 'H|NC|10',
        district_text: '10',
        party: 'democratic',
        filed_on: '2026-11-30',
        election_date: '2027-04-06',
      },
    });
  });

  it('when OpenFEC fails with FEC_API_KEY set, fails the fetch without writing a partial snapshot', async () => {
    const bucket = createMemoryBucket();
    const fetcher = streamingFetcher(bucket, () => ({
      kind: 'error',
      status: 500,
      reason: 'http_status',
    }));
    const baseCtx = testContext(bucket, fetcher, new Date(NOW));
    const run: RunContext = {
      ...baseCtx,
      env: { ...baseCtx.env, FEC_API_KEY: 'fixture-openfec-key' },
    };
    await expect(adapter.fetch({ run, parse: PARSE, previous: null })).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'fetch_failed',
    });
    expect(bucket.keys().filter((key) => key.startsWith('raw/filings/'))).toEqual([]);
  });

  it('in OpenFEC mode, a party disagreement with the cycle master is counted as a conflict', async () => {
    const bucket = createMemoryBucket();
    await storeMaster(bucket, 'DEM');
    const fetcher = streamingFetcher(bucket, (url) =>
      url === openFecForm2FilingsUrl('2026-11-04', 1)
        ? {
            kind: 'body',
            contentType: 'application/json',
            body: JSON.stringify({
              pagination: { pages: 1, page: 1, per_page: 100 },
              results: [
                {
                  candidate_id: 'S8PA00403',
                  candidate_name: 'KELLER, CHARLES RUSSELL',
                  office: 'S',
                  state: 'PA',
                  party: 'IND',
                  election_year: 2028,
                  receipt_date: '2026-11-30T00:00:00',
                  file_number: 2050454,
                  sub_id: '4113020260001',
                  means_filed: 'e-file',
                  amendment_indicator: 'N',
                },
              ],
            }),
          }
        : undefined,
    );
    const baseCtx = testContext(bucket, fetcher, new Date(NOW));
    const run: RunContext = {
      ...baseCtx,
      env: { ...baseCtx.env, FEC_API_KEY: 'fixture-openfec-key' },
    };
    const snapshot = await adapter.fetch({ run, parse: PARSE, previous: null });
    expect(f2RunCheck(run)).toEqual({
      forms: 1,
      newCandidates: 0,
      inMaster: 1,
      agreeing: 0,
      conflicts: 1,
      masterAvailable: true,
    });
    const body = (await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? new Uint8Array();
    expect(adapter.parse(body, PARSE)).toMatchObject({ rows: [], errors: 0, withheld: 1 });
  });

  it('preserves forward-year 2028/2030 records and prior principal committee links across periods while never upgrading status N to C', () => {
    const tables = buildCrossCycleMasterTables(
      [
        {
          candidateId: 'S8VA00999',
          name: 'RIVER, JORDAN',
          partyCode: 'DEM',
          electionYear: 2028,
          officeState: 'VA',
          office: 'S',
          district: '00',
          status: 'N',
        },
      ],
      [
        {
          candidateId: 'S8VA00999',
          name: 'RIVER, JORDAN',
          partyCode: 'DEM',
          electionYear: 2028,
          officeState: 'VA',
          office: 'S',
          district: '00',
          status: 'N',
          principalCommitteeId: 'C00999001',
        },
        {
          candidateId: 'S0NC00888',
          name: 'VALE, MORGAN',
          partyCode: 'REP',
          electionYear: 2030,
          officeState: 'NC',
          office: 'S',
          district: '00',
          status: 'C',
          principalCommitteeId: 'C00888002',
        },
      ],
      2028,
    );

    const statusN = tables.byId.get('S8VA00999');
    expect(statusN).toBeDefined();
    expect(statusN?.principalCommitteeId).toBe('C00999001');
    expect(statusN?.status).toBe('N');
    if (statusN !== undefined) {
      expect(isStatutoryCandidateRecord(statusN)).toBe(false);
    }

    const forward2030 = tables.byId.get('S0NC00888');
    expect(forward2030).toBeDefined();
    expect(forward2030?.electionYear).toBe(2030);
    expect(forward2030?.principalCommitteeId).toBe('C00888002');
    if (forward2030 !== undefined) {
      expect(isStatutoryCandidateRecord(forward2030)).toBe(true);
    }
  });

  it('partial recovery on malformed item or missing page retains valid rows, preserves prior candidates without withdrawals, and marks coverage incomplete', async () => {
    const bucket = createMemoryBucket();
    const priorPart: F2ApiPart = {
      kind: 'openfec',
      label: 'new',
      candidateId: 'H8WA01777',
      name: 'PRIOR, RILEY',
      office: 'H',
      state: 'WA',
      district: '01',
      partyCode: 'DEM',
      electionYear: 2028,
      receiptDate: '2026-11-20',
      fileNumber: 2050100,
      subId: '4112020260001',
      meansFiled: 'e-file',
    };
    const priorSnap = await putRawSnapshot(bucket, {
      state: 'US',
      source: 'fec-f2',
      now: new Date('2026-11-30T09:29:00.000Z'),
      ext: 'txt',
      body: combineF2ApiParts([priorPart]),
      url: openFecForm2FilingsUrl('2026-11-04', 1),
      status: 200,
    });
    const previous: PreviousSnapshot = {
      url: priorSnap.url,
      rawKey: priorSnap.bodyKey,
      sha256: priorSnap.sha256,
      etag: null,
      lastModified: null,
      fetchedAt: priorSnap.fetchedAt,
    };

    // Case (a): one malformed item between two valid rows on page 1
    {
      const fetcher = streamingFetcher(bucket, () => ({
        kind: 'body',
        contentType: 'application/json',
        body: JSON.stringify({
          pagination: { pages: 1, page: 1, per_page: 100 },
          results: [
            {
              candidate_id: 'H8NC04101',
              candidate_name: 'FIRST, AVERY',
              office: 'H',
              state: 'NC',
              party: 'DEM',
              election_year: 2028,
              receipt_date: '2026-12-01T00:00:00',
              file_number: 2071101,
              sub_id: '4120120261101',
              means_filed: 'e-file',
              amendment_indicator: 'N',
            },
            {
              candidate_id: 'H8NC04102',
              candidate_name: 'CORRUPT, BLAKE',
              office: 'H',
              state: 'NC',
              party: 'REP',
              election_year: 'not-an-int',
            },
            {
              candidate_id: 'H8NC04103',
              candidate_name: 'SECOND, CASEY',
              office: 'H',
              state: 'NC',
              party: 'REP',
              election_year: 2028,
              receipt_date: '2026-12-01T00:00:00',
              file_number: 2071103,
              sub_id: '4120120261103',
              means_filed: 'e-file',
              amendment_indicator: 'N',
            },
          ],
        }),
      }));
      const run: RunContext = {
        ...testContext(bucket, fetcher, new Date(NOW)),
        env: { ...testContext(bucket, fetcher, new Date(NOW)).env, FEC_API_KEY: 'fixture-key' },
      };
      const snap = await adapter.fetch({ run, parse: PARSE, previous });
      const coverage = f2RunCoverage(run);
      expect(coverage).toMatchObject({
        complete: false,
        cursorAdvanced: false,
        malformedItems: 1,
        missingPages: [],
      });
      const rawBody = (await bucket.getBytes(snap?.bodyKey ?? '')) ?? new Uint8Array();
      const parsed = adapter.parse(rawBody, PARSE);
      // Both valid new observations AND prior candidate are retained; ZERO turned into withdrawals.
      expect(parsed.rows.map((r) => r.row.name).sort()).toEqual([
        'FIRST, AVERY',
        'PRIOR, RILEY',
        'SECOND, CASEY',
      ]);
      expect(parsed.rows.every((r) => r.row.status === 'committee_registered')).toBe(true);
    }

    // Case (b): missing page 2 after valid page 1
    {
      const fetcher = streamingFetcher(bucket, (url) => {
        if (url === openFecForm2FilingsUrl('2026-11-04', 1)) {
          return {
            kind: 'body',
            contentType: 'application/json',
            body: JSON.stringify({
              pagination: { pages: 2, page: 1, per_page: 100 },
              results: [
                {
                  candidate_id: 'H8NC04201',
                  candidate_name: 'PAGEONE, DANA',
                  office: 'H',
                  state: 'NC',
                  party: 'DEM',
                  election_year: 2028,
                  receipt_date: '2026-12-01T00:00:00',
                  file_number: 2071201,
                  sub_id: '4120120261201',
                  means_filed: 'e-file',
                  amendment_indicator: 'N',
                },
              ],
            }),
          };
        }
        return { kind: 'error', status: 503, reason: 'http_status' };
      });
      const run: RunContext = {
        ...testContext(bucket, fetcher, new Date('2026-12-01T10:29:00.000Z')),
        env: {
          ...testContext(bucket, fetcher, new Date('2026-12-01T10:29:00.000Z')).env,
          FEC_API_KEY: 'fixture-key',
        },
      };
      const snap = await adapter.fetch({ run, parse: PARSE, previous });
      expect(f2RunCoverage(run)).toMatchObject({
        complete: false,
        cursorAdvanced: false,
        verifiedPages: 1,
        missingPages: [2],
      });
      const rawBody = (await bucket.getBytes(snap?.bodyKey ?? '')) ?? new Uint8Array();
      const parsed = adapter.parse(rawBody, PARSE);
      expect(parsed.rows.map((r) => r.row.name).sort()).toEqual(['PAGEONE, DANA', 'PRIOR, RILEY']);
      expect(parsed.rows.every((r) => r.row.status === 'committee_registered')).toBe(true);
    }
  });
});
