import { BOfficeholderSchema, BResultSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { tallyToResult } from '../state-results/aggregate.ts';
import type { ContestTally } from '../state-results/types.ts';
import {
  MN_IRON_RANGE_DEC31_CITIES,
  applyWriteInTieGuardToTally,
  evaluateEaglesNestOfficerTransition,
  evaluateMnCityDec31Handover,
  evaluateWriteInTieContest,
  preserveIncumbentOnOtherRaceLoss,
} from './mn-iron-range-guards.ts';

describe('Eagles Nest Township Jan 1/3/4 officer transitions and write-in coin-toss tie guard', () => {
  it('enforces Jan 1 clerk and Jan 3/4 treasurer transitions without dropping sitting officers on hiring vote alone', () => {
    // Before Jan 1: Nov 18 hiring vote does NOT end prior elected clerk early.
    const clerkBeforeJan1 = evaluateEaglesNestOfficerTransition({
      role: 'clerk',
      today: '2026-12-31',
      optionBPassedOn: '2026-11-03',
      hireVoteDate: '2026-11-18',
      effectiveDate: '2027-01-01',
      priorIncumbentName: 'Alice Peterson',
      hiredName: 'Brenda Larson',
      deputyName: 'Brenda Larson',
      priorDepartureConfirmed: false,
      qualificationConfirmed: false,
    });
    expect(clerkBeforeJan1).toMatchObject({
      status: 'prior_incumbent_active',
      excludeDeputyFromElected: true,
      requiresIdentityReview: false,
      activeElectedIncumbent: 'Alice Peterson',
    });

    // On Jan 1 before departure/qualification confirmed: held pending verification.
    const clerkOnJan1Unconfirmed = evaluateEaglesNestOfficerTransition({
      role: 'clerk',
      today: '2027-01-01',
      optionBPassedOn: '2026-11-03',
      hireVoteDate: '2026-11-18',
      effectiveDate: '2027-01-01',
      priorIncumbentName: 'Alice Peterson',
      hiredName: 'Brenda Larson',
      deputyName: 'Brenda Larson',
      priorDepartureConfirmed: false,
      qualificationConfirmed: false,
    });
    expect(clerkOnJan1Unconfirmed.status).toBe('transition_pending_verification');

    // On Jan 1 once departure and qualification are confirmed: transitioned cleanly to appointed.
    const clerkConfirmed = evaluateEaglesNestOfficerTransition({
      role: 'clerk',
      today: '2027-01-01',
      optionBPassedOn: '2026-11-03',
      hireVoteDate: '2026-11-18',
      effectiveDate: '2027-01-01',
      priorIncumbentName: 'Alice Peterson',
      hiredName: 'Brenda Larson',
      deputyName: 'Brenda Larson',
      priorDepartureConfirmed: true,
      qualificationConfirmed: true,
    });
    expect(clerkConfirmed).toMatchObject({
      status: 'transitioned_to_appointed',
      activeElectedIncumbent: null,
    });

    // Treasurer: deputy appointment runs through Jan 3 (excluded from elected placements);
    // hire effective Jan 4 with a different spelling than deputy triggers identity review!
    const treasurerOnJan3 = evaluateEaglesNestOfficerTransition({
      role: 'treasurer',
      today: '2027-01-03',
      optionBPassedOn: '2026-11-03',
      hireVoteDate: '2026-11-23',
      effectiveDate: '2027-01-04',
      deputyUntilDate: '2027-01-03',
      priorIncumbentName: 'Charles Olson',
      hiredName: 'Dianne Novak',
      deputyName: 'Diane Novak',
      priorDepartureConfirmed: true,
      qualificationConfirmed: true,
    });
    expect(treasurerOnJan3).toMatchObject({
      status: 'prior_incumbent_active',
      excludeDeputyFromElected: true,
      requiresIdentityReview: true,
    });

    const treasurerOnJan4SpellingMismatch = evaluateEaglesNestOfficerTransition({
      role: 'treasurer',
      today: '2027-01-04',
      optionBPassedOn: '2026-11-03',
      hireVoteDate: '2026-11-23',
      effectiveDate: '2027-01-04',
      deputyUntilDate: '2027-01-03',
      priorIncumbentName: 'Charles Olson',
      hiredName: 'Dianne Novak',
      deputyName: 'Diane Novak',
      priorDepartureConfirmed: true,
      qualificationConfirmed: true,
    });
    expect(treasurerOnJan4SpellingMismatch).toMatchObject({
      status: 'transition_pending_verification',
      requiresIdentityReview: true,
      reason: 'deputy_and_hire_spelling_mismatch',
    });
  });

  it('holds tied write-in contests open until a certified coin-toss / lot outcome resolves them', () => {
    const baseTally: ContestTally = {
      contestName: 'Eagles Nest Township Supervisor Seat A',
      jurisdictionText: 'St. Louis',
      districtText: 'Seat A',
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 1,
      candidates: [
        { name: 'Evan Holm', partyText: null, votes: 4, writeIn: true },
        { name: 'Fiona Berg', partyText: null, votes: 4, writeIn: true },
      ],
      writeInTotal: 23,
    };

    // Before coin toss: held open with tie_lot_pending and zero winners in BResult.
    const unresolved = evaluateWriteInTieContest({
      seatLabel: 'Supervisor A',
      totalWriteInVotes: 31,
      candidates: [
        { name: 'Evan Holm', votes: 4 },
        { name: 'Fiona Berg', votes: 4 },
      ],
    });
    expect(unresolved).toMatchObject({
      status: 'tie_lot_pending',
      holdWinner: true,
      certifiedWinner: null,
      tiedNames: ['Evan Holm', 'Fiona Berg'],
    });

    const heldTally = applyWriteInTieGuardToTally(baseTally, unresolved);
    expect(heldTally.holdWinner).toBe(true);
    expect(heldTally.certifiedWinners).toBeUndefined();

    const heldResult = tallyToResult({
      tally: heldTally,
      officeSlug: 'mn-eagles-nest-township-board-of-supervisors',
      officeSeats: 1,
      magnitude: 1,
      electionKey: 'mn-eagles-nest-township-board-of-supervisors|2026-11-03|general|',
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: 'https://www.eaglesnestmn.gov/election-information',
      checkedAt: '2026-12-29T00:00:00.000Z',
    });
    expect('skipped' in heldResult).toBe(false);
    if (!('skipped' in heldResult)) {
      expect(heldResult.winner_votes).toBeNull();
      expect((heldResult.candidates ?? []).every((c) => !c.winner)).toBe(true);
    }

    // After certified coin toss names Fiona Berg: winner is emitted cleanly.
    const resolvedA = evaluateWriteInTieContest({
      seatLabel: 'Supervisor A',
      totalWriteInVotes: 31,
      candidates: [
        { name: 'Evan Holm', votes: 4 },
        { name: 'Fiona Berg', votes: 4 },
      ],
      lotResolution: {
        method: 'coin_toss',
        winnerName: 'Fiona Berg',
        certifiedOn: '2026-11-06',
        acceptanceAndOathConfirmed: true,
      },
    });
    expect(resolvedA).toMatchObject({
      status: 'certified_winner',
      holdWinner: false,
      certifiedWinner: 'Fiona Berg',
    });
    const resolvedTally = applyWriteInTieGuardToTally(baseTally, resolvedA);
    expect(resolvedTally.holdWinner).toBe(false);
    expect(resolvedTally.certifiedWinners).toEqual(['Fiona Berg']);

    // Seat D disqualification tie-break where directory still marks D vacant: hold pending oath!
    const resolvedDPendingOath = evaluateWriteInTieContest({
      seatLabel: 'Supervisor D',
      totalWriteInVotes: 26,
      candidates: [
        { name: 'Fiona Berg', votes: 4 },
        { name: 'Alice Peterson', votes: 4 },
      ],
      lotResolution: {
        method: 'other_seat_disqualification',
        winnerName: 'Alice Peterson',
        certifiedOn: '2026-11-06',
        acceptanceAndOathConfirmed: false,
      },
      rosterMarksVacant: true,
    });
    expect(resolvedDPendingOath).toMatchObject({
      status: 'tie_resolved_pending_oath',
      holdWinner: true,
      certifiedWinner: 'Alice Peterson',
    });
  });
});

describe('Chisholm councilor retention guard on mayoral loss', () => {
  it('NEVER terminates an incumbent existing unexpired council seat when they lose a race for Mayor', () => {
    const councilHolder = BOfficeholderSchema.parse({
      source_key: 'mn-chisholm-city-council|person:councilor-2028',
      office_key: 'mn-chisholm-city-council',
      person_key: 'person:councilor-2028',
      seat_label: null,
      since: '2025-01-06',
      until: '2028-12-31',
      seat_up_next: false,
      not_running: null,
      term_limited: null,
      cash_on_hand_cents: null,
      cash_as_of: null,
      cash_source_url: null,
      field_meta: {},
    });

    const mayorResult = BResultSchema.parse({
      source_key: 'mn-chisholm-city-mayor|2026-11-03|general|',
      office_key: 'mn-chisholm-city-mayor',
      election_key: 'mn-chisholm-city-mayor|2026-11-03|general|',
      election_date: '2026-11-03',
      kind: 'general',
      party: null,
      turnout_class: 'midterm_general',
      total_votes: 1871,
      winner_votes: 960,
      margin_votes: 59,
      contested: true,
      candidates: [
        { name: 'George Novak', party: null, votes: 960, winner: true },
        { name: 'Hannah Lind', party: null, votes: 901, winner: false },
      ],
      certified: true,
      source_url: 'https://www.ci.chisholm.mn.us/elected-officials',
      checked_at: '2026-12-29T00:00:00.000Z',
    });

    const outcome = preserveIncumbentOnOtherRaceLoss({
      holder: councilHolder,
      holderName: 'Hannah Lind',
      otherOfficeResult: mayorResult,
    });

    expect(outcome).toMatchObject({
      councilSeatPreserved: true,
      terminated: false,
      reason: 'defeated_in_other_race_does_not_vacate_current_seat',
    });
    expect(outcome.holder.until).toBe('2028-12-31');
  });
});

describe('Cook, Ely, Virginia, Hoyt Lakes, and Floodwood Dec 31 expirations and Jan handover checks', () => {
  it('rolls Dec 31, 2026 terms cleanly on Jan 1 without premature drop on Dec 31 or stale retention after handover', () => {
    expect(MN_IRON_RANGE_DEC31_CITIES.map((c) => c.city)).toEqual([
      'Cook',
      'Ely',
      'Virginia',
      'Hoyt Lakes',
      'Floodwood',
    ]);

    for (const spec of MN_IRON_RANGE_DEC31_CITIES) {
      // On December 31, 2026: seat MUST remain current (zero premature drop!).
      const onDec31 = evaluateMnCityDec31Handover({
        city: spec.city,
        role: 'city-council',
        printedTermEnd: '2026-12-31',
        today: '2026-12-31',
        handoverDate: '2027-01-01',
        rosterBaselineHash: 'sha256:dec31',
        rosterCurrentHash: 'sha256:dec31',
        baselineCapturedOn: '2026-12-31',
        hasCertifiedWinner: true,
      });
      expect(onDec31.decision, `${spec.city} Dec 31`).toEqual({
        status: 'current',
        reason: 'before_turnover',
      });

      // On January 1, 2027 with certified winner and unchanged Dec 31 page: superseded cleanly (no stale retention!).
      const onJan1Superseded = evaluateMnCityDec31Handover({
        city: spec.city,
        role: 'city-council',
        printedTermEnd: '2026-12-31',
        today: '2027-01-01',
        handoverDate: '2027-01-01',
        rosterBaselineHash: 'sha256:dec31',
        rosterCurrentHash: 'sha256:dec31',
        baselineCapturedOn: '2026-12-31',
        hasCertifiedWinner: true,
      });
      expect(onJan1Superseded.decision, `${spec.city} Jan 1`).toEqual({
        status: 'superseded_by_winner',
        reason: 'stale_unchanged_page',
      });

      // Continuing December 31, 2028 term stays current across January 1 and January 4 handover.
      const continuing2028 = evaluateMnCityDec31Handover({
        city: spec.city,
        role: 'city-council',
        printedTermEnd: '2028-12-31',
        today: '2027-01-04',
        handoverDate: '2027-01-01',
        rosterBaselineHash: 'sha256:dec31',
        rosterCurrentHash: 'sha256:dec31',
        baselineCapturedOn: '2026-12-31',
        hasCertifiedWinner: true,
      });
      expect(continuing2028.decision.status, `${spec.city} 2028 term`).toBe('current');
      expect(continuing2028.isExpiringCohort).toBe(false);
    }

    // Virginia unusual Dec 31, 2029 expiration is flagged for 4-year stagger verification.
    const virginia2029 = evaluateMnCityDec31Handover({
      city: 'Virginia',
      role: 'city-council',
      printedTermEnd: '2029-12-31',
      today: '2027-01-04',
      rosterBaselineHash: 'sha256:dec31',
      rosterCurrentHash: 'sha256:dec31',
      baselineCapturedOn: '2026-12-31',
      hasCertifiedWinner: false,
    });
    expect(virginia2029.requiresStaggerVerification).toBe(true);
    expect(virginia2029.decision.status).toBe('current');

    // Floodwood separately elected voting city clerk stays distinct from the council pool.
    const floodwoodClerk = evaluateMnCityDec31Handover({
      city: 'Floodwood',
      role: 'city-clerk',
      printedTermEnd: '2026-12-31',
      today: '2027-01-01',
      rosterBaselineHash: 'sha256:dec31',
      rosterCurrentHash: 'sha256:dec31',
      baselineCapturedOn: '2026-12-31',
      hasCertifiedWinner: false,
    });
    expect(floodwoodClerk.separateFromCouncilPool).toBe(true);
    expect(floodwoodClerk.decision.status).toBe('hold_unconfirmed');
  });
});
