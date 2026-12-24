import { describe, expect, it } from 'vitest';
import { CA_SFUSD_BOARD, CA_SFUSD_BOARD_URL, parseCaSfusdBoardHtml } from './ca-sfusd-board.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <div class="card"><h3 class="card__title">Board President Alex Rivera</h3></div>
  <div class="card"><h3 class="card__title">Board Vice President Morgan Chen</h3></div>
  <div class="card"><h3 class="card__title">Commissioner Jordan Patel-Brooks</h3></div>
  <div class="card"><h3 class="card__title">Ms. Casey Student</h3></div>
  <div class="card"><h3 class="card__title">Meeting Document Archives</h3></div>
</body></html>
`;

describe('ca-sfusd-board', () => {
  it('parses sitting SFUSD commissioners while excluding student delegates and resource cards', () => {
    const parsed = parseCaSfusdBoardHtml(SAMPLE_HTML, {
      sourceUrl: CA_SFUSD_BOARD_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.unread).toHaveLength(0);
    expect(parsed.rows[0]?.directory).toBe(CA_SFUSD_BOARD.key);
    expect(parsed.rows[0]?.holder?.full).toBe('Alex Rivera');
    expect(parsed.rows[0]?.role).toBe('Board President');
    expect(parsed.rows[1]?.holder?.full).toBe('Jordan Patel-Brooks');
    expect(parsed.rows[1]?.role).toBeNull();
    expect(parsed.rows[2]?.holder?.full).toBe('Morgan Chen');
    expect(parsed.rows[2]?.role).toBe('Board Vice President');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(3);
  });

  it('returns null when empty or date is invalid', () => {
    expect(
      parseCaSfusdBoardHtml('<html></html>', {
        sourceUrl: CA_SFUSD_BOARD_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
    expect(
      parseCaSfusdBoardHtml(SAMPLE_HTML, {
        sourceUrl: CA_SFUSD_BOARD_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
  });
});
