import { describe, expect, it } from 'vitest';
import {
  TN_CTAS_COUNTY_CLERKS_URL,
  TN_CTAS_REGISTERS_URL,
  parseTnCtasOfficerTable,
  tnCtasCountyOfficerTitle,
} from './tn-ctas-county-officers.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_CLERKS_HTML = `<table><tbody>
  <tr>
    <td class="views-field views-field-field-county">DeKalb</td>
    <td class="views-field views-field-title"><a href="/official/taylor-reed">Taylor Reed</a></td>
    <td class="views-field views-field-field-zip-preferred">100 Court Sq<br>Smithville, TN 37166</td>
    <td class="views-field views-field-nothing">(615) 555-0100<br>treed@example.gov</td>
  </tr>
  <tr>
    <td class="views-field views-field-field-county">McMinn</td>
    <td class="views-field views-field-title"><a href="/official/casey-quinn">Casey Quinn Jr</a></td>
    <td class="views-field views-field-field-zip-preferred">6 E Madison Ave</td>
    <td class="views-field views-field-nothing">(423) 555-0199</td>
  </tr>
  <tr>
    <td class="views-field views-field-field-county">Shelby</td>
    <td class="views-field views-field-title">Vacant Office</td>
    <td class="views-field views-field-field-zip-preferred">150 Washington Ave</td>
    <td class="views-field views-field-nothing"></td>
  </tr>
</tbody></table>`;

describe('tn-ctas-county-officers', () => {
  it('parses County Clerks and Registers of Deeds with zero contact PII', () => {
    const clerks = parseTnCtasOfficerTable(SAMPLE_CLERKS_HTML, 'County Clerk', {
      sourceUrl: TN_CTAS_COUNTY_CLERKS_URL,
      readOn: '2026-12-23',
    });
    expect(clerks).not.toBeNull();
    if (clerks === null) return;
    expect(clerks.rows).toHaveLength(2);
    expect(clerks.unread).toHaveLength(1);
    expect(clerks.rows[0]?.unit.name).toBe('DeKalb County');
    expect(clerks.rows[0]?.officeTitle).toBe('County Clerk');
    expect(clerks.rows[0]?.holder?.full).toBe('Taylor Reed');
    expect(clerks.rows[1]?.unit.name).toBe('McMinn County');
    expect(clerks.rows[1]?.holder?.full).toBe('Casey Quinn, Jr.');

    const regs = parseTnCtasOfficerTable(SAMPLE_CLERKS_HTML, 'Register of Deeds', {
      sourceUrl: TN_CTAS_REGISTERS_URL,
      readOn: '2026-12-23',
    });
    expect(regs).not.toBeNull();
    if (regs === null) return;
    expect(regs.rows[0]?.officeTitle).toBe('Register of Deeds');

    const cleaned = cleanRows([...clerks.rows, ...regs.rows]);
    expect(cleaned.droppedContact).toBe(0);
    for (const row of cleaned.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('maps exact canonical TN county officer titles', () => {
    expect(tnCtasCountyOfficerTitle('DeKalb County', 'County Clerk')).toBe('DeKalb County Clerk');
    expect(tnCtasCountyOfficerTitle('DeKalb County', 'Register of Deeds')).toBe(
      'DeKalb County Register of Deeds',
    );
    expect(tnCtasCountyOfficerTitle('DeKalb County', 'County Mayor')).toBeNull();
  });
});
