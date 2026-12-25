import { describe, expect, it } from 'vitest';
import { retainEvidence, seatCoverage, seatSummary } from './seat-coverage.ts';
import type { HolderEvidence } from './seat-coverage.ts';

const board = { type: 'school-board', placeholder: false, seats: 3 };
const chair = { type: 'party-committee', placeholder: false, seats: 1 };

describe('office and seat coverage', () => {
  it('keeps the strongest distinct in-term evidence in either source order', () => {
    const r = new Map<string, HolderEvidence>();
    for (const entry of ['first', 'second']) {
      retainEvidence(r, entry, true, true);
      retainEvidence(r, entry, false, entry === 'first');
      retainEvidence(r, entry, false, entry === 'second');
      retainEvidence(r, entry, true, false);
    }
    retainEvidence(r, 'third', true, true);
    expect([...r.values()]).toEqual(['sourced', 'sourced', 'expired']);
    const c = seatCoverage();
    expect(c.add('OH', board, r)).toEqual({ complete: false, missingEvidence: 1 });
    expect(c.overall).toMatchObject({
      offices: 1,
      linked: 1,
      complete: 0,
      seats: 3,
      identified: 2,
      supported: 2,
    });
    expect(c.publicOffices).toEqual(c.overall);
    expect(c.groups.get('OH / school-board')).toEqual(c.overall);
    expect(c.partyOffices.seats).toBe(0);
    expect(seatSummary(c).join('\n')).not.toMatch(/first|second|third/);
  });
  it('counts partial, placeholder and conflicting rosters without manufacturing seats', () => {
    const c = seatCoverage();
    const one = new Map<string, HolderEvidence>([['one', 'sourced']]);
    expect(c.add('OH', chair, one).complete).toBe(true);
    expect(c.add('OH', { ...chair, placeholder: true }, one).complete).toBe(false);
    const two = new Map<string, HolderEvidence>([...one, ['two', 'linked']]);
    expect(c.add('OH', chair, two)).toEqual({ complete: false, missingEvidence: 0 });
    expect(c.add('OH', board, two).missingEvidence).toBe(2);
    c.add('OH', board, undefined);
    expect(c.partyOffices).toEqual({
      offices: 3,
      linked: 3,
      complete: 1,
      seats: 3,
      identified: 2,
      supported: 1,
      disputed: 1,
      disputedSeats: 1,
      unresolvedDistricts: 1,
    });
    expect(c.overall).toMatchObject({
      offices: 5,
      linked: 4,
      complete: 1,
      seats: 9,
      identified: 4,
      supported: 2,
    });
    expect(c.named).toMatchObject({ offices: 4, linked: 3, seats: 8, identified: 3, supported: 2 });
    expect(seatSummary(c)).toContain(
      '| All offices | 4 / 5 | 80.00% | 1 | 4 / 9 | 44.44% | 2 | 1 | 7 |',
    );
  });
  it('counts multi-member rosters on unsized placeholder stubs without marking them disputed', () => {
    const c = seatCoverage();
    const five = new Map<string, HolderEvidence>([
      ['p1', 'sourced'],
      ['p2', 'sourced'],
      ['p3', 'sourced'],
      ['p4', 'sourced'],
      ['p5', 'sourced'],
    ]);
    const out = c.add('OH', { type: 'city-council', placeholder: true, seats: 1 }, five);
    expect(out).toEqual({ complete: false, missingEvidence: 0 });
    expect(c.overall).toMatchObject({
      offices: 1,
      linked: 1,
      complete: 0,
      seats: 1,
      identified: 1,
      disputed: 0,
      disputedSeats: 0,
      unresolvedDistricts: 1,
    });
  });
  it('keeps unknowns separate from zero and limits the public table by shortfall', () => {
    const c = seatCoverage();
    expect(seatSummary(c).join('\n')).not.toMatch(/NaN|Infinity|0\.00%/);
    for (let n = 1; n <= 21; n++)
      c.add('OH', { ...board, type: 'type-' + String(n), seats: n }, undefined);
    const lines = seatSummary(c).filter((s) => s.startsWith('| OH /'));
    expect(lines).toHaveLength(12);
    expect(lines[0]).toContain('type-21 |');
    expect(lines[0]).toMatch(/ 20 \|$/);
  });

  it('treats seat_count_known false as unsized so multi-member rosters are not falsely disputed', () => {
    const c = seatCoverage();
    const roster = new Map<string, HolderEvidence>([
      ['a', 'sourced'],
      ['b', 'sourced'],
      ['c', 'sourced'],
    ]);
    const res = c.add(
      'WI',
      { type: 'school-board', placeholder: false, seatCountKnown: false, seats: 1 },
      roster,
    );
    expect(res).toEqual({ complete: false, missingEvidence: 0 });
    expect(c.overall.disputed).toBe(0);
    expect(c.overall.complete).toBe(0);
    expect(c.overall.linked).toBe(1);
    expect(c.overall.seats).toBe(0);
    expect(c.named.seats).toBe(0);
    expect(c.overall.unresolvedDistricts).toBe(1);
  });
});
