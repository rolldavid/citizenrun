import { describe, expect, it } from 'vitest';
import { miMsaSheriffTitle, parseMiMsaCountyHtml, parseMiMsaIndexHtml } from './mi-msa-sheriffs.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_INDEX_HTML = `<!doctype html><html><body>
<p class="uabb-post-heading"><a href="https://www.misheriff.org/sheriffs-offices/alcona-county/">Alcona County</a></p>
<p class="uabb-post-heading"><a href="https://www.misheriff.org/sheriffs-offices/st-clair-county/">St. Clair County</a></p>
<p class="uabb-post-heading"><a href="https://other.invalid/sheriffs-offices/fake-county/">Fake County</a></p>
</body></html>`;

const SAMPLE_COUNTY_HTML = `<!doctype html><html><body>
<h2>Sheriff Alex Morgan</h2>
<p><strong>Address:</strong> 100 Main St, Example, MI 48740</p>
<p><strong>Telephone:</strong> 555-010-5000</p>
</body></html>`;

describe('mi-msa-sheriffs', () => {
  it('extracts verified misheriff.org county links and parses sitting sheriff headings', () => {
    const links = parseMiMsaIndexHtml(SAMPLE_INDEX_HTML);
    expect(links).toEqual([
      { county: 'Alcona County', url: 'https://www.misheriff.org/sheriffs-offices/alcona-county/' },
      {
        county: 'St. Clair County',
        url: 'https://www.misheriff.org/sheriffs-offices/st-clair-county/',
      },
    ]);

    const parsed = parseMiMsaCountyHtml(SAMPLE_COUNTY_HTML, 'Alcona County', {
      sourceUrl: 'https://www.misheriff.org/sheriffs-offices/alcona-county/',
      readOn: '2026-12-23',
    });
    expect(parsed?.row?.holder?.full).toBe('Alex Morgan');
    expect(parsed?.row?.unit.name).toBe('Alcona County');
    const clean = cleanRows(parsed?.row ? [parsed.row] : []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.every((row) => !rowCarriesContact(row))).toBe(true);
    expect(miMsaSheriffTitle('Alcona County', 'Sheriff')).toBe('Alcona County Sheriff');
    expect(miMsaSheriffTitle('Alcona County', 'Clerk')).toBeNull();
  });
});
