import { personQuoteKey } from '@citizenrun/shared/record';
import { describe, expect, it } from 'vitest';
import { registrableDomain } from '../crawlers/discover.ts';
import { textSha256 } from '../crawlers/text-store.ts';
import { assertHostClass } from '../lib/fetch/hosts.ts';
import type { FetchRequest, FetchResult } from '../lib/fetch/types.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  FM1_ARCHIVE_OTHER,
  FM1_ARCHIVE_STATEMENT,
  FM1_HOME,
  FM1_INDEX,
  FM1_KEY,
  FM1_RELEASE,
  FM1_RENT,
  FM1_STATEMENT,
  FakePageFetcher,
  fixtureInputs,
  fixturePage,
  fixtureSite,
  publishFixtureFullBundle,
  readQuoteRows,
  testContext,
} from './own-words.fixtures.ts';
import type { Answer } from './own-words.fixtures.ts';
import {
  PAGES_PER_PERSON,
  RECHECK_DAYS,
  checkPersonPages,
  pageRecordKey,
  pagesDue,
  readPageRecords,
  writePageRecords,
} from './own-words-pages.ts';
import type { PageRecord } from './own-words-pages.ts';
import { runOwnWords } from './own-words.ts';
import type { OwnWordsPerson } from './own-words-sources.ts';

const FM1: OwnWordsPerson = {
  personKey: FM1_KEY,
  sources: [{ url: FM1_HOME, sourceKind: 'official_site', reviewed: false }],
  officialDomains: ['fm1.example.test'],
};

const TRANSIT = '“Our region’s buses must run every ten minutes, and I will fund that service,”';
const SCHOOLS = 'Every child deserves a public school with a full‑time nurse.';

function setup(answers: Map<string, Answer>, now = '2026-12-01T15:00:00.000Z') {
  const bucket = createMemoryBucket();
  const { log } = captureLogger();
  const fetcher = new FakePageFetcher(bucket, answers);
  return { bucket, fetcher, ctx: testContext({ bucket, fetcher, now, log }) };
}

function quote(issueId: string, text: string, firstSeenOn: string): PageRecord['quotes'][number] {
  return {
    quoteKey: personQuoteKey({ personKey: FM1_KEY, issueId, quote: text }),
    issueId,
    quote: text,
    firstSeenOn,
  };
}

function releaseRecord(checkedAt: string): PageRecord {
  return {
    url: FM1_RELEASE,
    personKey: FM1_KEY,
    sourceKind: 'official_statement',
    etag: '"v1"',
    lastModified: 'Mon, 02 Mar 2026 14:30:00 GMT',
    textSha256: 'a'.repeat(64),
    pageDate: '2026-03-02',
    checkedAt,
    quotes: [quote('transit', TRANSIT, '2026-11-01'), quote('schools', SCHOOLS, '2026-11-01')],
  };
}

function records(...list: PageRecord[]): Map<string, PageRecord> {
  return new Map(list.map((record) => [pageRecordKey(record.url, record.personKey), record]));
}

describe('own-words pages (PC12B-49)', () => {
  it('withholds personal text from cached pages before linking quote history', async () => {
    const { ctx, bucket } = setup(new Map());
    const safe = releaseRecord('2026-12-01T14:00:00.000Z');
    const flagged = {
      ...safe,
      url: FM1_RENT,
      pageDate: '2026-04-10',
      quotes: [
        quote('transit', 'For more transit details, call 202-555-0100.', '2026-11-02'),
        quote('schools', 'Send school feedback to PO Box 1234.', '2026-11-02'),
      ],
    };
    await publishFixtureFullBundle(bucket);
    await writePageRecords(ctx, records(safe, flagged));
    const result = await runOwnWords(ctx, 'US', await fixtureInputs(false));
    const rows = await readQuoteRows(bucket, 'US');
    expect(rows.map((row) => row.quote).sort()).toEqual([TRANSIT, SCHOOLS].sort());
    expect(rows.every((row) => row.replaced_by_key === null)).toBe(true);
    expect((await readPageRecords(ctx)).get(pageRecordKey(FM1_RENT, FM1_KEY))?.quotes).toEqual([]);
    const check = result.checks.find((item) => item.name === 'own_words_quotes');
    expect(check?.detail).toContain('withheld_personal=2');
    for (const entry of flagged.quotes) expect(check?.detail).not.toContain(entry.quote);
  });

  it('ten fetches a person at most, walk included', async () => {
    const links = Array.from(
      { length: 15 },
      (_, i) => `<li><a href="/press-releases/${String(i)}.html">Release ${String(i)}</a></li>`,
    ).join('');
    const answers = new Map<string, Answer>([
      [
        FM1_HOME,
        { kind: 'html', html: `<html><body><main><ul>${links}</ul></main></body></html>` },
      ],
    ]);
    for (let i = 0; i < 15; i += 1) {
      answers.set(`${FM1_HOME}press-releases/${String(i)}.html`, {
        kind: 'html',
        html: `<html><body><main><p>Release number ${String(i)}.</p></main></body></html>`,
      });
    }
    const { fetcher, ctx } = setup(answers);
    const result = await checkPersonPages(ctx, FM1, new Map(), null);
    expect(fetcher.requests).toHaveLength(PAGES_PER_PERSON);
    expect(fetcher.requests.every((req) => req.class === 'crawl')).toBe(true);
    expect(result.counts.fetched).toBe(PAGES_PER_PERSON);
    expect(result.counts.deferred).toBe(16 - PAGES_PER_PERSON);
  });

  it('a page checked 29 days ago is not due and 30 days ago is', () => {
    const today = '2026-12-01';
    const at = (days: number) =>
      new Date(Date.parse(today) - days * 86_400_000 + 3_600_000).toISOString();
    const fresh = { ...releaseRecord(at(RECHECK_DAYS - 1)), url: FM1_RENT };
    const due = releaseRecord(at(RECHECK_DAYS));
    const older = { ...releaseRecord(at(RECHECK_DAYS + 5)), url: FM1_STATEMENT };
    const list = pagesDue(FM1, records(fresh, due, older), today);
    // Re-checks oldest first, then the official site never fetched.
    expect(list).toEqual([FM1_STATEMENT, FM1_RELEASE, FM1_HOME]);
  });

  it('a 304 keeps the quotes and refreshes checkedAt', async () => {
    const before = releaseRecord('2026-10-01T15:00:00.000Z');
    const { fetcher, ctx } = setup(new Map([[FM1_RELEASE, { kind: 'not_modified' }]]));
    const map = records(structuredClone(before));
    const result = await checkPersonPages(ctx, FM1, map, 'ZZ');
    const after = map.get(pageRecordKey(FM1_RELEASE, FM1_KEY));
    expect(result.counts.not_modified).toBe(1);
    expect(after?.quotes).toEqual(before.quotes);
    expect(after?.checkedAt).toBe('2026-12-01T15:00:00.000Z');
    const req = fetcher.requests.find((r) => r.url === FM1_RELEASE);
    expect(req?.conditional).toEqual({ etag: '"v1"', lastModified: before.lastModified });
    expect(req?.state).toBe('ZZ');
  });

  it("a 404 drops the page's quotes", async () => {
    const { ctx } = setup(new Map([[FM1_RELEASE, { kind: 'status', status: 404 }]]));
    const map = records(releaseRecord('2026-10-01T15:00:00.000Z'));
    const result = await checkPersonPages(ctx, FM1, map, null);
    expect(result.counts.gone).toBeGreaterThanOrEqual(1);
    const after = map.get(pageRecordKey(FM1_RELEASE, FM1_KEY));
    expect(after?.quotes).toEqual([]);
    expect(after?.textSha256).toBeNull();
    expect(after?.checkedAt).toBe('2026-12-01T15:00:00.000Z');
  });

  it('a refused fetch removes nothing', async () => {
    const refusals: Answer[] = [
      { kind: 'challenge' },
      { kind: 'disallowed', reason: 'blocked_host' },
      { kind: 'disallowed', reason: 'daily_cap' },
      { kind: 'status', status: 500 },
    ];
    for (const answer of refusals) {
      const before = releaseRecord('2026-10-01T15:00:00.000Z');
      const { ctx } = setup(new Map([[FM1_RELEASE, answer]]));
      const map = records(structuredClone(before));
      const result = await checkPersonPages(ctx, FM1, map, null);
      expect(map.get(pageRecordKey(FM1_RELEASE, FM1_KEY))).toEqual(before);
      expect(result.counts.refused + result.counts.deferred).toBeGreaterThanOrEqual(1);
    }
  });

  it('new text keeps the stored quotes still on the page and drops the rest', async () => {
    const v2 = fixturePage('fm1-release-jsonld-v2');
    const { ctx } = setup(new Map([[FM1_RELEASE, { kind: 'html', html: v2.html }]]));
    const map = records(releaseRecord('2026-10-01T15:00:00.000Z'));
    const result = await checkPersonPages(ctx, FM1, map, null);
    const after = map.get(pageRecordKey(FM1_RELEASE, FM1_KEY));
    expect(after?.quotes).toEqual([quote('transit', TRANSIT, '2026-11-01')]);
    expect(after?.pageDate).toBe('2026-03-02');
    expect(after?.textSha256).not.toBe('a'.repeat(64));
    expect(result.texts.map((t) => t.pageUrl)).toContain(FM1_RELEASE);
  });

  it('the same text keeps every quote and refreshes the check', async () => {
    const { bucket, ctx } = setup(fixtureSite());
    const first = await checkPersonPages(ctx, FM1, new Map(), null);
    const sha = first.texts.find((t) => t.pageUrl === FM1_RELEASE)?.textSha256 ?? '';
    expect(await bucket.head(`cache/text/${sha}.txt.gz`)).not.toBeNull();
    const map = records({ ...releaseRecord('2026-10-01T15:00:00.000Z'), textSha256: sha });
    await checkPersonPages(ctx, FM1, map, null);
    expect(map.get(pageRecordKey(FM1_RELEASE, FM1_KEY))?.quotes).toHaveLength(2);
  });

  it('statement candidates by path, anchor or title', async () => {
    const { fetcher, ctx } = setup(fixtureSite());
    const map = new Map<string, PageRecord>();
    await checkPersonPages(ctx, FM1, map, null);
    const kinds = new Map([...map.values()].map((r) => [r.url, r.sourceKind]));
    expect(kinds.get(FM1_HOME)).toBe('official_site');
    expect(kinds.get(FM1_INDEX)).toBe('official_statement'); // by path
    expect(kinds.get(FM1_STATEMENT)).toBe('official_statement'); // by anchor
    expect(kinds.get(FM1_ARCHIVE_STATEMENT)).toBe('official_statement'); // by title
    expect(kinds.get(FM1_RELEASE)).toBe('official_statement');
    expect(kinds.has(FM1_ARCHIVE_OTHER)).toBe(false); // fetched, but its title is no statement's
    const urls = fetcher.requests.map((r) => r.url);
    expect(urls).toContain(FM1_ARCHIVE_OTHER);
    expect(urls).not.toContain('https://www.fm1.example.test/about/');
    expect(urls[0]).toBe(FM1_HOME);
  });

  it('the walk stays on the registrable domain and stops at depth 2', async () => {
    const site = fixtureSite();
    site.set(FM1_RELEASE, {
      kind: 'html',
      html: '<html><body><main><p>Release.</p><a href="/press-releases/deeper.html">More press releases</a></main></body></html>',
    });
    const { fetcher, ctx } = setup(site);
    await checkPersonPages(ctx, FM1, new Map(), null);
    const urls = fetcher.requests.map((r) => r.url);
    expect(urls).toContain(FM1_RELEASE); // depth 2
    expect(urls).not.toContain('https://www.fm1.example.test/press-releases/deeper.html');
    expect(urls.some((url) => new URL(url).hostname !== 'www.fm1.example.test')).toBe(false);
  });

  it('page records round-trip through the state file', async () => {
    const { ctx } = setup(new Map());
    const map = records(releaseRecord('2026-10-01T15:00:00.000Z'), {
      ...releaseRecord('2026-10-02T15:00:00.000Z'),
      url: FM1_RENT,
      quotes: [],
      textSha256: textSha256('x'),
    });
    await writePageRecords(ctx, map);
    // The file keeps each page's quotes in key order.
    for (const record of map.values()) {
      record.quotes.sort((a, b) => (a.quoteKey < b.quoteKey ? -1 : 1));
    }
    expect(await readPageRecords(ctx)).toEqual(map);
  });

  describe('hosts read in another fetch class', () => {
    /** Checks the fetch class as the pipeline's fetcher does before answering. */
    class ClassCheckingFetcher extends FakePageFetcher {
      override async fetch(req: FetchRequest): Promise<FetchResult> {
        assertHostClass(new URL(req.url).hostname, req.class);
        return super.fetch(req);
      }
    }

    it('the walk never asks clerk.house.gov, the adapter host on the registrable domain of a member site', async () => {
      const home = 'https://fm9.house.gov/';
      const domain = registrableDomain('fm9.house.gov');
      expect(registrableDomain('clerk.house.gov')).toBe(domain);
      const person: OwnWordsPerson = {
        personKey: FM1_KEY,
        sources: [{ url: home, sourceKind: 'official_site', reviewed: false }],
        officialDomains: [domain],
      };
      const answers = new Map<string, Answer>([
        [
          home,
          {
            kind: 'html',
            html:
              '<html><body><main><ul>' +
              '<li><a href="/press-releases/one.html">Press release one</a></li>' +
              '<li><a href="https://clerk.house.gov/press-releases/votes.html">Press releases</a></li>' +
              '</ul></main></body></html>',
          },
        ],
      ]);
      const bucket = createMemoryBucket();
      const { log } = captureLogger();
      const fetcher = new ClassCheckingFetcher(bucket, answers);
      const ctx = testContext({ bucket, fetcher, now: '2026-12-01T15:00:00.000Z', log });
      await checkPersonPages(ctx, person, new Map(), null);
      const asked = fetcher.requests.map((req) => req.url);
      expect(asked).toContain('https://fm9.house.gov/press-releases/one.html');
      expect(asked.some((url) => new URL(url).hostname === 'clerk.house.gov')).toBe(false);
    });

    it('a page on such a host is a refusal, not a failed run', async () => {
      const url = 'https://www.senate.gov/press/statement.html';
      const person: OwnWordsPerson = {
        personKey: FM1_KEY,
        sources: [{ url, sourceKind: 'official_statement', reviewed: true }],
        officialDomains: [],
      };
      const bucket = createMemoryBucket();
      const { log } = captureLogger();
      const fetcher = new ClassCheckingFetcher(bucket, new Map());
      const ctx = testContext({ bucket, fetcher, now: '2026-12-01T15:00:00.000Z', log });
      const result = await checkPersonPages(ctx, person, new Map(), null);
      expect(result.counts.refused).toBe(1);
      expect(result.counts.fetched).toBe(0);
    });
  });
});
