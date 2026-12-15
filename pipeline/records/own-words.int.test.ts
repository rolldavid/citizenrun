import { BPersonQuoteSchema } from '@citizenrun/shared/kinds';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDataBucket } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageMeta } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { readLabelQueue } from './label-queue.ts';
import {
  FIXTURE_PARTY,
  FM1_HOME,
  FM1_KEY,
  FM1_NAME,
  FM1_RELEASE,
  FM1_RENT,
  FM1_STATEMENT,
  FM2_KEY,
  FakePageFetcher,
  fixtureInputs,
  fixturePage,
  fixtureSite,
  publishFixtureFullBundle,
  putFixtureFindings,
  readQuoteRows,
  readReport,
  testContext,
} from './own-words.fixtures.ts';
import type { Answer } from './own-words.fixtures.ts';
import {
  AG_HOME,
  AG_QUOTE,
  ATTORNEY_GENERAL,
  COMMISSIONER,
  COMMISSIONER_HOME,
  COMMISSIONER_QUOTE,
  SHERIFF,
  SHERIFF_HOME,
  SHERIFF_QUOTE,
  holderSite,
  publishHoldersFullBundle,
  putHolderFindings,
} from './__fixtures__/own-words/holders/zz-holders.ts';
import { readPageRecords } from './own-words-pages.ts';
import { runOwnWords } from './own-words.ts';

const DAY_ONE = '2026-12-01T15:00:00.000Z';
const DAY_TWO = '2027-01-05T15:00:00.000Z'; // 35 days later: every page is due again

async function setup(answers: Map<string, Answer> = fixtureSite()) {
  const { config } = await getTestBucket('data');
  const { log, lines } = captureLogger();
  const bucket = createDataBucket(config, { dryRun: false, log });
  const fetcher = new FakePageFetcher(bucket, answers);
  const ctx = (now: string) => testContext({ bucket, fetcher, now, log, runId: testRunId() });
  await publishFixtureFullBundle(bucket);
  return { bucket, fetcher, ctx, lines };
}

async function putAllFindings(bucket: DataBucket): Promise<void> {
  for (const name of ['fm1-home', 'fm1-release-jsonld', 'fm1-release-meta', 'fm1-statement-time']) {
    await putFixtureFindings(bucket, name);
  }
}

beforeEach(async () => {
  await resetStorage();
});

describe('own-words runs', () => {
  it('the request carries no field about the person', async () => {
    const { bucket, ctx } = await setup();
    await runOwnWords(ctx(DAY_ONE), 'US', await fixtureInputs(false));
    const queue = await readLabelQueue(bucket);
    expect(queue.length).toBeGreaterThan(0);
    for (const entry of queue) {
      expect(entry.kind).toBe('own_words');
      expect(entry.body).toBeNull();
      expect(entry.version_key).toBeNull();
      expect(entry.items).toBeNull();
      expect(entry.last_vote_on).toBeNull();
      expect(Object.keys(entry).sort()).toEqual(
        [
          'attempt',
          'body',
          'enqueued_at',
          'est_input_tokens',
          'items',
          'kind',
          'last_vote_on',
          'page_url',
          'text_sha256',
          'tier',
          'version_key',
        ].sort(),
      );
      const serialised = JSON.stringify(entry);
      for (const marker of [FM1_KEY, 'Z900001', FM1_NAME, FIXTURE_PARTY, 'us-house']) {
        expect(serialised).not.toContain(marker);
      }
    }
  });

  it('without findings, pages are fetched, entries queued and no quote written', async () => {
    const { bucket, fetcher, ctx } = await setup();
    const result = await runOwnWords(ctx(DAY_ONE), 'US', await fixtureInputs(false));
    const urls = fetcher.requests.map((req) => req.url);
    expect(urls).toEqual(expect.arrayContaining([FM1_HOME, FM1_RELEASE, FM1_RENT, FM1_STATEMENT]));
    expect(fetcher.requests.every((req) => req.class === 'crawl')).toBe(true);
    const queue = await readLabelQueue(bucket);
    expect(queue.map((e) => e.page_url)).toEqual(
      expect.arrayContaining([FM1_HOME, FM1_RELEASE, FM1_RENT, FM1_STATEMENT]),
    );
    expect(await readQuoteRows(bucket, 'US')).toEqual([]);
    expect(result.files).toEqual([expect.objectContaining({ name: 'person_quotes', rows: 0 })]);
    const meta = await readStageMeta(bucket, 's13-own-words', 'US');
    expect(meta?.files.map((f) => f.name)).toEqual(['person_quotes']);
    expect(meta?.checks.map((c) => c.name)).toEqual([
      'own_words_pages',
      'own_words_quotes',
      'own_words_report',
    ]);
  });

  it('with findings, grounded dated quotes are written with their history', async () => {
    const { bucket, ctx } = await setup();
    await putAllFindings(bucket);
    await runOwnWords(ctx(DAY_ONE), 'US', await fixtureInputs(false));
    const rows = await readQuoteRows(bucket, 'US');
    for (const row of rows) expect(BPersonQuoteSchema.parse(row)).toEqual(row);
    // The home page's quote has no page date, so it is not written.
    expect(rows.map((r) => [r.issue_id, r.page_date, r.source_url, r.source_kind])).toEqual(
      expect.arrayContaining([
        ['transit', '2026-03-02', FM1_RELEASE, 'official_statement'],
        ['schools', '2026-03-02', FM1_RELEASE, 'official_statement'],
        ['rent-housing', '2026-04-10', FM1_RENT, 'official_statement'],
        ['healthcare', '2026-02-01', FM1_STATEMENT, 'official_statement'],
      ]),
    );
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.person_key === FM1_KEY && r.replaced_by_key === null)).toBe(true);
    expect(rows.every((r) => r.checked_at === DAY_ONE)).toBe(true);
    expect(rows.find((r) => r.issue_id === 'transit')?.quote).toContain('’');
    const { report } = await readReport(bucket, 'US');
    expect(report.quotes.current).toBe(4);
    expect(report.quotes.undated).toBe(1);
  });

  it('the page record keeps first-seen dates across runs', async () => {
    const site = fixtureSite();
    const { bucket, ctx } = await setup(site);
    await putAllFindings(bucket);
    await runOwnWords(ctx(DAY_ONE), 'US', await fixtureInputs(false));
    const first = await readPageRecords(ctx(DAY_ONE));
    const release = [...first.values()].find((r) => r.url === FM1_RELEASE);
    expect(release?.quotes.map((q) => q.firstSeenOn)).toEqual(['2026-12-01', '2026-12-01']);

    // Thirty-five days later the release has lost its schools quote.
    site.set(FM1_RELEASE, { kind: 'html', html: fixturePage('fm1-release-jsonld-v2').html });
    await runOwnWords(ctx(DAY_TWO), 'US', await fixtureInputs(false));
    const second = await readPageRecords(ctx(DAY_TWO));
    const after = [...second.values()].find((r) => r.url === FM1_RELEASE);
    expect(after?.quotes.map((q) => [q.issueId, q.firstSeenOn])).toEqual([
      ['transit', '2026-12-01'],
    ]);
    expect(after?.checkedAt).toBe(DAY_TWO);
    const rows = await readQuoteRows(bucket, 'US');
    expect(rows.map((r) => r.issue_id).sort()).toEqual(['healthcare', 'rent-housing', 'transit']);
    expect(rows.find((r) => r.issue_id === 'transit')?.checked_at).toBe(DAY_TWO);
  });

  it('the run report lists the people without words', async () => {
    const { bucket, ctx } = await setup();
    await putFixtureFindings(bucket, 'fm1-release-meta');
    await runOwnWords(ctx(DAY_ONE), 'US', await fixtureInputs(false));
    const plain = (await readReport(bucket, 'US')).report;
    expect(plain.quotes.current).toBe(1);
    expect(plain.people).toBe(2);
    expect(plain.without_words).toEqual([
      {
        person_key: FM2_KEY,
        name: 'Fixture Member 2',
        office_key: 'us-house-zz-02',
        official_site: false,
        reviewed: false,
      },
    ]);
    expect(plain.sources.reviewed).toBe(0);

    await runOwnWords(ctx(DAY_ONE), 'US', await fixtureInputs(true));
    const reviewed = (await readReport(bucket, 'US')).report;
    expect(reviewed.sources.reviewed).toBe(1);
    expect(reviewed.sources.campaign_site).toBe(1);
    expect(reviewed.without_words).toEqual([
      {
        person_key: FM2_KEY,
        name: 'Fixture Member 2',
        office_key: 'us-house-zz-02',
        official_site: false,
        reviewed: true,
      },
    ]);

    // No fetch is due now, so two more runs over the same inputs write the same bytes.
    await runOwnWords(ctx(DAY_ONE), 'US', await fixtureInputs(true));
    const third = (await readReport(bucket, 'US')).bytes;
    await runOwnWords(ctx(DAY_ONE), 'US', await fixtureInputs(true));
    const fourth = (await readReport(bucket, 'US')).bytes;
    expect(Buffer.from(fourth).equals(Buffer.from(third))).toBe(true);
    expect(Buffer.from(third).toString('utf8')).toMatch(
      /^\{\n {2}"scope": "US",\n {2}"people": 2,/,
    );
  });

  it('no log line holds a URL, a quote or a person key', async () => {
    const { bucket, ctx, lines } = await setup();
    await putAllFindings(bucket);
    await runOwnWords(ctx(DAY_ONE), 'US', await fixtureInputs(true));
    expect(lines.some((line) => line.parsed['event'] === 'stage.done')).toBe(true);
    for (const { raw } of lines) {
      for (const marker of [
        'example.test',
        'https://',
        FM1_KEY,
        FM2_KEY,
        'Z9000',
        'Fixture Member',
        'buses must run',
        'rent increases',
      ]) {
        expect(raw).not.toContain(marker);
      }
    }
  });
});

describe('own words for every holder', () => {
  it("a run over a state with a statewide officer and a county commissioner writes both people's quotes", async () => {
    const { config } = await getTestBucket('data');
    const { log, lines } = captureLogger();
    const bucket = createDataBucket(config, { dryRun: false, log });
    const fetcher = new FakePageFetcher(bucket, holderSite());
    const ctx = () => testContext({ bucket, fetcher, now: DAY_ONE, log, runId: testRunId() });
    await publishHoldersFullBundle(bucket);
    const inputs = await fixtureInputs(false);

    // The first run reads the pages and queues them; collect then stores each page's findings.
    await runOwnWords(ctx(), 'NC', inputs);
    const queue = await readLabelQueue(bucket);
    const shaOf = (url: string): string => {
      const sha = queue.find((entry) => entry.page_url === url)?.text_sha256;
      if (sha === undefined) throw new Error('the page was not queued');
      return sha;
    };
    await putHolderFindings(bucket, shaOf(AG_HOME), AG_HOME, [
      { issue: 'policing-justice', quote: AG_QUOTE },
    ]);
    await putHolderFindings(bucket, shaOf(COMMISSIONER_HOME), COMMISSIONER_HOME, [
      { issue: 'healthcare', quote: COMMISSIONER_QUOTE },
    ]);
    // The sheriff's page gives no date, so his quote is not written, whatever his tier.
    await putHolderFindings(bucket, shaOf(SHERIFF_HOME), SHERIFF_HOME, [
      { issue: 'policing-justice', quote: SHERIFF_QUOTE },
    ]);

    await runOwnWords(ctx(), 'NC', inputs);
    const rows = await readQuoteRows(bucket, 'NC');
    for (const row of rows) expect(BPersonQuoteSchema.parse(row)).toEqual(row);
    expect(
      rows
        .map((row) => [row.person_key, row.issue_id, row.page_date, row.source_url, row.quote])
        .sort(),
    ).toEqual([
      [ATTORNEY_GENERAL, 'policing-justice', '2026-05-04', AG_HOME, AG_QUOTE],
      [COMMISSIONER, 'healthcare', '2026-06-01', COMMISSIONER_HOME, COMMISSIONER_QUOTE],
    ]);
    expect(rows.every((row) => row.replaced_by_key === null && row.checked_at === DAY_ONE)).toBe(
      true,
    );
    expect(rows.some((row) => row.person_key === SHERIFF)).toBe(false);

    const { report } = await readReport(bucket, 'NC');
    expect(report.quotes.current).toBe(2);
    expect(report.quotes.undated).toBe(1);
    expect(report.tiers.statewide).toEqual({ people: 1, without_words: 0 });
    expect(report.tiers.county).toEqual({ people: 2, without_words: 1 });
    expect(report.without_words.map((entry) => entry.person_key)).not.toContain(COMMISSIONER);
    for (const { raw } of lines) {
      for (const marker of ['example.test', ATTORNEY_GENERAL, COMMISSIONER, 'county clinic']) {
        expect(raw).not.toContain(marker);
      }
    }
  });
});
