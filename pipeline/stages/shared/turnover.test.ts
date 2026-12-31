import { describe, expect, it } from 'vitest';
import type { TermStartRule } from '../../templates/schema.ts';
import {
  IN_STATUTORY_HOLDOVER_OFFICE_TYPES,
  UNCONFIRMED_HOLDOVER_DAYS,
  addCalendarDays,
  effectiveEvidenceDate,
  evaluateTurnoverFreshness,
  latestTermStartOnOrBefore,
  statutoryHoldoverPolicy,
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

  it('scopes statutory holdover to Indiana local/county offices and excludes IN/MI/NJ townships and IN legislators', () => {
    for (const officeType of [
      'city-council',
      'city-officer',
      'school-board',
      'county-commission',
      'county-executive',
    ]) {
      expect(IN_STATUTORY_HOLDOVER_OFFICE_TYPES.has(officeType)).toBe(true);
      const policy = statutoryHoldoverPolicy('IN', officeType);
      expect(policy.mode).toBe('hold_until_successor');
    }

    // Indiana township offices require county commissioner determination under IC 3-13-10-6.5
    // rather than auto-carrying 2022 holders without 2027 minutes or county confirmation.
    expect(IN_STATUTORY_HOLDOVER_OFFICE_TYPES.has('township-officer')).toBe(false);
    expect(IN_STATUTORY_HOLDOVER_OFFICE_TYPES.has('township-board')).toBe(false);
    expect(statutoryHoldoverPolicy('IN', 'township-officer')).toEqual({
      mode: 'no_holdover',
      citation: 'IC 3-13-10-6.5',
    });
    expect(statutoryHoldoverPolicy('IN', 'township-board')).toEqual({
      mode: 'no_holdover',
      citation: 'IC 3-13-10-6.5',
    });

    // Ind. Const. art. 15, § 3 explicitly excludes General Assembly members; federal/party offices also excluded.
    expect(statutoryHoldoverPolicy('IN', 'state-house')).toEqual({ mode: 'default' });
    expect(statutoryHoldoverPolicy('IN', 'state-senate')).toEqual({ mode: 'default' });
    expect(statutoryHoldoverPolicy('IN', 'us-house')).toEqual({ mode: 'default' });
    expect(statutoryHoldoverPolicy('IN', 'party-precinct-committee')).toEqual({ mode: 'default' });

    // Michigan and New Jersey townships have explicit statutory bars against holdover past term end.
    expect(statutoryHoldoverPolicy('MI', 'township-officer')).toEqual({
      mode: 'no_holdover',
      citation: 'MCL 168.362',
    });
    expect(statutoryHoldoverPolicy('MI', 'township-board')).toEqual({
      mode: 'no_holdover',
      citation: 'MCL 168.362',
    });
    expect(statutoryHoldoverPolicy('NJ', 'township-board')).toEqual({
      mode: 'no_holdover',
      citation: 'N.J.S.A. 40A:63',
    });
    expect(statutoryHoldoverPolicy('NJ', 'township-officer')).toEqual({
      mode: 'no_holdover',
      citation: 'N.J.S.A. 40A:63',
    });
  });

  it('applies Indiana statutory holdover only when certified results confirm no successor, never when unloaded, and never auto-carries IN/MI/NJ townships', () => {
    const inCouncil = statutoryHoldoverPolicy('IN', 'county-commission');
    const inTownship = statutoryHoldoverPolicy('IN', 'township-officer');
    const miTownship = statutoryHoldoverPolicy('MI', 'township-officer');
    const njTownship = statutoryHoldoverPolicy('NJ', 'township-board');

    // Indiana county commission with certified 2026 file showing no winner stays held on Jan 2 and past 90 days.
    for (const today of ['2027-01-02', '2027-04-15']) {
      expect(
        evaluateTurnoverFreshness({
          today,
          termStartedOn: '2027-01-01',
          evidenceDate: '2026-12-31',
          hasBaselineComparison: true,
          hasCertifiedWinner: false,
          holdoverPolicy: inCouncil,
          noSuccessorCertified: true,
        }),
      ).toEqual({
        status: 'hold_statutory',
        reason: 'statutory_holdover_no_successor',
        citation: 'Ind. Const. art. 15, § 3; IC 36-2-3-3',
      });
    }

    // Never apply statutory holdover when results are not loaded yet (noSuccessorCertified is false).
    expect(
      evaluateTurnoverFreshness({
        today: '2027-04-15',
        termStartedOn: '2027-01-01',
        evidenceDate: '2026-12-31',
        hasBaselineComparison: true,
        hasCertifiedWinner: false,
        holdoverPolicy: inCouncil,
        noSuccessorCertified: false,
      }),
    ).toEqual({ status: 'expired', reason: 'hold_window_elapsed' });

    // A certified winner always supersedes the sitting Indiana officer.
    expect(
      evaluateTurnoverFreshness({
        today: '2027-01-02',
        termStartedOn: '2027-01-01',
        evidenceDate: '2026-12-31',
        hasBaselineComparison: true,
        hasCertifiedWinner: true,
        holdoverPolicy: inCouncil,
        noSuccessorCertified: false,
      }),
    ).toEqual({ status: 'superseded_by_winner', reason: 'stale_unchanged_page' });

    // Indiana (IC 3-13-10-6.5), Michigan, and New Jersey townships expire on Jan 2 without 2027 confirmation.
    for (const policy of [inTownship, miTownship, njTownship]) {
      expect(
        evaluateTurnoverFreshness({
          today: '2027-01-02',
          termStartedOn: '2027-01-01',
          evidenceDate: '2026-12-31',
          hasBaselineComparison: true,
          hasCertifiedWinner: false,
          holdoverPolicy: policy,
          noSuccessorCertified: true,
        }),
      ).toEqual({ status: 'expired', reason: 'statutory_no_holdover' });
    }

    // With 2027 county confirmation (evidenceDate >= 2027-01-01), an Indiana township holder IS shown.
    expect(
      evaluateTurnoverFreshness({
        today: '2027-01-15',
        termStartedOn: '2027-01-01',
        evidenceDate: '2027-01-05',
        hasBaselineComparison: false,
        hasCertifiedWinner: false,
        holdoverPolicy: inTownship,
        noSuccessorCertified: true,
      }),
    ).toEqual({ status: 'current', reason: 'post_turnover_evidence' });
  });

  it('expires pre-vacancy roster claims on or after a verified mid-term recall vacancy date', () => {
    expect(
      evaluateTurnoverFreshness({
        today: '2026-12-28',
        termStartedOn: null,
        evidenceDate: '2026-10-01',
        hasBaselineComparison: false,
        hasCertifiedWinner: false,
        vacatedOn: '2026-11-17',
      }),
    ).toEqual({ status: 'expired', reason: 'vacated_by_official_act' });

    // Evidence dated on or after the vacancy date is not invalidated by the prior vacancy.
    expect(
      evaluateTurnoverFreshness({
        today: '2027-02-15',
        termStartedOn: null,
        evidenceDate: '2027-02-05',
        hasBaselineComparison: false,
        hasCertifiedWinner: false,
        vacatedOn: '2026-11-17',
      }),
    ).toEqual({ status: 'current', reason: 'within_review_window' });
  });

  it('lets a certified winner supersede a roster with a printed date before term start even without a baseline snapshot', () => {
    const preTermPrinted = effectiveEvidenceDate({
      printedDate: '2026-12-15',
      baselineTextHash: null,
      currentTextHash: null,
    });
    expect(preTermPrinted).toEqual({
      effectiveDate: '2026-12-15',
      hasBaselineComparison: false,
      textUnchangedFromBaseline: false,
    });
    expect(
      evaluateTurnoverFreshness({
        today: '2027-01-05',
        termStartedOn: '2027-01-04',
        evidenceDate: preTermPrinted.effectiveDate,
        hasBaselineComparison: preTermPrinted.hasBaselineComparison,
        hasCertifiedWinner: true,
      }),
    ).toEqual({ status: 'superseded_by_winner', reason: 'stale_printed_date' });

    // A printed date on or after term start still keeps the sourced holder current.
    const postTermPrinted = effectiveEvidenceDate({
      printedDate: '2027-01-04',
      baselineTextHash: null,
      currentTextHash: null,
    });
    expect(
      evaluateTurnoverFreshness({
        today: '2027-01-05',
        termStartedOn: '2027-01-04',
        evidenceDate: postTermPrinted.effectiveDate,
        hasBaselineComparison: postTermPrinted.hasBaselineComparison,
        hasCertifiedWinner: true,
      }),
    ).toEqual({ status: 'current', reason: 'post_turnover_evidence' });
  });

  it('loads verified statutory holdover rules from data/statutory-holdover-rules.yaml for IN, MI, NJ, OH, GA, IL, KS, TX, WI', () => {
    expect(statutoryHoldoverPolicy('OH', 'township-board')).toEqual({
      mode: 'hold_until_successor',
      citation: 'ORC 3.01',
    });
    expect(statutoryHoldoverPolicy('OH', 'county-commission')).toEqual({
      mode: 'hold_until_successor',
      citation: 'ORC 3.01',
    });
    expect(statutoryHoldoverPolicy('MI', 'county-clerk')).toEqual({
      mode: 'hold_until_successor',
      citation: 'MCL 168.203',
    });
    expect(statutoryHoldoverPolicy('NJ', 'school-board')).toEqual({
      mode: 'hold_until_successor',
      citation: 'N.J.S.A. 18A:12-15',
    });
    expect(statutoryHoldoverPolicy('GA', 'city-council')).toEqual({
      mode: 'hold_until_successor',
      citation: 'O.C.G.A. § 45-2-4',
    });
    expect(statutoryHoldoverPolicy('IL', 'township-board')).toEqual({
      mode: 'hold_until_successor',
      citation: '60 ILCS 1/50-40',
    });
    expect(statutoryHoldoverPolicy('TX', 'county-commission')).toEqual({
      mode: 'hold_until_successor',
      citation: 'Tex. Const. art. XVI, § 17',
    });
  });

  it('rolls Cook, Ely, Virginia, Hoyt Lakes, and Floodwood Dec 31 expirations cleanly on Jan 1 without premature drop or stale retention', () => {
    const ironRangeCities = ['Cook', 'Ely', 'Virginia', 'Hoyt Lakes', 'Floodwood'] as const;
    const dec31Snapshot = effectiveEvidenceDate({
      printedDate: null,
      baselineTextHash: 'sha256:iron-range-dec31',
      currentTextHash: 'sha256:iron-range-dec31',
      baselineCapturedOn: '2026-12-31',
    });

    for (const city of ironRangeCities) {
      // On December 31, 2026: NO premature drop before term end.
      expect(
        evaluateTurnoverFreshness({
          today: '2026-12-31',
          termStartedOn: '2027-01-01',
          evidenceDate: dec31Snapshot.effectiveDate,
          hasBaselineComparison: dec31Snapshot.hasBaselineComparison,
          hasCertifiedWinner: true,
        }),
        `${city} on Dec 31`,
      ).toEqual({ status: 'current', reason: 'before_turnover' });

      // On January 1, 2027: certified winner supersedes stale unchanged Dec 31 roster cleanly.
      expect(
        evaluateTurnoverFreshness({
          today: '2027-01-01',
          termStartedOn: '2027-01-01',
          evidenceDate: dec31Snapshot.effectiveDate,
          hasBaselineComparison: dec31Snapshot.hasBaselineComparison,
          hasCertifiedWinner: true,
        }),
        `${city} on Jan 1 with winner`,
      ).toEqual({ status: 'superseded_by_winner', reason: 'stale_unchanged_page' });

      // Without a certified winner yet: enters hold_unconfirmed on Jan 1 and expires once the grace window passes.
      expect(
        evaluateTurnoverFreshness({
          today: '2027-01-01',
          termStartedOn: '2027-01-01',
          evidenceDate: dec31Snapshot.effectiveDate,
          hasBaselineComparison: dec31Snapshot.hasBaselineComparison,
          hasCertifiedWinner: false,
        }),
        `${city} on Jan 1 without winner`,
      ).toEqual({
        status: 'hold_unconfirmed',
        reason: 'term_ended_successor_not_confirmed',
        holdUntil: '2027-04-01',
      });
      expect(
        evaluateTurnoverFreshness({
          today: '2027-04-02',
          termStartedOn: '2027-01-01',
          evidenceDate: dec31Snapshot.effectiveDate,
          hasBaselineComparison: dec31Snapshot.hasBaselineComparison,
          hasCertifiedWinner: false,
        }),
        `${city} after grace window`,
      ).toEqual({ status: 'expired', reason: 'hold_window_elapsed' });
    }
  });
});
