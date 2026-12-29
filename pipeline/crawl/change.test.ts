import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractHtmlText } from '../crawlers/text-html.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import { learnBoilerplate } from './boilerplate.ts';
import { PageIndexRowSchema } from '../extract/stage6-files.ts';
import {
  CrawlPageSchema,
  changeHash,
  classify,
  exceedsSkippedItemLimit,
  isNonStandardHttpStatus,
  normalizeHttpStatus,
} from './change.ts';
import type { CrawlPage } from './change.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'change');
const text = (file: string): string => extractHtmlText(readFileSync(join(FIXTURES, file), 'utf8'));

const SITE = 'Zz Fixture County Board of Elections';
const DAY1_PRINTED = 'Page printed 12/01/2026 08:00';
const DAY2_PRINTED = 'Page printed 12/02/2026 08:00';

/** Six texts of one host: the site line on all, each printed line on half. */
function hostTexts(): string[] {
  return [
    text('zz-notice-day1.html'),
    text('zz-notice-day2-printed.html'),
    `${SITE}\nVoter registration\n${DAY1_PRINTED}`,
    `${SITE}\nPolling places\n${DAY1_PRINTED}`,
    `${SITE}\nResults\n${DAY2_PRINTED}`,
    `${SITE}\nPrecinct maps\n${DAY2_PRINTED}`,
  ];
}

const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);

function row(overrides: Partial<CrawlPage> = {}): CrawlPage {
  return CrawlPageSchema.parse({
    url: 'https://zz-fixture.example.test/filing',
    host: 'zz-fixture.example.test',
    site_key: 'election_authority:zz-fixture-county',
    state: 'NC',
    category: 'election_authority',
    page_kind: 'notice',
    etag: '"zz-1"',
    last_modified: null,
    change_sha256: H1,
    text_sha256: H2,
    checked_at: '2026-12-01T04:20:00.000Z',
    last_changed_at: '2026-11-20T04:20:00.000Z',
    consecutive_failures: 0,
    last_status: 200,
    ...overrides,
  });
}

const OK: FetchResult = {
  kind: 'ok',
  finalUrl: 'https://zz-fixture.example.test/filing',
  status: 200,
  contentType: 'text/html',
  etag: null,
  lastModified: null,
  sha256: 'c'.repeat(64),
  bytes: 100,
  cacheKey: `cache/raw/${'c'.repeat(64)}.html`,
};
const NOT_MODIFIED: FetchResult = {
  kind: 'not_modified',
  finalUrl: 'https://zz-fixture.example.test/filing',
};
const NOT_FOUND: FetchResult = { kind: 'error', status: 404, reason: 'http_status' };
const GONE_410: FetchResult = { kind: 'error', status: 410, reason: 'http_status' };

describe('changeHash', () => {
  it('a new date in the footer is not a change', () => {
    const boilerplate = learnBoilerplate(hostTexts());
    const day1 = text('zz-notice-day1.html');
    const day2 = text('zz-notice-day2-printed.html');
    expect(day1).not.toBe(day2);
    expect(changeHash(day2, boilerplate)).toBe(changeHash(day1, boilerplate));
  });

  it('a new deadline is a change', () => {
    const boilerplate = learnBoilerplate(hostTexts());
    const day1 = text('zz-notice-day1.html');
    const day2 = text('zz-notice-day2-deadline.html');
    expect(changeHash(day2, boilerplate)).not.toBe(changeHash(day1, boilerplate));
  });

  it('a changed digit in the main text is a change', () => {
    const none = new Set<string>();
    expect(changeHash('Filing fee $120', none)).not.toBe(changeHash('Filing fee $125', none));
  });

  it('markup, scripts and spacing that change on every request are not a change', () => {
    const a = extractHtmlText(
      '<main><p class="x1">Filing closes   March 6.</p><script>var t="1";</script></main>',
    );
    const b = extractHtmlText(
      '<main data-n="2"><p class="x2">Filing closes March 6.</p><script>var t="2";</script></main>',
    );
    expect(changeHash(a, new Set())).toBe(changeHash(b, new Set()));
  });

  it('is the SHA-256 of the kept lines, trimmed, joined by a newline', () => {
    // SHA-256 of the three bytes "a\nb", worked out with shasum.
    expect(changeHash('  a \n\nb', new Set())).toBe(
      '7e18f737311b2dc3b2f269dd78396b0351f14fb66efa879f768cb23181883c78',
    );
  });
});

describe('classify', () => {
  it('304 is unchanged', () => {
    expect(classify(row(), NOT_MODIFIED, null)).toBe('unchanged');
  });

  it('an equal hash is unchanged and a different one is changed', () => {
    expect(classify(row(), OK, H1)).toBe('unchanged');
    expect(classify(row(), OK, H2)).toBe('changed');
  });

  it('a page with no row or no hash yet is new', () => {
    expect(classify(null, OK, H1)).toBe('new');
    expect(classify(row({ change_sha256: null, last_status: null }), OK, H1)).toBe('new');
  });

  it('an answer with no text is an error, not a change', () => {
    expect(classify(row(), OK, null)).toBe('error');
  });

  it('gone needs two days', () => {
    const first = classify(row(), NOT_FOUND, null);
    expect(first).toBe('gone_once');
    const afterFirst = row({ last_status: 404, consecutive_failures: 1 });
    expect(classify(afterFirst, NOT_FOUND, null)).toBe('gone');
    expect(classify(afterFirst, GONE_410, null)).toBe('gone');
    expect(classify(row({ last_status: 410, consecutive_failures: 1 }), NOT_FOUND, null)).toBe(
      'gone',
    );
  });

  it('a 404 after a day of another error is only the first gone answer', () => {
    expect(classify(row({ last_status: 500, consecutive_failures: 1 }), NOT_FOUND, null)).toBe(
      'gone_once',
    );
    expect(classify(row({ last_status: null, consecutive_failures: 1 }), NOT_FOUND, null)).toBe(
      'gone_once',
    );
  });

  it('a page already gone, or never seen, that answers 404 is an error', () => {
    expect(classify(row({ change_sha256: null, last_status: 404 }), NOT_FOUND, null)).toBe('error');
    expect(classify(null, NOT_FOUND, null)).toBe('error');
  });

  it('a page that answers again after gone is new', () => {
    expect(classify(row({ change_sha256: null, last_status: 404 }), OK, H2)).toBe('new');
  });

  it('errors, challenges and refusals are errors', () => {
    expect(classify(row(), { kind: 'error', status: 500, reason: 'http_status' }, null)).toBe(
      'error',
    );
    expect(classify(row(), { kind: 'error', status: null, reason: 'timeout' }, null)).toBe('error');
    expect(classify(row(), { kind: 'challenge', status: 403 }, null)).toBe('error');
    expect(classify(row(), { kind: 'disallowed', reason: 'blocked_host' }, null)).toBe('error');
    expect(
      classify(row({ last_status: 404 }), { kind: 'disallowed', reason: 'daily_cap' }, null),
    ).toBe('error');
  });
});

describe('CrawlPageSchema', () => {
  it('refuses an unknown page kind, a negative failure count and an extra key', () => {
    const base = row();
    expect(CrawlPageSchema.safeParse({ ...base, page_kind: 'blog' }).success).toBe(false);
    expect(CrawlPageSchema.safeParse({ ...base, consecutive_failures: -1 }).success).toBe(false);
    expect(CrawlPageSchema.safeParse({ ...base, body: 'x' }).success).toBe(false);
    expect(CrawlPageSchema.safeParse({ ...base, url: 'http://zz.example.test/' }).success).toBe(
      false,
    );
  });

  it('stores null for non-standard HTTP status 999 in both crawl and stage 6 schemas and enforces the >2% skipped limit', () => {
    expect(isNonStandardHttpStatus(999)).toBe(true);
    expect(isNonStandardHttpStatus(200)).toBe(false);
    expect(normalizeHttpStatus(999)).toBeNull();
    expect(normalizeHttpStatus(404)).toBe(404);

    const parsedCrawl = CrawlPageSchema.parse({ ...row(), last_status: 999 });
    expect(parsedCrawl.last_status).toBeNull();

    const parsedStage6 = PageIndexRowSchema.parse({
      url: 'https://zz.example.invalid/page',
      host: 'zz.example.invalid',
      jurisdiction_key: 'state:ZZ',
      kind: 'html',
      status: 999,
      etag: null,
      last_modified: null,
      raw_sha256: null,
      text_sha256: null,
      fetched_at: null,
      checked_at: null,
      selected: false,
      reason: 'http_status',
    });
    expect(parsedStage6.status).toBeNull();

    expect(exceedsSkippedItemLimit(1, 3)).toBe(false);
    expect(exceedsSkippedItemLimit(2, 100)).toBe(false);
    expect(exceedsSkippedItemLimit(3, 100)).toBe(true);
    expect(exceedsSkippedItemLimit(3, 150)).toBe(false);
    expect(exceedsSkippedItemLimit(4, 150)).toBe(true);
  });
});
