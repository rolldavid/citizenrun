import { readdirSync } from 'node:fs';
import { ISSUE_IDS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { tightKey } from '../extract/grounding.ts';
import { OWN_WORDS_FIXTURES, fixturePage } from './own-words.fixtures.ts';
import {
  QUOTE_MAX,
  QUOTE_MIN,
  groundOwnWords,
  groundOwnWordsCounted,
  tightKeyWithMap,
} from './own-words-ground.ts';

const ISSUES: ReadonlySet<string> = new Set(ISSUE_IDS);

function pageText(name: string): string {
  const page = fixturePage(name);
  return extractHtmlText(decodeHtml(Buffer.from(page.html, 'utf8'), page.contentType));
}

describe('own-words grounding (PC12B-50)', () => {
  it("a curly-quoted page and a straight-quoted model string ground, and the page's span is stored", () => {
    const text = pageText('fm1-release-jsonld');
    const model = `"Our region's buses must run every ten minutes, and I will fund that service,"`;
    const quotes = groundOwnWords(text, [{ issue: 'transit', quote: model }], ISSUES);
    expect(quotes).toHaveLength(1);
    const stored = quotes[0]?.quote ?? '';
    expect(stored).toBe(
      '“Our region’s buses must run every ten minutes, and I will fund that service,”',
    );
    expect(stored).toContain('“');
    expect(stored).toContain('’');
    expect(stored).not.toContain('"');
    expect(stored).not.toContain("'");
    expect(text).toContain(stored);
  });

  it('a paraphrase does not ground', () => {
    const text = pageText('fm1-release-jsonld');
    const paraphrase = `Our region's buses must run every five minutes, and I will fund that service`;
    const result = groundOwnWordsCounted(text, [{ issue: 'transit', quote: paraphrase }], ISSUES);
    expect(result.quotes).toEqual([]);
    expect(result.drops.not_on_page).toBe(1);
  });

  it('a 19-character quote is refused and a 20-character one kept', () => {
    const nineteen = 'a'.repeat(QUOTE_MIN - 1);
    const twenty = 'b'.repeat(QUOTE_MIN);
    const text = `Start: ${nineteen}. Then ${twenty}. End.`;
    const result = groundOwnWordsCounted(
      text,
      [
        { issue: 'transit', quote: nineteen },
        { issue: 'schools', quote: twenty },
      ],
      ISSUES,
    );
    expect(result.drops.too_short).toBe(1);
    expect(result.quotes).toEqual([{ issueId: 'schools', quote: twenty }]);
  });

  it('a 501-character quote is refused', () => {
    const long = `${'word '.repeat(100)}x`; // 501 characters
    expect(long).toHaveLength(QUOTE_MAX + 1);
    const fits = long.slice(0, QUOTE_MAX - 1) + 'y';
    const text = `Before. ${long} After. ${fits} Done.`;
    const result = groundOwnWordsCounted(
      text,
      [
        { issue: 'transit', quote: long },
        { issue: 'schools', quote: fits },
      ],
      ISSUES,
    );
    expect(result.drops.too_long).toBe(1);
    expect(result.quotes.map((q) => q.issueId)).toEqual(['schools']);
  });

  it('no skeleton match', () => {
    const text = 'We will fund the buses, every ten minutes, all year.';
    const result = groundOwnWordsCounted(
      text,
      [{ issue: 'transit', quote: 'We will fund the buses every ten minutes all year' }],
      ISSUES,
    );
    expect(result.quotes).toEqual([]);
    expect(result.drops.not_on_page).toBe(1);
  });

  it('an issue outside the 19 is dropped', () => {
    const text = pageText('fm1-release-meta');
    const quote = 'I will vote to cap rent increases at three percent a year for every tenant.';
    const result = groundOwnWordsCounted(text, [{ issue: 'not-an-issue', quote }], ISSUES);
    expect(result.quotes).toEqual([]);
    expect(result.drops.not_an_issue).toBe(1);
  });

  it('one quote per issue per page', () => {
    const text = pageText('fm1-release-jsonld');
    const result = groundOwnWordsCounted(
      text,
      [
        { issue: 'transit', quote: 'not a sentence of this page at all, anywhere' },
        {
          issue: 'transit',
          quote: 'buses must run every ten minutes, and I will fund that service',
        },
        { issue: 'transit', quote: 'Every child deserves a public school with a full-time nurse.' },
      ],
      ISSUES,
    );
    expect(result.quotes).toEqual([
      {
        issueId: 'transit',
        quote: 'buses must run every ten minutes, and I will fund that service',
      },
    ]);
  });

  it('a span across two lines of the page is not stored', () => {
    const text = 'The first line ends here.\nThe second line starts here.';
    const result = groundOwnWordsCounted(
      text,
      [{ issue: 'transit', quote: 'ends here. The second line' }],
      ISSUES,
    );
    expect(result.quotes).toEqual([]);
    expect(result.drops.not_on_page).toBe(1);
  });

  it('tightKeyWithMap agrees with tightKey on every fixture page', () => {
    const names = readdirSync(OWN_WORDS_FIXTURES)
      .filter((name) => name.endsWith('.html'))
      .map((name) => name.slice(0, -'.html'.length));
    expect(names.length).toBeGreaterThan(5);
    const tricky = '  “Smart” ‘quotes’ — dashes and­soft ﬁne​ words  ';
    for (const text of [...names.map(pageText), ...names.map((n) => fixturePage(n).html), tricky]) {
      const { key, map } = tightKeyWithMap(text);
      expect(key).toBe(tightKey(text));
      expect(map).toHaveLength(key.length);
      expect(map.every((at, i) => i === 0 || at >= (map[i - 1] ?? 0))).toBe(true);
    }
  });
});
