import { estimateExtractionTokens } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import {
  CHUNK_TOKEN_LIMIT,
  HTML_SEGMENT_CHARS,
  chunkText,
  htmlSegments,
  windowText,
} from './window.ts';

/** A page of filler text that never matches the keyword rule. */
function filler(n: number, chars = 200): string {
  return `Page ${String(n)} ${'lorem ipsum dolor sit amet '.repeat(Math.ceil(chars / 27))}`.slice(
    0,
    chars,
  );
}

describe('windowing', () => {
  it('a 30-page text keeps the matching page and one either side', () => {
    const pages = Array.from({ length: 30 }, (_, i) =>
      i + 1 === 12 ? 'The commissioners salary is set by the board.' : filler(i + 1),
    );
    const result = windowText(pages.join('\f'), 'pdf');
    expect(result.windowed).toBe(true);
    expect(result.text).toBe([pages[10], pages[11], pages[12]].join('\f'));
  });

  it('20 pages are not windowed and 21 are', () => {
    const twenty = Array.from({ length: 20 }, (_, i) => filler(i + 1)).join('\f');
    expect(windowText(twenty, 'pdf')).toEqual({ text: twenty, windowed: false });
    const twentyOne = `${twenty}\fThe clerk accepts filing papers.`;
    expect(windowText(twentyOne, 'pdf')).toEqual({
      text: `${filler(20)}\fThe clerk accepts filing papers.`,
      windowed: true,
    });
  });

  it('an HTML text over 100,000 characters keeps matching segments and neighbours', () => {
    const lines = Array.from({ length: 120 }, (_, i) => filler(i, 999));
    lines[60] = 'Each member receives a stipend of 400 dollars a month.';
    const text = lines.join('\n');
    expect(text.length).toBeGreaterThan(100_000);
    const segments = htmlSegments(text);
    const matching = segments.findIndex((s) => s.includes('stipend'));
    const result = windowText(text, 'html');
    expect(result.windowed).toBe(true);
    expect(result.text).toBe(segments.slice(matching - 1, matching + 2).join('\n'));
    // Exactly 100,000 characters are returned unchanged.
    const exact = 'a'.repeat(100_000);
    expect(windowText(exact, 'html')).toEqual({ text: exact, windowed: false });
    expect(windowText(`${exact}b`, 'html')).toEqual({ text: '', windowed: true });
  });

  it('segments are at most 10,000 characters and cut long lines', () => {
    const text = ['short line', 'x'.repeat(25_000), 'y'.repeat(9_000), 'z'.repeat(2_000)].join(
      '\n',
    );
    const segments = htmlSegments(text);
    for (const segment of segments) {
      expect(segment.length).toBeLessThanOrEqual(HTML_SEGMENT_CHARS);
    }
    expect(segments.join('').replaceAll('\n', '')).toBe(text.replaceAll('\n', ''));
    expect(segments[0]).toBe('short line');
    expect(segments).toContain('x'.repeat(10_000));
  });

  it('no match gives an empty window', () => {
    const pages = Array.from({ length: 25 }, (_, i) => filler(i + 1)).join('\f');
    expect(windowText(pages, 'pdf')).toEqual({ text: '', windowed: true });
  });

  it('chunks never exceed the allowance', () => {
    const lines = Array.from({ length: 4_000 }, (_, i) => filler(i, 99));
    const text = `${lines.join('\n')}.`;
    expect(text.length).toBe(400_000);
    const chunks = chunkText(text, 'html', 130_000);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join('\n')).toBe(text);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(130_000);
      const estimate = estimateExtractionTokens({
        url: 'https://example.test/zz/budget',
        state: 'ZZ',
        retrievedOn: '2026-06-01',
        content: { kind: 'text', text: chunk },
        refs: [
          { ref: 'o1', kind: 'office', label: 'Fixture County Sheriff, Fixture County, 1 seat' },
        ],
        fields: ['pay_amount', 'pay_period'],
      });
      expect(estimate).toBeLessThanOrEqual(CHUNK_TOKEN_LIMIT);
    }
  });

  it('a PDF page longer than the allowance is cut at line breaks', () => {
    const page = Array.from({ length: 30 }, (_, i) => filler(i, 99)).join('\n');
    const text = ['first page', page, 'last page'].join('\f');
    const chunks = chunkText(text, 'pdf', 1_000);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(1_000);
    }
    expect(chunks[0]).toBe('first page');
    expect(chunks.at(-1)).toBe('last page');
    expect(chunkText('short', 'pdf', 1_000)).toEqual(['short']);
  });
});
