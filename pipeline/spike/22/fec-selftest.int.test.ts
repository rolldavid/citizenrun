// `spike-fec-selftest` against the test bucket and a fake transport (PIPE-spike-fec-selftest): the
// redacted filings served at their posted addresses, `oth` and `pas2` zips built here from the
// bulk excerpts, the committee summary excerpt and the RSS fixture. No test fetches.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../../lib/fetch/test-fakes.ts';
import type { Handler, Scripted } from '../../lib/fetch/test-fakes.ts';
import { productToken } from '../../lib/fetch/user-agent.ts';
import { repoRoot } from '../../lib/paths.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import type { RunContext } from '../../lib/runner.ts';
import { filingsUrl } from '../../sources/fec/openfec.ts';
import { RSS_ALL_URL } from '../../sources/fec/rss.ts';
import {
  f3xLine,
  filingBytes,
  hdrLine,
  sb23Line,
} from '../../sources/fec-raw/__fixtures__/zz-build-filing.ts';
import { loadFecMapping } from '../../sources/fec-raw/mapping.ts';
import { readFiling } from '../../sources/fec-raw/reader.ts';
import { FIXTURE_ENV, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { getTestBucket, resetStorage } from '../../testing/setup.ts';
import { SelftestJsonSchema, runFecSelftest } from './fec-selftest.ts';
import type { SelftestDeps } from './fec-selftest.ts';

const NOW = new Date('2026-11-30T12:00:00.000Z');
const RUN = 'zz-selftest-run';
const KEY = 'fixture-openfec-key';
const ROOT = repoRoot();
const RAW_DIR = join(ROOT, 'pipeline', 'sources', 'fec-raw', '__fixtures__');
const BULK_DIR = join(ROOT, 'pipeline', 'sources', 'fec', '__fixtures__');
const EXPECTED = join(import.meta.dirname, '__fixtures__', 'selftest', 'zz-filings.csv');
const OVER_ID = 'C99999901';
const OVER_FILE = 1_999_901;
const FILE_NUM_AT = 17; // FILE_NUM in both bulk layouts' first 18 columns of `oth`
const PAS2_FILE_NUM_AT = 18;

type Files = {
  filings: Map<number, Uint8Array>;
  oth26: string;
  pas226: string;
  summary: string;
  rss: string;
};

let files: Files | null = null;

/** The served files: the redacted filings by file number and the bulk files built from the excerpts. */
async function served(): Promise<Files> {
  if (files !== null) return files;
  const filings = new Map<number, Uint8Array>();
  for (const name of (await readdir(RAW_DIR)).filter((n) => n.endsWith('.redacted.fec'))) {
    const number = Number(name.replace('.redacted.fec', '').split('_')[1]);
    filings.set(number, await readFile(join(RAW_DIR, name)));
  }
  // The over-itemised committee's one filing, made up: $15.00 on line 23 in two rows.
  const mapping = loadFecMapping(ROOT);
  filings.set(
    OVER_FILE,
    filingBytes([
      hdrLine(),
      f3xLine(mapping, { col_a_contributions_to_candidates: '15.00' }),
      sb23Line(mapping, { expenditure_amount: '7.50', transaction_id_number: 'FIXTURE-1' }),
      sb23Line(mapping, { expenditure_amount: '7.50', transaction_id_number: 'FIXTURE-2' }),
    ]),
  );
  const fixtureNumbers = new Set([...filings.keys()].map(String));

  // `oth`: the excerpt's rows that name a fixture filing, one C00797670 row pointed at its
  // fixture filing, one C00441949 row at its Form 1 amendment, and the made-up giver's rows.
  const othLines = (await readFile(join(BULK_DIR, 'oth26.excerpt.txt'), 'utf8'))
    .split('\n')
    .filter((line) => line !== '');
  const pointed = (filer: string, fileNumber: number): string => {
    const line = othLines.find((l) => l.startsWith(`${filer}|`)) ?? '';
    const fields = line.split('|');
    fields[FILE_NUM_AT] = String(fileNumber);
    return fields.join('|');
  };
  const overRow = (n: number) =>
    [
      OVER_ID,
      'N',
      'M10',
      'P',
      '',
      '24K',
      'CCM',
      'FIXTURE RECIPIENT COMMITTEE',
      'TESTVILLE',
      'ZZ',
      '00000',
      '',
      '',
      '09152026',
      '7.50',
      'C99999902',
      `FIXTURE-${String(n)}`,
      String(OVER_FILE),
      '',
      '',
      `999999000${String(n)}`,
    ].join('|');
  const oth26 = [
    ...othLines.filter((line) => fixtureNumbers.has(line.split('|')[FILE_NUM_AT] ?? '')),
    pointed('C00797670', 2_032_495),
    pointed('C00441949', 1_892_580),
    overRow(1),
    overRow(2),
  ].join('\n');
  const pas226 = (await readFile(join(BULK_DIR, 'pas226.excerpt.txt'), 'utf8'))
    .split('\n')
    .filter((line) => line !== '' && fixtureNumbers.has(line.split('|')[PAS2_FILE_NUM_AT] ?? ''))
    .join('\n');

  // The summary excerpt and one made-up row: $10.00 on line 23 against $15.00 of coded rows.
  const summaryText = await readFile(join(BULK_DIR, 'committee_summary_2026.excerpt.csv'), 'utf8');
  const columns = (summaryText.split('\n')[0] ?? '').split(',');
  const values: Record<string, string> = {
    CMTE_ID: OVER_ID,
    CMTE_NM: 'Fixture Committee PAC',
    CMTE_TP: 'Q',
    CMTE_DSGN: 'U',
    FED_CAND_CMTE_CONTB: '10.00',
    CVG_END_DT: '20260930',
  };
  const summary = `${summaryText.trimEnd()}\n${columns.map((c) => `"${values[c] ?? ''}"`).join(',')}\n`;

  files = {
    filings,
    oth26,
    pas226,
    summary,
    rss: await readFile(join(BULK_DIR, 'rss-all.xml'), 'utf8'),
  };
  return files;
}

const BULK = 'https://www.fec.gov/files/bulk-downloads/';

type Options = {
  /** Answers OpenFEC's filings URL of a committee and cycle; absent means the API is never asked. */
  openfec?: (committeeId: string, cycle: number) => Scripted;
  /** Answers a posted filing instead of the fixture, by the order of docquery requests (1-based). */
  docquery?: (fileNumber: number, nth: number) => Scripted | null;
  /** Bulk files answered 404. */
  missing?: readonly string[];
};

function handler(f: Files, opts: Options): Handler {
  let posted = 0;
  return (_req, url) => {
    if (url.pathname.includes('/cgi-bin/')) {
      throw new Error('the report viewer is never requested');
    }
    if (url.pathname === '/robots.txt') return robotsAnswer(url);
    const zip = (text: string, entry: string): Scripted => ({
      status: 200,
      headers: { 'content-type': 'application/zip' },
      body: storedZip([{ name: entry, data: new TextEncoder().encode(text) }]),
    });
    if (opts.missing?.some((name) => url.pathname.endsWith(`/${name}`)) === true) {
      return { status: 404, body: 'not found' };
    }
    switch (url.href) {
      case `${BULK}2026/oth26.zip`:
        return zip(f.oth26, 'itoth.txt');
      case `${BULK}2024/oth24.zip`:
        return zip('', 'itoth.txt');
      case `${BULK}2026/pas226.zip`:
        return zip(f.pas226, 'itpas2.txt');
      case `${BULK}2024/pas224.zip`:
        return zip('', 'itpas2.txt');
      case `${BULK}2026/committee_summary_2026.csv`:
        return { status: 200, headers: { 'content-type': 'text/csv' }, body: f.summary };
      case RSS_ALL_URL:
        return {
          status: 200,
          headers: { 'content-type': 'application/rss+xml' },
          body: f.rss,
        };
    }
    if (url.hostname === 'docquery.fec.gov') {
      posted += 1;
      const number = Number(/^\/dcdev\/posted\/(\d+)\.fec$/.exec(url.pathname)?.[1]);
      const answer = opts.docquery?.(number, posted) ?? null;
      if (answer !== null) return answer;
      const body = f.filings.get(number);
      return body === undefined
        ? { status: 404, body: 'not found' }
        : { status: 200, headers: { 'content-type': 'binary/octet-stream' }, body };
    }
    if (url.hostname === 'api.open.fec.gov' && opts.openfec !== undefined) {
      return opts.openfec(
        url.searchParams.get('committee_id') ?? '',
        Number(url.searchParams.get('cycle')),
      );
    }
    return { status: 404, body: 'not found' };
  };
}

/** One OpenFEC page listing the given filings. */
function openfecPage(rows: readonly { file: number; receipt: string | null }[]): Scripted {
  return {
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      pagination: { pages: 1, page: 1, count: rows.length },
      results: rows.map((row) => ({
        file_number: row.file,
        form_type: 'F3X',
        report_type: null,
        coverage_start_date: null,
        coverage_end_date: null,
        amendment_indicator: 'N',
        receipt_date: row.receipt === null ? null : `${row.receipt}T00:00:00`,
      })),
    }),
  };
}

/** OpenFEC's lists for the fixture run: every fixture F3X, with receipt dates for some. */
const OPENFEC_LISTS: Readonly<Record<string, readonly { file: number; receipt: string | null }[]>> =
  {
    'C00797670|2026': [{ file: 2_032_495, receipt: '2026-10-20' }],
    'C00441949|2026': [{ file: 1_877_522, receipt: '2025-02-20' }],
    'C00247403|2026': [{ file: 1_918_206, receipt: '2025-10-20' }],
    'C00004036|2026': [{ file: 1_912_636, receipt: null }],
    'C00799031|2026': [{ file: 1_970_224, receipt: '2026-04-20' }],
    'C00710848|2026': [{ file: 1_985_835, receipt: null }],
    [`${OVER_ID}|2026`]: [{ file: OVER_FILE, receipt: '2026-10-20' }],
  };

function withKey(ctx: RunContext): RunContext {
  return { ...ctx, env: { ...FIXTURE_ENV, PIPELINE_RUN_ID: RUN, FEC_API_KEY: KEY } };
}

async function run(
  opts: Options & {
    key?: boolean;
    deps?: Partial<SelftestDeps>;
    bucket?: (bucket: DataBucket) => DataBucket;
  } = {},
) {
  const { bucket } = await getTestBucket('data');
  const made = await makeFetcher({ bucket, handler: handler(await served(), opts) });
  const base = fixtureContext({
    bucket: opts.bucket === undefined ? bucket : opts.bucket(bucket),
    fetcher: made.fetcher,
    now: NOW,
    runId: RUN,
  });
  const ctx = opts.key === true ? withKey(base) : base;
  const result = await runFecSelftest(ctx, { repoRoot: ROOT, ...opts.deps });
  const text = async (file: string) => {
    const bytes = await bucket.getBytes(bucketKeys.spikeReport(RUN, file));
    return bytes === null ? null : Buffer.from(bytes).toString('utf8');
  };
  const selftestText = await text('selftest.json');
  return {
    bucket,
    result,
    transport: made.transport,
    csv: await text('filings.csv'),
    selftest: selftestText === null ? null : SelftestJsonSchema.parse(JSON.parse(selftestText)),
    machineHalf: await text('machine-half.json'),
  };
}

async function rawKeys(bucket: DataBucket): Promise<string[]> {
  const keys: string[] = [];
  for await (const object of bucket.list(bucketKeys.rawFecFilingsPrefix())) keys.push(object.key);
  return keys;
}

beforeEach(async () => {
  await resetStorage();
});

afterEach(async () => {
  await removeStateDirs();
});

describe('spike-fec-selftest', () => {
  it('without the key the list is bulk and RSS and every fixture filing is equal', async () => {
    const { result, csv, selftest, transport } = await run();
    expect(result.exitCode).toBe(0);
    expect(csv).toBe(await readFile(EXPECTED, 'utf8'));
    expect(selftest?.from).toBe('owner_machine');
    expect(selftest?.product_token).toBe(productToken());
    expect(selftest?.committees).toEqual([
      {
        committee_id: 'C00797670',
        cycle: 2024,
        list_source: 'bulk_and_rss',
        filings_found: 0,
        lookups_skipped: true,
      },
      {
        committee_id: 'C00797670',
        cycle: 2026,
        list_source: 'bulk_and_rss',
        filings_found: 1,
        lookups_skipped: true,
      },
      {
        committee_id: 'C00441949',
        cycle: 2026,
        list_source: 'bulk_and_rss',
        filings_found: 2,
        lookups_skipped: true,
      },
      {
        committee_id: 'C00247403',
        cycle: 2026,
        list_source: 'bulk_and_rss',
        filings_found: 2,
        lookups_skipped: true,
      },
      {
        committee_id: 'C00004036',
        cycle: 2026,
        list_source: 'bulk_and_rss',
        filings_found: 1,
        lookups_skipped: true,
      },
      {
        committee_id: 'C00799031',
        cycle: 2026,
        list_source: 'bulk_and_rss',
        filings_found: 1,
        lookups_skipped: true,
      },
      {
        committee_id: 'C00710848',
        cycle: 2026,
        list_source: 'bulk_and_rss',
        filings_found: 1,
        lookups_skipped: true,
      },
      {
        committee_id: OVER_ID,
        cycle: 2026,
        list_source: 'bulk_and_rss',
        filings_found: 1,
        lookups_skipped: true,
      },
    ]);
    expect(selftest?.over_itemised).toEqual({
      committeeId: OVER_ID,
      rowsCents: 1_500,
      summaryCents: 1_000,
      designationChecked: true,
    });
    expect(selftest?.fallbacks).toEqual([]);
    expect(selftest?.not_fetched).toEqual([
      { committee_id: 'C00247403', file_number: 2_049_388, reason: 'http_status_404' },
    ]);
    const docquery = selftest?.hosts.find((h) => h.host === 'docquery.fec.gov');
    expect(docquery).toEqual({
      host: 'docquery.fec.gov',
      statuses: { '200': 8, '404': 1 },
      challenge: false,
      stopped: false,
    });
    const aipac = selftest?.known_figures.find(
      (f) => f.committee_id === 'C00797670' && f.cycle === 2026,
    );
    expect(aipac).toEqual({
      committee_id: 'C00797670',
      cycle: 2026,
      expected_cents: 5_328_952_953,
      found_cents: 396_284_914,
      difference_cents: 396_284_914 - 5_328_952_953,
      expected_filings: 22,
      found_filings: 1,
      expected_own_cents: 307_100_000,
      found_own_cents: 85_225_000,
      expected_earmarked_cents: 5_021_852_953,
      found_earmarked_cents: 311_059_914,
    });
    // The API is never asked without the key.
    expect(transport.pages('api.open.fec.gov')).toEqual([]);
  });

  it('with the key the OpenFEC list is used', async () => {
    const { result, csv, selftest, transport } = await run({
      key: true,
      openfec: (committee, cycle) =>
        openfecPage(OPENFEC_LISTS[`${committee}|${String(cycle)}`] ?? []),
    });
    expect(result.exitCode).toBe(0);
    expect(
      selftest?.committees.map((c) => [
        c.committee_id,
        c.cycle,
        c.list_source,
        c.filings_found,
        c.lookups_skipped,
      ]),
    ).toEqual([
      ['C00797670', 2024, 'openfec', 0, false],
      ['C00797670', 2026, 'openfec', 1, false],
      ['C00441949', 2026, 'openfec', 1, false],
      ['C00247403', 2026, 'openfec', 1, false],
      ['C00004036', 2026, 'openfec', 1, false],
      ['C00799031', 2026, 'openfec', 1, false],
      ['C00710848', 2026, 'openfec', 1, false],
      [OVER_ID, 2026, 'openfec', 1, false],
    ]);
    // The Form 1 amendment and the RSS item are on no OpenFEC F3X list.
    const expected = (await readFile(EXPECTED, 'utf8'))
      .split('\n')
      .filter((line) => !line.includes(',1892580,') && !line.includes(',2049388,'))
      .join('\n');
    expect(csv).toBe(expected);
    const requests = transport.pages('api.open.fec.gov');
    expect(requests.map((r) => r.url)).toContain(filingsUrl('C00797670', 2024, 1));
    expect(requests).toHaveLength(8);
    for (const req of requests) {
      expect(req.url).not.toContain(KEY);
      expect(req.url).not.toContain('api_key');
      expect(req.headers['X-Api-Key']).toBe(KEY);
    }
    for (const req of transport.requests.filter((r) => r.host !== 'api.open.fec.gov')) {
      expect(Object.values(req.headers)).not.toContain(KEY);
    }
    // With the key the RSS feed is not needed.
    expect(transport.pages('efilingapps.fec.gov')).toEqual([]);
  });

  it('a 429 from OpenFEC falls back for the rest of the run', async () => {
    const { result, csv, selftest, transport } = await run({
      key: true,
      openfec: () => ({ status: 429, body: 'slow down' }),
    });
    expect(result.exitCode).toBe(0);
    expect(new Set(selftest?.committees.map((c) => c.list_source))).toEqual(
      new Set(['openfec_rate_limited']),
    );
    expect(selftest?.committees.every((c) => c.lookups_skipped)).toBe(true);
    // Only the first committee's first page was asked for; every list is the keyless one.
    for (const req of transport.pages('api.open.fec.gov')) {
      expect(req.url).toBe(filingsUrl('C00797670', 2024, 1));
    }
    expect(csv).toBe(await readFile(EXPECTED, 'utf8'));
  });

  it('a 403 on docquery stops the host and records the fallbacks', async () => {
    const { result, csv, selftest, transport } = await run({
      key: true,
      openfec: (committee, cycle) =>
        openfecPage(OPENFEC_LISTS[`${committee}|${String(cycle)}`] ?? []),
      docquery: (_n, nth) => (nth === 2 ? { status: 403, body: 'forbidden' } : null),
    });
    expect(result.exitCode).toBe(0);
    // Two posted filings were asked for: the first read, the second refused; nothing after it.
    expect(transport.pages('docquery.fec.gov').map((r) => r.path)).toEqual([
      '/dcdev/posted/2032495.fec',
      '/dcdev/posted/1877522.fec',
    ]);
    expect(selftest?.fallbacks).toEqual([
      {
        committee_id: 'C00441949',
        file_number: 1_877_522,
        fallback: 'daily_zip',
        date: '2025-02-20',
      },
      {
        committee_id: 'C00247403',
        file_number: 1_918_206,
        fallback: 'daily_zip',
        date: '2025-10-20',
      },
      { committee_id: 'C00004036', file_number: 1_912_636, fallback: 'local_fetch', date: null },
      {
        committee_id: 'C00799031',
        file_number: 1_970_224,
        fallback: 'daily_zip',
        date: '2026-04-20',
      },
      { committee_id: 'C00710848', file_number: 1_985_835, fallback: 'local_fetch', date: null },
      { committee_id: OVER_ID, file_number: OVER_FILE, fallback: 'daily_zip', date: '2026-10-20' },
    ]);
    expect(selftest?.hosts.find((h) => h.host === 'docquery.fec.gov')).toEqual({
      host: 'docquery.fec.gov',
      statuses: { '200': 1, '403': 1 },
      challenge: false,
      stopped: true,
    });
    const rows = (csv ?? '').trimEnd().split('\n').slice(1);
    expect(rows.filter((r) => r.endsWith(',refused,true'))).toHaveLength(5);
    expect(rows.filter((r) => r.endsWith(',refused,false'))).toHaveLength(1);
    expect(rows.filter((r) => r.includes(',equal,true'))).toHaveLength(1);
  });

  it("every request carried the project's user agent", async () => {
    const { transport } = await run({
      key: true,
      openfec: (committee, cycle) =>
        openfecPage(OPENFEC_LISTS[`${committee}|${String(cycle)}`] ?? []),
      docquery: (_n, nth) => (nth === 3 ? { status: 403, body: 'forbidden' } : null),
    });
    expect(transport.requests.length).toBeGreaterThan(10);
    for (const req of transport.requests) {
      expect(req.headers['User-Agent']?.startsWith(`${productToken()}/`), req.url).toBe(true);
    }
  });

  it('no report-viewer path is requested', async () => {
    const { result, transport } = await run();
    expect(result.exitCode).toBe(0);
    for (const req of transport.requests) {
      expect(req.path).not.toContain('/cgi-bin/');
    }
    expect(
      transport.pages('docquery.fec.gov').every((r) => /^\/dcdev\/posted\/\d+\.fec$/.test(r.path)),
    ).toBe(true);
  });

  it('the raw prefix is empty when the run ends', async () => {
    const plain = await run();
    expect(await rawKeys(plain.bucket)).toEqual([]);

    // The reader throws on one filing: it is recorded as a parser fault and the run goes on.
    await resetStorage();
    const thrown = await run({
      deps: {
        read: (bytes, mapping, opts) => {
          if (opts.fileNumber === 1_918_206) throw new Error('corrupted fixture');
          return readFiling(bytes, mapping, opts);
        },
      },
    });
    expect(thrown.result.exitCode).toBe(0);
    expect(thrown.csv).toContain(
      'C00247403,2026,1918206,,,,,,23,,,,,parser_error:reader_threw,true',
    );
    expect(await rawKeys(thrown.bucket)).toEqual([]);

    // A bucket error while a filing is held is a run error; the filing is still deleted.
    await resetStorage();
    const failed = await run({
      bucket: (bucket) => ({
        ...bucket,
        getBytes: (key) =>
          key.startsWith(bucketKeys.rawFecFilingsPrefix())
            ? Promise.reject(new Error('bucket unavailable'))
            : bucket.getBytes(key),
      }),
    });
    expect(failed.result.exitCode).toBe(1);
    expect(failed.selftest).toBeNull();
    expect(await rawKeys(failed.bucket)).toEqual([]);
  });

  it('machine-half.json is written', async () => {
    const { machineHalf } = await run();
    expect(JSON.parse(machineHalf ?? 'null')).toEqual({
      agreement: { result: 'pending', detail: 'no measures.json' },
      walk: { result: 'pending', detail: 'no walk.csv' },
      // The RSS item the fake does not serve is judged and open.
      filings: { result: 'pending', detail: 'C00247403/2049388' },
    });
  });
  it('a bulk file that cannot be read is recorded and its lists are marked partial', async () => {
    const { result, csv, selftest } = await run({ missing: ['oth24.zip'] });
    expect(result.exitCode).toBe(0);
    expect(selftest?.bulk_files).toEqual([
      { file: 'oth24.zip', cycle: 2024, read: false, reason: 'http_status' },
      { file: 'pas224.zip', cycle: 2024, read: true, reason: null },
      { file: 'oth26.zip', cycle: 2026, read: true, reason: null },
      { file: 'pas226.zip', cycle: 2026, read: true, reason: null },
      { file: 'committee_summary_2026.csv', cycle: 2026, read: true, reason: null },
    ]);
    expect(selftest?.committees[0]).toMatchObject({
      committee_id: 'C00797670',
      cycle: 2024,
      list_source: 'bulk_partial_and_rss',
    });
    expect(selftest?.committees[1]?.list_source).toBe('bulk_and_rss');
    expect(csv).toBe(await readFile(EXPECTED, 'utf8'));

    // Without the pick's `oth` file no committee is picked, and the rest still runs.
    await resetStorage();
    const noPick = await run({ missing: ['oth26.zip'] });
    expect(noPick.result.exitCode).toBe(0);
    expect(noPick.selftest?.over_itemised).toBeNull();
    expect(noPick.selftest?.committees.map((c) => c.committee_id)).not.toContain(OVER_ID);
    expect(noPick.csv).not.toContain(OVER_ID);
  });

  it('a store that times out while a bulk file streams records the file as unread and the run goes on', async () => {
    const timedOut = (): Readable =>
      new Readable({
        read() {
          this.destroy(
            new DOMException('The operation was aborted due to timeout', 'TimeoutError'),
          );
        },
      });
    const { result, selftest } = await run({
      bucket: (bucket) => ({
        ...bucket,
        getStream: async (key) => {
          const found = await bucket.getStream(key);
          return found !== null && key.endsWith('/oth24.zip')
            ? { ...found, body: timedOut() }
            : found;
        },
      }),
    });
    expect(result.exitCode).toBe(0);
    expect(selftest?.bulk_files).toEqual([
      { file: 'oth24.zip', cycle: 2024, read: false, reason: 'store_timeout' },
      { file: 'pas224.zip', cycle: 2024, read: true, reason: null },
      { file: 'oth26.zip', cycle: 2026, read: true, reason: null },
      { file: 'pas226.zip', cycle: 2026, read: true, reason: null },
      { file: 'committee_summary_2026.csv', cycle: 2026, read: true, reason: null },
    ]);
    expect(selftest?.committees[0]).toMatchObject({
      committee_id: 'C00797670',
      cycle: 2024,
      list_source: 'bulk_partial_and_rss',
    });
  });
});
