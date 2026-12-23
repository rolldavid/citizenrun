import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { EXTRACTION_FIELDS } from '@citizenrun/ai';
import type { Logger } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { parseContestRefKey } from '../crawlers/refs.ts';
import { readPageIndex, writePageIndex } from '../crawlers/page-index.ts';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { textSha256 } from '../crawlers/text-store.ts';
import { windowText } from '../crawlers/window.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { fixtureContext, quietLog } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import {
  CLERK_CONTEST,
  CLERK_GENERAL,
  CLERK_TRACK,
  FIXTURE_NOW,
  HTML_PAGE,
  HTML_TYPE,
  INDEXED_HOST,
  JURISDICTION_KEY,
  LINK_HTML,
  LINK_PDF,
  LINK_SCANNED,
  OFFICE_BOARD,
  OFFICE_CLERK,
  OFFICE_TREASURER,
  SAVED_PAGES,
  WEBSITE_HOST,
  exportRow,
  recordingFetcher,
  reportId,
  writeExport,
  writeFixtureBundle,
} from './__fixtures__/field-reports/zz-world.ts';
import type { FixtureAnswer, RecordingFetcher } from './__fixtures__/field-reports/zz-world.ts';
import {
  FIELD_REPORT_STATE_KEY,
  FieldReportStateError,
  FieldReportsFromError,
  SHARED_HOSTING_DOMAINS,
  afterFetch,
  decideHost,
  isPathTenancyHost,
  fieldPlan,
  readFieldReportState,
  registrableDomain,
  runFieldReports,
} from './field-reports.ts';
import type { FieldReportRecord, FieldReportState } from './field-reports.ts';
import { writeFindings } from './findings-file.ts';
import type { Finding } from './findings-file.ts';
import { writeLocalFindings } from './local-findings-file.ts';
import { fixtureFindingsFile } from './queue.fixtures.ts';
import { readQueue } from './queue.ts';
import type { QueueEntry } from './queue.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const BUNDLE_AT = new Date(FIXTURE_NOW.getTime() - DAY);
const EXPORT_DATE = '2026-12-14';
const NO_HOSTS: ReadonlySet<string> = new Set();

type World = { bucket: MemoryBucket; fetcher: RecordingFetcher };

async function world(
  answers: Readonly<Record<string, FixtureAnswer | readonly FixtureAnswer[]>> = SAVED_PAGES,
): Promise<World> {
  const bucket = createMemoryBucket();
  await writeFixtureBundle(bucket, BUNDLE_AT);
  return { bucket, fetcher: recordingFetcher(bucket, answers) };
}

async function run(
  w: World,
  opts: { now?: Date; log?: Logger; dryRun?: boolean; fromDir?: string } = {},
): Promise<Awaited<ReturnType<typeof runFieldReports>>> {
  const ctx = fixtureContext({
    bucket: w.bucket,
    fetcher: w.fetcher,
    now: opts.now ?? FIXTURE_NOW,
    log: opts.log ?? quietLog(),
  });
  return runFieldReports(ctx, { dryRun: opts.dryRun ?? false, fromDir: opts.fromDir ?? null });
}

async function stateOf(w: World): Promise<FieldReportState> {
  const state = await readFieldReportState(w.bucket);
  expect(state).not.toBeNull();
  return state ?? { version: 1, exports_read: [], reports: {}, texts: {} };
}

async function recordOf(w: World, n: number): Promise<FieldReportRecord> {
  const record = (await stateOf(w)).reports[reportId(n)];
  expect(record).toBeDefined();
  return record as FieldReportRecord;
}

async function report(
  w: World,
  rows: readonly (Readonly<Record<string, unknown>> | string)[],
  exportId = 'fixture-export-1',
): Promise<string> {
  return writeExport(w.bucket, EXPORT_DATE, exportId, rows);
}

/** The text hash the saved HTML page gives: one unit. */
const HTML_TEXT_SHA = textSha256(
  windowText(extractHtmlText(decodeHtml(HTML_PAGE, HTML_TYPE)), 'html').text,
);

/** The pass A findings of `entry` written as collect writes them, modified at `at`. */
async function answer(
  w: World,
  entry: QueueEntry,
  findings: readonly Omit<Finding, 'scanned'>[],
  at: Date,
): Promise<void> {
  await writeFindings(
    w.bucket,
    fixtureFindingsFile(
      entry,
      findings.map((f) => ({ ...f, scanned: false })),
    ),
  );
  w.bucket.setLastModified(bucketKeys.findings(entry.text_sha256, 'A'), at);
}

function refOf(entry: QueueEntry, key: string): string {
  const ref = entry.refs.find((r) => r.key === key)?.ref;
  expect(ref).toBeDefined();
  return ref ?? '';
}

async function onlyEntry(w: World): Promise<QueueEntry> {
  const queue = await readQueue(w.bucket);
  expect(queue).toHaveLength(1);
  return queue[0] as QueueEntry;
}

/** Queues one report, then answers its entry and runs again an hour later. */
async function queueThenAnswer(
  w: World,
  row: Readonly<Record<string, unknown>>,
  findings: (entry: QueueEntry) => readonly Omit<Finding, 'scanned'>[],
): Promise<{ entry: QueueEntry; record: FieldReportRecord }> {
  await report(w, [row]);
  await run(w);
  const entry = await onlyEntry(w);
  await answer(w, entry, findings(entry), new Date(FIXTURE_NOW.getTime() + HOUR / 2));
  await run(w, { now: new Date(FIXTURE_NOW.getTime() + HOUR) });
  return { entry, record: await recordOf(w, 1) };
}

/** Every object's text outside the worker's exports, gunzipped where gzip. */
function storedTexts(bucket: MemoryBucket): Promise<{ key: string; text: string }[]> {
  return Promise.all(
    bucket
      .keys()
      .filter((key) => !key.startsWith('field-reports/'))
      .map(async (key) => {
        const bytes = (await bucket.getBytes(key)) ?? new Uint8Array();
        const gz = bytes[0] === 0x1f && bytes[1] === 0x8b;
        return { key, text: Buffer.from(gz ? gunzipSync(bytes) : bytes).toString('utf8') };
      }),
  );
}

function keysOf(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) keysOf(item, out);
  } else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      out.add(key);
      keysOf(item, out);
    }
  }
  return out;
}

describe('the host rule', () => {
  const rule = (url: string, websiteHost: string | null = WEBSITE_HOST, hosts = NO_HOSTS) =>
    decideHost({ url, websiteHost, stateHosts: hosts });

  it('host rule: the website host', () => {
    expect(rule('https://www.fixturecounty.example/fees')).toEqual({
      allowed: true,
      basis: 'website',
    });
  });

  it("host rule: the website's domain", () => {
    expect(registrableDomain(WEBSITE_HOST)).toBe('fixturecounty.example');
    expect(rule('https://clerk.fixturecounty.example/x')).toEqual({
      allowed: true,
      basis: 'website_domain',
    });
    expect(rule('https://fixturecounty.example/x')).toEqual({
      allowed: true,
      basis: 'website_domain',
    });
    expect(rule('https://evilfixturecounty.example/x')).toEqual({ allowed: false });
  });

  it("host rule: a shared host's tenant", () => {
    expect(SHARED_HOSTING_DOMAINS.has('wixsite.com')).toBe(true);
    expect(rule('https://evil.wixsite.com/fees', 'cityofzz.wixsite.com')).toEqual({
      allowed: false,
    });
    expect(rule('https://wixsite.com/fees', 'cityofzz.wixsite.com')).toEqual({ allowed: false });
    expect(rule('https://cityofzz.wixsite.com/fees', 'cityofzz.wixsite.com')).toEqual({
      allowed: true,
      basis: 'website',
    });
  });

  it('host rule: a host shared by path', () => {
    const site = 'sites.google.com';
    expect(isPathTenancyHost(site)).toBe(true);
    expect(rule('https://sites.google.com/view/anyone-can-publish-this/fees', site)).toEqual({
      allowed: false,
    });
    expect(rule('https://sites.google.com/view/cityofzz/fees', site)).toEqual({ allowed: false });
    expect(rule('https://docs.google.com/document/d/x', site)).toEqual({ allowed: false });
    expect(rule('https://www.facebook.com/someone.else', 'www.facebook.com')).toEqual({
      allowed: false,
    });
    expect(rule('https://m.facebook.com/someone.else', 'www.facebook.com')).toEqual({
      allowed: false,
    });
    expect(rule('https://s3.amazonaws.com/any-bucket/fees.pdf', 's3.amazonaws.com')).toEqual({
      allowed: false,
    });
    expect(
      rule('https://www.facebook.com/someone.else', null, new Set(['www.facebook.com'])),
    ).toEqual({ allowed: false });
    expect(rule('https://elections.fixture.example.gov/x', site)).toEqual({
      allowed: true,
      basis: 'gov',
    });
    expect(isPathTenancyHost('cityofzz.wixsite.com')).toBe(false);
    expect(isPathTenancyHost('bucket.s3.amazonaws.com')).toBe(false);
    expect(isPathTenancyHost('www.fixturecounty.example')).toBe(false);
  });

  it('host rule: .gov', () => {
    expect(rule('https://elections.fixture.example.gov/x', null)).toEqual({
      allowed: true,
      basis: 'gov',
    });
    expect(rule('https://gov.example.com/x', null)).toEqual({ allowed: false });
    expect(rule('https://x.gov.example.com/y', null)).toEqual({ allowed: false });
    expect(rule('https://example.gov.evil.com/y', null)).toEqual({ allowed: false });
  });

  it("host rule: the state's page index", async () => {
    const bucket = createMemoryBucket();
    const row = (url: string, host: string) => ({
      url,
      host,
      jurisdiction_key: JURISDICTION_KEY,
      kind: 'html' as const,
      status: 200,
      etag: null,
      last_modified: null,
      raw_sha256: null,
      text_sha256: null,
      fetched_at: null,
      checked_at: null,
      selected: true,
      reason: 'fixture',
    });
    await writePageIndex(bucket, 'ZZ', [row(`https://${INDEXED_HOST}/a`, INDEXED_HOST)]);
    await writePageIndex(bucket, 'YY', [
      row('https://other.fixture-archive.example/a', 'other.fixture-archive.example'),
    ]);
    const hosts = async (st: string) =>
      new Set([...(await readPageIndex(bucket, st)).values()].map((r) => r.host));
    const url = `https://${INDEXED_HOST}/fees`;
    expect(rule(url, null, await hosts('ZZ'))).toEqual({ allowed: true, basis: 'page_index' });
    expect(rule(url, null, await hosts('YY'))).toEqual({ allowed: false });
  });

  it('host rule: normalising', () => {
    expect(rule('https://WWW.FixtureCounty.Example./fees')).toEqual({
      allowed: true,
      basis: 'website',
    });
  });

  it('host rule: IP literals', () => {
    expect(rule('https://192.0.2.1/x')).toEqual({ allowed: false });
    expect(rule('https://[2001:db8::1]/x')).toEqual({ allowed: false });
    expect(rule('http://www.fixturecounty.example/fees')).toEqual({ allowed: false });
    expect(rule('https://localhost/x')).toEqual({ allowed: false });
  });
});

describe('triage of a new report', () => {
  it('a report without a link is not processed', async () => {
    const w = await world();
    await report(w, [exportRow(1, { source_url: null })]);
    await run(w);
    expect(await recordOf(w, 1)).toMatchObject({ status: 'no_link', host: null, url: null });
    expect(w.fetcher.requests).toHaveLength(0);
  });

  it('a link off the host rule is never fetched', async () => {
    const w = await world();
    await report(w, [exportRow(1, { source_url: 'https://www.example.com/fees' })]);
    await run(w);
    expect(await recordOf(w, 1)).toMatchObject({
      status: 'host_not_allowed',
      url: null,
      host: 'www.example.com',
    });
    expect(w.fetcher.requests).toHaveLength(0);
  });

  it('an office not in the bundle', async () => {
    const w = await world();
    await report(w, [exportRow(1, { office_slug: 'fixture-county-nowhere' })]);
    await run(w);
    expect(await recordOf(w, 1)).toMatchObject({ status: 'office_unknown', url: null });
    expect(w.fetcher.requests).toHaveLength(0);
  });

  it('fields the extractor cannot read', async () => {
    const w = await world();
    const fields = [
      'title',
      'seats_up_next',
      'term_limit_terms',
      'partisan',
      'pay_kind',
      'eligibility',
      'petition_due',
    ];
    await report(
      w,
      fields.map((field, i) => exportRow(i + 1, { field })),
    );
    await run(w);
    for (const [i, field] of fields.entries()) {
      expect(fieldPlan(field)).toBeNull();
      expect(await recordOf(w, i + 1)).toMatchObject({
        status: 'field_not_extractable',
        url: null,
      });
    }
    expect(w.fetcher.requests).toHaveLength(0);
  });
});

describe('fetching a link', () => {
  it('crawl-policy deferrals wait without counting', async () => {
    const w = await world({
      [LINK_HTML]: [
        { kind: 'disallowed', reason: 'daily_cap' },
        { kind: 'disallowed', reason: 'retry_later' },
        { kind: 'disallowed', reason: 'election_night' },
      ],
    });
    await report(w, [exportRow(1)]);
    for (let i = 0; i < 3; i += 1) {
      await run(w, { now: new Date(FIXTURE_NOW.getTime() + i * HOUR) });
      expect(await recordOf(w, 1)).toMatchObject({ status: 'fetch_waiting', attempts: 0 });
    }
    expect(w.fetcher.requests).toHaveLength(3);
    expect(w.fetcher.requests[0]).toMatchObject({ url: LINK_HTML, class: 'crawl', state: 'ZZ' });
  });

  it('three errors fail the fetch', async () => {
    const w = await world({ [LINK_HTML]: { kind: 'error', status: null, reason: 'timeout' } });
    await report(w, [exportRow(1)]);
    const seen: [string, number][] = [];
    for (let i = 0; i < 3; i += 1) {
      await run(w, { now: new Date(FIXTURE_NOW.getTime() + i * HOUR) });
      const record = await recordOf(w, 1);
      seen.push([record.status, record.attempts]);
    }
    expect(seen).toEqual([
      ['fetch_waiting', 1],
      ['fetch_waiting', 2],
      ['fetch_failed', 3],
    ]);
    expect((await recordOf(w, 1)).reason).toBe('attempts');
    expect(afterFetch({ kind: 'error', status: 503, reason: 'http_status' }, 0)).toEqual({
      next: 'wait',
      attempts: 1,
    });
    expect(afterFetch({ kind: 'error', status: 404, reason: 'http_status' }, 0)).toEqual({
      next: 'failed',
      reason: 'http_status',
      attempts: 0,
    });
  });

  it('refusals and challenges end the fetch', async () => {
    const w = await world({
      [LINK_HTML]: { kind: 'disallowed', reason: 'blocked_host' },
      [LINK_PDF]: { kind: 'challenge', status: 403 },
    });
    await report(w, [exportRow(1), exportRow(2, { source_url: LINK_PDF })]);
    await run(w);
    expect(await recordOf(w, 1)).toMatchObject({ status: 'fetch_failed', reason: 'blocked_host' });
    expect(await recordOf(w, 2)).toMatchObject({ status: 'fetch_failed', reason: 'challenge' });
  });

  it('a redirect off the host rule', async () => {
    const w = await world({
      [LINK_HTML]: {
        body: HTML_PAGE,
        contentType: HTML_TYPE,
        finalUrl: 'https://www.example.com/fees',
      },
    });
    await report(w, [exportRow(1)]);
    await run(w);
    expect(await recordOf(w, 1)).toMatchObject({
      status: 'host_not_allowed',
      reason: 'redirect_host',
      url: null,
      final_url: null,
      texts: [],
    });
    expect(w.bucket.keys().filter((key) => key.startsWith('cache/text/'))).toEqual([]);
    expect(await readQueue(w.bucket)).toEqual([]);
    // The fetcher is told to follow a redirect only to a host the rule admits.
    const follow = w.fetcher.requests[0]?.followRedirect;
    expect(follow?.('https://www.example.com/fees')).toBe(false);
    expect(follow?.('https://clerk.fixturecounty.example/fees')).toBe(true);
    expect(afterFetch({ kind: 'error', status: 302, reason: 'redirect_refused' }, 0)).toEqual({
      next: 'redirect_host',
    });
  });

  it('a scanned PDF gives no value', async () => {
    const w = await world();
    await report(w, [exportRow(1, { source_url: LINK_SCANNED })]);
    await run(w);
    expect(await recordOf(w, 1)).toMatchObject({ status: 'no_value', reason: 'scanned' });
    expect(await readQueue(w.bucket)).toEqual([]);
  });

  it('a PDF with a text layer is extracted and queued', async () => {
    const w = await world();
    await report(w, [exportRow(1, { source_url: LINK_PDF })]);
    await run(w);
    const record = await recordOf(w, 1);
    expect(record).toMatchObject({ status: 'queued', final_url: LINK_PDF });
    expect(record.texts).toHaveLength(1);
    expect((await onlyEntry(w)).text_sha256).toBe(record.texts[0]);
  });
});

describe('the queue entry', () => {
  it('one pass A entry at the head, the reported field only', async () => {
    const w = await world();
    await report(w, [exportRow(1)]);
    const result = await run(w);
    const entry = await onlyEntry(w);
    expect(entry).toMatchObject({
      text_sha256: HTML_TEXT_SHA,
      pass: 'A',
      url: LINK_HTML,
      state: 'ZZ',
      jurisdiction_keys: [JURISDICTION_KEY],
      urgency_days: 0,
      population: 50_000,
      content: 'text',
      refs: [
        {
          ref: 'o1',
          kind: 'office',
          key: OFFICE_CLERK,
          label: 'County Clerk, Fixture County, 1 seat',
        },
      ],
      fields: ['filing_fee'],
    });
    expect(result.queued).toBe(1);
    const state = await stateOf(w);
    expect(state.reports[reportId(1)]).toMatchObject({
      status: 'queued',
      url: LINK_HTML,
      final_url: LINK_HTML,
      texts: [HTML_TEXT_SHA],
    });
    expect(state.texts[HTML_TEXT_SHA]).toEqual({
      asked: {},
      pending: { asked: { [OFFICE_CLERK]: ['filing_fee'] }, since: FIXTURE_NOW.toISOString() },
    });
  });

  it('a date field asks contest refs', async () => {
    const w = await world();
    await report(w, [
      exportRow(1, { field: 'filing_deadline' }),
      exportRow(2, { field: 'filing_deadline', office_slug: OFFICE_BOARD, source_url: LINK_PDF }),
    ]);
    await run(w);
    const queue = await readQueue(w.bucket);
    const clerk = queue.find((e) => e.text_sha256 === HTML_TEXT_SHA);
    expect(clerk?.fields).toEqual(['filing_closes']);
    const contests = (clerk?.refs ?? []).filter((r) => r.kind === 'contest');
    expect(contests.map((r) => [r.ref, r.label])).toEqual([
      ['c1', '2027-06-01 primary, party_primary filers'],
      ['c2', '2027-11-02 general, nonpartisan filers'],
      ['c3', '2027-11-02 general, write_in filers'],
    ]);
    expect(contests[1]?.key).toBe(CLERK_CONTEST);
    expect(CLERK_CONTEST).toBe(`contest|2027-11-02|general|nonpartisan|jur:${JURISDICTION_KEY}`);
    for (const ref of contests) {
      expect(parseContestRefKey(ref.key)?.scope).toEqual({
        kind: 'jurisdiction',
        key: JURISDICTION_KEY,
      });
    }
    // At most six, the earliest by key.
    const board = queue.find((e) => e.text_sha256 !== HTML_TEXT_SHA);
    const boardContests = (board?.refs ?? []).filter((r) => r.kind === 'contest');
    expect(boardContests.map((r) => r.label)).toEqual(
      [1, 2, 3, 4, 5, 6].map((m) => `2027-0${String(m)}-15 general, nonpartisan filers`),
    );
  });

  it('a whole-office report asks the act-on fields', async () => {
    const w = await world();
    await report(w, [exportRow(1, { field: null })]);
    await run(w);
    expect((await onlyEntry(w)).fields).toEqual([
      'pay_amount',
      'pay_period',
      'pay_annual',
      'election_date',
      'filing_opens',
      'filing_closes',
      'filing_closes_time',
      'filing_fee',
      'signatures',
      'where_to_file',
    ]);
  });

  it('in-flight texts are not queued twice', async () => {
    const w = await world();
    await report(w, [exportRow(1)]);
    await run(w);
    await w.bucket.delete([bucketKeys.aiQueue()]);
    await w.bucket.putBytes(
      bucketKeys.aiBatchOpen('msgbatch_fixture_9'),
      Buffer.from(JSON.stringify({ batch_id: 'msgbatch_fixture_9' })),
      'application/json',
    );
    await w.bucket.putBytes(
      bucketKeys.aiBatchManifest('msgbatch_fixture_9'),
      Buffer.from(
        JSON.stringify({ purpose: 'extract', items: [{ text_sha256: HTML_TEXT_SHA, pass: 'A' }] }),
      ),
      'application/json',
    );
    const result = await run(w, { now: new Date(FIXTURE_NOW.getTime() + HOUR) });
    expect(result.queued).toBe(0);
    expect(await w.bucket.head(bucketKeys.aiQueue())).toBeNull();
    expect((await recordOf(w, 1)).status).toBe('queued');
  });

  it('crawl findings are reused', async () => {
    const w = await world();
    const crawlEntry: QueueEntry = {
      text_sha256: HTML_TEXT_SHA,
      pass: 'A',
      url: LINK_HTML,
      state: 'ZZ',
      jurisdiction_keys: [JURISDICTION_KEY],
      refs: [
        {
          ref: 'o1',
          kind: 'office',
          key: OFFICE_BOARD,
          label: 'Board of Supervisors, Fixture County, 5 seats',
        },
        {
          ref: 'o2',
          kind: 'office',
          key: OFFICE_CLERK,
          label: 'County Clerk, Fixture County, 1 seat',
        },
      ],
      fields: [...EXTRACTION_FIELDS],
      urgency_days: null,
      population: 50_000,
      est_input_tokens: 1000,
      enqueued_at: '2026-11-20T00:00:00.000Z',
      content: 'text',
    };
    await answer(
      w,
      crawlEntry,
      [{ ref: 'o2', field: 'filing_fee', value: 5000, quote: 'The filing fee is $50.' }],
      new Date('2026-11-20T16:00:00.000Z'),
    );
    await report(w, [exportRow(1)]);
    const result = await run(w);
    expect(result.queued).toBe(0);
    expect(await w.bucket.head(bucketKeys.aiQueue())).toBeNull();
    const record = await recordOf(w, 1);
    expect(record.status).toBe('supported');
    expect(record.evidence.map((e) => [e.column, e.value])).toEqual([['filing_fee_cents', 5000]]);
  });

  it('findings without the office are re-asked with the union', async () => {
    const w = await world();
    const crawlEntry: QueueEntry = {
      text_sha256: HTML_TEXT_SHA,
      pass: 'A',
      url: LINK_HTML,
      state: 'ZZ',
      jurisdiction_keys: [JURISDICTION_KEY],
      refs: [
        {
          ref: 'o1',
          kind: 'office',
          key: OFFICE_TREASURER,
          label: 'County Treasurer, Fixture County, 1 seat',
        },
      ],
      fields: ['pay_amount', 'pay_period'],
      urgency_days: null,
      population: 50_000,
      est_input_tokens: 1000,
      enqueued_at: '2026-11-20T00:00:00.000Z',
      content: 'text',
    };
    await answer(w, crawlEntry, [], new Date('2026-11-20T16:00:00.000Z'));
    await report(w, [exportRow(1)]);
    await run(w);
    const entry = await onlyEntry(w);
    expect(entry.refs.map((r) => [r.ref, r.key])).toEqual([
      ['o1', OFFICE_CLERK],
      ['o2', OFFICE_TREASURER],
    ]);
    expect(entry.fields).toEqual([...EXTRACTION_FIELDS]);
    expect((await stateOf(w)).texts[HTML_TEXT_SHA]?.pending).toEqual({
      asked: { [OFFICE_CLERK]: [...EXTRACTION_FIELDS], [OFFICE_TREASURER]: [...EXTRACTION_FIELDS] },
      since: FIXTURE_NOW.toISOString(),
    });
    expect((await recordOf(w, 1)).status).toBe('queued');
  });

  it('a finished request is promoted', async () => {
    const w = await world();
    const { record } = await queueThenAnswer(w, exportRow(1), () => []);
    expect((await stateOf(w)).texts[HTML_TEXT_SHA]).toEqual({
      asked: { [OFFICE_CLERK]: ['filing_fee'] },
      pending: null,
    });
    expect(record).toMatchObject({ status: 'no_value', reason: 'no_finding' });
  });

  it('a request older than the pending one is not promoted', async () => {
    const w = await world();
    await report(w, [exportRow(1)]);
    await run(w);
    const entry = await onlyEntry(w);
    await answer(w, entry, [], new Date(FIXTURE_NOW.getTime() - HOUR));
    await run(w, { now: new Date(FIXTURE_NOW.getTime() + HOUR) });
    expect((await stateOf(w)).texts[HTML_TEXT_SHA]?.pending).not.toBeNull();
    expect((await recordOf(w, 1)).status).toBe('queued');
  });
});

describe('evaluation', () => {
  it('a grounded value becomes field_report evidence', async () => {
    const w = await world();
    const { record } = await queueThenAnswer(w, exportRow(1), (entry) => [
      {
        ref: refOf(entry, OFFICE_CLERK),
        field: 'filing_fee',
        value: 5000,
        quote: 'Filing fee: $50.00',
      },
    ]);
    expect(record.status).toBe('supported');
    expect(record.supported_at).toBe(new Date(FIXTURE_NOW.getTime() + HOUR).toISOString());
    expect(record.evidence).toEqual([
      {
        table: 'offices',
        key: OFFICE_CLERK,
        ref_key: OFFICE_CLERK,
        unit_sha256: HTML_TEXT_SHA,
        column: 'filing_fee_cents',
        kind: 'field_report',
        value: 5000,
        source_url: LINK_HTML,
        quote: 'Filing fee: $50.00',
        checked_at: new Date(FIXTURE_NOW.getTime() + HOUR).toISOString(),
      },
    ]);
  });

  it('a deadline becomes notice evidence', async () => {
    const w = await world();
    const { record } = await queueThenAnswer(
      w,
      exportRow(1, { field: 'filing_deadline' }),
      (entry) => [
        {
          ref: refOf(entry, CLERK_CONTEST),
          field: 'filing_closes',
          value: '2027-03-04',
          quote: 'Declarations must be filed by March 4, 2027.',
        },
      ],
    );
    expect(record.status).toBe('supported');
    expect(record.evidence).toMatchObject([
      {
        table: 'filing_tracks',
        key: CLERK_TRACK,
        ref_key: CLERK_CONTEST,
        column: 'closes_on',
        kind: 'notice',
        value: '2027-03-04',
      },
    ]);
    expect(CLERK_TRACK.startsWith(CLERK_GENERAL)).toBe(true);
  });

  it('an implausible value is dropped', async () => {
    const w = await world();
    const { record } = await queueThenAnswer(
      w,
      exportRow(1, { field: 'filing_deadline' }),
      (entry) => [
        {
          ref: refOf(entry, CLERK_CONTEST),
          field: 'filing_closes',
          value: '2027-11-10',
          quote: 'Declarations must be filed by November 10, 2027.',
        },
      ],
    );
    expect(record).toMatchObject({ status: 'no_value', reason: 'implausible', evidence: [] });
  });

  it('a pass B disagreement drops the value', async () => {
    const w = await world();
    await report(w, [exportRow(1)]);
    await run(w);
    const entry = await onlyEntry(w);
    const o1 = refOf(entry, OFFICE_CLERK);
    await answer(
      w,
      entry,
      [{ ref: o1, field: 'filing_fee', value: 5000, quote: 'Filing fee: $50.00' }],
      new Date(FIXTURE_NOW.getTime() + HOUR / 2),
    );
    await writeFindings(
      w.bucket,
      fixtureFindingsFile({ ...entry, pass: 'B' }, [
        { ref: o1, field: 'filing_fee', value: 7500, quote: 'Filing fee: $75.00', scanned: false },
      ]),
    );
    await run(w, { now: new Date(FIXTURE_NOW.getTime() + HOUR) });
    expect(await recordOf(w, 1)).toMatchObject({ status: 'no_value', reason: 'disagreement' });
  });

  it('a local-model disagreement drops the value', async () => {
    const w = await world();
    await report(w, [exportRow(1)]);
    await run(w);
    const entry = await onlyEntry(w);
    const o1 = refOf(entry, OFFICE_CLERK);
    await answer(
      w,
      entry,
      [{ ref: o1, field: 'filing_fee', value: 5000, quote: 'Filing fee: $50.00' }],
      new Date(FIXTURE_NOW.getTime() + HOUR / 2),
    );
    const passA = fixtureFindingsFile(entry, [
      { ref: o1, field: 'filing_fee', value: 6000, quote: 'Filing fee: $60.00', scanned: false },
    ]);
    await writeLocalFindings(w.bucket, {
      text_sha256: passA.text_sha256,
      pass: 'L',
      url: passA.url,
      state: passA.state,
      jurisdiction_keys: passA.jurisdiction_keys,
      refs: passA.refs,
      fields: passA.fields,
      content: passA.content,
      model: 'fixture-local-model',
      prompt_version: passA.prompt_version,
      status: 'ok',
      collected_at: passA.collected_at,
      findings: passA.findings,
      dropped: {},
      quantisation: null,
    });
    await run(w, { now: new Date(FIXTURE_NOW.getTime() + HOUR) });
    expect(await recordOf(w, 1)).toMatchObject({ status: 'no_value', reason: 'disagreement' });
  });
});

describe('the outcome after a bundle', () => {
  const supported = async (w: World) =>
    queueThenAnswer(w, exportRow(1), (entry) => [
      {
        ref: refOf(entry, OFFICE_CLERK),
        field: 'filing_fee',
        value: 5000,
        quote: 'Filing fee: $50.00',
      },
    ]);

  it('resolved after a bundle that lists it', async () => {
    const w = await world();
    expect((await supported(w)).record.status).toBe('supported');
    await writeFixtureBundle(w.bucket, new Date(FIXTURE_NOW.getTime() + DAY), [reportId(1)]);
    await run(w, { now: new Date(FIXTURE_NOW.getTime() + DAY + HOUR) });
    const record = await recordOf(w, 1);
    expect(record.status).toBe('resolved');
    expect(record.evidence).toHaveLength(1);
  });

  it('not supported after a bundle that does not', async () => {
    const w = await world();
    await supported(w);
    await writeFixtureBundle(w.bucket, new Date(FIXTURE_NOW.getTime() + DAY));
    await run(w, { now: new Date(FIXTURE_NOW.getTime() + DAY + HOUR) });
    const record = await recordOf(w, 1);
    expect(record.status).toBe('not_supported');
    expect(record.evidence).toHaveLength(1);
  });

  it('a bundle built before the evidence decides nothing', async () => {
    const w = await world();
    await supported(w);
    await writeFixtureBundle(w.bucket, FIXTURE_NOW, [reportId(1)]);
    await run(w, { now: new Date(FIXTURE_NOW.getTime() + 2 * HOUR) });
    expect((await recordOf(w, 1)).status).toBe('supported');
  });
});

describe('exports, the state file and privacy', () => {
  it('an export is read once', async () => {
    const w = await world();
    const key = await report(w, [exportRow(1, { source_url: null })]);
    expect((await run(w)).exportsRead).toBe(1);
    const second = await run(w, { now: new Date(FIXTURE_NOW.getTime() + HOUR) });
    expect(second).toMatchObject({ exportsRead: 0, newReports: 0 });
    expect((await stateOf(w)).exports_read).toEqual([key]);
  });

  it('a pulled folder is read after the home exports, and an unreadable or invalid file stops nothing', async () => {
    const w = await world();
    const homeKey = await report(w, [exportRow(1, { source_url: null })]);
    const dir = await mkdtemp(join(tmpdir(), 'field-reports-from-'));
    const put = async (path: string, bytes: Uint8Array | string) => {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), bytes);
    };
    try {
      await put('pull.json', '{"format":"some-other-format"}');
      await expect(run(w, { fromDir: dir })).rejects.toBeInstanceOf(FieldReportsFromError);
      await put('pull.json', '{"format":"citizenrun-field-reports-pull"}');
      // Report 1 is the home's; the second line is not a row.
      const rows = [exportRow(1), 'not json at all', exportRow(2, { source_url: null })];
      const pulled = `field-reports/${EXPORT_DATE}/pulled-1.ndjson.gz`;
      const broken = `field-reports/${EXPORT_DATE}/pulled-0.ndjson.gz`;
      await put(
        pulled,
        gzipSync(rows.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n')),
      );
      await put(broken, 'not gzip');
      await put(`field-reports/${EXPORT_DATE}/notes.txt`, 'not an export');
      const result = await run(w, { fromDir: dir });
      expect(result).toMatchObject({ exportsRead: 3, invalidRows: 1, newReports: 2 });
      expect((await recordOf(w, 1)).export_key).toBe(homeKey);
      expect((await recordOf(w, 2)).export_key).toBe(pulled);
      expect((await stateOf(w)).exports_read).toEqual([homeKey, broken, pulled]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('a hostile export row is rejected whole', async () => {
    const w = await world();
    const hostile = JSON.stringify(
      exportRow(2, { user_id: 'MARKER-USER-ID', message: 'MARKER-MESSAGE' }),
    );
    await report(w, [exportRow(1), hostile, 'not json at all']);
    const { log, lines } = captureLogger();
    const result = await run(w, { log });
    expect(result).toMatchObject({ invalidRows: 2, newReports: 1 });
    expect((await stateOf(w)).reports[reportId(2)]).toBeUndefined();
    for (const { text } of await storedTexts(w.bucket)) {
      expect(text).not.toContain('MARKER-USER-ID');
      expect(text).not.toContain('MARKER-MESSAGE');
    }
    const invalid = lines.find(
      (line) =>
        line.parsed['msg'] === 'field_reports.export_invalid_rows' ||
        line.parsed['event'] === 'field_reports.export_invalid_rows',
    );
    expect(invalid?.raw).toContain('"lines":[2,3]');
    for (const line of lines) {
      expect(line.raw).not.toContain('MARKER');
      expect(line.raw).not.toContain('not json');
    }
  });

  it('no user id or message text in any pipeline file', async () => {
    const w = await world();
    const hostile = JSON.stringify(
      exportRow(9, { user_id: 'MARKER-USER-ID', message: 'MARKER-MESSAGE' }),
    );
    await report(w, [
      exportRow(1),
      exportRow(2, { field: 'filing_deadline', source_url: LINK_PDF }),
      exportRow(3, { source_url: 'https://www.example.com/x' }),
      exportRow(4, { source_url: null }),
      hostile,
    ]);
    await run(w);
    const written = (await storedTexts(w.bucket)).filter(({ key }) =>
      key.startsWith('pipeline-state/'),
    );
    expect(written.map(({ key }) => key)).toEqual(
      expect.arrayContaining([FIELD_REPORT_STATE_KEY, bucketKeys.aiQueue()]),
    );
    for (const { key, text } of written) {
      expect(text).not.toContain('MARKER');
      const values = key.endsWith('.json')
        ? [JSON.parse(text) as unknown]
        : text
            .split('\n')
            .filter((line) => line !== '')
            .map((line) => JSON.parse(line) as unknown);
      for (const value of values) {
        const keys = keysOf(value);
        expect(keys.has('user_id')).toBe(false);
        expect(keys.has('message')).toBe(false);
      }
    }
    for (const entry of await readQueue(w.bucket)) {
      expect(keysOf(entry).has('user_id')).toBe(false);
      expect(JSON.stringify(entry)).not.toContain('MARKER');
    }
  });

  it('an invalid state file stops the run', async () => {
    const w = await world();
    const bytes = Buffer.from(
      JSON.stringify({ version: 1, exports_read: [], reports: {}, texts: {}, extra: true }),
    );
    await w.bucket.putBytes(FIELD_REPORT_STATE_KEY, bytes, 'application/json');
    await report(w, [exportRow(1)]);
    await expect(run(w)).rejects.toBeInstanceOf(FieldReportStateError);
    expect(Buffer.from((await w.bucket.getBytes(FIELD_REPORT_STATE_KEY)) ?? []).equals(bytes)).toBe(
      true,
    );
    expect(w.fetcher.requests).toHaveLength(0);
  });

  it('no bundle, no writes', async () => {
    const bucket = createMemoryBucket();
    const w: World = { bucket, fetcher: recordingFetcher(bucket, SAVED_PAGES) };
    await report(w, [exportRow(1)]);
    const before = await storedTexts(bucket);
    const result = await run(w);
    expect(result).toMatchObject({ exportsRead: 0, invalidRows: 0, newReports: 0, queued: 0 });
    expect(Object.values(result.byStatus).every((n) => n === 0)).toBe(true);
    expect(await storedTexts(bucket)).toEqual(before);
    expect(bucket.keys()).toHaveLength(1);
    expect(w.fetcher.requests).toHaveLength(0);
  });

  it('a dry run writes nothing', async () => {
    const w = await world();
    await report(w, [exportRow(1)]);
    const before = w.bucket.keys().filter((key) => !key.startsWith('cache/'));
    const result = await run(w, { dryRun: true });
    expect(result.queued).toBe(1);
    expect(w.bucket.keys().filter((key) => !key.startsWith('cache/'))).toEqual(before);
  });

  it('logs carry counts only', async () => {
    const w = await world();
    const { log, lines } = captureLogger();
    await report(w, [exportRow(1), exportRow(2, { source_url: 'https://www.example.com/fees' })]);
    await run(w, { log });
    const entry = await onlyEntry(w);
    await answer(
      w,
      entry,
      [
        {
          ref: refOf(entry, OFFICE_CLERK),
          field: 'filing_fee',
          value: 5000,
          quote: 'Filing fee: $50.00',
        },
      ],
      new Date(FIXTURE_NOW.getTime() + HOUR / 2),
    );
    await run(w, { log, now: new Date(FIXTURE_NOW.getTime() + HOUR) });
    expect((await recordOf(w, 1)).status).toBe('supported');
    const done = lines.filter((line) => line.raw.includes('field_reports.done'));
    expect(done).toHaveLength(2);
    expect(done[1]?.raw).toContain('"supported":1');
    for (const line of lines) {
      expect(line.raw).not.toContain('https://');
      expect(line.raw).not.toContain('fixturecounty');
      expect(line.raw).not.toContain('example.com');
      expect(line.raw).not.toContain('Filing fee');
      expect(line.raw).not.toContain(reportId(1));
      expect(line.raw).not.toContain(reportId(2));
    }
  });
});
