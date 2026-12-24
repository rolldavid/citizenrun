import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import { CA_VENTURA_JUDGES_URL, parseCaVenturaJudgesHtml } from './ca-ventura-judges.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<table class="tablesorter">
  <thead><tr><th>Courtroom</th><th>Judicial Officer</th><th>Title</th><th>Calendar</th></tr></thead>
  <tbody>
    <tr><td>22</td><td>Hon. Alice A. Example</td><td>Presiding Judge</td><td>Civil</td></tr>
    <tr><td>12</td><td>Hon. Robert B. Sample</td><td>Judge</td><td>Criminal</td></tr>
    <tr><td>11</td><td>Pat Appointed</td><td>Commissioner</td><td>Misdemeanor</td></tr>
  </tbody>
</table>
</body></html>`;

describe('parseCaVenturaJudgesHtml', () => {
  it('extracts sitting Ventura County Superior Court judges and excludes commissioners', () => {
    const parsed = parseCaVenturaJudgesHtml(SAMPLE_HTML, {
      sourceUrl: CA_VENTURA_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.unit.name, r.holder?.full, r.role])).toEqual([
      [
        'Ventura County Superior Court Judge',
        'Ventura County',
        'Alice A. Example',
        'Presiding Judge',
      ],
      ['Ventura County Superior Court Judge', 'Ventura County', 'Robert B. Sample', 'Judge'],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
