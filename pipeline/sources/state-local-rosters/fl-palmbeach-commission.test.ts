import { describe, expect, it } from 'vitest';
import { FL_PALMBEACH_COMMISSION, parsePalmBeachCommission } from './fl-palmbeach-commission.ts';

const SAMPLE_HTML = `<!doctype html>
<html><body>
  <h4><a href="/d4">District 4</a><br>Alex Mercer<br>Mayor<br>Reelected 11/2026<br>Term ends 11/2030</h4>
  <h4><a href="/d3">District 3</a><br>Jordan G. Vance<br>Vice Mayor<br>Elected 11/2024<br>Term ends 11/2028</h4>
  <h4><a href="/d1">District 1</a><br>Morgan Sterling Jr.<br>Elected 11/2024<br>Term ends 11/2028</h4>
  <h4><a href="/d2">District 2</a><br>Vacant<br>Term ends 11/2030</h4>
</body></html>`;

describe('fl-palmbeach-commission', () => {
  it('parses commissioner headings with roles and termEnd months, and skips vacancies', () => {
    const read = parsePalmBeachCommission(SAMPLE_HTML, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.directory).toBe(FL_PALMBEACH_COMMISSION.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.unreadLines).toEqual(['District 2 | Vacant']);
    expect(read.rows.map((r) => [r.seat, r.holder?.full, r.role, r.termEnd])).toEqual([
      ['District 1', 'Morgan Sterling Jr.', null, '2028-11'],
      ['District 3', 'Jordan G. Vance', 'Vice Mayor', '2028-11'],
      ['District 4', 'Alex Mercer', 'Mayor', '2030-11'],
    ]);
  });

  it('rejects duplicate district blocks', () => {
    const dup = `<html><body>
      <h4>District 1<br>Alex Mercer<br>Term ends 11/2028</h4>
      <h4>District 1<br>Jordan Vance<br>Term ends 11/2028</h4>
    </body></html>`;
    expect(parsePalmBeachCommission(dup, '2026-12-22').kind).toBe('format');
  });
});
