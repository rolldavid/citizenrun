import { describe, expect, it } from 'vitest';
import {
  SC_SCATT_AUDITORS_URL,
  SC_SCATT_TREASURERS_URL,
  parseScScattPageHtml,
  scScattOfficerTitle,
} from './sc-scatt-officers.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_HTML = `<table><tbody>
  <tr>
    <td><img src="photo.jpg" /><b><span>Abbeville County</span></b><br /><b><span>Jordan Vance</span></b><br /><a href="mailto:jvance@example.gov">jvance@example.gov</a></td>
  </tr>
  <tr>
    <td><b><span>McCormick County</span></b><br /><b><span>Morgan Hale, CPA</span></b><br />mhale@example.gov</td>
  </tr>
  <tr>
    <td><b><span>Richland County</span></b><br /><b><span>Interim Office</span></b></td>
  </tr>
</tbody></table>`;

describe('sc-scatt-officers', () => {
  it('parses SC Auditors and Treasurers with zero contact PII', () => {
    const auditors = parseScScattPageHtml(SAMPLE_HTML, 'Auditor', {
      sourceUrl: SC_SCATT_AUDITORS_URL,
      readOn: '2026-12-23',
    });
    expect(auditors).not.toBeNull();
    if (auditors === null) return;
    expect(auditors.rows).toHaveLength(2);
    expect(auditors.unread).toHaveLength(1);
    expect(auditors.rows[0]?.unit.name).toBe('Abbeville County');
    expect(auditors.rows[0]?.holder?.full).toBe('Jordan Vance');
    expect(auditors.rows[1]?.unit.name).toBe('McCormick County');
    expect(auditors.rows[1]?.holder?.full).toBe('Morgan Hale');

    const treasurers = parseScScattPageHtml(SAMPLE_HTML, 'Treasurer', {
      sourceUrl: SC_SCATT_TREASURERS_URL,
      readOn: '2026-12-23',
    });
    expect(treasurers).not.toBeNull();
    if (treasurers === null) return;
    expect(treasurers.rows[0]?.officeTitle).toBe('Treasurer');

    const cleaned = cleanRows([...auditors.rows, ...treasurers.rows]);
    expect(cleaned.droppedContact).toBe(0);
    for (const row of cleaned.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }

    expect(scScattOfficerTitle('Abbeville County', 'Auditor')).toBe('Abbeville County Auditor');
    expect(scScattOfficerTitle('Abbeville County', 'Treasurer')).toBe('Abbeville County Treasurer');
    expect(scScattOfficerTitle('Abbeville County', 'Sheriff')).toBeNull();
  });
});
