import { describe, expect, it } from 'vitest';
import {
  IL_CHICAGO_WARDS_PAGE_URL,
  ilChicagoAlderpersonTitle,
  parseIlChicagoAlderpersonsJson,
} from './il-chicago-alderpersons.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_JSON = JSON.stringify([
  { ward: '50', alderman: 'Vance, Jordan L.' },
  { ward: '1', alderman: 'La Spata, Morgan' },
  { ward: '12', alderman: 'Hale, Avery Jr.' },
  { ward: '25', alderman: 'Vacant' },
]);

describe('il-chicago-alderpersons', () => {
  it('parses Ward 1-50 Alderpersons from Socrata JSON with Last, First normalization and zero PII', () => {
    const parsed = parseIlChicagoAlderpersonsJson(SAMPLE_JSON, {
      sourceUrl: IL_CHICAGO_WARDS_PAGE_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.unread).toHaveLength(1);

    expect(parsed.rows[0]?.seat).toBe('Ward 1');
    expect(parsed.rows[0]?.holder?.full).toBe('Morgan La Spata');
    expect(parsed.rows[1]?.seat).toBe('Ward 12');
    expect(parsed.rows[1]?.holder?.full).toBe('Avery Hale, Jr.');
    expect(parsed.rows[2]?.seat).toBe('Ward 50');
    expect(parsed.rows[2]?.holder?.full).toBe('Jordan L. Vance');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    for (const row of cleaned.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }

    expect(ilChicagoAlderpersonTitle('Chicago city', 'Alderperson', 'Ward 1')).toBe(
      'Chicago city Alderperson, Ward 1',
    );
    expect(ilChicagoAlderpersonTitle('Chicago city', 'Alderperson', 'Ward 51')).toBeNull();
  });
});
