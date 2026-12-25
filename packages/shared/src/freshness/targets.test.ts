import { describe, expect, it } from 'vitest';
import {
  FRESHNESS_FAMILIES,
  FRESHNESS_TARGET_HOURS,
  STORED_CHECK_LAG_HOURS,
  fieldFamily,
  isPastTarget,
  isStoredPastTarget,
} from './targets.ts';
import type { FreshnessContext } from './targets.ts';

const NOW = new Date('2027-03-10T12:00:00.000Z');
const CLOSED: FreshnessContext = { windowOpen: false, inSession: null };
const hoursAgo = (hours: number): string =>
  new Date(NOW.getTime() - hours * 3_600_000).toISOString();

describe('fieldFamily', () => {
  it('maps pay to official pages, a term end to holders and an unknown key to reference', () => {
    expect(fieldFamily('offices', 'pay_annual_cents')).toBe('official_pages');
    expect(fieldFamily('officeholders', 'term_end')).toBe('holders');
    expect(fieldFamily('officeholders', 'person')).toBe('holders');
    expect(fieldFamily('offices', 'not_a_column')).toBe('reference');
    expect(fieldFamily('offices', 'constructor')).toBe('reference');
  });

  it('maps cash to money, a vacancy and a party to holders, and every result column to results', () => {
    expect(fieldFamily('officeholders', 'cash_on_hand_cents')).toBe('money');
    expect(fieldFamily('offices', 'vacant_seats_up_next')).toBe('holders');
    expect(fieldFamily('people', 'party')).toBe('holders');
    expect(fieldFamily('results', 'total_votes')).toBe('results');
    expect(fieldFamily('elections', 'election_date')).toBe('official_pages');
    expect(fieldFamily('filing_tracks', 'fee_cents')).toBe('official_pages');
    expect(fieldFamily('jurisdictions', 'budget_cents')).toBe('reference');
    expect(fieldFamily('districts', 'lean')).toBe('reference');
  });

  it('not_running and term_limited are holders', () => {
    expect(fieldFamily('officeholders', 'not_running')).toBe('holders');
    expect(fieldFamily('officeholders', 'term_limited')).toBe('holders');
    // A derived election date is as fresh as the result it came from: its family is unchanged.
    expect(fieldFamily('elections', 'election_date')).toBe('official_pages');
  });

  it('lists the nine families', () => {
    expect(FRESHNESS_FAMILIES).toHaveLength(9);
    expect(Object.keys(FRESHNESS_TARGET_HOURS).sort()).toEqual([...FRESHNESS_FAMILIES].sort());
  });
});

describe('isPastTarget', () => {
  it('a daily family is past its target just after 24 hours and not at it', () => {
    expect(isPastTarget('holders', hoursAgo(24), NOW, CLOSED)).toBe(false);
    expect(isPastTarget('holders', hoursAgo(24.01), NOW, CLOSED)).toBe(true);
    expect(isPastTarget('official_pages', hoursAgo(23), NOW, CLOSED)).toBe(false);
  });

  it('registrations take one hour in an open window and 24 otherwise', () => {
    const open: FreshnessContext = { windowOpen: true, inSession: null };
    expect(isPastTarget('registrations', hoursAgo(1), NOW, open)).toBe(false);
    expect(isPastTarget('registrations', hoursAgo(1.5), NOW, open)).toBe(true);
    expect(isPastTarget('registrations', hoursAgo(1.5), NOW, CLOSED)).toBe(false);
    expect(isPastTarget('registrations', hoursAgo(25), NOW, CLOSED)).toBe(true);
  });

  it('state votes take 24 hours in session or when unknown and 168 out of session', () => {
    expect(isPastTarget('votes_state', hoursAgo(30), NOW, CLOSED)).toBe(true);
    expect(isPastTarget('votes_state', hoursAgo(30), NOW, { ...CLOSED, inSession: true })).toBe(
      true,
    );
    expect(isPastTarget('votes_state', hoursAgo(168), NOW, { ...CLOSED, inSession: false })).toBe(
      false,
    );
    expect(isPastTarget('votes_state', hoursAgo(169), NOW, { ...CLOSED, inSession: false })).toBe(
      true,
    );
  });

  it('reference holds for 400 days', () => {
    expect(isPastTarget('reference', hoursAgo(9600), NOW, CLOSED)).toBe(false);
    expect(isPastTarget('reference', hoursAgo(9601), NOW, CLOSED)).toBe(true);
  });

  it('a certified result is never past target; an uncertified recent one is after 24 hours', () => {
    const old = hoursAgo(3 * 365 * 24);
    expect(isPastTarget('results', old, NOW, { ...CLOSED, certified: true })).toBe(false);
    const recent = { ...CLOSED, certified: false, electionDate: '2027-02-18' };
    expect(isPastTarget('results', hoursAgo(48), NOW, recent)).toBe(true);
    expect(isPastTarget('results', hoursAgo(24), NOW, recent)).toBe(false);
    // An election more than 45 days back has no target left.
    const stale = { ...CLOSED, certified: false, electionDate: '2027-01-01' };
    expect(isPastTarget('results', hoursAgo(48), NOW, stale)).toBe(false);
  });

  it('an unreadable instant is past target', () => {
    expect(isPastTarget('holders', 'not a date', NOW, CLOSED)).toBe(true);
  });
});

describe('isStoredPastTarget', () => {
  it('allows the lag of a stored check beyond the target, which isPastTarget does not', () => {
    const most = 24 + STORED_CHECK_LAG_HOURS;
    expect(isStoredPastTarget('official_pages', hoursAgo(most), NOW, CLOSED)).toBe(false);
    expect(isStoredPastTarget('official_pages', hoursAgo(most + 0.01), NOW, CLOSED)).toBe(true);
    expect(isPastTarget('official_pages', hoursAgo(most), NOW, CLOSED)).toBe(true);
  });

  it('allows none for a result, whose stored check is always the last', () => {
    const recent = { ...CLOSED, certified: false, electionDate: '2027-03-02' };
    expect(isStoredPastTarget('results', hoursAgo(24), NOW, recent)).toBe(false);
    expect(isStoredPastTarget('results', hoursAgo(25), NOW, recent)).toBe(true);
  });

  it('an unreadable instant is past target', () => {
    expect(isStoredPastTarget('holders', 'not a date', NOW, CLOSED)).toBe(true);
  });
});
