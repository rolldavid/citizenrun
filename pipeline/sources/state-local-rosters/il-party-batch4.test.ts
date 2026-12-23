import { describe, expect, it } from 'vitest';
import {
  IL_COOK_DEMOCRATIC_COMMITTEEPERSONS,
  SOURCE_IDS,
  ilCookPeriod,
  parseCookDemocraticCommitteepersons,
} from './il-party-batch4.ts';

describe('Illinois party batch 4 (Cook County Democratic Committeepersons)', () => {
  it('exports expected source IDs and term bounds', () => {
    expect(SOURCE_IDS).toEqual(['il-cook-democratic-committeepersons']);
    expect(ilCookPeriod('2026-12-23')).toBe(true);
    expect(ilCookPeriod('2024-03-01')).toBe(false);
    expect(ilCookPeriod('2028-06-01')).toBe(false);
  });

  it('parses Chicago Ward and Suburban Township Committeeperson cards cleanly', () => {
    const firsts = ['Alex', 'Jordan', 'Taylor', 'Casey', 'Morgan', 'Riley', 'Avery', 'Devon'];
    const lasts = ['Sample', 'Example', 'Fixture', 'Synthetic', 'Demo', 'Mock', 'Specimen', 'Test'];
    const ord = (n: number) => {
      if (n % 100 >= 11 && n % 100 <= 13) return `${String(n)}th`;
      if (n % 10 === 1) return `${String(n)}st`;
      if (n % 10 === 2) return `${String(n)}nd`;
      if (n % 10 === 3) return `${String(n)}rd`;
      return `${String(n)}th`;
    };
    const items: string[] = [];
    for (let i = 1; i <= 50; i++) {
      const name = `${firsts[(i - 1) % 8] ?? ''} ${lasts[Math.floor((i - 1) / 8)] ?? ''}`;
      items.push(
        `<div class="pt-cv-content-item"><h2 class="pt-cv-title"><a>${ord(i)} Ward</a></h2><div class="pt-cv-ctf-value">${name}</div></div>`,
      );
    }
    const townships = ['Barrington', 'Berwyn', 'Bloom', 'Bremen', 'Cicero'];
    townships.forEach((twp, i) => {
      const idx = 50 + i;
      const name = `${firsts[idx % 8] ?? ''} ${lasts[Math.floor(idx / 8)] ?? ''}`;
      items.push(
        `<div class="pt-cv-content-item"><h2 class="pt-cv-title"><a>${twp} Township</a></h2><div class="pt-cv-ctf-value">${name}</div></div>`,
      );
    });
    items.push(
      '<div class="pt-cv-content-item"><h2 class="pt-cv-title"><a>Vacant Township</a></h2><div class="pt-cv-ctf-value">Vacant</div></div>',
    );

    const html = `<html><head><title>Committeepersons - Cook County Democratic Party</title></head><body>${items.join('')}</body></html>`;
    const read = parseCookDemocraticCommitteepersons(html, '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(IL_COOK_DEMOCRATIC_COMMITTEEPERSONS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(55);
    expect(read.rows[0]?.officeTitle).toBe('Ward Committeeperson, 1st Ward');
    expect(read.rows[50]?.officeTitle).toBe('Township Committeeperson, Barrington Township');
  });
});
