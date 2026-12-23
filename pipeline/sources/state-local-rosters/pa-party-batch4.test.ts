import { describe, expect, it } from 'vitest';
import {
  PA_ALLEGHENY_REPUBLICAN_LOCAL_CHAIRS,
  SOURCE_IDS,
  paPartyBatch3Period,
  parseAlleghenyRepublicanLocalChairs,
} from './pa-party-batch4.ts';

describe('Pennsylvania party batch 3 (Allegheny Republican Local Committee Chairs)', () => {
  it('exports expected source IDs and period bounds', () => {
    expect(SOURCE_IDS).toEqual(['pa-allegheny-republican-local-chairs']);
    expect(paPartyBatch3Period('2026-12-23')).toBe(true);
    expect(paPartyBatch3Period('2025-12-31')).toBe(false);
  });

  it('deduplicates responsive accordion copies and extracts local chairs cleanly', () => {
    const firsts = ['Alex', 'Jordan', 'Taylor', 'Casey', 'Morgan', 'Riley'];
    const lasts = ['Sample', 'Example', 'Fixture', 'Synthetic', 'Demo', 'Mock'];
    const items: string[] = [];
    for (let i = 0; i < 35; i++) {
      const name = `${firsts[i % 6] ?? ''} ${lasts[Math.floor(i / 6)] ?? ''}`;
      const title = i === 0 ? 'pine township' : `Sample Borough ${String(i)}`;
      const item = `<li data-grab="accordion-item-container">
        <h3 data-grab="accordion-item-title">${title}</h3>
        <div data-grab="accordion-item-desc-text"><p><strong>Chair</strong>: ${name} | Meeting Date &amp; Location | Website</p></div>
      </li>`;
      // Repeat each item twice to simulate desktop/mobile responsive clones.
      items.push(item, item);
    }
    items.push(
      '<li data-grab="accordion-item-container"><h3 data-grab="accordion-item-title">Empty Borough</h3><div data-grab="accordion-item-desc-text"><p><strong>Chair</strong>: Vacant | Website</p></div></li>',
    );

    const html = `<html><head><title>Local Committees</title></head><body><ul>${items.join('')}</ul></body></html>`;
    const read = parseAlleghenyRepublicanLocalChairs(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(PA_ALLEGHENY_REPUBLICAN_LOCAL_CHAIRS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(35);
    expect(read.rows[0]?.seat).toBe('Pine Township');
    expect(read.rows[0]?.officeTitle).toBe('Local Committee Chair, Pine Township');
  });
});
