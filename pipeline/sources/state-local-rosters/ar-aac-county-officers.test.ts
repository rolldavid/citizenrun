import { describe, expect, it } from 'vitest';
import {
  AR_AAC_COUNTY_OFFICERS,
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
    expect(cleaned.rows[0]?.directory).toBe(AR_AAC_COUNTY_OFFICERS.key);
  });
});
