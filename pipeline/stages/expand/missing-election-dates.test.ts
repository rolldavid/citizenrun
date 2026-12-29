import { describe, expect, it } from 'vitest';
import {
  evaluateStatutoryCalendarRule,
  resolveMissingElectionDate,
  resolveMissingElectionDatesBatch,
} from './missing-election-dates.ts';
import type {
  CertifiedPriorContest,
  EffectiveCharterRule,
  MissingElectionDateInput,
  RuleApplicabilityProof,
  VerifiedTermRule,
} from './missing-election-dates.ts';

const AS_OF = '2026-12-29';

const CHARTER_PROOF: RuleApplicabilityProof = {
  verified_on: '2026-12-15',
  citation: 'Meadowbrook Charter Art. III, Sec. 4',
  source_url: 'https://meadowbrook.example.invalid/charter/art-3',
  quote:
    'Regular municipal elections are held on the first Tuesday after the first Monday in November.',
};

const SEAT_CLASS_PROOF: RuleApplicabilityProof = {
  verified_on: '2026-12-15',
  citation: 'Meadowbrook Code Sec. 2-10(b)',
  source_url: 'https://meadowbrook.example.invalid/code/2-10',
  quote: 'Group A council seats are elected in presidential election years for four-year terms.',
};

const TERM_4Y: VerifiedTermRule = {
  term_years: 4,
  verified: true,
  citation: 'Meadowbrook Charter Art. III, Sec. 2',
  source_url: 'https://meadowbrook.example.invalid/charter/art-3#term',
  quote: 'Council members serve a term of four years.',
  still_applies_verified_on: '2026-12-15',
};

const FIXED_NOV_CHARTER: EffectiveCharterRule = {
  date_policy: 'fixed_date_rule',
  effective_from: '2018-01-01',
  effective_to: null,
  calendar_rule: { kind: 'november_general' },
  still_applies_proof: CHARTER_PROOF,
  citation: 'Meadowbrook Charter Art. III, Sec. 4',
  source_url: 'https://meadowbrook.example.invalid/charter/art-3',
  quote: 'Regular general elections occur on the November general election day.',
};

const PRIOR_2024_GENERAL: CertifiedPriorContest = {
  contest_key: 'zz-meadowbrook-mayor|2024-11-05|general|',
  election_date: '2024-11-05',
  kind: 'general',
  certified: true,
  is_partial_term: false,
  seats_filled: 1,
  stagger_class: null,
  source_url: 'https://cedar-county.example.invalid/canvass/2024-11-05',
  checked_at: '2026-12-20T12:00:00.000Z',
};

function baseInput(overrides: Partial<MissingElectionDateInput> = {}): MissingElectionDateInput {
  return {
    office_key: 'zz-meadowbrook-mayor',
    state: 'ZZ',
    jurisdiction_key: 'census:990001',
    seats: 1,
    as_of: AS_OF,
    prior_contests: [PRIOR_2024_GENERAL],
    term_rule: TERM_4Y,
    charter_rule: FIXED_NOV_CHARTER,
    stagger_config: null,
    exceptions: [],
    ...overrides,
  };
}

describe('evaluateStatutoryCalendarRule', () => {
  it('computes deterministic statutory calendar days cleanly', () => {
    expect(evaluateStatutoryCalendarRule({ kind: 'november_general' }, 2028)).toBe('2028-11-07');
    expect(evaluateStatutoryCalendarRule({ kind: 'first_tuesday_march' }, 2027)).toBe('2027-03-02');
    expect(evaluateStatutoryCalendarRule({ kind: 'third_tuesday_march' }, 2027)).toBe('2027-03-16');
    expect(
      evaluateStatutoryCalendarRule({ kind: 'fixed_month_day', month: 5, day: 15 }, 2027),
    ).toBe('2027-05-15');
    expect(
      evaluateStatutoryCalendarRule({ kind: 'fixed_month_day', month: 2, day: 30 }, 2027),
    ).toBeNull();
  });
});

describe('resolveMissingElectionDate', () => {
  it('resolves a date conservatively when certified contest, verified term, and effective charter align', () => {
    const result = resolveMissingElectionDate(baseInput());
    expect(result.outcome).toBe('date_resolved');
    if (result.outcome !== 'date_resolved') return;
    expect(result.resolved_date).toBe('2028-11-07');
    expect(result.next_action).toBe('none');
    expect(result.proof.anchor_contest_key).toBe(PRIOR_2024_GENERAL.contest_key);
    expect(result.proof.term_years).toBe(4);
    expect(result.proof.charter_still_applies_verified_on).toBe('2026-12-15');
    expect(result.proof.source_urls).toContain(PRIOR_2024_GENERAL.source_url);
    expect(result.proof.source_urls).toContain(FIXED_NOV_CHARTER.source_url);
  });

  it('advances across multiple full terms when the latest certified anchor is older than one term', () => {
    const result = resolveMissingElectionDate(
      baseInput({
        prior_contests: [
          {
            ...PRIOR_2024_GENERAL,
            contest_key: 'zz-meadowbrook-mayor|2020-11-03|general|',
            election_date: '2020-11-03',
          },
        ],
      }),
    );
    expect(result.outcome).toBe('date_resolved');
    if (result.outcome !== 'date_resolved') return;
    expect(result.resolved_date).toBe('2028-11-07');
  });

  it('resolves a staggered multi-seat class only when seat class proof and matching class anchor exist', () => {
    const staggeredResult = resolveMissingElectionDate(
      baseInput({
        office_key: 'zz-meadowbrook-council-group-a',
        seats: 5,
        prior_contests: [
          {
            ...PRIOR_2024_GENERAL,
            contest_key: 'zz-meadowbrook-council-group-a|2024-11-05|general|',
            seats_filled: 2,
            stagger_class: 'group-a',
          },
        ],
        stagger_config: {
          staggered: true,
          target_seat_class: 'group-a',
          total_classes: 2,
          seat_class_still_applies: true,
          seat_class_proof: SEAT_CLASS_PROOF,
        },
      }),
    );
    expect(staggeredResult.outcome).toBe('date_resolved');
    if (staggeredResult.outcome !== 'date_resolved') return;
    expect(staggeredResult.resolved_date).toBe('2028-11-07');
    expect(staggeredResult.proof.stagger_class).toBe('group-a');
    expect(staggeredResult.proof.seat_class_verified_on).toBe('2026-12-15');
  });

  it('routes local-choice dates and statutory windows to clerk_calendar_check rather than guessing', () => {
    const localChoice = resolveMissingElectionDate(
      baseInput({
        charter_rule: {
          ...FIXED_NOV_CHARTER,
          date_policy: 'local_choice',
          calendar_rule: null,
        },
      }),
    );
    expect(localChoice.outcome).toBe('absence_explained');
    if (localChoice.outcome !== 'absence_explained') return;
    expect(localChoice.reason).toBe('local_choice');
    expect(localChoice.next_action).toBe('clerk_calendar_check');
    expect(localChoice.resolved_date).toBeNull();
    expect(localChoice.proof.citations).toContain(FIXED_NOV_CHARTER.citation);

    const existingSetLocally = resolveMissingElectionDate(
      baseInput({
        charter_rule: null,
        existing_no_date: { reason: 'set_locally', from: null, to: null },
      }),
    );
    expect(existingSetLocally.outcome).toBe('absence_explained');
    if (existingSetLocally.outcome !== 'absence_explained') return;
    expect(existingSetLocally.reason).toBe('local_choice');
    expect(existingSetLocally.next_action).toBe('clerk_calendar_check');

    const statutoryWindow = resolveMissingElectionDate(
      baseInput({
        charter_rule: {
          ...FIXED_NOV_CHARTER,
          date_policy: 'statutory_window',
          calendar_rule: null,
          window: { from: '05-01', to: '06-30' },
        },
      }),
    );
    expect(statutoryWindow.outcome).toBe('absence_explained');
    if (statutoryWindow.outcome !== 'absence_explained') return;
    expect(statutoryWindow.reason).toBe('statutory_window');
    expect(statutoryWindow.next_action).toBe('clerk_calendar_check');
    expect(statutoryWindow.proof.window).toEqual({ from: '05-01', to: '06-30' });
  });

  it('refuses to anchor a regular cycle on a partial-term or special election alone', () => {
    const result = resolveMissingElectionDate(
      baseInput({
        prior_contests: [
          {
            ...PRIOR_2024_GENERAL,
            contest_key: 'zz-meadowbrook-mayor|2025-05-06|special|',
            election_date: '2025-05-06',
            kind: 'special',
            is_partial_term: true,
          },
        ],
      }),
    );
    expect(result.outcome).toBe('absence_explained');
    if (result.outcome !== 'absence_explained') return;
    expect(result.reason).toBe('partial_term_only');
    expect(result.next_action).toBe('seek_full_term_anchor');
  });

  it('refuses to derive a date when prior results are uncertified, term is unverified, or charter lacks applicability proof', () => {
    const uncertified = resolveMissingElectionDate(
      baseInput({
        prior_contests: [{ ...PRIOR_2024_GENERAL, certified: false }],
      }),
    );
    expect(uncertified.outcome).toBe('absence_explained');
    if (uncertified.outcome === 'absence_explained') {
      expect(uncertified.reason).toBe('no_certified_prior_contest');
    }

    const unverifiedTerm = resolveMissingElectionDate(
      baseInput({
        term_rule: { ...TERM_4Y, still_applies_verified_on: null },
      }),
    );
    expect(unverifiedTerm.outcome).toBe('absence_explained');
    if (unverifiedTerm.outcome === 'absence_explained') {
      expect(unverifiedTerm.reason).toBe('unverified_term_length');
    }

    const noCharterProof = resolveMissingElectionDate(
      baseInput({
        charter_rule: { ...FIXED_NOV_CHARTER, still_applies_proof: null },
      }),
    );
    expect(noCharterProof.outcome).toBe('absence_explained');
    if (noCharterProof.outcome === 'absence_explained') {
      expect(noCharterProof.reason).toBe('charter_rule_not_applicable');
    }

    const supersededCharter = resolveMissingElectionDate(
      baseInput({
        charter_rule: { ...FIXED_NOV_CHARTER, superseded_by: 'charter-amendment-2025' },
      }),
    );
    expect(supersededCharter.outcome).toBe('absence_explained');
    if (supersededCharter.outcome === 'absence_explained') {
      expect(supersededCharter.reason).toBe('charter_rule_not_applicable');
    }
  });

  it('refuses to guess when a multi-seat board has partial coverage or unverified stagger class', () => {
    const partUnknown = resolveMissingElectionDate(
      baseInput({
        seats: 5,
        prior_contests: [{ ...PRIOR_2024_GENERAL, seats_filled: 2 }],
        stagger_config: null,
      }),
    );
    expect(partUnknown.outcome).toBe('absence_explained');
    if (partUnknown.outcome === 'absence_explained') {
      expect(partUnknown.reason).toBe('part_unknown');
      expect(partUnknown.next_action).toBe('verify_stagger_schedule');
    }

    const missingSeatClassProof = resolveMissingElectionDate(
      baseInput({
        seats: 5,
        stagger_config: {
          staggered: true,
          target_seat_class: 'group-a',
          total_classes: 2,
          seat_class_still_applies: true,
          seat_class_proof: null,
        },
      }),
    );
    expect(missingSeatClassProof.outcome).toBe('absence_explained');
    if (missingSeatClassProof.outcome === 'absence_explained') {
      expect(missingSeatClassProof.reason).toBe('seat_class_not_verified');
    }
  });

  it('stops date projection when a subsequent redistricting, charter, or abolition exception invalidates the prior cycle', () => {
    const redistricted = resolveMissingElectionDate(
      baseInput({
        exceptions: [
          {
            kind: 'redistricting_reset',
            effective_on: '2025-07-01',
            invalidates_prior_cycle: true,
            citation: 'Meadowbrook Ordinance 2025-19',
            source_url: 'https://meadowbrook.example.invalid/ordinances/2025-19',
            quote: 'All council seats stand for election under the new ward map.',
          },
        ],
      }),
    );
    expect(redistricted.outcome).toBe('absence_explained');
    if (redistricted.outcome === 'absence_explained') {
      expect(redistricted.reason).toBe('exception_invalidated_cycle');
      expect(redistricted.next_action).toBe('verify_post_exception_schedule');
      expect(redistricted.proof.exception_kind).toBe('redistricting_reset');
    }

    const abolished = resolveMissingElectionDate(
      baseInput({
        exceptions: [
          {
            kind: 'office_abolished',
            effective_on: '2026-01-01',
            invalidates_prior_cycle: true,
            citation: 'Meadowbrook Charter Amendment 2025-04',
            source_url: 'https://meadowbrook.example.invalid/charter/2025-04',
            quote: 'The office of village collector is abolished effective January 1, 2026.',
          },
        ],
      }),
    );
    expect(abolished.outcome).toBe('absence_explained');
    if (abolished.outcome === 'absence_explained') {
      expect(abolished.reason).toBe('exception_invalidated_cycle');
      expect(abolished.next_action).toBe('confirm_office_abolition');
    }
  });

  it('counts dates_resolved separately from absences_explained in batch summaries', () => {
    const summary = resolveMissingElectionDatesBatch([
      baseInput({ office_key: 'zz-meadowbrook-mayor' }),
      baseInput({
        office_key: 'zz-meadowbrook-select-board',
        charter_rule: { ...FIXED_NOV_CHARTER, date_policy: 'local_choice', calendar_rule: null },
      }),
      baseInput({
        office_key: 'zz-meadowbrook-treasurer',
        prior_contests: [],
      }),
    ]);

    expect(summary.total).toBe(3);
    expect(summary.dates_resolved).toBe(1);
    expect(summary.absences_explained).toBe(2);
    expect(summary.dates_resolved + summary.absences_explained).toBe(summary.total);
    expect(summary.routed_to_clerk_calendar_check).toBe(1);
    expect(summary.by_absence_reason.local_choice).toBe(1);
    expect(summary.by_absence_reason.no_certified_prior_contest).toBe(1);
  });
});
