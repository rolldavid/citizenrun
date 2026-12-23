import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import { WI_APPEALS_JUDGES_URL, parseWiAppealsJudgesHtml } from './wi-appeals-judges.ts';

const SAMPLE_HTML = `<!doctype html><html><body>
<div class="content">
  <h2>Clerk of Court of Appeals</h2>
  <table><tr><td>EXAMPLE, JANE - Clerk</td><td>(555) 010-1000</td></tr></table>
  <h2>District I - Milwaukee County</h2>
  <table>
    <tr><td>EXAMPLE, HON. ALICE A. - Chief Judge</td><td>(555) 010-1001</td></tr>
    <tr><td>Helper, Staff S.</td><td>(555) 010-1002</td></tr>
    <tr><td>SAMPLE, HON. ROBERT B. - Presiding Judge</td><td>(555) 010-1003</td></tr>
  </table>
  <h2>District II - Waukesha</h2>
  <table>
    <tr><td>TESTER, HON. MARIA C.</td><td>(555) 010-1004</td></tr>
    <tr><td>Attorney, Staff - Staff Attorney</td><td>(555) 010-1005</td></tr>
  </table>
  <h2>District III - Wausau</h2>
  <table>
    <tr><td>RIVER, HON. THOMAS D.</td><td>(555) 010-1006</td></tr>
  </table>
  <h2>District IV - Madison</h2>
  <table>
    <tr><td>VALLEY, HON. JOANNE E. - Presiding Judge</td><td>(555) 010-1007</td></tr>
  </table>
  <h2>Staff Attorneys</h2>
  <table><tr><td>COUNSEL, HON. IGNORED F.</td><td>(555) 010-1008</td></tr></table>
</div>
</body></html>`;

describe('parseWiAppealsJudgesHtml', () => {
  it('extracts sitting Wisconsin Court of Appeals judges by district and drops staff and phones', () => {
    const parsed = parseWiAppealsJudgesHtml(SAMPLE_HTML, {
      sourceUrl: WI_APPEALS_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Judge of the Wisconsin Court of Appeals, District I', 'Alice A. Example', 'Chief Judge'],
      [
        'Judge of the Wisconsin Court of Appeals, District I',
        'Robert B. Sample',
        'Presiding Judge',
      ],
      ['Judge of the Wisconsin Court of Appeals, District II', 'Maria C. Tester', 'Judge'],
      ['Judge of the Wisconsin Court of Appeals, District III', 'Thomas D. River', 'Judge'],
      [
        'Judge of the Wisconsin Court of Appeals, District IV',
        'Joanne E. Valley',
        'Presiding Judge',
      ],
    ]);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.some((r) => rowCarriesContact(r))).toBe(false);
  });

  it('returns null when no judge rows are found', () => {
    expect(
      parseWiAppealsJudgesHtml('<html><body><div class="content"></div></body></html>', {
        sourceUrl: WI_APPEALS_JUDGES_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
  });
});
