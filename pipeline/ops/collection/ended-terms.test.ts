import { describe, expect, it } from 'vitest';
import type { TermStartRule } from '../../templates/schema.ts';
import {
  SOON_DAYS,
  endedTerm,
  endedTerms,
  endedTermsMarkdown,
  partDayStart,
  resolveEndedTermStart,
  summarizeEndedTerms,
} from './ended-terms.ts';
import type { EndedTermInput } from './ended-terms.ts';

const BASE = {
  officeType: 'mayor',
  seats: 1,
  secondVote: null,
  vacantSince: null,
} as const;

describe('ended-terms nightly check', () => {
  it('classifies and orders all core ended-term scenarios (empty, old name, soon, and excluded seats)', () => {
    const cases: readonly [want: string, key: string, input: EndedTermInput][] = [
      [
        'empty vote_not_read',
        'ca-sample-metro-mayor',
        {
          ...BASE,
          officeKey: 'ca-sample-metro-mayor',
          state: 'CA',
          population: 3_878_704,
          lastVote: '2026-11-03',
          firstDay: '2026-12-14',
          lastTermEnd: '2026-12-14',
          holder: null,
          result: null,
        },
      ],
      [
        'soon second_vote_not_read',
        'la-sample-runoff-mayor',
        {
          ...BASE,
          officeKey: 'la-sample-runoff-mayor',
          state: 'LA',
          population: 180_000,
          lastVote: '2026-11-03',
          firstDay: '2027-01-01',
          lastTermEnd: '2026-12-31',
          holder: { since: '2022-12-31', listDay: '2026-12-27' },
          secondVote: '2026-12-12',
          result: { certified: true, kind: 'primary', winners: 1, majority: false },
        },
      ],
      [
        'soon winner_not_seated',
        'ga-sample-runoff-mayor',
        {
          ...BASE,
          officeKey: 'ga-sample-runoff-mayor',
          state: 'GA',
          population: 200_000,
          lastVote: '2026-06-16',
          firstDay: '2027-01-04',
          lastTermEnd: null,
          holder: null,
          result: { certified: true, kind: 'primary_runoff', winners: 1, majority: null },
        },
      ],
      [
        'soon vote_not_read',
        'mn-sample-city-mayor',
        {
          ...BASE,
          officeKey: 'mn-sample-city-mayor',
          state: 'MN',
          population: 123_624,
          lastVote: '2026-11-03',
          firstDay: '2027-01-04',
          lastTermEnd: null,
          holder: null,
          result: null,
        },
      ],
      [
        'none',
        'ri-sample-city-mayor',
        {
          ...BASE,
          officeKey: 'ri-sample-city-mayor',
          state: 'RI',
          population: 194_706,
          lastVote: '2026-11-03',
          firstDay: '2027-01-04',
          lastTermEnd: '2027-01-04',
          holder: { since: '2023-01-02', listDay: '2026-12-27' },
          result: { certified: true, kind: 'general', winners: 1, majority: true },
        },
      ],
      [
        'old_name vote_not_read',
        'ca-sample-old-list-mayor',
        {
          ...BASE,
          officeKey: 'ca-sample-old-list-mayor',
          state: 'CA',
          population: 90_000,
          lastVote: '2026-11-03',
          firstDay: '2026-12-08',
          lastTermEnd: null,
          holder: { since: null, listDay: '2026-10-01' },
          result: null,
        },
      ],
      [
        'none',
        'ca-sample-fresh-proof-mayor',
        {
          ...BASE,
          officeKey: 'ca-sample-fresh-proof-mayor',
          state: 'CA',
          population: 90_000,
          lastVote: '2026-11-03',
          firstDay: '2026-12-08',
          lastTermEnd: null,
          holder: { since: null, listDay: '2026-12-20' },
          result: null,
        },
      ],
      [
        'none',
        'ca-sample-vacant-mayor',
        {
          ...BASE,
          officeKey: 'ca-sample-vacant-mayor',
          state: 'CA',
          population: 1,
          lastVote: '2024-11-05',
          firstDay: '2024-12-09',
          lastTermEnd: null,
          holder: null,
          vacantSince: '2026-12-14',
          result: null,
        },
      ],
      [
        'none',
        'ca-sample-board',
        {
          ...BASE,
          seats: 5,
          officeKey: 'ca-sample-board',
          state: 'CA',
          population: 1,
          lastVote: '2026-11-03',
          firstDay: '2026-12-08',
          lastTermEnd: null,
          holder: null,
          result: null,
        },
      ],
      [
        'empty no_vote_known',
        'tx-sample-no-vote-mayor',
        {
          ...BASE,
          officeKey: 'tx-sample-no-vote-mayor',
          state: 'TX',
          population: 40_000,
          lastVote: null,
          firstDay: null,
          lastTermEnd: '2026-05-10',
          holder: null,
          result: null,
        },
      ],
    ];

    const rows = endedTerms(
      cases.map(([, , input]) => input),
      '2026-12-28',
    );
    const got = new Map(rows.map((r) => [r.officeKey, `${r.state_of_seat} ${r.cause}`]));
    for (const [want, key] of cases) {
      expect(got.get(key) ?? 'none', key).toBe(want);
    }

    // Empty seats first (largest pop first), then old_name, then soon (largest pop first).
    expect(rows.map((r) => r.officeKey)).toEqual([
      'ca-sample-metro-mayor',
      'tx-sample-no-vote-mayor',
      'ca-sample-old-list-mayor',
      'ga-sample-runoff-mayor',
      'la-sample-runoff-mayor',
      'mn-sample-city-mayor',
    ]);
  });

  it('distinguishes result_not_final and old_holder_kept and refuses imprecise partial stated_on dates', () => {
    expect(partDayStart('2026')).toBe('2026-01-01');
    expect(partDayStart('2026-12')).toBe('2026-12-01');
    expect(partDayStart('2026-12-20')).toBe('2026-12-20');
    expect(partDayStart(null)).toBeNull();

    // A partial stated_on of '2026-12' (earliest day 2026-12-01) must not clear a 2026-12-14 turn.
    const partialStated = endedTerm(
      {
        ...BASE,
        officeKey: 'ca-sample-partial-day',
        state: 'CA',
        population: 50_000,
        lastVote: '2026-11-03',
        firstDay: '2026-12-14',
        lastTermEnd: null,
        holder: { since: null, listDay: '2026-12' },
        result: { certified: false, kind: 'general', winners: 1, majority: true },
      },
      '2026-12-28',
    );
    expect(partialStated).toMatchObject({
      state_of_seat: 'old_name',
      cause: 'result_not_final',
    });

    // Certified winner after firstDay with old holder still listed -> old_holder_kept.
    const oldKept = endedTerm(
      {
        ...BASE,
        officeKey: 'oh-sample-old-kept',
        state: 'OH',
        population: 80_000,
        lastVote: '2026-11-03',
        firstDay: '2026-12-14',
        lastTermEnd: '2026-12-14',
        holder: { since: '2022-12-12', listDay: '2026-10-01' },
        result: { certified: true, kind: 'general', winners: 1, majority: true },
      },
      '2026-12-28',
    );
    expect(oldKept).toMatchObject({
      state_of_seat: 'old_name',
      cause: 'old_holder_kept',
    });

    // A turn 15 days away (beyond SOON_DAYS = 14) is ignored.
    expect(SOON_DAYS).toBe(14);
    expect(
      endedTerm(
        {
          ...BASE,
          officeKey: 'wa-sample-far-out',
          state: 'WA',
          population: 50_000,
          lastVote: '2026-11-03',
          firstDay: '2027-01-12',
          lastTermEnd: null,
          holder: null,
          result: null,
        },
        '2026-12-28',
      ),
    ).toBeNull();
  });

  it('resolves first days via stage 10a termStartDate and summarizes counts without names', () => {
    const firstMonJan: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    expect(resolveEndedTermStart(firstMonJan, '2026-11-03')).toBe('2027-01-04');
    expect(resolveEndedTermStart(null, '2026-11-03', { fallbackTakesOfficeOn: '2026-12-14' })).toBe(
      '2026-12-14',
    );

    const rows = endedTerms(
      [
        {
          ...BASE,
          officeKey: 'ca-sample-metro-mayor',
          state: 'CA',
          population: 3_800_000,
          lastVote: '2026-11-03',
          firstDay: '2026-12-14',
          lastTermEnd: '2026-12-14',
          holder: null,
          result: null,
        },
        {
          ...BASE,
          officeKey: 'la-sample-runoff-mayor',
          state: 'LA',
          population: 180_000,
          lastVote: '2026-11-03',
          firstDay: '2027-01-01',
          lastTermEnd: '2026-12-31',
          holder: { since: '2022-12-31', listDay: '2026-12-20' },
          secondVote: '2026-12-12',
          result: { certified: true, kind: 'primary', winners: 1, majority: false },
        },
      ],
      '2026-12-28',
    );
    const report = summarizeEndedTerms(rows, '2026-12-28', '20261228T090000Z-full');
    expect(report.totals).toEqual({
      total: 2,
      empty: 1,
      old_name: 0,
      soon: 1,
      byCause: {
        vote_not_read: 1,
        second_vote_not_read: 1,
        result_not_final: 0,
        winner_not_seated: 0,
        old_holder_kept: 0,
        no_vote_known: 0,
      },
    });
    expect(report.byState.map((s) => s.state)).toEqual(['CA', 'LA']);
    const md = endedTermsMarkdown(report).join('\n');
    expect(md).toContain('### Ended terms without a new holder (as of 2026-12-28)');
    expect(md).toContain('| CA | 1 | 1 | 0 | 0 | 1 | 0 |');
    expect(md).toContain('| LA | 1 | 0 | 0 | 1 | 0 | 1 |');
  });
});
