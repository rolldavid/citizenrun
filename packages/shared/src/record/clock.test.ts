import { describe, expect, it } from 'vitest';
import { disputeDue } from './clock.ts';

// Friday 2 October 2026, 11:00 in New York.
const FRIDAY = new Date('2026-10-02T15:00:00.000Z');
const NEW_YORK = 'America/New_York';

describe('disputeDue', () => {
  it('61 days before an election gives 5 business days', () => {
    expect(disputeDue(FRIDAY, [{ date: '2026-12-02', zone: NEW_YORK }])).toEqual({
      dueAt: new Date('2026-10-09T15:00:00.000Z'),
      electionWindow: false,
    });
  });

  it('60 days before gives 2', () => {
    expect(disputeDue(FRIDAY, [{ date: '2026-12-01', zone: NEW_YORK }])).toEqual({
      dueAt: new Date('2026-10-06T15:00:00.000Z'),
      electionWindow: true,
    });
  });

  it('the election day itself gives 2', () => {
    expect(disputeDue(FRIDAY, [{ date: '2026-10-02', zone: NEW_YORK }]).electionWindow).toBe(true);
  });

  it('a past election is ignored', () => {
    expect(disputeDue(FRIDAY, [{ date: '2026-10-01', zone: NEW_YORK }])).toEqual({
      dueAt: new Date('2026-10-09T15:00:00.000Z'),
      electionWindow: false,
    });
  });

  it('no election gives 5', () => {
    expect(disputeDue(FRIDAY, [])).toEqual({
      dueAt: new Date('2026-10-09T15:00:00.000Z'),
      electionWindow: false,
    });
  });

  it('Friday plus 5 business days is the next Friday at the same time', () => {
    expect(disputeDue(new Date('2026-10-02T15:00:00Z'), []).dueAt).toEqual(
      new Date('2026-10-09T15:00:00Z'),
    );
  });

  it('keeps the New York time of day across the change from summer time', () => {
    // Friday 30 October 2026, 11:00 EDT; the next Friday 11:00 is EST.
    expect(disputeDue(new Date('2026-10-30T15:00:00Z'), []).dueAt).toEqual(
      new Date('2026-11-06T16:00:00Z'),
    );
  });

  it('any election in the window counts', () => {
    const elections = [
      { date: '2027-11-02', zone: NEW_YORK },
      { date: '2026-11-03', zone: 'America/Los_Angeles' },
    ];
    expect(disputeDue(FRIDAY, elections).electionWindow).toBe(true);
  });

  it('a null zone uses New York', () => {
    // 22:00 on Friday 2 October in New York; already Saturday 3 October in UTC and further east.
    const late = new Date('2026-10-03T02:00:00.000Z');
    expect(disputeDue(late, [{ date: '2026-12-02', zone: null }])).toEqual({
      dueAt: new Date('2026-10-10T02:00:00.000Z'),
      electionWindow: false,
    });
    expect(
      disputeDue(late, [{ date: '2026-12-02', zone: 'Pacific/Kiritimati' }]).electionWindow,
    ).toBe(true);
  });
});
