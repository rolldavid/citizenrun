import { describe, expect, it } from 'vitest';
import {
  LA_LCCA_CLERKS_URL,
  laLccaClerkTitle,
  normalizeLaParish,
  parseLaLccaClerksHtml,
} from './la-lcca-clerks.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<div data-parish-name="ACADIA PARISH" class="cms-item w-dyn-item">
  <div class="parish-name">ACADIA PARISH</div>
  <div class="person-name">Alex Morgan (07/24)</div>
  <div class="mailing">100 Main St 555-0100 clerk@example.invalid</div>
</div>
<div data-parish-name="DESOTO PARISH" class="cms-item w-dyn-item">
  <div class="parish-name">DESOTO PARISH</div>
  <div class="person-name">Jordan Ellis (07/20)</div>
</div>
<div data-parish-name="SUPREME COURT" class="cms-item w-dyn-item">
  <div class="parish-name">SUPREME COURT</div>
  <div class="person-name">Taylor Brooks (01/22)</div>
</div>
</body></html>`;

describe('la-lcca-clerks', () => {
  it('parses sitting parish clerks, normalizes parish spellings, and skips non-parish courts', () => {
    const parsed = parseLaLccaClerksHtml(SAMPLE_HTML, {
      sourceUrl: LA_LCCA_CLERKS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows[0]?.unit.name).toBe('Acadia Parish');
    expect(parsed?.rows[0]?.holder?.full).toBe('Alex Morgan');
    expect(parsed?.rows[1]?.unit.name).toBe('De Soto Parish');
    expect(parsed?.rows[1]?.holder?.full).toBe('Jordan Ellis');
    expect(parsed?.unread).toContain('skipped_court:SUPREME COURT');
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.every((row) => !rowCarriesContact(row))).toBe(true);
  });

  it('normalizes Louisiana parish names and maps canonical titles', () => {
    expect(normalizeLaParish('LASALLE PARISH')).toBe('LaSalle Parish');
    expect(normalizeLaParish('ST. JOHN THE BAPTIST PARISH')).toBe('St. John the Baptist Parish');
    expect(normalizeLaParish('ORLEANS PARISH')).toBeNull();
    expect(laLccaClerkTitle('Acadia Parish', 'Clerk of Court')).toBe(
      'Acadia Parish Clerk of Court',
    );
    expect(laLccaClerkTitle('Acadia Parish', 'Sheriff')).toBeNull();
  });
});
