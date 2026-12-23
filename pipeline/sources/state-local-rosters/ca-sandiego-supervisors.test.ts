import { describe, expect, it } from 'vitest';
import { CA_SANDIEGO_SUPERVISORS, parseSanDiegoSupervisors } from './ca-sandiego-supervisors.ts';

const SAMPLE_HTML = `<!doctype html>
<html><body>
  <div class="cosd-card__body"><h2><b>Alex Mercer</b></h2><p>District 1 / Chair Pro Tem</p></div>
  <div class="cosd-card__body"><h2><b>Jordan Vance</b></h2><p>District 2</p></div>
  <div class="cosd-card__body"><h2><b>Morgan Sterling-Hollis</b></h2><p>District 3 / Chair</p></div>
  <div class="cosd-card__body"><h2><b>Taylor Quinn Albright</b></h2><p>District 4 / Vice Chair</p></div>
  <div class="cosd-card__body"><h2><b>Vacant</b></h2><p>District 5</p></div>
</body></html>`;

describe('ca-sandiego-supervisors', () => {
  it('parses supervisor cards with leadership roles, skips vacancies, and drops zero contact rows', () => {
    const read = parseSanDiegoSupervisors(SAMPLE_HTML, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.directory).toBe(CA_SANDIEGO_SUPERVISORS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.unreadLines).toEqual(['District 5 | Vacant']);
    expect(read.rows.map((r) => [r.seat, r.holder?.full, r.role])).toEqual([
      ['District 1', 'Alex Mercer', 'Chair Pro Tem'],
      ['District 2', 'Jordan Vance', null],
      ['District 3', 'Morgan Sterling-Hollis', 'Chair'],
      ['District 4', 'Taylor Quinn Albright', 'Vice Chair'],
    ]);
  });

  it('rejects duplicate district cards', () => {
    const dup = `<html><body>
      <div class="cosd-card__body"><h2>Alex Mercer</h2><p>District 1</p></div>
      <div class="cosd-card__body"><h2>Jordan Vance</h2><p>District 1</p></div>
    </body></html>`;
    expect(parseSanDiegoSupervisors(dup, '2026-12-22').kind).toBe('format');
  });
});
