import { describe, expect, it } from 'vitest';
import {
  CA_SANTACRUZ_JUDGES,
  CA_SANTACRUZ_JUDGES_URL,
  parseCaSantaCruzJudgesHtml,
} from './ca-santacruz-judges.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <h2>Santa Cruz</h2>
  <h3>Department 1</h3>
  <p>Hon. Alex M. Rivera<br>Misdemeanor and Behavioral Health Court</p>
  <h3>Department 2</h3>
  <p>Vacant – Visiting Judge<br>Misdemeanor</p>
  <h3>Department 3</h3>
  <p>Hon. Morgan Chen<br>Felonies</p>
  <h3>Department 4</h3>
  <p>Hon. Jordan Patel<br>Family Support Commissioner</p>
</body></html>
`;

describe('ca-santacruz-judges', () => {
  it('parses sitting Santa Cruz judges and excludes vacant seats and commissioners', () => {
    const parsed = parseCaSantaCruzJudgesHtml(SAMPLE_HTML, {
      sourceUrl: CA_SANTACRUZ_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(0);
    expect(parsed.rows[0]?.directory).toBe(CA_SANTACRUZ_JUDGES.key);
    expect(parsed.rows[0]?.officeTitle).toBe('Santa Cruz County Superior Court Judge');
    expect(parsed.rows[0]?.holder?.full).toBe('Alex M. Rivera');
    expect(parsed.rows[1]?.holder?.full).toBe('Morgan Chen');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('returns null when no department headings exist or date is invalid', () => {
    expect(
      parseCaSantaCruzJudgesHtml('<html></html>', {
        sourceUrl: CA_SANTACRUZ_JUDGES_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
    expect(
      parseCaSantaCruzJudgesHtml(SAMPLE_HTML, {
        sourceUrl: CA_SANTACRUZ_JUDGES_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
  });
});
