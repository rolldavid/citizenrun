import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import { CA_KERN_JUDGES_URL, parseCaKernJudgesHtml } from './ca-kern-judges.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<table>
  <thead><tr><th>Courtroom</th><th>Judge/Commissioner</th><th>Assignment</th></tr></thead>
  <tbody>
    <tr><th>Presiding Department</th><td>Alice A. Example</td><td>Presiding Judge</td></tr>
    <tr><th>Dept. 1</th><td>Robert B. Sample</td><td>Felony Calendar</td></tr>
    <tr><th>Dept. C</th><td>Commissioner Pat Appointed</td><td>Family Law</td></tr>
    <tr><th>Dept. 9</th><td>Vacant</td><td>Civil</td></tr>
  </tbody>
</table>
</body></html>`;

describe('parseCaKernJudgesHtml', () => {
  it('extracts sitting Kern County Superior Court judges and excludes commissioners and vacancies', () => {
    const parsed = parseCaKernJudgesHtml(SAMPLE_HTML, {
      sourceUrl: CA_KERN_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.unit.name, r.holder?.full, r.role])).toEqual([
      ['Kern County Superior Court Judge', 'Kern County', 'Alice A. Example', 'Presiding Judge'],
      [
        'Kern County Superior Court Judge',
        'Kern County',
        'Robert B. Sample',
        'Superior Court Judge',
      ],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
