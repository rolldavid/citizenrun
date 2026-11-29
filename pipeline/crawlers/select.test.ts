import { describe, expect, it } from 'vitest';
import { cacheRaw, fetchedOk } from './discover.fixtures.ts';
import type { FetchedPage } from './discover.ts';
import { HOST_PARSERS, parserFor } from './parsers/index.ts';
import type { HostParser } from './parsers/index.ts';
import {
  KEYWORD_RULE,
  MAX_SELECTED_PER_JURISDICTION,
  keywordMatches,
  pageScore,
  selectPages,
  splitByParser,
} from './select.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';

const SHA = 'a'.repeat(64);

function page(url: string, extra: Partial<FetchedPage> = {}): FetchedPage {
  return fetchedOk(url, SHA, 'html', extra);
}

describe('selection', () => {
  it("the keyword rule is D-285's", () => {
    expect(KEYWORD_RULE.source).toBe(
      'salary|compensation|stipend|per meeting|regular meeting|filing|candidate|clerk',
    );
    expect(KEYWORD_RULE.flags).toBe('gi');
    for (const word of [
      'salary',
      'compensation',
      'stipend',
      'per meeting',
      'regular meeting',
      'filing',
      'candidate',
      'clerk',
    ]) {
      expect(keywordMatches(`the ${word} page`)).toBe(1);
    }
    // Case-insensitive; the exact rule matches `salary`, not the plural `salaries`.
    expect(keywordMatches('Salary of elected officials')).toBe(1);
    expect(keywordMatches('Salaries of elected officials')).toBe(0);
    expect(keywordMatches('CLERK')).toBe(1);
    expect(keywordMatches('the next meeting')).toBe(0);
    // The global flag never carries state between calls.
    expect(keywordMatches('clerk clerk')).toBe(2);
    expect(keywordMatches('clerk clerk')).toBe(2);
  });

  it('scores add URL, anchor and title', () => {
    expect(
      pageScore({
        url: 'https://www.fixturecounty.test/clerk/salary%20schedule?view=per+meeting',
        anchor: 'Candidate filing',
        title: 'Compensation',
      }),
    ).toBe(6);
    expect(
      pageScore({ url: 'https://www.fixturecounty.test/about', anchor: 'About', title: null }),
    ).toBe(0);
  });

  it('the top six by score then shorter URL', () => {
    const pages = [
      page('https://f.test/clerk-one'),
      page('https://f.test/clerk'),
      page('https://f.test/filing-and-candidate'),
      page('https://f.test/b/clerk'),
      page('https://f.test/a/clerk'),
      page('https://f.test/clerk-seventh-longest'),
      page('https://f.test/salary', {
        result: { kind: 'error', status: 500, reason: 'http_status' },
      }),
      page('https://f.test/stipend-x'),
    ];
    const selected = selectPages(pages);
    expect(selected).toHaveLength(MAX_SELECTED_PER_JURISDICTION);
    expect(selected.map((s) => s.page.url)).toEqual([
      'https://f.test/filing-and-candidate',
      'https://f.test/clerk',
      'https://f.test/a/clerk',
      'https://f.test/b/clerk',
      'https://f.test/clerk-one',
      'https://f.test/stipend-x',
    ]);
    expect(selected[0]?.score).toBe(2);
  });

  it('a page with no match is not selected', () => {
    expect(
      selectPages([page('https://f.test/about', { anchor: 'About us', title: 'About' })]),
    ).toEqual([]);
    // The home page is selected when its own title matches.
    const home = page('https://f.test/', { depth: 0, title: 'Clerk of Court' });
    expect(selectPages([home]).map((s) => s.page.url)).toEqual(['https://f.test/']);
  });

  it('a filing or candidate page is a notice page', () => {
    const [notice, plain] = selectPages([
      page('https://f.test/x', { anchor: 'Candidate information' }),
      page('https://f.test/clerk-of-the-board'),
    ]);
    expect(notice?.notice).toBe(true);
    expect(plain?.notice).toBe(false);
  });

  it('a host with a parser yields no unit', async () => {
    expect(HOST_PARSERS.size).toBe(0);
    expect(parserFor('www.fixturecounty.test')).toBeNull();
    const parsers: ReadonlyMap<string, HostParser> = new Map([
      ['parsed.fixturecounty.test', { host: 'parsed.fixturecounty.test' }],
    ]);
    const bucket = createMemoryBucket();
    const sha = await cacheRaw(bucket, '<html><title>Clerk</title></html>', 'html');
    const pages = [
      fetchedOk('https://parsed.fixturecounty.test/clerk', sha, 'html'),
      fetchedOk('https://www.fixturecounty.test/clerk', sha, 'html'),
    ];
    const split = splitByParser(
      selectPages(pages).map((s) => s.page),
      parsers,
    );
    expect(split.parsed.map((p) => p.url)).toEqual(['https://parsed.fixturecounty.test/clerk']);
    expect(split.ai.map((p) => p.url)).toEqual(['https://www.fixturecounty.test/clerk']);
  });
});
