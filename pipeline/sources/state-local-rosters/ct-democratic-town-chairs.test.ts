import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CT_DEMOCRATIC_TOWN_COMMITTEE_CHAIRS,
  SOURCE_IDS,
  ctDemChairsPeriod,
  parseCtDemsTownChairs,
} from './ct-democratic-town-chairs.ts';

const FIXTURE_PATH = join(import.meta.dirname, '__fixtures__', 'ct-democratic-town-chairs.html');

describe('ct-democratic-town-chairs', () => {
  it('parses CT Democratic Town Committee chairs and co-chairs, strips contact lines, and skips sub-municipal and acting entries', async () => {
    expect(SOURCE_IDS).toEqual(['ct-democratic-town-committee-chairs']);
    expect(ctDemChairsPeriod('2026-12-27')).toBe(true);
    expect(ctDemChairsPeriod('2025-12-31')).toBe(false);
    expect(ctDemChairsPeriod('2029-01-01')).toBe(false);

    const html = await readFile(FIXTURE_PATH, 'utf8');
    const res = parseCtDemsTownChairs(html, '2026-12-27');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.directory).toBe(CT_DEMOCRATIC_TOWN_COMMITTEE_CHAIRS.key);
    expect(res.counts.droppedContact).toBe(0);

    // 11 active towns: Andover (2 co-chairs), Ansonia, Ashford, Avon, Barkhamsted, Bethany (2 co-chairs),
    // Bloomfield, East Haven, Ellington, Groton, Winchester = 13 chair/co-chair rows.
    expect(res.rows).toHaveLength(13);

    const andover = res.rows.filter((r) => r.seat === 'Andover');
    expect(andover).toHaveLength(2);
    expect(andover.map((r) => r.officeTitle)).toEqual([
      'Democratic Town Committee Co-Chair',
      'Democratic Town Committee Co-Chair',
    ]);
    expect(andover.map((r) => r.holder?.full)).toEqual(['Alice Example', 'Bob Sample']);

    // Trailing ", Chair" stripped cleanly.
    const bloomfield = res.rows.find((r) => r.seat === 'Bloomfield');
    expect(bloomfield?.holder?.full).toBe('Irene Gamma');
    expect(bloomfield?.officeTitle).toBe('Democratic Town Committee Chair');

    // Inline email after <br> dropped cleanly with zero email retained anywhere in row or quote.
    const ellington = res.rows.find((r) => r.seat === 'Ellington');
    expect(ellington?.holder?.full).toBe('Kate Epsilon');
    expect(res.rows.some((r) => r.quote.includes('@'))).toBe(false);

    // "Winchester / Winsted" normalized to canonical CT town "Winchester".
    const winchester = res.rows.find((r) => r.seat === 'Winchester');
    expect(winchester?.unit.name).toBe('Winchester Democratic Town Committee');
    expect(winchester?.holder?.full).toBe('Olivia Winsted');

    // Sub-municipal boroughs/cities (Groton City, Stonington Borough) excluded to keep 1 body per CT town.
    expect(res.rows.some((r) => r.unit.name.includes('Groton City'))).toBe(false);
    expect(res.rows.some((r) => r.unit.name.includes('Stonington Borough'))).toBe(false);
    expect(res.rows.filter((r) => r.seat === 'Groton')).toHaveLength(1);

    // Acting / Actng / Vice Chair and Vacant rows skipped.
    expect(res.rows.find((r) => r.seat === 'Seymour')).toBeUndefined();
    expect(res.rows.find((r) => r.seat === 'Westport')).toBeUndefined();
    expect(res.rows.find((r) => r.seat === 'Woodstock')).toBeUndefined();
    expect(res.rows.find((r) => r.seat === 'Hartford')).toBeUndefined();
  });

  it('rejects wrong title, missing __NEXT_DATA__, and expired dates', async () => {
    const html = await readFile(FIXTURE_PATH, 'utf8');
    expect(parseCtDemsTownChairs('<html><title>Other</title></html>', '2026-12-27').kind).toBe(
      'format',
    );
    expect(
      parseCtDemsTownChairs(
        '<html><head><title>Democratic Town Committees</title></head><body></body></html>',
        '2026-12-27',
      ).kind,
    ).toBe('format');
    expect(parseCtDemsTownChairs(html, '2030-01-01').kind).toBe('format');
  });
});
