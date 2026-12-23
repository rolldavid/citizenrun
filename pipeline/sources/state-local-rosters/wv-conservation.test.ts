import { describe, expect, it } from 'vitest';
import { WV_CONSERVATION_BASE_URL, parseWvDistrictHtml } from './wv-conservation.ts';

describe('West Virginia Conservation Agency supervisors adapter', () => {
  it('parses the standard hyphen supervisor layout and excludes administrative staff and contact lines', () => {
    const html = `
      <html><body>
        <h5>Administrative Specialist</h5>
        Jamie Staff<br>
        100 Main Street<br>
        Phone: (304) 555-0100<br>
        Email: <a href="mailto:office@example.gov">office@example.gov</a><br>
        <h5>District Supervisors</h5>
        <b>Chairperson</b><br>
        - Alex Mercer<hr>
        <b>Vice-Chair</b><br>
        - Jordan Vance<hr>
        <b>Supervisor</b><br>
        - Morgan Hayes<hr>
        <h6>Supervisor Handbook</h6>
      </body></html>
    `;
    const parsed = parseWvDistrictHtml(html, 'Capitol Conservation District', {
      sourceUrl: `${WV_CONSERVATION_BASE_URL}ccd.cfm`,
      readOn: '2026-12-22',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.unit.name, r.holder?.full, r.role, r.selection])).toEqual([
      ['Capitol Conservation District', 'Alex Mercer', 'Chairperson', 'elected'],
      ['Capitol Conservation District', 'Jordan Vance', 'Vice-Chair', 'elected'],
      ['Capitol Conservation District', 'Morgan Hayes', null, 'elected'],
    ]);
  });

  it('parses the underlined strong supervisor layout while dropping inline phone and email lines', () => {
    const html = `
      <html><body>
        <h5>District Supervisors</h5>
        <b><u>Chairperson</u></b><br>
        &bull; <strong>Casey Brooks</strong><br>
        Phone: 304-555-0199<br>
        Email: <a href="mailto:chair@example.org">chair@example.org</a>
        <hr>
        <b><u>Supervisor</u></b><br>
        &bull; <strong>Taylor Parker</strong><br>
        Phone: 304-555-0188<br>
        <hr>
      </body></html>
    `;
    const parsed = parseWvDistrictHtml(html, 'Guyan Conservation District', {
      sourceUrl: `${WV_CONSERVATION_BASE_URL}gcd.cfm`,
      readOn: '2026-12-22',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Casey Brooks', 'Chairperson'],
      ['Taylor Parker', null],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555');
      expect(row.quote).not.toContain('@');
    }
  });
});
