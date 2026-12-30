import { describe, expect, it } from 'vitest';
import {
  appointmentLookupQueueFromPaWriteIns,
  classifyRawAcceptanceStatus,
  filterServablePaWriteInAwards,
  historicalDeclinedPaWriteInAwards,
  joinPaWriteInAcceptanceStatus,
  normalizeDauphinPrecinct,
  normalizePaBoardRole,
  parsePaAcceptanceStatusCsv,
} from './pa-writein-acceptance.ts';
import type { PaWriteInAwardInput } from './pa-writein-acceptance.ts';

describe('Pennsylvania Dauphin write-in acceptance-status gate', () => {
  it('parses independent acceptance status CSV and classifies all status categories cleanly', () => {
    const csv = [
      'county,office,precinct_as_printed,status,page,line',
      'Dauphin,Judge of Election,Sampleburg 1st Ward 1st Precinct,accepted (write-in),4,11',
      'Dauphin,Majority Inspector,Sampleburg 1st Ward 2nd Precinct,declined,4,15',
      'Dauphin,Minority Inspector,Sampleburg 2nd Ward 1st Precinct,"winner, no mark (on the ballot)",5,8',
      'Dauphin,Judge of Election,Oakville Township 1st Precinct,no winner,6,3',
    ].join('\n');

    const rows = parsePaAcceptanceStatusCsv(csv);
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => r.acceptanceStatus)).toEqual([
      'accepted',
      'declined',
      'unmarked_ballot_winner',
      'no_winner',
    ]);
    expect(rows[0]).toMatchObject({
      county: 'Dauphin',
      role: 'judge',
      precinctKey: 'SAMPLEBURG 1 1',
      page: 4,
      line: 11,
    });
    expect(normalizeDauphinPrecinct('Sampleburg 1st Ward 2nd Precinct')).toBe('SAMPLEBURG 1 2');
    expect(normalizePaBoardRole('Insepctor of Elections')).toBe('inspector');
    expect(classifyRawAcceptanceStatus('unrecognized marker')).toBe('unknown');
  });

  it('separates accepted, declined, unmarked_ballot_winner, no_winner, and duplicate_role_conflict_hold while enforcing all seating and non-vacancy invariants', () => {
    const statusCsv = [
      'county,office,precinct_as_printed,status,page,line',
      'Dauphin,Judge of Election,Mapleton 1st Ward 1st Precinct,accepted (write-in),2,11',
      'Dauphin,Majority Inspector,Mapleton 1st Ward 2nd Precinct,declined,2,16',
      'Dauphin,Judge of Election,Cedar Township 1st Precinct,accepted (write-in),3,21',
      'Dauphin,Majority Inspector,Cedar Township 1st Precinct,accepted (write-in),3,22',
      'Dauphin,Minority Inspector,Pine Borough 1st Precinct,"winner, no mark (on the ballot)",4,9',
      'Dauphin,Judge of Election,Riverview Township 2nd Precinct,no winner,5,5',
      'Dauphin,Majority Inspector,Birch Borough 1st Precinct,accepted (write-in),6,12',
    ].join('\n');
    const statusRows = parsePaAcceptanceStatusCsv(statusCsv);

    // Strictly invented fixture names (zero real people).
    const awards: PaWriteInAwardInput[] = [
      // 1. Clean accepted write-in winner -> eligible to seat.
      {
        awardId: 'dauphin-accepted-1',
        county: 'Dauphin',
        precinctRaw: 'Mapleton 1st Ward 1st Precinct',
        role: 'judge',
        winnerName: 'Jordan Example',
        status: 'certified_writein_winner',
        page: 2,
        line: 10,
        electionDate: '2025-11-04',
      },
      // 2. Declined write-in winner -> preserved historically, NEVER seated, NEVER vacancy.
      {
        awardId: 'dauphin-declined-1',
        county: 'Dauphin',
        precinctRaw: 'Mapleton 1st Ward 2nd Precinct',
        role: 'majority_inspector',
        winnerName: 'Casey Sample',
        status: 'certified_writein_winner',
        page: 2,
        line: 15,
        electionDate: '2025-11-04',
      },
      // 3 & 4. Same person awarded TWO roles in Cedar Township 1st Precinct ->
      // duplicate_role_conflict_hold EVEN THOUGH BOTH rows are marked accepted!
      {
        awardId: 'dauphin-dup-judge',
        county: 'Dauphin',
        precinctRaw: 'Cedar Township 1st Precinct',
        role: 'judge',
        winnerName: 'Morgan Placeholder',
        status: 'certified_writein_winner',
        page: 3,
        line: 20,
        electionDate: '2025-11-04',
      },
      {
        awardId: 'dauphin-dup-inspector',
        county: 'Dauphin',
        precinctRaw: 'Cedar Township 1st Precinct',
        role: 'majority_inspector',
        winnerName: 'Morgan Placeholder',
        status: 'certified_writein_winner',
        page: 3,
        line: 21,
        electionDate: '2025-11-04',
      },
      // 5. Unmarked ballot winner -> distinct category reconciled via base ballot canvass.
      {
        awardId: 'dauphin-ballot-1',
        county: 'Dauphin',
        precinctRaw: 'Pine Borough 1st Precinct',
        role: 'minority_inspector',
        winnerName: 'Taylor Fixture',
        status: 'prior_on_ballot',
        page: 4,
        line: 8,
        electionDate: '2025-11-04',
      },
      // 6. Explicit no-winner row -> NEVER establishes a current vacancy; schedules appointment lookup.
      {
        awardId: 'dauphin-nowinner-1',
        county: 'Dauphin',
        precinctRaw: 'Riverview Township 2nd Precinct',
        role: 'judge',
        winnerName: null,
        status: 'no_winner',
        page: 5,
        line: 4,
        electionDate: '2025-11-04',
      },
      // 7. Incoming prior hold_conflict with accepted status -> acceptance alone NEVER clears hold!
      {
        awardId: 'dauphin-prior-hold-accepted',
        county: 'Dauphin',
        precinctRaw: 'Birch Borough 1st Precinct',
        role: 'majority_inspector',
        winnerName: 'Alex Mockname',
        status: 'hold_conflict',
        conflictReasons: ['other_ballot_role'],
        page: 6,
        line: 11,
        electionDate: '2025-11-04',
      },
    ];

    const result = joinPaWriteInAcceptanceStatus({
      awards,
      statusRows,
      allowPlusOneLineOffset: true,
    });

    expect(result.summary).toEqual({
      totalAwards: 7,
      byCategory: {
        accepted: 1,
        declined: 1,
        unmarked_ballot_winner: 1,
        no_winner: 1,
        duplicate_role_conflict_hold: 3,
        missing_status_hold: 0,
      },
      servableWriteInCount: 1,
      historicalDeclinedCount: 1,
      acceptedWithConflictHoldCount: 3,
      appointmentLookupCount: 2,
      vacancyClaimsEmitted: 0,
    });

    const byId = new Map(result.decisions.map((d) => [d.awardId, d]));

    // Accepted clean row: eligible to seat via write-in acceptance.
    expect(byId.get('dauphin-accepted-1')).toMatchObject({
      category: 'accepted',
      rawAcceptanceStatus: 'accepted',
      canSeatAsServingHolder: true,
      seatingAuthority: 'write_in_acceptance',
      preserveHistoricalAward: true,
      establishesCurrentVacancy: false,
      nextAction: 'eligible_for_serving_holder',
    });

    // Declined row: preserved historically, NEVER seated, NEVER vacancy, schedules appointment lookup.
    expect(byId.get('dauphin-declined-1')).toMatchObject({
      category: 'declined',
      rawAcceptanceStatus: 'declined',
      canSeatAsServingHolder: false,
      seatingAuthority: 'none',
      preserveHistoricalAward: true,
      establishesCurrentVacancy: false,
      nextAction: 'lookup_subsequent_appointment_or_qualification',
    });

    // Duplicate-role conflict rows: acceptance status recorded, yet hold is NEVER cleared.
    for (const conflictId of [
      'dauphin-dup-judge',
      'dauphin-dup-inspector',
      'dauphin-prior-hold-accepted',
    ]) {
      expect(byId.get(conflictId)).toMatchObject({
        category: 'duplicate_role_conflict_hold',
        rawAcceptanceStatus: 'accepted',
        canSeatAsServingHolder: false,
        seatingAuthority: 'none',
        establishesCurrentVacancy: false,
        acceptanceClearedConflict: false,
        nextAction: 'hold_for_manual_conflict_resolution',
      });
    }

    // Unmarked ballot winner: kept separate from write-in acceptance seating.
    expect(byId.get('dauphin-ballot-1')).toMatchObject({
      category: 'unmarked_ballot_winner',
      rawAcceptanceStatus: 'unmarked_ballot_winner',
      canSeatAsServingHolder: false,
      seatingAuthority: 'base_ballot_canvass',
      establishesCurrentVacancy: false,
      nextAction: 'reconcile_with_base_ballot_canvass',
    });

    // No-winner row: NEVER establishes a current vacancy; schedules appointment/qualification lookup.
    expect(byId.get('dauphin-nowinner-1')).toMatchObject({
      category: 'no_winner',
      rawAcceptanceStatus: 'no_winner',
      canSeatAsServingHolder: false,
      seatingAuthority: 'none',
      establishesCurrentVacancy: false,
      nextAction: 'lookup_subsequent_appointment_or_qualification',
    });

    // Servable filter returns ONLY the single clean accepted award.
    const servable = filterServablePaWriteInAwards(result);
    expect(servable.map((d) => d.awardId)).toEqual(['dauphin-accepted-1']);

    // Historical declined awards preserve declined winner for election history only.
    const historicalDeclined = historicalDeclinedPaWriteInAwards(result);
    expect(historicalDeclined.map((d) => d.awardId)).toEqual(['dauphin-declined-1']);

    // Both declined and no_winner route to subsequent appointment/qualification lookup (0 vacancies).
    const lookupQueue = appointmentLookupQueueFromPaWriteIns(result);
    expect(lookupQueue.map((d) => d.awardId)).toEqual(['dauphin-declined-1', 'dauphin-nowinner-1']);
    for (const decision of result.decisions) {
      expect(decision.establishesCurrentVacancy).toBe(false);
    }
  });

  it('fails closed to missing_status_hold when no independent acceptance status row matches', () => {
    const result = joinPaWriteInAcceptanceStatus({
      awards: [
        {
          awardId: 'dauphin-unjoined-1',
          county: 'Dauphin',
          precinctRaw: 'Willow Township 3rd Precinct',
          role: 'judge',
          winnerName: 'Jamie Unverified',
          status: 'certified_writein_winner',
        },
      ],
      statusRows: [],
    });

    expect(result.summary.byCategory.missing_status_hold).toBe(1);
    expect(result.decisions[0]).toMatchObject({
      category: 'missing_status_hold',
      matchedStatusRow: false,
      canSeatAsServingHolder: false,
      establishesCurrentVacancy: false,
      nextAction: 'obtain_independent_acceptance_status',
    });
    expect(filterServablePaWriteInAwards(result)).toHaveLength(0);
  });
});
