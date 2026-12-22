import { describe, expect, it } from 'vitest';
import {
  KY_COUNTY_WEBSITES,
  KY_COUNTY_WEBSITES_URL,
  officialKyCountyUrl,
  parseKentuckyCountyWebsites,
} from './ky-websites.ts';

const SAMPLE_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
<main>
  <ul>
    <li><a href="https://adaircounty.ky.gov/">Adair County&#8203;</a></li>
    <li><a href="http://www.boonecountyky.org/departments">Boone County</a></li>
    <li><a href="https://bellcounty.ky.gov/Pages/index.aspx">Bell C&#8203;ounty</a></li>
    <li><a href="http://www.flemingkychamber.com/">Fleming County</a></li>
    <li><a href="https://visitwolfecounty.com/">Wolfe County</a></li>
    <li><a href="https://www.fayettecountyclerk.com/">Fayette County</a></li>
    <li><a href="https://facebook.com/examplecounty">Pike County</a></li>
    <li><a href="/counties/Pages/county-list.aspx">County List</a></li>
  </ul>
</main>
</body>
</html>`;

describe('ky-websites', () => {
  it('parses official Kentucky county websites, strips zero-width characters, and rejects tourism, chamber, clerk-only, and social links', () => {
    const result = parseKentuckyCountyWebsites(SAMPLE_HTML, '2026-12-22');
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.directory).toBe(KY_COUNTY_WEBSITES.key);
    expect(result.counts.documents).toBe(1);
    expect(result.counts.droppedContact).toBe(0);
    expect(result.counts.unread).toBe(4);
    expect(result.rows).toHaveLength(3);

    expect(result.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Adair County', 'https://adaircounty.ky.gov/'],
      ['Bell County', 'https://bellcounty.ky.gov/'],
      ['Boone County', 'https://www.boonecountyky.org/'],
    ]);

    for (const row of result.rows) {
      expect(row.unit.state).toBe('KY');
      expect(row.unit.kind).toBe('county');
      expect(row.officeTitle).toBeNull();
      expect(row.holder).toBeNull();
      expect(row.sourceUrl).toBe(KY_COUNTY_WEBSITES_URL);
    }
  });

  it('validates official Kentucky county URLs strictly', () => {
    expect(officialKyCountyUrl('http://andersoncounty.ky.gov/about')).toBe(
      'https://andersoncounty.ky.gov/',
    );
    expect(officialKyCountyUrl('https://www.whitleycountyfiscalcourt.com/')).toBe(
      'https://www.whitleycountyfiscalcourt.com/',
    );
    expect(officialKyCountyUrl('https://dlg.ky.gov/counties')).toBeNull();
    expect(officialKyCountyUrl('http://www.laurelkytourism.com/')).toBeNull();
    expect(officialKyCountyUrl('http://www.flemingkychamber.com/')).toBeNull();
  });

  it('returns format error when no county links are present', () => {
    const empty = parseKentuckyCountyWebsites(
      '<html><body><p>Empty</p></body></html>',
      '2026-12-22',
    );
    expect(empty.kind).toBe('format');
  });
});
