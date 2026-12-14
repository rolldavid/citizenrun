import { describe, expect, it } from 'vitest';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  FM1_HOME,
  FakePageFetcher,
  fixtureInputs,
  fixturePage,
  publishFixtureFullBundle,
  putFixtureFindings,
  readQuoteRows,
  readReport,
  testContext,
} from './own-words.fixtures.ts';
import { pageDate } from './own-words-dates.ts';
import { runOwnWords } from './own-words.ts';

function page(head: string, body: string): string {
  return `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
}

describe('the page date (PC12B-51)', () => {
  it('article:published_time gives its date', () => {
    expect(pageDate(fixturePage('fm1-release-meta').html)).toBe('2026-04-10');
  });

  it('datePublished in JSON-LD gives its date, as written', () => {
    // 09:30 at -05:00 is still 2026-03-02 as written; the date is never moved to another zone.
    expect(pageDate(fixturePage('fm1-release-jsonld').html)).toBe('2026-03-02');
  });

  it('a <time datetime> in the main text gives its date, and one in the header does not', () => {
    expect(pageDate(fixturePage('fm1-statement-time').html)).toBe('2026-02-01');
  });

  it('article:published_time wins over JSON-LD and <time>', () => {
    const html = page(
      '<meta property="article:published_time" content="2026-05-05T01:00:00Z">' +
        '<script type="application/ld+json">{"datePublished": "2026-04-04"}</script>',
      '<main><time datetime="2026-03-03">March 3</time><p>Text.</p></main>',
    );
    expect(pageDate(html)).toBe('2026-05-05');
  });

  it('JSON-LD wins over <time>', () => {
    const html = page(
      '<script type="application/ld+json">{"datePublished": "2026-04-04"}</script>',
      '<main><time datetime="2026-03-03">March 3</time></main>',
    );
    expect(pageDate(html)).toBe('2026-04-04');
  });

  it('a JSON-LD @graph is read, and a script that does not parse is skipped', () => {
    const html = page(
      '<script type="application/ld+json">{ not json</script>' +
        '<script type="application/ld+json">{"@context": "https://schema.org", "@graph": [' +
        '{"@type": "WebSite", "name": "Fixture"}, {"@type": "NewsArticle", "datePublished": "2026-06-07T08:00:00+02:00"}]}</script>',
      '<main><p>Text.</p></main>',
    );
    expect(pageDate(html)).toBe('2026-06-07');
  });

  it('2026-02-30 is null', () => {
    const html = page(
      '<meta property="article:published_time" content="2026-02-30T10:00:00Z">',
      '<main><p>Text.</p></main>',
    );
    expect(pageDate(html)).toBeNull();
  });

  it('an invalid first form falls through to the next', () => {
    const html = page(
      '<meta property="article:published_time" content="2026-02-30">',
      '<main><time datetime="2026-01-15">January 15</time></main>',
    );
    expect(pageDate(html)).toBe('2026-01-15');
  });

  it('a page with no date gives null', () => {
    expect(pageDate(fixturePage('fm1-home').html)).toBeNull();
  });

  it('a page with no date gives no quote', async () => {
    const { log } = captureLogger();
    const bucket = createMemoryBucket();
    const home = fixturePage('fm1-home');
    const fetcher = new FakePageFetcher(
      bucket,
      new Map([[home.url, { kind: 'html' as const, html: home.html }]]),
    );
    const ctx = testContext({ bucket, fetcher, now: '2026-12-01T15:00:00.000Z', log });
    await publishFixtureFullBundle(bucket);
    await putFixtureFindings(bucket, 'fm1-home');
    await runOwnWords(ctx, 'US', await fixtureInputs(false));

    expect(fetcher.requests.map((r) => r.url)).toContain(FM1_HOME);
    expect(await readQuoteRows(bucket, 'US')).toEqual([]);
    const { report } = await readReport(bucket, 'US');
    expect(report.quotes.grounded).toBe(1);
    expect(report.quotes.undated).toBe(1);
    expect(report.quotes.current).toBe(0);
  });
});
