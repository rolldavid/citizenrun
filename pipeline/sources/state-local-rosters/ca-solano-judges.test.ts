import { describe, expect, it } from 'vitest';
import {
  CA_SOLANO_JUDGES,
  CA_SOLANO_JUDGES_URL,
  parseCaSolanoJudgesHtml,
} from './ca-solano-judges.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <blockquote>
    <p><strong>Honorable Alex C. Rivera</strong></p>
    <p>Department 1 Judge</p>
    <p>600 Union Ave, Fairfield, CA 94533</p>
    <p>Judicial Assistant: (707) 555-0101</p>
  </blockquote>
  <blockquote>
    <p><strong>Honorable Morgan J. Chen</strong></p>
    <p>Department 2 Judge</p>
  </blockquote>
  <blockquote>
    <p><strong>Honorable Jordan L. Patel</strong></p>
    <p>Department 20 Commissioner</p>
  </blockquote>
</body></html>
`;

describe('ca-solano-judges', () => {
  it('parses sitting Solano judges and excludes commissioners and contact lines', () => {
    const parsed = parseCaSolanoJudgesHtml(SAMPLE_HTML, {
      sourceUrl: CA_SOLANO_JUDGES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(0);
    expect(parsed.rows[0]?.directory).toBe(CA_SOLANO_JUDGES.key);
    expect(parsed.rows[0]?.officeTitle).toBe('Solano County Superior Court Judge');
    expect(parsed.rows[0]?.holder?.full).toBe('Alex C. Rivera');
    expect(parsed.rows[1]?.holder?.full).toBe('Morgan J. Chen');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('returns null when no entries exist or date is invalid', () => {
    expect(
      parseCaSolanoJudgesHtml('<html></html>', {
        sourceUrl: CA_SOLANO_JUDGES_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
    expect(
      parseCaSolanoJudgesHtml(SAMPLE_HTML, {
        sourceUrl: CA_SOLANO_JUDGES_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
  });
});
