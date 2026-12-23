import { describe, expect, it } from 'vitest';
import {
  parseSdSdsaCountyHtml,
  parseSdSdsaIndexHtml,
  sdSdsaSheriffTitle,
} from './sd-sdsa-sheriffs.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_INDEX_HTML = `<!doctype html><html><body>
<a href="aurora.html">Aurora</a>
<a href="bonhomme.html">Bon Homme</a>
<a href="index.html">Home</a>
</body></html>`;

const SAMPLE_COUNTY_HTML = `<!doctype html><html><body>
<h4>Aurora County Sheriff<br />Alex Morgan</h4>
<p>100 Main St<br>Example, SD 57368<br>Phone: (555) 010-6000<br>Email: sheriff@example.invalid</p>
</body></html>`;

describe('sd-sdsa-sheriffs', () => {
  it('extracts county links and parses sheriff headings without retaining contact fields', () => {
    const links = parseSdSdsaIndexHtml(SAMPLE_INDEX_HTML);
    expect(links).toEqual([
      { county: 'Aurora County', url: 'https://www.southdakotasheriffs.org/county/aurora.html' },
      {
        county: 'Bon Homme County',
        url: 'https://www.southdakotasheriffs.org/county/bonhomme.html',
      },
    ]);

    const parsed = parseSdSdsaCountyHtml(SAMPLE_COUNTY_HTML, 'Aurora County', {
      sourceUrl: 'https://www.southdakotasheriffs.org/county/aurora.html',
      readOn: '2026-12-23',
    });
    expect(parsed?.row?.holder?.full).toBe('Alex Morgan');
    expect(parsed?.row?.unit.name).toBe('Aurora County');
    const clean = cleanRows(parsed?.row ? [parsed.row] : []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.every((row) => !rowCarriesContact(row))).toBe(true);
    expect(sdSdsaSheriffTitle('Aurora County', 'Sheriff')).toBe('Aurora County Sheriff');
    expect(sdSdsaSheriffTitle('Aurora County', 'Auditor')).toBeNull();
  });
});
