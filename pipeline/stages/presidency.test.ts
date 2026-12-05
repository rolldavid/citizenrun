import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { isQuoteGrounded, textKeys } from '../extract/grounding.ts';
import { loadElectoralVotes } from '../lib/data-files.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { termStartDate } from '../templates/term-start.ts';
import {
  DC_ELECTORS,
  DISTRICT_ALLOCATION,
  ELECTORAL_MAJORITY,
  ELECTORS_PER_STATE,
  PRESIDENCY_PATHS,
  PRESIDENCY_PAY,
  PRESIDENTIAL_ELECTION_DAY,
  PRESIDENTIAL_TERM_START,
  PRESIDENT_ELIGIBILITY,
  PRESIDENT_TERM,
  PRESIDENT_TERM_LIMIT,
  VICE_PRESIDENT_ELIGIBILITY,
  VICE_PRESIDENT_TERM,
  groundPresidency,
  presidencyCitedNodes,
  presidencyEligibility,
} from './presidency.ts';
import type { PresidencyMarks } from './presidency.ts';

/** The saved transcripts of the Constitution and of amendments 11 to 27 (stage 2's fixtures). */
const KNOWN = join(import.meta.dirname, '..', '__fixtures__', 's02', 'known');

async function savedPage(name: string): Promise<{ html: string; url: string }> {
  const { bytes, meta } = await readSavedSample(join(KNOWN, name));
  return { html: new TextDecoder('utf-8').decode(bytes), url: meta.url };
}

/** Strictly more than half: the majority Amendment XII's quote names. */
function majorityOf(totalElectors: number): number {
  return Math.floor(totalElectors / 2) + 1;
}

describe('the presidency constants', () => {
  it('every constant is cited: an https URL, a quote and a citation', () => {
    const nodes = presidencyCitedNodes();
    expect(nodes.length).toBeGreaterThan(0);
    for (const { node } of nodes) {
      expect(new URL(node.source_url).protocol).toBe('https:');
      expect(node.quote.trim().length).toBeGreaterThan(20);
      expect(node.citation.trim()).not.toBe('');
    }
  });

  it('grounds a mark for every constant, each key once', () => {
    const keys = presidencyCitedNodes().map(({ key }) => key);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual(Object.keys(PRESIDENCY_PATHS).sort());
  });

  it('holds the values the quotes state', () => {
    expect(PRESIDENT_TERM.value).toBe(4);
    expect(VICE_PRESIDENT_TERM.value).toBe(4);
    expect(PRESIDENT_TERM_LIMIT.value).toBe(2);
    expect(PRESIDENT_ELIGIBILITY.map((item) => [item.kind, item.value])).toEqual([
      ['other', 'a natural born citizen of the United States'],
      ['min_age', '35'],
      ['residency', 'a resident within the United States for fourteen years'],
    ]);
    expect(VICE_PRESIDENT_ELIGIBILITY.map((item) => [item.kind, item.value])).toEqual(
      PRESIDENT_ELIGIBILITY.map((item) => [item.kind, item.value]),
    );
    expect(
      VICE_PRESIDENT_ELIGIBILITY.every(
        (item) => item.citation === 'U.S. Constitution, Amendment XII',
      ),
    ).toBe(true);
    expect(PRESIDENCY_PAY['us-president']?.value).toBe(40_000_000);
    expect(PRESIDENCY_PAY['us-president']?.quote).toContain('$400,000 a year');
    expect(PRESIDENCY_PAY['us-vice-president']?.value).toBe(29_230_000);
    expect(PRESIDENCY_PAY['us-vice-president']?.quote).toContain('Vice President $292,300');
    expect(PRESIDENTIAL_ELECTION_DAY.quote).toContain(
      'the Tuesday next after the first Monday in November, in every fourth year',
    );
    expect(Object.keys(DISTRICT_ALLOCATION)).toEqual(['ME', 'NE']);
  });

  it('the term begins on January 20 of the year after the election', () => {
    expect(termStartDate(PRESIDENTIAL_TERM_START.value, 2028)).toBe('2029-01-20');
    expect(termStartDate(PRESIDENTIAL_TERM_START.value, 2024)).toBe('2025-01-20');
  });

  it("ELECTORAL_MAJORITY paired with the register's 538 electors gives 270", async () => {
    expect(ELECTORAL_MAJORITY.quote).toContain(
      'a majority of the whole number of Electors appointed',
    );
    const register = await loadElectoralVotes();
    const total = register.states.reduce((sum, row) => sum + row.electoral_votes, 0);
    expect(total).toBe(538);
    expect(majorityOf(total)).toBe(270);
  });

  it('the register follows the elector constants: House seats plus two, the District three', async () => {
    expect(ELECTORS_PER_STATE.quote).toContain(
      'equal to the whole Number of Senators and Representatives',
    );
    const register = await loadElectoralVotes();
    const dc = register.states.find((row) => row.state === 'DC');
    expect(dc?.electoral_votes).toBe(DC_ELECTORS.value);
  });

  it.each([
    [
      'constitution-transcript.html',
      'https://www.archives.gov/founding-docs/constitution-transcript',
    ],
    ['amendments-11-27.html', 'https://www.archives.gov/founding-docs/amendments-11-27'],
  ] as const)('every quote of %s is on the saved page', async (name, url) => {
    const page = await savedPage(name);
    expect(page.url).toBe(url);
    const keys = textKeys(extractHtmlText(page.html));
    const quoted = presidencyCitedNodes().filter(({ node }) => node.source_url === url);
    expect(quoted.length).toBeGreaterThan(3);
    for (const { key, node } of quoted) {
      expect([key, isQuoteGrounded(node.quote, keys)]).toEqual([key, true]);
    }
  });
});

describe('groundPresidency', () => {
  it('grounds the quotes of the pages it reads once per run and leaves the others ungrounded', async () => {
    const bucket = createMemoryBucket();
    const pages = new Map<string, string>();
    for (const name of ['constitution-transcript.html', 'amendments-11-27.html']) {
      const page = await savedPage(name);
      pages.set(page.url, page.html);
    }
    const fetcher = scriptFetcher(bucket, (req) => {
      const html = pages.get(req.url);
      return html === undefined
        ? { kind: 'disallowed', reason: 'robots' }
        : { body: html, contentType: 'text/html; charset=utf-8' };
    });
    const ctx = s09Context(bucket, fetcher);
    const marks = await groundPresidency(ctx);
    expect(await groundPresidency(ctx)).toBe(marks);
    const urls = fetcher.requests.map((r) => r.req.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).toContain('https://www.archives.gov/founding-docs/constitution-transcript');

    expect(marks.president_term.grounded).toBe(true);
    expect(marks.term_start.grounded).toBe(true);
    expect(marks.president_term_limit.grounded).toBe(true);
    expect(marks.electoral_majority.grounded).toBe(true);
    expect(marks.dc_electors.grounded).toBe(true);
    expect(marks.president_eligibility_1).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(marks.vice_president_eligibility_0).toMatchObject({
      grounded: true,
      reason: 'grounded',
    });
    expect(marks.president_pay).toMatchObject({ grounded: false, reason: 'refused' });
    expect(marks.maine_allocation).toMatchObject({ grounded: false, reason: 'refused' });
  });
});

describe('presidencyEligibility', () => {
  const mark = (grounded: boolean) => ({
    grounded,
    checked_at: grounded ? '2026-12-05T10:00:00.000Z' : null,
    text_sha256: null,
    reason: grounded ? ('grounded' as const) : ('not_found' as const),
  });
  const marks = Object.fromEntries(
    Object.keys(PRESIDENCY_PATHS).map((key) => [key, mark(key !== 'president_eligibility_1')]),
  ) as unknown as PresidencyMarks; // every key of PRESIDENCY_PATHS is filled above

  it('gives each item medium when grounded and low when not', () => {
    const items = presidencyEligibility('us-president', marks);
    expect(items.map((item) => [item.kind, item.confidence])).toEqual([
      ['other', 'medium'],
      ['min_age', 'low'],
      ['residency', 'medium'],
    ]);
    expect(items[1]?.quote).toContain('thirty five Years');
  });

  it("quotes Amendment XII for each of the Vice President's items", () => {
    const items = presidencyEligibility('us-vice-president', marks);
    expect(items).toHaveLength(3);
    for (const item of items) {
      expect(item.quote).toContain('constitutionally ineligible to the office of President');
      expect(item.source_url).toBe('https://www.archives.gov/founding-docs/amendments-11-27');
      expect(item.confidence).toBe('medium');
    }
  });
});
