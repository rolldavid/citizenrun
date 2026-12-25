import { describe, expect, it } from 'vitest';
import type { TermStartRule } from '../../templates/schema.ts';
import { computeSeatTermEnd } from './seat-calendar.ts';

const JAN_FIRST: TermStartRule = {
  month: 1,
  day: 1,
  nth_weekday: null,
  year_offset: 1,
};

const WINDOW_RULE: TermStartRule = {
  kind: 'window',
  not_before: { kind: 'days_after_election', days: 3 },
  not_after: { kind: 'days_after_election', days: 40 },
};

function gen(officeKey: string, date: string) {
  return {
    office_key: officeKey,
    election_date: date,
    kind: 'general' as const,
    elects_outright: false,
  };
}

describe('computeSeatTermEnd', () => {
  it('computes an exact seat handover day for a single-end office', () => {
    const res = computeSeatTermEnd({
      office: { slug: 'zz-county-sheriff', seats: 1, term_years: 4 },
      rule: JAN_FIRST,
      elections: [gen('zz-county-sheriff', '2024-11-05'), gen('zz-county-sheriff', '2028-11-07')],
      today: '2026-12-25',
    });
    expect(res).toEqual({
      kind: 'exact',
      seatTermEndsOn: '2029-01-01',
      nextElectionDate: '2028-11-07',
    });
  });

  it('handles a one-time transition schedule (e.g., 2025 two-year town transitioning to 2026)', () => {
    const res = computeSeatTermEnd({
      office: { slug: 'ny-town-supervisor', seats: 1, term_years: 2 },
      rule: JAN_FIRST,
      elections: [
        gen('ny-town-supervisor', '2025-11-04'),
        gen('ny-town-supervisor', '2026-11-03'),
        gen('ny-town-supervisor', '2028-11-07'),
      ],
      today: '2026-12-25',
    });
    expect(res).toEqual({
      kind: 'exact',
      seatTermEndsOn: '2027-01-01',
      nextElectionDate: '2026-11-03',
    });
  });

  it('returns window instead of an exact day when the start rule is a window', () => {
    const res = computeSeatTermEnd({
      office: { slug: 'zz-city-mayor', seats: 1, term_years: 4 },
      rule: WINDOW_RULE,
      elections: [gen('zz-city-mayor', '2028-11-07')],
      today: '2026-12-25',
    });
    expect(res).toEqual({
      kind: 'window',
      earliest: '2028-11-10',
      latest: '2028-12-17',
      nextElectionDate: '2028-11-07',
    });
  });

  it('withholds seat end for staggered boards, local-option defaults, and staggered multi-cohort zones', () => {
    expect(
      computeSeatTermEnd({
        office: { slug: 'ia-city-council', seats: 5, term_years: 2 },
        rule: JAN_FIRST,
        elections: [gen('ia-city-council', '2027-11-02')],
        today: '2026-12-25',
        localOption: true,
      }),
    ).toEqual({ kind: 'none', reason: 'local_option' });

    expect(
      computeSeatTermEnd({
        office: { slug: 'zz-council', seats: 5, term_years: 4 },
        rule: JAN_FIRST,
        elections: [gen('zz-council', '2027-11-02'), gen('zz-council', '2029-11-06')],
        today: '2026-12-25',
      }),
    ).toEqual({ kind: 'none', reason: 'multiple_cohorts' });

    expect(
      computeSeatTermEnd({
        office: { slug: 'id-school-zone', seats: 1, term_years: 4 },
        rule: JAN_FIRST,
        elections: [
          gen('id-school-zone', '2025-11-04'),
          gen('id-school-zone', '2027-11-02'),
          gen('id-school-zone', '2029-11-06'),
          gen('id-school-zone', '2031-11-04'),
        ],
        today: '2026-12-25',
      }),
    ).toEqual({ kind: 'none', reason: 'multiple_cohorts' });
  });
});
