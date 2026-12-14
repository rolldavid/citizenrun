import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BCampaignLinkSchema, BFilingSchema, filingKey } from '@citizenrun/shared';
import type { BCampaignLink } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FecCommittee } from '../filings/adapters/fec/committees.ts';
import type { LinkSource } from '../filings/links.ts';
import { SourceSnapshotSchema, sourceFileKey } from '../filings/state-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { repoRoot } from '../lib/paths.ts';
import { readStageRows, runStage } from '../lib/runner.ts';
import { loadFecMapping } from '../sources/fec-raw/mapping.ts';
import { RSS_ALL_URL } from '../sources/fec/rss.ts';
import {
  filingsRunContext,
  fixtureFilingRow,
  memoryBucket,
  writeStageOutput,
} from '../testing/filings.ts';
import { fakeFetcher } from './__fixtures__/zz-fake-fetcher.ts';
import type { FakeAnswer } from './__fixtures__/zz-fake-fetcher.ts';
import type { GatheredLink } from './links.ts';
import type { Platform } from './platforms.ts';
import {
  CAMPAIGN_LINKS_FILE,
  CAMPAIGN_LINKS_STAGE,
  createCampaignLinksStage,
  linkKey,
  mergeLinks,
  nextReachability,
} from './stage.ts';

const MAPPING = loadFecMapping(repoRoot());
// A redacted Form 1 amendment whose website cell reads `www.jstreetpac.org`.
const FORM1 = readFileSync(
  join(
    repoRoot(),
    'pipeline',
    'sources',
    'fec-raw',
    '__fixtures__',
    'C00441949_1892580.redacted.fec',
  ),
);
const COMMITTEE = 'C00441949';
const FILE_NUMBER = 1892580;
const CANDIDATE = 'H6VA99001';
const SITE = 'https://www.jstreetpac.org/';
const LIST_PAGE = 'https://www.elections.virginia.gov/casting-a-ballot/candidate-list/fixture/';
const DAY1 = '2026-12-09T04:00:00.000Z';
const DAY2 = '2026-12-10T04:00:00.000Z';

const PLATFORMS: readonly Platform[] = [
  {
    host: 'secure.actblue.com',
    name: 'ActBlue',
    kinds: ['donate'],
    terms_url: 'https://www.actblue.com/legal-terms/',
    read_on: '2026-12-09',
  },
];

const COMMITTEES: readonly FecCommittee[] = [
  {
    committee_id: COMMITTEE,
    candidate_id: CANDIDATE,
    designation: 'P',
    committee_type: 'H',
    first_seen_at: DAY1,
  },
];

const FEC_ROW = fixtureFilingRow({
  name: 'FIXTURE, CANDIDATE',
  first_name: 'CANDIDATE',
  last_name: 'FIXTURE',
  office_text: 'H|VA|99',
  district_text: '99',
  jurisdiction_text: 'VA',
  filed_on: null,
  status: 'committee_registered',
  election_date: '2026-06-16',
  source_url: `https://www.fec.gov/data/candidate/${CANDIDATE}/`,
});
const FILING_KEY = filingKey({
  state: 'VA',
  source: 'fec',
  electionDate: FEC_ROW.election_date,
  officeText: FEC_ROW.office_text,
  rawName: FEC_ROW.name,
});

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:dc="http://purl.org/dc/elements/1.1/" version="2.0"><channel><title>Fixture feed</title>
<item><title>New filing by FIXTURE</title><link>http://docquery.fec.gov/dcdev/posted/${String(FILE_NUMBER)}.fec</link>
<description>&lt;p&gt;Fixture&lt;/p&gt;*********CommitteeId: ${COMMITTEE} | FilingId: ${String(FILE_NUMBER)} | FormType: F1A | CoverageFrom:  | CoverageThrough:  | ReportType: *********</description>
<pubDate>Mon, 07 Dec 2026 19:51:23 GMT</pubDate><dc:date>2026-12-07T19:51:23Z</dc:date></item>
</channel></rss>`;

const HOME = `<!doctype html><html><body>
<p>Reach us at fixture@example.test or 555-201-0100</p>
<a href="https://secure.actblue.com/donate/fixture">Donate</a>
<a href="/volunteer">Get involved</a>
<a href="https://payments.other.example.test/give">Give</a>
</body></html>`;

/** A list source of Virginia that gives the Form 1's website for the same FEC filing. */
const LIST_SOURCE: LinkSource = {
  source: 'zz-fixture-list',
  state: 'VA',
  sourceKind: 'state_list',
  parseLinks: () => ({
    links: [{ filing_key: FILING_KEY, url: SITE, source_url: LIST_PAGE, quote: 'jstreetpac.org' }],
    refused: 0,
    errors: 0,
  }),
};

const ANSWERS: Readonly<Record<string, FakeAnswer>> = {
  [RSS_ALL_URL]: { status: 200, body: RSS, contentType: 'application/rss+xml' },
  [SITE]: { status: 200, body: HOME },
  'https://secure.actblue.com/donate/fixture': { status: 200 },
  'https://www.jstreetpac.org/volunteer': { status: 200 },
};

async function seed(bucket: ReturnType<typeof memoryBucket>): Promise<void> {
  await bucket.putBytes(
    bucketKeys.rawFecFiling(COMMITTEE, FILE_NUMBER),
    FORM1,
    'application/octet-stream',
  );
  await writeStageOutput(bucket, 's08-filings', 'VA', {
    fec: [
      BFilingSchema.parse({
        source_key: FILING_KEY,
        filing_key: FILING_KEY,
        source: 'fec',
        state: 'VA',
        election_kind: 'primary',
        office_hint: null,
        raw: FEC_ROW,
      }),
    ],
  });
  const rawKey = 'raw/filings/VA/2026-12-08/zz-fixture-list/040000Z.csv';
  await bucket.putBytes(rawKey, new TextEncoder().encode('fixture'), 'text/csv');
  await bucket.putJson(
    sourceFileKey('VA', 'zz-fixture-list', 'snapshot'),
    {
      source: 'zz-fixture-list',
      state: 'VA',
      snapshot: 'full',
      url: LIST_PAGE,
      fetched_at: '2026-12-08T04:00:00.000Z',
      rows: 1,
      rows_sha256: '0'.repeat(64),
      parse_errors: 0,
      raw_key: rawKey,
      raw_sha256: '0'.repeat(64),
      etag: null,
      last_modified: null,
      party_labels: [],
      status_labels: [],
      run_id: 'fixture-run',
    },
    SourceSnapshotSchema,
  );
}

const STAGE = createCampaignLinksStage({
  platforms: () => Promise.resolve(PLATFORMS),
  mapping: () => MAPPING,
  committees: () => Promise.resolve(COMMITTEES),
  personKeys: () => Promise.resolve(new Map()),
  linkSources: [LIST_SOURCE],
});

async function run(
  bucket: ReturnType<typeof memoryBucket>,
  now: string,
  robots: Readonly<Record<string, 'allowed' | 'disallowed' | 'absent'>>,
  answers: Readonly<Record<string, FakeAnswer>> = ANSWERS,
) {
  const fetcher = fakeFetcher(bucket, answers, robots);
  const ctx = { ...filingsRunContext({ bucket, now, runId: `run-${now.slice(0, 10)}` }), fetcher };
  const result = await runStage(STAGE, ctx, ['VA'], { dryRun: false });
  expect(result.exitCode).toBe(0);
  const rows: BCampaignLink[] = [];
  for await (const row of readStageRows(
    bucket,
    CAMPAIGN_LINKS_STAGE,
    'VA',
    CAMPAIGN_LINKS_FILE,
    BCampaignLinkSchema,
  )) {
    rows.push(row);
  }
  return { rows, fetcher };
}

function byKind(rows: readonly BCampaignLink[]) {
  return Object.fromEntries(rows.map((row) => [row.kind, row]));
}

describe('the s08-campaign-links stage', () => {
  it('writes one row per link: the first source kind kept, robots-disallowed checks unknown', async () => {
    const bucket = memoryBucket();
    await seed(bucket);
    const { rows, fetcher } = await run(bucket, DAY1, { 'www.jstreetpac.org': 'disallowed' });
    const kinds = byKind(rows);
    expect(rows).toHaveLength(3);
    expect(kinds['website']).toMatchObject({
      subject_key: `filing:${FILING_KEY}`,
      url: SITE,
      source_kind: 'fec_form1',
      source_url: 'https://docquery.fec.gov/dcdev/posted/1892580.fec',
      reachable: null,
    });
    expect(kinds['website']?.field_meta['url']).toMatchObject({
      quote: 'www.jstreetpac.org',
      confidence: 'high',
      second_source_url: LIST_PAGE,
    });
    expect(kinds['donate']).toMatchObject({
      url: 'https://secure.actblue.com/donate/fixture',
      source_kind: 'campaign_site',
      source_url: SITE,
      reachable: true,
    });
    expect(kinds['volunteer']).toMatchObject({
      url: 'https://www.jstreetpac.org/volunteer',
      reachable: null,
    });
    // robots.txt disallows the campaign's own host: its links are never checked.
    const heads = fetcher.requests.filter((r) => r.method === 'HEAD').map((r) => r.url);
    expect(heads).toEqual(['https://secure.actblue.com/donate/fixture']);
    const text = JSON.stringify(rows);
    expect(text).not.toContain('@');
    expect(text).not.toContain('555-201-0100');
    expect(text).not.toContain('payments.other.example.test');
  });

  it('carries the links of a page read less than a week ago without a request', async () => {
    const bucket = memoryBucket();
    await seed(bucket);
    const first = await run(bucket, DAY1, {});
    const second = await run(bucket, DAY2, {});
    expect(second.rows).toEqual(first.rows);
    expect(second.fetcher.requests.map((r) => r.url)).toEqual([RSS_ALL_URL]);
    expect(first.rows.every((row) => row.reachable === true)).toBe(true);
  });

  it("writes one donate row for a page's amount buttons, which differ only by their query", async () => {
    const bucket = memoryBucket();
    await seed(bucket);
    const home = `<!doctype html><html><body>
<a href="https://secure.actblue.com/donate/fixture?amount=10&refcode=hero">$10</a>
<a href="https://secure.actblue.com/donate/fixture?amount=25&refcode=hero">$25</a>
<a href="https://secure.actblue.com/donate/fixture?amount=50#top">$50</a>
<a href="https://secure.actblue.com/donate/fixture">Donate</a>
</body></html>`;
    const { rows, fetcher } = await run(
      bucket,
      DAY1,
      {},
      {
        ...ANSWERS,
        [SITE]: { status: 200, body: home },
      },
    );
    const donate = rows.filter((row) => row.kind === 'donate');
    expect(donate).toHaveLength(1);
    expect(donate[0]).toMatchObject({
      url: 'https://secure.actblue.com/donate/fixture',
      source_kind: 'campaign_site',
      reachable: true,
    });
    // One check for the one link kept.
    const heads = fetcher.requests.filter((r) => r.method === 'HEAD').map((r) => r.url);
    expect(heads.filter((url) => url.startsWith('https://secure.actblue.com/'))).toEqual([
      'https://secure.actblue.com/donate/fixture',
    ]);
  });
});

describe('mergeLinks', () => {
  const base: GatheredLink = {
    subjectKey: 'bioguide:Z999901',
    kind: 'website',
    url: SITE,
    sourceKind: 'state_list',
    sourceUrl: LIST_PAGE,
    quote: null,
    checkedAt: DAY1,
  };

  it('gives two sources for one URL one link with the first source kind in T-campaign_links order', () => {
    const merged = mergeLinks([
      base,
      {
        ...base,
        sourceKind: 'fec_form1',
        sourceUrl: 'https://docquery.fec.gov/dcdev/posted/1.fec',
      },
      { ...base, kind: 'donate' },
    ]);
    expect(merged.map((l) => [l.kind, l.sourceKind, l.secondSourceUrl])).toEqual([
      ['website', 'fec_form1', LIST_PAGE],
      ['donate', 'state_list', null],
    ]);
  });

  it('gives links that differ only by query or fragment one link, the one with no query first', () => {
    const donate = 'https://secure.actblue.com/donate/fixture';
    const merged = mergeLinks([
      { ...base, kind: 'donate', sourceKind: 'campaign_site', url: `${donate}?amount=10` },
      { ...base, kind: 'donate', sourceKind: 'campaign_site', url: `${donate}?amount=25` },
      { ...base, kind: 'donate', sourceKind: 'campaign_site', url: `${donate}#give` },
      { ...base, kind: 'donate', sourceKind: 'campaign_site', url: donate },
      { ...base, kind: 'volunteer', sourceKind: 'campaign_site', url: `${SITE}join?src=nav` },
      { ...base, kind: 'volunteer', sourceKind: 'campaign_site', url: `${SITE}join?src=footer` },
    ]);
    expect(merged.map((l) => [l.kind, l.url])).toEqual([
      ['donate', donate],
      ['volunteer', `${SITE}join?src=nav`],
    ]);
  });

  it('keeps the first source kind of a website a filing gives with a tracking query', () => {
    const merged = mergeLinks([
      { ...base, url: SITE },
      {
        ...base,
        sourceKind: 'fec_form1',
        sourceUrl: 'https://docquery.fec.gov/dcdev/posted/1.fec',
        url: `${SITE}?utm_source=fec`,
      },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      url: `${SITE}?utm_source=fec`,
      sourceKind: 'fec_form1',
      secondSourceUrl: LIST_PAGE,
    });
  });
});

describe('linkKey', () => {
  it('drops the query and the fragment and keeps the rest of the URL', () => {
    expect(linkKey('https://Example.test/give/?amount=5&x=1#top')).toBe(
      'https://example.test/give/',
    );
    expect(linkKey('https://example.test/give')).toBe('https://example.test/give');
  });
});

describe('nextReachability', () => {
  it('is false only after two failed checks in a row, and unknown when robots.txt does not allow', () => {
    const once = nextReachability(
      { kind: 'unreachable', status: 404 },
      { reachable: true, failures: 0 },
    );
    expect(once).toEqual({ reachable: true, failures: 1 });
    expect(nextReachability({ kind: 'unreachable', status: 500 }, once)).toEqual({
      reachable: false,
      failures: 2,
    });
    expect(
      nextReachability({ kind: 'reachable', status: 301 }, { reachable: false, failures: 2 }),
    ).toEqual({
      reachable: true,
      failures: 0,
    });
    expect(nextReachability({ kind: 'not_checked', reason: 'robots' }, once)).toEqual({
      reachable: null,
      failures: 0,
    });
    expect(nextReachability({ kind: 'not_checked', reason: 'refused' }, once)).toEqual(once);
  });
});
