import { describe, expect, it } from 'vitest';
import {
  CA_SONOMA_JUDGES,
  CA_SONOMA_JUDGES_URL,
  parseCaSonomaJudgesHtml,
} from './ca-sonoma-judges.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <div class="usa-card">
    <h3 class="usa-card__heading">Hon. Alex M. Rivera</h3>
    <div class="usa-card__body"><p>Superior Court Judge<br>Master Calendar<br>(707) 555-0100<br>Hall of Justice</p></div>
  </div>
  <div class="usa-card">
    <h3 class="usa-card__heading">Hon. Morgan Chen – Criminal</h3>
    <div class="usa-card__body"><p>Supervising Criminal Judge<br>(707) 555-0102</p></div>
  </div>
  <div class="usa-card">
    <h3 class="usa-card__heading">Hon. Jordan Patel</h3>
    <div class="usa-card__body"><p>Superior Court Commissioner<br>(707) 555-0103</p></div>
  </div>
</body></html>
`;

describe('ca-sonoma-judges', () => {
  it('parses sitting Sonoma judges and excludes commissioners and phone numbers', () => {
    const parsed = parseCaSonomaJudgesHtml(SAMPLE_HTML, {
      sourceUrl: CA_SONOMA_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(0);
    expect(parsed.rows[0]?.directory).toBe(CA_SONOMA_JUDGES.key);
    expect(parsed.rows[0]?.officeTitle).toBe('Sonoma County Superior Court Judge');
    expect(parsed.rows[0]?.holder?.full).toBe('Alex M. Rivera');
    expect(parsed.rows[1]?.holder?.full).toBe('Morgan Chen');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('returns null when no cards exist or date is invalid', () => {
    expect(
      parseCaSonomaJudgesHtml('<html></html>', {
        sourceUrl: CA_SONOMA_JUDGES_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
    expect(
      parseCaSonomaJudgesHtml(SAMPLE_HTML, {
        sourceUrl: CA_SONOMA_JUDGES_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
  });
});
