import { describe, expect, it } from 'vitest';
import { CA_SDUSD_BOARD, CA_SDUSD_BOARD_URL, parseCaSdusdBoardHtml } from './ca-sdusd-board.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <ul>
    <li><a href="/a">District A -Alex Rivera</a>&nbsp;- Board Vice President</li>
    <li><p><a href="/b">District B - Morgan Chen</a></p></li>
    <li><p><a href="/d">District D - Jordan Patel</a>&nbsp;- Board President</p></li>
    <li><p>Student Board Member - Casey Brooks</p></li>
  </ul>
</body></html>
`;

describe('ca-sdusd-board', () => {
  it('parses sitting SDUSD board members by sub-district and excludes student board members', () => {
    const parsed = parseCaSdusdBoardHtml(SAMPLE_HTML, {
      sourceUrl: CA_SDUSD_BOARD_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.unread).toHaveLength(0);
    expect(parsed.rows[0]?.directory).toBe(CA_SDUSD_BOARD.key);
    expect(parsed.rows[0]?.seat).toBe('District A');
    expect(parsed.rows[0]?.holder?.full).toBe('Alex Rivera');
    expect(parsed.rows[0]?.role).toBe('Board Vice President');
    expect(parsed.rows[1]?.seat).toBe('District B');
    expect(parsed.rows[1]?.role).toBeNull();
    expect(parsed.rows[2]?.seat).toBe('District D');
    expect(parsed.rows[2]?.role).toBe('Board President');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(3);
  });

  it('returns null when empty or date is invalid', () => {
    expect(
      parseCaSdusdBoardHtml('<html></html>', {
        sourceUrl: CA_SDUSD_BOARD_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
    expect(
      parseCaSdusdBoardHtml(SAMPLE_HTML, {
        sourceUrl: CA_SDUSD_BOARD_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
  });
});
