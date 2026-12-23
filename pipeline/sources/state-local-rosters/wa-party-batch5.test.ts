import { describe, expect, it } from 'vitest';
import {
  buildIslandRepublicanPcos,
  extractIslandPcoPageEntries,
  WA_PARTY_BATCH5_SOURCES,
} from './wa-party-batch5.ts';

describe('wa-party-batch5', () => {
  it('registers Island County Republican PCO source', () => {
    expect(WA_PARTY_BATCH5_SOURCES.map((s) => s.key)).toEqual(['wa-island-republican-pcos']);
  });

  it('extracts sitting Island County Republican PCOs and skips vacancies, captains, and emails', () => {
    const blocks = [
      '<div data-testid="richTextElement">VACANT</div>',
      '<div data-testid="richTextElement">PCO Precinct #150</div>',
      '<div data-testid="richTextElement">Pat Captain</div>',
      '<div data-testid="richTextElement">pat@example.com</div>',
      '<div data-testid="richTextElement">APPOINTED Captain Precinct #152</div>',
      ...Array.from({ length: 12 }, (_, i) => {
        const code = String(153 + i);
        return [
          `<div data-testid="richTextElement">Alex Sample${String.fromCharCode(65 + i)}</div>`,
          `<div data-testid="richTextElement">alex${String(i)}@example.com</div>`,
          `<div data-testid="richTextElement">PCO Precinct #${code}</div>`,
        ].join('');
      }),
    ].join('');
    const html = `<html><head><title>PCO for 100's | Island County Republican Party</title></head><body>${blocks}</body></html>`;
    const extracted = extractIslandPcoPageEntries(
      html,
      'https://www.islandcountygop.net/copy-of-pco-s',
    );
    expect(extracted?.kind).toBe('ok');
    if (!extracted || extracted.kind !== 'ok') return;

    const res = buildIslandRepublicanPcos({
      entries: extracted.entries,
      totalMarkers: extracted.totalMarkers,
      pagesRead: 1,
      today: '2026-12-22',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(12);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.seat).toBe('153');
    expect(res.rows[0]?.holder?.full).toBe('Alex SampleA');
    expect(res.rows[0]?.quote).not.toContain('example.com');
  });
});
