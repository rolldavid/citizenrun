import { describe, expect, it } from 'vitest';
import type { TermStartRule } from '../../templates/schema.ts';
import {
  UNCONFIRMED_HOLDOVER_DAYS,
  addCalendarDays,
  effectiveEvidenceDate,
  evaluateTurnoverFreshness,
  latestTermStartOnOrBefore,
} from './turnover.ts';

const JAN_1: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
const FIRST_MON_JAN: TermStartRule = {
  month: 1,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' },
  year_offset: 1,
};
const FIRST_WED_JAN: TermStartRule = {
  month: 1,
  day: null,
  nth_weekday: { n: 1, weekday: 'wed' },
  year_offset: 1,
};

const REPLAY_DATES = [
  '2026-12-31',
  '2027-01-01',
  '2027-01-02',
  '2027-01-04',
  '2027-01-06',
  '2027-01-16',
  '2027-02-01',
  '2027-03-01',
  '2027-04-06',
] as const;

describe('turnover freshness and undated-page hold', () => {
  it('never renews a claim when a page frozen on December 31 is re-fetched in January', () => {
    const frozen = effectiveEvidenceDate({
      printedDate: null,
      textChangedOn: '2026-12-15',
      baselineTextHash: 'sha256:aaa',
      currentTextHash: 'sha256:aaa',
      baselineCapturedOn: '2026-12-31',
    });
    expect(frozen).toEqual({
      effectiveDate: '2026-12-15',
      hasBaselineComparison: true,
      textUnchangedFromBaseline: true,
    });

    const termStartedOn = latestTermStartOnOrBefore(JAN_1, [2022, 2026], '2027-01-02');
    expect(termStartedOn).toBe('2027-01-01');

    // With a certified winner and baseline comparison showing no text change, the winner supersedes.
    expect(
      evaluateTurnoverFreshness({
        today: '2027-01-02',
        termStartedOn,
        evidenceDate: frozen.effectiveDate,
        hasBaselineComparison: frozen.hasBaselineComparison,
        hasCertifiedWinner: true,
      }),
    ).toEqual({ status: 'superseded_by_winner', reason: 'stale_unchanged_page' });
  });

  it('keeps the old name and flags a conflict when no December baseline copy exists', () => {
    const uncompared = effectiveEvidenceDate({
      printedDate: null,
      textChangedOn: null,
      baselineTextHash: null,
      currentTextHash: 'sha256:bbb',
    });
    expect(uncompared.effectiveDate).toBeNull();
    expect(uncompared.hasBaselineComparison).toBe(false);

    expect(
      evaluateTurnoverFreshness({
        today: '2027-01-04',
        termStartedOn: '2027-01-01',
        evidenceDate: uncompared.effectiveDate,
        hasBaselineComparison: uncompared.hasBaselineComparison,
        hasCertifiedWinner: true,
      }),
    ).toEqual({ status: 'conflict_uncompared', reason: 'missing_baseline_snapshot' });
  });

  it('accepts an undated page once its text actually changes on or after term start', () => {
    const changed = effectiveEvidenceDate({
      printedDate: null,
      textChangedOn: '2027-01-05',
      baselineTextHash: 'sha256:aaa',
      currentTextHash: 'sha256:ccc',
      baselineCapturedOn: '2026-12-31',
    });
    expect(changed).toEqual({
      effectiveDate: '2027-01-05',
      hasBaselineComparison: true,
      textUnchangedFromBaseline: false,
    });

    expect(
      evaluateTurnoverFreshness({
        today: '2027-01-06',
        termStartedOn: '2027-01-01',
        evidenceDate: changed.effectiveDate,
        hasBaselineComparison: changed.hasBaselineComparison,
        hasCertifiedWinner: true,
      }),
    ).toEqual({ status: 'current', reason: 'post_turnover_evidence' });
  });

  it('replays a frozen December 31 page across key turnover dates when no winner is on file', () => {
    const frozen = effectiveEvidenceDate({
      printedDate: null,
      baselineTextHash: 'sha256:dec31',
      currentTextHash: 'sha256:dec31',
      baselineCapturedOn: '2026-12-31',
    });
    expect(frozen.effectiveDate).toBe('2026-12-31');

    const statuses = REPLAY_DATES.map((today) => {
      const started = latestTermStartOnOrBefore(JAN_1, [2022, 2026], today);
      // 2022-election term started 2023-01-01; on 2026-12-31 evidence from 2026-12-31 is post-2023.
      return [
        today,
        evaluateTurnoverFreshness({
          today,
          termStartedOn: started,
          evidenceDate: frozen.effectiveDate,
          hasBaselineComparison: frozen.hasBaselineComparison,
          hasCertifiedWinner: false,
        }).status,
      ] as const;
    });

    // 2027-01-01 + 90 days = 2027-04-01, so 2027-04-06 has expired while earlier 2027 dates hold.
    expect(addCalendarDays('2027-01-01', UNCONFIRMED_HOLDOVER_DAYS)).toBe('2027-04-01');
    expect(statuses).toEqual([
      ['2026-12-31', 'current'],
      ['2027-01-01', 'hold_unconfirmed'],
      ['2027-01-02', 'hold_unconfirmed'],
      ['2027-01-04', 'hold_unconfirmed'],
      ['2027-01-06', 'hold_unconfirmed'],
      ['2027-01-16', 'hold_unconfirmed'],
      ['2027-02-01', 'hold_unconfirmed'],
      ['2027-03-01', 'hold_unconfirmed'],
      ['2027-04-06', 'expired'],
    ]);
  });

  it('respects weekday-based January turnover dates (Jan 4 Monday, Jan 6 Wednesday)', () => {
    expect(latestTermStartOnOrBefore(FIRST_MON_JAN, [2022, 2026], '2027-01-02')).toBe('2023-01-02');
    expect(latestTermStartOnOrBefore(FIRST_MON_JAN, [2022, 2026], '2027-01-04')).toBe('2027-01-04');
    expect(latestTermStartOnOrBefore(FIRST_WED_JAN, [2022, 2026], '2027-01-04')).toBe('2023-01-04');
    expect(latestTermStartOnOrBefore(FIRST_WED_JAN, [2022, 2026], '2027-01-06')).toBe('2027-01-06');

    expect(
      evaluateTurnoverFreshness({
        today: '2027-01-02',
        termStartedOn: '2027-01-04',
        evidenceDate: '2026-12-31',
        hasBaselineComparison: true,
        hasCertifiedWinner: true,
      }),
    ).toEqual({ status: 'current', reason: 'before_turnover' });
  });

  it('preserves review-date protection when an office has no known cycle or term start', () => {
    expect(
      evaluateTurnoverFreshness({
        today: '2027-02-28',
        termStartedOn: null,
        evidenceDate: '2026-12-20',
        hasBaselineComparison: false,
        hasCertifiedWinner: false,
        reviewDate: '2027-03-01',
      }),
    ).toEqual({ status: 'current', reason: 'within_review_window' });

    expect(
      evaluateTurnoverFreshness({
        today: '2027-03-01',
        termStartedOn: null,
        evidenceDate: '2026-12-20',
        hasBaselineComparison: false,
        hasCertifiedWinner: false,
        reviewDate: '2027-03-01',
      }),
    ).toEqual({ status: 'expired', reason: 'review_date_passed' });
  });
});
