import { describe, expect, it } from 'vitest';
import {
  WI_FOREST_SUPERVISORS_URL,
  parseWiForestSupervisorsHtml,
} from './wi-forest-supervisors.ts';

describe('Forest County WI Board of Supervisors reader', () => {
  it('reads card headlines and District N only, ignores wrong img alt/figcaption text, strips home addresses, and records vacant districts 14, 16, 18', () => {
    const html = `
      <main>
        <div class="supervisor-card">
          <figure>
            <img src="/photo1.jpg" alt="Wrong Altperson" title="Wrong Titleperson" />
            <figcaption>Wrong Captionperson</figcaption>
          </figure>
          <h3>Avery One - Chair</h3>
          <p>100 Pine St, Crandon, WI 54520</p>
          <p>715-555-0101</p>
          <p>District 1</p>
        </div>
        <div class="supervisor-card">
          <img src="/photo2.jpg" alt="Stale Former" />
          <h3>Jordan Two</h3>
          <p>N4200 Highway 8, Crandon, WI 54520</p>
          <p>District 2</p>
        </div>
        <div class="supervisor-card">
          <img src="/photo14.jpg" alt="Departed Fourteen" />
          <h3>Vacant</h3>
          <p>District 14</p>
        </div>
        <div class="supervisor-card">
          <h3>Vacant</h3>
          <p>District 16</p>
        </div>
        <div class="supervisor-card">
          <h3>Vacant</h3>
          <p>District 18</p>
        </div>
      </main>
    `;

    const parsed = parseWiForestSupervisorsHtml(html, {
      sourceUrl: WI_FOREST_SUPERVISORS_URL,
      readOn: '2026-12-29',
    });

    expect(parsed.rows.map((r) => [r.seat, r.role, r.holder?.full, r.termEnd])).toEqual([
      ['District 1', 'Chair', 'Avery One', '2028-04'],
      ['District 2', null, 'Jordan Two', '2028-04'],
    ]);
    expect(parsed.vacantDistricts).toEqual([14, 16, 18]);

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('Wrong Altperson');
    expect(serialized).not.toContain('Wrong Titleperson');
    expect(serialized).not.toContain('Wrong Captionperson');
    expect(serialized).not.toContain('Stale Former');
    expect(serialized).not.toContain('Departed Fourteen');
    expect(serialized).not.toContain('100 Pine St');
    expect(serialized).not.toContain('N4200 Highway 8');
    expect(serialized).not.toContain('555-0101');
  });

  it('also parses plain text table layout while ignoring image alt attributes', () => {
    const html = `
      <main>
        <table>
          <tr><th>District</th><th>Supervisor</th><th>Address</th></tr>
          <tr><td>District 3</td><td><img alt="Bad Alt" />Casey Three</td><td>200 Oak Rd, Argonne WI</td></tr>
          <tr><td>District 14</td><td>Vacant</td><td></td></tr>
        </table>
      </main>
    `;
    const parsed = parseWiForestSupervisorsHtml(html, {
      sourceUrl: WI_FOREST_SUPERVISORS_URL,
      readOn: '2026-12-29',
    });
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.seat).toBe('District 3');
    expect(parsed.rows[0]?.holder?.full).toBe('Casey Three');
    expect(parsed.vacantDistricts).toEqual([14]);
    expect(JSON.stringify(parsed.rows)).not.toContain('Bad Alt');
    expect(JSON.stringify(parsed.rows)).not.toContain('200 Oak Rd');
  });
});
