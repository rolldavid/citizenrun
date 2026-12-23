import { describe, expect, it } from 'vitest';
import { AZ_SCOTTSDALE_COUNCIL, parseScottsdaleCouncil } from './az-scottsdale-council.ts';

const SAMPLE_HTML = `<!doctype html>
<html><body>
  <a class="card" href="/council/mayor-alex-mercer">Mayor Alex Mercer Current term began: January 2025</a>
  <a class="card" href="/council/vice-mayor-jordan-vance">Vice Mayor Jordan Vance Current term began: January 2025</a>
  <a class="card" href="/council/councilwoman-morgan-sterling">Councilwoman Morgan Sterling Current term began: January 2023</a>
  <a class="card" href="/council/councilman-taylor-hollis">Councilman Taylor Hollis Current term began: January 2023</a>
  <a class="card" href="/council/city-charter">City Charter</a>
</body></html>`;

describe('az-scottsdale-council', () => {
  it('parses Mayor, Vice Mayor, and Councilmembers with termStart months and ignores non-member cards', () => {
    const read = parseScottsdaleCouncil(SAMPLE_HTML, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.directory).toBe(AZ_SCOTTSDALE_COUNCIL.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.unreadLines).toEqual([]);
    expect(
      read.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.role, r.termStart]),
    ).toEqual([
      ['Councilmember', 'At-Large', 'Jordan Vance', 'Vice Mayor', '2025-01'],
      ['Councilmember', 'At-Large', 'Morgan Sterling', null, '2023-01'],
      ['Councilmember', 'At-Large', 'Taylor Hollis', null, '2023-01'],
      ['Mayor', null, 'Alex Mercer', 'Mayor', '2025-01'],
    ]);
  });

  it('rejects duplicate mayors', () => {
    const dup = `<html><body>
      <a class="card" href="/council/mayor-one">Mayor Alex Mercer Current term began: January 2025</a>
      <a class="card" href="/council/mayor-two">Mayor Jordan Vance Current term began: January 2025</a>
    </body></html>`;
    expect(parseScottsdaleCouncil(dup, '2026-12-22').kind).toBe('format');
  });
});
