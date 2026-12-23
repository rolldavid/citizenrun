import { describe, expect, it } from 'vitest';
import { TX_DALLAS_COUNCIL, parseDallasCouncil } from './tx-dallas-council.ts';

const SAMPLE_HTML = `<!doctype html>
<html><body>
  <div>
    <h2>Alex L. Mercer</h2>
    <p>Alex L. Mercer is the Mayor of Dallas, Texas.</p>
  </div>
  <div class="member-card">
    <h3 class="member-name">Jordan Vance</h3>
    <p class="member-district">District 1</p>
  </div>
  <div class="member-card">
    <h3 class="member-name">Morgan Sterling</h3>
    <p class="member-district">District 4</p>
    <span class="member-badge">Deputy Mayor Pro Tem</span>
  </div>
  <div class="member-card">
    <h3 class="member-name">Taylor Hollis</h3>
    <p class="member-district">District 5</p>
    <span class="member-badge">Mayor Pro Tem</span>
  </div>
  <div class="member-card">
    <h3 class="member-name">Vacant</h3>
    <p class="member-district">District 6</p>
  </div>
</body></html>`;

describe('tx-dallas-council', () => {
  it('parses Mayor and District council cards with leadership roles and skips vacancies', () => {
    const read = parseDallasCouncil(SAMPLE_HTML, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.directory).toBe(TX_DALLAS_COUNCIL.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.unreadLines).toEqual(['District 6 | Vacant']);
    expect(read.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.role])).toEqual([
      ['City Council Member', 'District 1', 'Jordan Vance', null],
      ['City Council Member', 'District 4', 'Morgan Sterling', 'Deputy Mayor Pro Tem'],
      ['City Council Member', 'District 5', 'Taylor Hollis', 'Mayor Pro Tem'],
      ['Mayor', null, 'Alex L. Mercer', 'Mayor'],
    ]);
  });

  it('rejects duplicate districts and invalid dates', () => {
    const dup = `<html><body>
      <div class="member-card"><h3 class="member-name">Alex Mercer</h3><p class="member-district">District 1</p></div>
      <div class="member-card"><h3 class="member-name">Jordan Vance</h3><p class="member-district">District 1</p></div>
    </body></html>`;
    expect(parseDallasCouncil(dup, '2026-12-22').kind).toBe('format');
    expect(parseDallasCouncil(SAMPLE_HTML, 'invalid').kind).toBe('format');
  });
});
