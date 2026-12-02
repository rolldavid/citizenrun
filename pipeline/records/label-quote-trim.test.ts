// D-953: an API cited text over the 600-character quote cap is cut, not dropped. The fixture holds
// the over-cap texts the API cited in spike 22's pass B (11 lines, 10 distinct texts), verbatim.
import { readFileSync } from 'node:fs';
import { LABEL_QUOTE_MAX } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { groundLabelQuote, trimCitedText } from './label-collect.ts';

type Citation = {
  source: string;
  cited: string;
  expected_quote_end: string;
  expected_length: number;
};

const CITATIONS = (
  JSON.parse(
    readFileSync(new URL('./__fixtures__/zz-label-quote-trim.json', import.meta.url), 'utf8'),
  ) as { citations: Citation[] }
).citations;

/** The cited text inside a text sent, as the API found it. */
function sentAround(cited: string): string {
  return `SEC. 1. FIXTURE OPENING.\nSome provisions come first.\n${cited}\nSEC. 9. FIXTURE CLOSE.`;
}

describe('trimCitedText (D-953)', () => {
  it('every real over-cap citation is cut to a grounded prefix of at most 600 characters', () => {
    expect(CITATIONS).toHaveLength(10);
    for (const { source, cited, expected_quote_end, expected_length } of CITATIONS) {
      const sent = sentAround(cited);
      expect([source, groundLabelQuote(cited, sent)]).toEqual([source, 'too_long']);
      const { quote, cut } = trimCitedText(cited);
      expect(cut, source).toBe(true);
      expect(quote.length, source).toBe(expected_length);
      expect(quote.length, source).toBeLessThanOrEqual(LABEL_QUOTE_MAX);
      expect(quote.endsWith(expected_quote_end), source).toBe(true);
      expect(cited.startsWith(quote), source).toBe(true);
      expect(sent.includes(quote), source).toBe(true);
      expect([source, groundLabelQuote(quote, sent)]).toEqual([source, 'grounded']);
    }
  });

  it('every cut falls on a boundary: a clause end, or a word, never inside one', () => {
    for (const { source, cited } of CITATIONS) {
      const { quote } = trimCitedText(cited);
      const next = cited.charAt(quote.length);
      const atClause = /[.;?!]$/.test(quote) && /[\s(]/.test(next);
      const atWord = !/\s$/.test(quote) && /\s/.test(next);
      expect([source, atClause || atWord]).toEqual([source, true]);
    }
  });

  it('a clause end is preferred when it keeps at least half the cap, else the last word', () => {
    const clause = `${'a'.repeat(350)}; ${'word '.repeat(60)}`;
    expect(trimCitedText(clause)).toEqual({ quote: `${'a'.repeat(350)};`, cut: true });
    const early = `${'a'.repeat(100)}. ${'word '.repeat(120)}`;
    const cut = trimCitedText(early);
    expect(cut.quote.length).toBeLessThanOrEqual(LABEL_QUOTE_MAX);
    expect(cut.quote.length).toBeGreaterThan(590);
    expect(cut.quote.endsWith('word')).toBe(true);
    // A list item's parenthesis after a semicolon is a clause end too.
    const list = `${'b'.repeat(400)};(c) ${'c'.repeat(300)}`;
    expect(trimCitedText(list).quote).toBe(`${'b'.repeat(400)};`);
  });

  it('a text with no boundary before the cap is cut at the cap; a short text is kept whole', () => {
    const solid = 'x'.repeat(700);
    expect(trimCitedText(solid)).toEqual({ quote: 'x'.repeat(600), cut: true });
    const exact = `${'y'.repeat(599)}.`;
    expect(trimCitedText(exact)).toEqual({ quote: exact, cut: false });
    // A boundary right at the cap keeps all 600 characters.
    const atCap = `${'z'.repeat(599)}. tail`;
    expect(trimCitedText(atCap)).toEqual({ quote: `${'z'.repeat(599)}.`, cut: true });
  });
});
