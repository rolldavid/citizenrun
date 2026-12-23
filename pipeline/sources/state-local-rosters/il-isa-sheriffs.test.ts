import { describe, expect, it } from 'vitest';
import {
  ilIsaSheriffTitle,
  normalizeIlCounty,
  parseIlIsaCountyHtml,
  parseIlIsaIndexHtml,
} from './il-isa-sheriffs.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_INDEX_HTML = `<!doctype html><html><body>
<svg><g class="isa-county-layer">
  <a class="isa-county" href="https://www.ilsheriff.org/county/adams/" data-name="Adams"></a>
  <a class="isa-county" href="https://www.ilsheriff.org/county/dewitt/" data-name="DeWitt"></a>
  <a class="isa-county" href="https://other.invalid/county/fake/" data-name="Fake"></a>
</g></svg>
</body></html>`;

const SAMPLE_COUNTY_HTML = `<!doctype html><html><body>
<div class="person-priaddress">100 Main St, Example, IL 62301</div>
<div class="emp-content">
  <h3>Sheriff Alex Morgan</h3>
  <p><strong>Year Elected:</strong> 2022</p>
</div>
</body></html>`;

describe('il-isa-sheriffs', () => {
  it('extracts verified county profile links and normalizes Illinois county names', () => {
    const links = parseIlIsaIndexHtml(SAMPLE_INDEX_HTML);
    expect(links).toEqual([
      { county: 'Adams County', url: 'https://www.ilsheriff.org/county/adams/' },
      { county: 'De Witt County', url: 'https://www.ilsheriff.org/county/dewitt/' },
    ]);
    expect(normalizeIlCounty('St Clair')).toBe('St. Clair County');
    expect(normalizeIlCounty('La Salle')).toBe('LaSalle County');
  });

  it('parses sitting county sheriff heading without retaining street addresses', () => {
    const parsed = parseIlIsaCountyHtml(SAMPLE_COUNTY_HTML, 'Adams County', {
      sourceUrl: 'https://www.ilsheriff.org/county/adams/',
      readOn: '2026-12-23',
    });
    expect(parsed?.row?.holder?.full).toBe('Alex Morgan');
    expect(parsed?.row?.unit.name).toBe('Adams County');
    const clean = cleanRows(parsed?.row ? [parsed.row] : []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.every((row) => !rowCarriesContact(row))).toBe(true);
    expect(ilIsaSheriffTitle('Adams County', 'Sheriff')).toBe('Adams County Sheriff');
    expect(ilIsaSheriffTitle('Adams County', 'Clerk')).toBeNull();
  });
});
