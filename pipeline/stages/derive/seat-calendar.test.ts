import { describe, expect, it } from 'vitest';
import type { TermStartRule } from '../../templates/schema.ts';
import {
  computeRecentTermStart,
  computeSeatTermEnd,
  resolveSeatHandoverForYear,
} from './seat-calendar.ts';

const FIRST_MONDAY_JAN: TermStartRule = {
  month: 1,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' },
  year_offset: 1,
};

const MAY_FIFTEENTH: TermStartRule = {
  month: 5,
  day: 15,
  nth_weekday: null,
  year_offset: 0,
};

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

describe('resolveSeatHandoverForYear', () => {
  it('resolves the spring handover day for a staggered special district in a target year', () => {
    const res = resolveSeatHandoverForYear({
      office: { slug: 'co-west-mountain-md' },
      rule: MAY_FIFTEENTH,
      elections: [
        gen('co-west-mountain-md', '2027-05-04'),
        gen('co-west-mountain-md', '2029-05-08'),
      ],
      year: 2027,
    });
    expect(res).toEqual({
      kind: 'exact',
      handoverDate: '2027-05-15',
      electionDate: '2027-05-04',
    });
  });

  it('resolves the first-Monday-of-January handover for a Minnesota municipal board', () => {
    const res = resolveSeatHandoverForYear({
      office: { slug: 'mn-elysian-city-council' },
      rule: FIRST_MONDAY_JAN,
      elections: [
        gen('mn-elysian-city-council', '2026-11-03'),
        gen('mn-elysian-city-council', '2028-11-07'),
      ],
      year: 2027,
    });
    expect(res).toEqual({
      kind: 'exact',
      handoverDate: '2027-01-04',
      electionDate: '2026-11-03',
    });
  });

  it('returns window or none cleanly when no exact handover falls in the year', () => {
    expect(
      resolveSeatHandoverForYear({
        office: { slug: 'zz-city-mayor' },
        rule: WINDOW_RULE,
        elections: [gen('zz-city-mayor', '2028-11-07')],
        year: 2028,
      }),
    ).toEqual({
      kind: 'window',
      earliest: '2028-11-10',
      latest: '2028-12-17',
      electionDate: '2028-11-07',
    });
    expect(
      resolveSeatHandoverForYear({
        office: { slug: 'zz-city-mayor' },
        rule: null,
        elections: [gen('zz-city-mayor', '2026-11-03')],
        year: 2027,
      }),
    ).toEqual({ kind: 'none', reason: 'no_rule' });
    expect(
      resolveSeatHandoverForYear({
        office: { slug: 'zz-city-mayor' },
        rule: JAN_FIRST,
        elections: [gen('zz-city-mayor', '2028-11-07')],
        year: 2027,
      }),
    ).toEqual({ kind: 'none', reason: 'no_schedule' });
  });
});

describe('computeRecentTermStart', () => {
  it('transitions Alma, AR from pending in December to started on January 1', () => {
    const elections = [gen('ar-alma-city-council', '2026-11-03')];
    expect(
      computeRecentTermStart({
        office: { slug: 'ar-alma-city-council' },
        rule: JAN_FIRST,
        elections,
        today: '2026-12-26',
      }),
    ).toEqual({
      kind: 'pending',
      electionDate: '2026-11-03',
      termStartsOn: '2027-01-01',
      enforcedOn: '2027-01-01',
    });

    expect(
      computeRecentTermStart({
        office: { slug: 'ar-alma-city-council' },
        rule: JAN_FIRST,
        elections,
        today: '2027-01-01',
      }),
    ).toEqual({
      kind: 'started',
      electionDate: '2026-11-03',
      termStartsOn: '2027-01-01',
      enforcedOn: '2027-01-01',
    });
  });

  it('transitions Elysian, MN from pending through Jan 3 to started on Jan 4 (first Monday)', () => {
    const elections = [
      gen('mn-elysian-city-council', '2026-11-03'),
      gen('mn-elysian-city-council', '2028-11-07'),
    ];
    expect(
      computeRecentTermStart({
        office: { slug: 'mn-elysian-city-council' },
        rule: FIRST_MONDAY_JAN,
        elections,
        today: '2027-01-03',
      }),
    ).toEqual({
      kind: 'pending',
      electionDate: '2026-11-03',
      termStartsOn: '2027-01-04',
      enforcedOn: '2027-01-04',
    });

    expect(
      computeRecentTermStart({
        office: { slug: 'mn-elysian-city-council' },
        rule: FIRST_MONDAY_JAN,
        elections,
        today: '2027-01-04',
      }),
    ).toEqual({
      kind: 'started',
      electionDate: '2026-11-03',
      termStartsOn: '2027-01-04',
      enforcedOn: '2027-01-04',
    });
  });

  it('returns no_recent_election for bodies that had no vote in recent months (odd-year or spring-only boards)', () => {
    expect(
      computeRecentTermStart({
        office: { slug: 'co-spring-district' },
        rule: MAY_FIFTEENTH,
        elections: [
          gen('co-spring-district', '2025-05-06'),
          gen('co-spring-district', '2027-05-04'),
        ],
        today: '2027-01-04',
      }),
    ).toEqual({ kind: 'none', reason: 'no_recent_election' });

    // Once the May 2027 election occurs and handover passes, it activates in May 2027.
    expect(
      computeRecentTermStart({
        office: { slug: 'co-spring-district' },
        rule: MAY_FIFTEENTH,
        elections: [
          gen('co-spring-district', '2025-05-06'),
          gen('co-spring-district', '2027-05-04'),
        ],
        today: '2027-05-15',
      }),
    ).toEqual({
      kind: 'started',
      electionDate: '2027-05-04',
      termStartsOn: '2027-05-15',
      enforcedOn: '2027-05-15',
    });
  });

  it('enforces window rules only after the latest handover day while comparing changes against the earliest day', () => {
    const elections = [gen('zz-city-mayor', '2026-11-03')];
    expect(
      computeRecentTermStart({
        office: { slug: 'zz-city-mayor' },
        rule: WINDOW_RULE,
        elections,
        today: '2026-12-01',
      }),
    ).toEqual({
      kind: 'pending',
      electionDate: '2026-11-03',
      termStartsOn: '2026-11-06',
      enforcedOn: '2026-12-13',
    });
    expect(
      computeRecentTermStart({
        office: { slug: 'zz-city-mayor' },
        rule: WINDOW_RULE,
        elections,
        today: '2026-12-15',
      }),
    ).toEqual({
      kind: 'started',
      electionDate: '2026-11-03',
      termStartsOn: '2026-11-06',
      enforcedOn: '2026-12-13',
    });
  });
});
