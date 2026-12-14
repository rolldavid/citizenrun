import { describe, expect, it } from 'vitest';
import { tightKey } from '../extract/grounding.ts';
import { QUOTE_MAX, documentQuote, namesFamily, sentences } from './documents-quote.ts';
import { QUOTE_ONE, TEXT_NO_FAMILY, TEXT_ONE } from './__fixtures__/documents/zz-documents.ts';

describe('Q1, the grounded quote', () => {
  it('splits sentences after a full stop, a question or an exclamation and at line breaks', () => {
    expect(sentences('One fixture. Two? Three! Four\nFive.\r\nSix')).toEqual([
      'One fixture.',
      'Two?',
      'Three!',
      'Four',
      'Five.',
      'Six',
    ]);
    // A stop with no space after it (a decimal) does not end a sentence.
    expect(sentences('Fixture Rep. Fixtureson paid 1.5 units.')).toEqual([
      'Fixture Rep.',
      'Fixtureson paid 1.5 units.',
    ]);
    expect(namesFamily('Mr. Fixtureson-Smith said', 'Fixtureson Smith')).toBe(true);
    expect(namesFamily('Fixturesonia said', 'Fixtureson')).toBe(false);
  });

  it('the first sentence naming the person grounds', () => {
    expect(documentQuote(TEXT_ONE, 'Fixtureson')).toEqual({ quote: QUOTE_ONE });
    // A sentence too short to stand is passed over for the next.
    const text =
      'Re Fixtureson.\nThe fixture committee closed the matter of Representative Fixtureson today.';
    expect(documentQuote(text, 'Fixtureson')).toEqual({
      quote: 'The fixture committee closed the matter of Representative Fixtureson today.',
    });
  });

  it('a sentence over 600 characters is cut and grounds as a prefix', () => {
    const long = `Representative Fixtureson ${'reviewed the fixture record again and '.repeat(20)}closed.`;
    const text = `Fixture heading.\n${long}\n`;
    expect(long.length).toBeGreaterThan(QUOTE_MAX);
    const result = documentQuote(text, 'Fixtureson');
    if (!('quote' in result)) throw new Error('no quote');
    expect(result.quote.length).toBeLessThanOrEqual(QUOTE_MAX);
    expect(long.startsWith(result.quote)).toBe(true);
    expect(text.includes(result.quote)).toBe(true);
    expect(tightKey(text).includes(tightKey(result.quote))).toBe(true);
    // Cut at a word boundary: the next character of the sentence is a space.
    expect(long[result.quote.length]).toBe(' ');
  });

  it('no grounding sentence writes no row', () => {
    expect(documentQuote(TEXT_NO_FAMILY, 'Fixturewell')).toEqual({ drop: 'no_quote' });
    expect(documentQuote('Fixturewell.\n', 'Fixturewell')).toEqual({ drop: 'no_quote' });
    expect(documentQuote(TEXT_ONE, '')).toEqual({ drop: 'no_quote' });
  });
});
