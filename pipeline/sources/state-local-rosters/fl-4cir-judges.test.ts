import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import { FL_4CIR_JUDGES_URL, parseFl4CirJudgesHtml } from './fl-4cir-judges.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<h2>Duval County</h2>
<h3>Circuit Court</h3>
<table>
  <thead><tr><th>Division</th><th>Judge</th><th>Phone</th></tr></thead>
  <tbody>
    <tr><td>CJ</td><td>ALICE A. EXAMPLE</td><td>555-0100</td></tr>
    <tr><td>CV-A</td><td>ROBERT B. SAMPLE</td><td>555-0101</td></tr>
  </tbody>
</table>
<h3>County Court</h3>
<table>
  <thead><tr><th>Division</th><th>Judge</th><th>Phone</th></tr></thead>
  <tbody>
    <tr><td>CC-A</td><td>MARIA C. TESTER</td><td>555-0102</td></tr>
  </tbody>
</table>
<h2>Clay County</h2>
<h3>County Court</h3>
<table>
  <thead><tr><th>Division</th><th>Judge</th><th>Phone</th></tr></thead>
  <tbody>
    <tr><td>CC-1</td><td>THOMAS D. RIVER</td><td>555-0103</td></tr>
  </tbody>
</table>
</body></html>`;

describe('parseFl4CirJudgesHtml', () => {
  it('extracts Circuit and County Court judges across Duval and Clay counties without phone PII', () => {
    const parsed = parseFl4CirJudgesHtml(SAMPLE_HTML, {
      sourceUrl: FL_4CIR_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [r.officeTitle, r.unit.kind, r.unit.name, r.holder?.full, r.role]),
    ).toEqual([
      ['Circuit Judge, Judicial Circuit 4', null, 'Florida', 'Alice A. Example', 'Chief Judge'],
      ['Circuit Judge, Judicial Circuit 4', null, 'Florida', 'Robert B. Sample', 'Circuit Judge'],
      [
        'County Court Judge, Clay County',
        'county',
        'Clay County',
        'Thomas D. River',
        'County Court Judge',
      ],
      [
        'County Court Judge, Duval County',
        null,
        'Florida',
        'Maria C. Tester',
        'County Court Judge',
      ],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
