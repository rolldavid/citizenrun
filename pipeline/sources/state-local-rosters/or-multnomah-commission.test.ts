import { describe, expect, it } from 'vitest';
import { OR_MULTNOMAH_COMMISSION, parseMultnomahCommission } from './or-multnomah-commission.ts';

const SAMPLE_HTML = `<!doctype html>
<html><body>
  <div class="profile__card">
    <p class="card__heading"><a href="/chair">Chair Alex Vega-Mercer</a></p>
    <p class="card__subheading">Multnomah County Chair</p>
  </div>
  <div class="profile__card">
    <p class="card__heading"><a href="/d1">Jordan Vance</a></p>
    <p class="card__subheading">District 1 Commissioner</p>
  </div>
  <div class="profile__card">
    <p class="card__heading"><a href="/d2">Morgan Sterling-Hollis</a></p>
    <p class="card__subheading">District 2 Commissioner</p>
  </div>
  <div class="profile__card">
    <p class="card__heading"><a href="/d3">Vacant</a></p>
    <p class="card__subheading">District 3 Commissioner</p>
  </div>
</body></html>`;

describe('or-multnomah-commission', () => {
  it('parses County Chair and District Commissioners, strips leading Chair prefix, and skips vacancies', () => {
    const read = parseMultnomahCommission(SAMPLE_HTML, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.directory).toBe(OR_MULTNOMAH_COMMISSION.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.unreadLines).toEqual(['District 3 | Vacant']);
    expect(read.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.role])).toEqual([
      ['County Chair', null, 'Alex Vega-Mercer', 'Chair'],
      ['County Commissioner', 'District 1', 'Jordan Vance', null],
      ['County Commissioner', 'District 2', 'Morgan Sterling-Hollis', null],
    ]);
  });

  it('rejects duplicate district cards', () => {
    const dup = `<html><body>
      <div class="profile__card"><p class="card__heading">Alex Mercer</p><p class="card__subheading">District 1 Commissioner</p></div>
      <div class="profile__card"><p class="card__heading">Jordan Vance</p><p class="card__subheading">District 1 Commissioner</p></div>
    </body></html>`;
    expect(parseMultnomahCommission(dup, '2026-12-22').kind).toBe('format');
  });
});
