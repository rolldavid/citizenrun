import { describe, expect, it } from 'vitest';
import {
  TX_SAT_PAGE_URLS,
  parseTxSatSheriffsPageHtml,
  txSatSheriffTitle,
} from './tx-sat-sheriffs.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<div class="elementor-widget-text-editor">
  <p><strong>Anderson County</strong><br />Sheriff Alex Morgan<br />100 Main St<br />Example, TX 75001<br />(555) 010-1000<br /><a href="mailto:office@example.invalid">Email</a></p>
</div>
<div class="elementor-widget-text-editor">
  <p><strong>De Witt County</strong><br />Sheriff Jordan Ellis Jr<br />200 Oak Ave<br />Example, TX 75002</p>
</div>
<div class="elementor-widget-text-editor">
  <p><strong>Brazos County</strong><br />Sheriff Vacant</p>
</div>
</body></html>`;

describe('tx-sat-sheriffs', () => {
  it('parses sitting county sheriffs and drops contact lines and vacant entries', () => {
    const parsed = parseTxSatSheriffsPageHtml(SAMPLE_HTML, {
      sourceUrl: TX_SAT_PAGE_URLS[0],
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows[0]?.unit).toEqual({
      state: 'TX',
      name: 'Anderson County',
      kind: 'county',
      county: null,
    });
    expect(parsed?.rows[0]?.holder?.full).toBe('Alex Morgan');
    expect(parsed?.rows[1]?.unit.name).toBe('DeWitt County');
    expect(parsed?.rows[1]?.holder?.full).toBe('Jordan Ellis, Jr.');
    expect(parsed?.unread).toContain('Brazos County | non_sitting');
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.every((row) => !rowCarriesContact(row))).toBe(true);
  });

  it('maps canonical Texas sheriff titles and rejects invalid inputs', () => {
    expect(txSatSheriffTitle('Anderson County', 'Sheriff')).toBe('Anderson County Sheriff');
    expect(txSatSheriffTitle('Anderson County', 'Clerk')).toBeNull();
    expect(
      parseTxSatSheriffsPageHtml('<div>empty</div>', {
        sourceUrl: TX_SAT_PAGE_URLS[0],
        readOn: '2026-12-23',
      }),
    ).toBeNull();
    expect(
      parseTxSatSheriffsPageHtml(SAMPLE_HTML, {
        sourceUrl: TX_SAT_PAGE_URLS[0],
        readOn: 'not-a-date',
      }),
    ).toBeNull();
  });
});
