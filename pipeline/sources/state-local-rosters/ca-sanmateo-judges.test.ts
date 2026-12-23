import { describe, expect, it } from 'vitest';
import {
  CA_SANMATEO_JUDGES,
  CA_SANMATEO_JUDGES_URL,
  parseCaSanMateoJudgesHtml,
} from './ca-sanmateo-judges.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <p><strong>Effective November 5, 2026</strong></p>
  <table><tbody>
    <tr>
      <td><strong>Alex Rivera</strong><br>400 County Center<br>(650) 555-0100<br><a href="mailto:dept1@example.gov">dept1@example.gov</a></td>
      <td>Dept. 1</td>
      <td>Traffic and Family Support Commissioner</td>
    </tr>
    <tr>
      <td><a href="/judge-chen"><strong>Morgan P. Chen</strong></a><br>1050 Mission Road</td>
      <td>Dept. 21</td>
      <td>Family Law Judge</td>
    </tr>
    <tr>
      <td><strong>Jordan Patel</strong><br>400 County Center</td>
      <td>Dept. 14</td>
      <td>Assistant Presiding Judge Supervising Judge of Commissioners and Judges Pro Tem</td>
    </tr>
  </tbody></table>
</body></html>
`;

describe('ca-sanmateo-judges', () => {
  it('parses sitting San Mateo judges, retains supervising judge of commissioners, and excludes commissioners', () => {
    const parsed = parseCaSanMateoJudgesHtml(SAMPLE_HTML, {
      sourceUrl: CA_SANMATEO_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(0);
    expect(parsed.rows[0]?.directory).toBe(CA_SANMATEO_JUDGES.key);
    expect(parsed.rows[0]?.asOf).toBe('2026-11-05');
    expect(parsed.rows[0]?.holder?.full).toBe('Jordan Patel');
    expect(parsed.rows[1]?.holder?.full).toBe('Morgan P. Chen');
    expect(parsed.rows[0]?.officeTitle).toBe('San Mateo County Superior Court Judge');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('returns null when table is absent or date is invalid', () => {
    expect(
      parseCaSanMateoJudgesHtml('<html></html>', {
        sourceUrl: CA_SANMATEO_JUDGES_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
    expect(
      parseCaSanMateoJudgesHtml(SAMPLE_HTML, {
        sourceUrl: CA_SANMATEO_JUDGES_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
  });
});
