import { describe, expect, it } from 'vitest';
import {
  azPartyBatch14Period,
  parseMaricopaRepublicanLdChairs,
  SOURCE_IDS,
} from './az-party-batch14.ts';
import { rowCarriesContact } from './types.ts';

const SAMPLE_LDS = [
  ['LD2', 'Alex Mercer'],
  ['LD3', 'Jordan Vance'],
  ['LD4', 'Morgan Reyes'],
  ['LD5', 'Taylor Quinn'],
  ['LD8', 'Casey Brooks'],
  ['LD9', 'Riley Patel'],
  ['LD10', 'Avery Novak'],
  ['LD11', 'Skyler Hollis'],
  ['LD12', 'Cameron Sutton'],
  ['LD13', 'Devon Bauer'],
  ['LD14', 'Drew Keller'],
  ['LD15', 'Vacant'],
] as const;

function makeMcrcHtml(): string {
  const cards = SAMPLE_LDS.map(
    ([ld, name]) =>
      `<div class="sow-headline-container"><h2 class="sow-headline">${ld}</h2><h4 class="sow-sub-headline">${name}</h4></div>`,
  ).join('\n');
  return `<!doctype html><html><head><title>District Chairmen - MCRC</title></head><body>${cards}</body></html>`;
}

describe('az-party-batch14 (Maricopa County Republican LD Chairmen)', () => {
  it('parses sitting elected LD chairmen and omits vacant districts', () => {
    const read = parseMaricopaRepublicanLdChairs(makeMcrcHtml(), '2026-12-23');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(SOURCE_IDS[0]);
    expect(read.rows.length).toBe(11);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows[0]?.seat).toBe('Legislative District 2');
    expect(read.rows[0]?.holder?.full).toBe('Alex Mercer');
    expect(read.rows[0]?.party).toBe('republican');
    expect(read.rows[0]?.selection).toBe('elected');
    for (const row of read.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('rejects out-of-period dates and unexpected page structure', () => {
    expect(azPartyBatch14Period('2026-12-23')).toBe(true);
    expect(azPartyBatch14Period('2025-01-01')).toBe(false);
    expect(parseMaricopaRepublicanLdChairs('<title>Home</title>', '2026-12-23').kind).toBe(
      'format',
    );
  });
});
