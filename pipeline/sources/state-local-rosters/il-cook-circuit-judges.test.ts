import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import { IL_COOK_JUDGES_URL, parseIlCookJudgesPage } from './il-cook-circuit-judges.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<table><tbody>
  <tr>
    <td class="views-field-title"><a href="/judge/example-alice">Example, Alice A.</a><br/>Circuit Judge<br/><strong></strong></td>
    <td class="views-field-nothing-1">First Municipal District</td>
    <td class="views-field-phone">(555) 010-2000</td>
  </tr>
  <tr>
    <td class="views-field-title"><a href="/judge/sample-robert">Sample, Robert B.</a><br/>Circuit Judge<br/><strong>Presiding Judge</strong></td>
    <td class="views-field-nothing-1">Chancery Division</td>
    <td class="views-field-phone">(555) 010-2001</td>
  </tr>
  <tr>
    <td class="views-field-title"><a href="/judge/appointed-pat">Appointed, Pat C.</a><br/>Associate Judge<br/><strong></strong></td>
    <td class="views-field-nothing-1">Domestic Relations</td>
    <td class="views-field-phone">(555) 010-2002</td>
  </tr>
</tbody></table>
<nav><li class="pager__item--next"><a href="?page=1" rel="next">Next</a></li></nav>
</body></html>`;

describe('parseIlCookJudgesPage', () => {
  it('retains only elected Circuit Judges, excludes Associate Judges, and finds next page', () => {
    const parsed = parseIlCookJudgesPage(SAMPLE_HTML, {
      sourceUrl: IL_COOK_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.nextUrl).toBe('https://www.cookcountycourtil.gov/judges?page=1');
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Judge of the Circuit Court of Cook County', 'Alice A. Example', 'Circuit Judge'],
      ['Judge of the Circuit Court of Cook County', 'Robert B. Sample', 'Presiding Judge'],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });
});
