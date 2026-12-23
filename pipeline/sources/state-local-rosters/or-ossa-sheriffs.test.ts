import { describe, expect, it } from 'vitest';
import {
  orOssaSheriffTitle,
  parseOrOssaCountyHtml,
  parseOrOssaIndexHtml,
} from './or-ossa-sheriffs.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_INDEX_HTML = `<!doctype html><html><body>
<a href="/sheriff/baker-county/">Baker</a>
<a href="/sheriff/hood-river-county/">Hood River</a>
<a href="https://other.invalid/sheriff/fake-county/">Fake</a>
</body></html>`;

const SAMPLE_COUNTY_HTML = `<!doctype html><html><body>
<h3 class="ct-headline"><span>Sheriff Alex Morgan</span></h3>
<p>(555) 010-7000 100 Main St, Example, OR 97814</p>
</body></html>`;

describe('or-ossa-sheriffs', () => {
  it('extracts verified oregonsheriffs.org county links and parses sheriff headlines', () => {
    const links = parseOrOssaIndexHtml(SAMPLE_INDEX_HTML);
    expect(links).toEqual([
      { county: 'Baker County', url: 'https://oregonsheriffs.org/sheriff/baker-county/' },
      { county: 'Hood River County', url: 'https://oregonsheriffs.org/sheriff/hood-river-county/' },
    ]);

    const parsed = parseOrOssaCountyHtml(SAMPLE_COUNTY_HTML, 'Baker County', {
      sourceUrl: 'https://oregonsheriffs.org/sheriff/baker-county/',
      readOn: '2026-12-23',
    });
    expect(parsed?.row?.holder?.full).toBe('Alex Morgan');
    expect(parsed?.row?.unit.name).toBe('Baker County');
    const clean = cleanRows(parsed?.row ? [parsed.row] : []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.every((row) => !rowCarriesContact(row))).toBe(true);
    expect(orOssaSheriffTitle('Baker County', 'Sheriff')).toBe('Baker County Sheriff');
    expect(orOssaSheriffTitle('Baker County', 'Assessor')).toBeNull();
  });

  it('skips office-only headings when no individual sheriff name is printed', () => {
    const parsed = parseOrOssaCountyHtml(
      '<h3 class="ct-headline"><span>Sheriff\'s Office</span></h3>',
      'Curry County',
      { sourceUrl: 'https://oregonsheriffs.org/sheriff/curry-county/', readOn: '2026-12-23' },
    );
    expect(parsed?.row).toBeNull();
    expect(parsed?.unread).toBe('Curry County | missing_sheriff_heading');
  });
});
