import { describe, expect, it } from 'vitest';
import {
  FL_FPDA_URL,
  flFpdaPublicDefenderTitle,
  parseFlFpdaHtml,
} from './fl-fpda-public-defenders.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_HTML = `<table><tbody>
  <tr>
    <td><p><strong>Hon. Jordan Vance</strong><br /><a href="http://pdo1.example.gov/">Public Defender,1<sup>st</sup> Circuit</a></p></td>
    <td><p><strong>Hon. Morgan Hale</strong><br /><a href="https://flpd20.example.gov/">Public Defender, 20<sup>th</sup> Judicial Circuit</a></p></td>
  </tr>
</tbody></table>`;

describe('fl-fpda-public-defenders', () => {
  it('parses FL Judicial Circuit Public Defenders and maps exact template titles', () => {
    const parsed = parseFlFpdaHtml(SAMPLE_HTML, {
      sourceUrl: FL_FPDA_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.rows).toHaveLength(2);

    expect(parsed.rows[0]?.officeTitle).toBe('Public Defender, Judicial Circuit 1');
    expect(parsed.rows[0]?.holder?.full).toBe('Jordan Vance');
    expect(parsed.rows[0]?.officePage).toBe('https://pdo1.example.gov/');

    expect(parsed.rows[1]?.officeTitle).toBe('Public Defender, Judicial Circuit 20');
    expect(parsed.rows[1]?.holder?.full).toBe('Morgan Hale');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    for (const row of cleaned.rows) {
      expect(rowCarriesContact(row)).toBe(false);
    }

    expect(flFpdaPublicDefenderTitle('Florida', 'Public Defender, Judicial Circuit 1')).toBe(
      'Public Defender, Judicial Circuit 1',
    );
    expect(flFpdaPublicDefenderTitle('Florida', 'Public Defender, Judicial Circuit 21')).toBeNull();
  });
});
