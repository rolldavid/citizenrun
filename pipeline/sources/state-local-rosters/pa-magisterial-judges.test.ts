import { describe, expect, it } from 'vitest';
import { PA_MDJ_URL, parsePaMdjHtml } from './pa-magisterial-judges.ts';

describe('pa-magisterial-judges', () => {
  it('maps single-county magisterial districts and skips vacant entries and two-county districts', () => {
    const html = `
      <table><tbody>
        <tr>
          <td headers="first_column">51-3-04</td>
          <td headers="address_column"><strong>Honorable Avery D. Bennett</strong><br>100 Main St<br>Gettysburg, PA 17325</td>
          <td headers="contact_column">phone: 717-555-0100</td>
        </tr>
        <tr>
          <td headers="first_column">05-2-16</td>
          <td headers="address_column"><strong>(Vacant) Mercer</strong><br>200 Oak Ave</td>
          <td headers="contact_column">phone:</td>
        </tr>
        <tr>
          <td headers="first_column">17-3-01</td>
          <td headers="address_column"><strong>Honorable Jordan Hale</strong><br>300 Elm St</td>
          <td headers="contact_column">phone: 570-555-0100</td>
        </tr>
      </tbody></table>
    `;
    const result = parsePaMdjHtml(html, { sourceUrl: PA_MDJ_URL, readOn: '2026-12-22' });
    expect(result?.rows).toHaveLength(1);
    expect(result?.rows[0]?.unit.name).toBe('Adams County');
    expect(result?.rows[0]?.officeTitle).toBe('Adams County Magisterial District Judge');
    expect(result?.rows[0]?.seat).toBe('District 51-3-04');
    expect(result?.rows[0]?.holder?.full).toBe('Avery D. Bennett');
  });
});
