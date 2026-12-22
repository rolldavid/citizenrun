import { describe, expect, it } from 'vitest';
import {
  FL_HILLSBOROUGH_COMMISSION,
  parseHillsboroughCommission,
} from './fl-hillsborough-commission.ts';

const SAMPLE_HTML = `<!doctype html>
<html><body>
  <div class="v-list-item__content"><div class="text-body-2 font-weight-bold">Alex Mercer</div><small>District 1, Vice Chair</small></div>
  <div class="v-list-item__content"><div class="text-body-2 font-weight-bold">Jordan Vance</div><small>District 3, Chair</small></div>
  <div class="v-list-item__content"><div class="text-body-2 font-weight-bold">Morgan Sterling</div><small>District 4</small></div>
  <div class="v-list-item__content"><div class="text-body-2 font-weight-bold">Taylor Hollis</div><small>District 5, Countywide</small></div>
  <div class="v-list-item__content"><div class="text-body-2 font-weight-bold">Vacant</div><small>District 6, Countywide</small></div>
</body></html>`;

describe('fl-hillsborough-commission', () => {
  it('parses district and countywide commissioners with leadership roles and skips vacancies', () => {
    const read = parseHillsboroughCommission(SAMPLE_HTML, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.directory).toBe(FL_HILLSBOROUGH_COMMISSION.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.unreadLines).toEqual(['District 6 | Vacant']);
    expect(read.rows.map((r) => [r.seat, r.holder?.full, r.role, r.electedFrom])).toEqual([
      ['District 1', 'Alex Mercer', 'Vice Chair', null],
      ['District 3', 'Jordan Vance', 'Chair', null],
      ['District 4', 'Morgan Sterling', null, null],
      ['District 5', 'Taylor Hollis', null, 'Countywide'],
    ]);
  });

  it('rejects duplicate district seats', () => {
    const dup = `<html><body>
      <div class="v-list-item__content"><div class="font-weight-bold">Alex Mercer</div><small>District 1</small></div>
      <div class="v-list-item__content"><div class="font-weight-bold">Jordan Vance</div><small>District 1</small></div>
    </body></html>`;
    expect(parseHillsboroughCommission(dup, '2026-12-22').kind).toBe('format');
  });
});
