import { describe, expect, it } from 'vitest';
import {
  AR_AAC_COUNTY_OFFICERS,
  AR_COMBINED_CLERK_COUNTIES,
  AR_SHERIFF_COLLECTOR_COUNTIES,
  AR_TAX_COLLECTOR_SPLIT_2027_COUNTIES,
  AR_TREASURER_COLLECTOR_COUNTIES,
  arAacOfficerTitle,
  parseArAacCountyHtml,
  parseArAacIndexHtml,
} from './ar-aac-county-officers.ts';
import { cleanRows } from './types.ts';

describe('ar-aac-county-officers', () => {
  it('parses the county index and maps canonical titles', () => {
    const html = `
      <ul>
        <li><a href="/counties/arkansas/">Arkansas County</a></li>
        <li><a href="/counties/st-francis/">St. Francis County</a></li>
        <li><a href="/counties/not-a-county/">Ignored</a></li>
      </ul>
    `;
    const entries = parseArAacIndexHtml(html);
    expect(entries).toHaveLength(2);
    expect(entries[0]?.countyName).toBe('Arkansas County');
    expect(entries[1]?.countyName).toBe('St. Francis County');

    expect(arAacOfficerTitle('Arkansas County', 'Sheriff', null)).toBe('Arkansas County Sheriff');
    expect(arAacOfficerTitle('Arkansas County', 'Tax Collector', null)).toBe(
      'Arkansas County Tax Collector',
    );
    expect(arAacOfficerTitle('Arkansas County', 'Sheriff', 'District 1')).toBeNull();
  });

  it('extracts six elected row offices while omitting County Judge, Circuit Clerk, and contact lines', () => {
    const html = `
      <div class="content-grid">
        <p><strong>County Judge</strong><br />Ignored Judge<br />Phone: (870) 555-0100</p>
        <p><strong>County Circuit Clerk</strong><br />Ignored Circuit<br />Phone: (870) 555-0101</p>
        <p><strong>County Sheriff</strong><br />Morgan Avery<br />Phone: (870) 555-0102<br />100 Court Sq, Town, 72042</p>
        <p><strong>County Clerk</strong><br />Jordan Ellis<br />Phone: (870) 555-0103</p>
        <p><strong>County Treasurer</strong><br />Taylor Brooks<br />Address: 101 Court Sq</p>
        <p><strong>County Collector</strong><br />Casey Bennett<br />Fax: (870) 555-0104</p>
        <p><strong>County Assessor</strong><br />Riley Harper<br />102 Court Sq</p>
        <p><strong>County Coroner</strong><br />Vacant<br />Phone: (870) 555-0105</p>
      </div>
    `;

    const parsed = parseArAacCountyHtml(html, 'Arkansas County', {
      sourceUrl: 'https://www.arcounties.org/counties/arkansas/',
      readOn: '2026-12-23',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(5);

    const byRole = new Map(cleaned.rows.map((r) => [r.officeTitle, r.holder?.full]));
    expect(byRole.get('Sheriff')).toBe('Morgan Avery');
    expect(byRole.get('Clerk')).toBe('Jordan Ellis');
    expect(byRole.get('Treasurer')).toBe('Taylor Brooks');
    expect(byRole.get('Tax Collector')).toBe('Casey Bennett');
    expect(byRole.get('Assessor')).toBe('Riley Harper');
    expect(byRole.has('Circuit Clerk')).toBe(false);
    expect(cleaned.rows[0]?.directory).toBe(AR_AAC_COUNTY_OFFICERS.key);
  });

  it('places the same person on both Clerk and Circuit Clerk in all 16 combined-clerk counties without leaking', () => {
    expect(AR_COMBINED_CLERK_COUNTIES.size).toBe(16);
    expect(AR_SHERIFF_COLLECTOR_COUNTIES.size).toBe(18);
    expect(AR_TREASURER_COLLECTOR_COUNTIES.size).toBe(6);
    expect(AR_TAX_COLLECTOR_SPLIT_2027_COUNTIES.size).toBe(5);
    expect(arAacOfficerTitle('Pulaski County', 'Circuit Clerk', null)).toBe(
      'Pulaski County Circuit Clerk',
    );

    // Pulaski prints split <strong> tags before <br>
    const pulaskiHtml = `
      <div class="content-grid">
        <p><strong>County Clerk</strong>/<strong>Circuit Clerk</strong><br />Terri Hollingsworth<br />Phone: (501) 555-0100</p>
      </div>
    `;
    const pulaski = parseArAacCountyHtml(pulaskiHtml, 'Pulaski County', {
      sourceUrl: 'https://www.arcounties.org/counties/pulaski/',
      readOn: '2026-12-27',
    });
    expect(pulaski?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Clerk', 'Terri Hollingsworth'],
      ['Circuit Clerk', 'Terri Hollingsworth'],
    ]);

    // Montgomery prints "County/ Circuit Clerk"
    const montgomeryHtml = `
      <div class="content-grid">
        <p><strong>County/ Circuit Clerk</strong><br />Regina Powell<br />Phone: (870) 555-0101</p>
      </div>
    `;
    const montgomery = parseArAacCountyHtml(montgomeryHtml, 'Montgomery County', {
      sourceUrl: 'https://www.arcounties.org/counties/montgomery/',
      readOn: '2026-12-27',
    });
    expect(montgomery?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Clerk', 'Regina Powell'],
      ['Circuit Clerk', 'Regina Powell'],
    ]);

    // Baxter lists separate paragraphs for County Clerk and County Circuit Clerk
    const baxterHtml = `
      <div class="content-grid">
        <p><strong>County Clerk</strong><br />Canda Reese<br />Phone: (870) 555-0102</p>
        <p><strong>County Circuit Clerk</strong><br />Canda Reese<br />Phone: (870) 555-0103</p>
      </div>
    `;
    const baxter = parseArAacCountyHtml(baxterHtml, 'Baxter County', {
      sourceUrl: 'https://www.arcounties.org/counties/baxter/',
      readOn: '2026-12-27',
    });
    expect(baxter?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Clerk', 'Canda Reese'],
      ['Circuit Clerk', 'Canda Reese'],
    ]);

    // Garland has separate County Clerk and Circuit Clerk — must NEVER leak Circuit Clerk
    const garlandHtml = `
      <div class="content-grid">
        <p><strong>County Clerk</strong><br />Sarah Smith<br />Phone: (501) 555-0104</p>
        <p><strong>County Circuit Clerk</strong><br />Kristie Womble-Hughes<br />Phone: (501) 555-0105</p>
      </div>
    `;
    const garland = parseArAacCountyHtml(garlandHtml, 'Garland County', {
      sourceUrl: 'https://www.arcounties.org/counties/garland/',
      readOn: '2026-12-27',
    });
    expect(garland?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Clerk', 'Sarah Smith'],
    ]);
  });

  it('guards the 5 counties splitting sheriff and tax collector on 2027-01-01 against seating the outgoing sheriff', () => {
    const preSplitHtml = `
      <div class="content-grid">
        <p><strong>County Sheriff</strong><br />James Singleton</p>
        <p><strong>County Collector</strong><br />James Singleton</p>
      </div>
    `;
    // Before 2027-01-01: Tax Collector is withheld
    const dec = parseArAacCountyHtml(preSplitHtml, 'Hempstead County', {
      sourceUrl: 'https://www.arcounties.org/counties/hempstead/',
      readOn: '2026-12-27',
    });
    expect(dec?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Sheriff', 'James Singleton'],
    ]);

    // On 2027-01-02 if page still shows the same person as Sheriff: still withheld
    const staleJan = parseArAacCountyHtml(preSplitHtml, 'Hempstead County', {
      sourceUrl: 'https://www.arcounties.org/counties/hempstead/',
      readOn: '2027-01-02',
    });
    expect(staleJan?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Sheriff', 'James Singleton'],
    ]);

    // On 2027-01-02 once AAC updates with the distinct newly elected Tax Collector: emitted
    const updatedHtml = `
      <div class="content-grid">
        <p><strong>County Sheriff</strong><br />James Singleton</p>
        <p><strong>County Collector</strong><br />Morgan Carter</p>
      </div>
    `;
    const freshJan = parseArAacCountyHtml(updatedHtml, 'Hempstead County', {
      sourceUrl: 'https://www.arcounties.org/counties/hempstead/',
      readOn: '2027-01-02',
    });
    expect(freshJan?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Sheriff', 'James Singleton'],
      ['Tax Collector', 'Morgan Carter'],
    ]);
  });
});
