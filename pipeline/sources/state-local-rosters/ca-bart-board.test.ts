import { describe, expect, it } from 'vitest';
import { CA_BART_BOARD, CA_BART_BOARD_URL, parseCaBartBoardHtml } from './ca-bart-board.ts';
import { cleanRows } from './types.ts';

const SAMPLE_HTML = `
<html><body>
  <div class="bod-item">
    <div class="field field--field-district">District #1</div>
    <div class="field field--field-job-title"><h3><a href="/d1">Alex Rivera</a>, Director</h3></div>
  </div>
  <div class="bod-item">
    <div class="field field--field-district">District #2</div>
    <div class="field field--field-job-title"><h3><a href="/d2">Morgan Chen</a>, President</h3></div>
  </div>
  <div class="bod-item">
    <div class="field field--field-district">District #3</div>
    <div class="field field--field-job-title"><h3>Vacant, Director</h3></div>
  </div>
</body></html>
`;

describe('ca-bart-board', () => {
  it('parses sitting BART district directors and skips vacant seats', () => {
    const parsed = parseCaBartBoardHtml(SAMPLE_HTML, {
      sourceUrl: CA_BART_BOARD_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows[0]?.directory).toBe(CA_BART_BOARD.key);
    expect(parsed.rows[0]?.unit.name).toBe('San Francisco Bay Area Rapid Transit District');
    expect(parsed.rows[0]?.seat).toBe('District 1');
    expect(parsed.rows[0]?.role).toBeNull();
    expect(parsed.rows[1]?.seat).toBe('District 2');
    expect(parsed.rows[1]?.role).toBe('President');

    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);
  });

  it('rejects duplicate districts and invalid dates', () => {
    expect(
      parseCaBartBoardHtml(SAMPLE_HTML, {
        sourceUrl: CA_BART_BOARD_URL,
        readOn: 'bad',
      }),
    ).toBeNull();
    const dup = `
      <div><div class="field--field-district">District #1</div><div class="field--field-job-title"><h3><a>Alex Rivera</a>, Director</h3></div></div>
      <div><div class="field--field-district">District #1</div><div class="field--field-job-title"><h3><a>Morgan Chen</a>, Director</h3></div></div>
    `;
    expect(
      parseCaBartBoardHtml(dup, {
        sourceUrl: CA_BART_BOARD_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
  });
});
