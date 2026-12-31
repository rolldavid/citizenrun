import { describe, expect, it } from 'vitest';
import {
  classifyPulaskiHistoricalTermCheck,
  evaluateArBodyCollision,
  evaluateArDistrictSeparationVote,
  LR_CITY_EXPLICIT_2028_ELECTION_DATE,
  normalizeArBoardProfileName,
  reconcileLittleRockCityDirectors,
  reconcileLrsdBoardTransition,
} from './ar-little-rock-versioning.ts';

describe('CR-63: Little Rock school-zone reorganization and city director versioning', () => {
  it('strips trailing academic credentials while preserving suffixes and ordered full names', () => {
    expect(normalizeArBoardProfileName('Alex Rivera, Ph.D.')).toBe('alex rivera');
    expect(normalizeArBoardProfileName('Jordan Patel, Ed.D.')).toBe('jordan patel');
    expect(normalizeArBoardProfileName('Morgan Chen Jr., Esq.')).toBe('morgan chen jr');
  });

  it('supersedes all 9 historical LRSD zones, invalidates 6 future end years, blocks zone-number carryover, and confirms 7 sworn zones', () => {
    const historicalZones = [
      { zone: 1, holderName: 'Taylor Brooks', priorEndYear: 2026 },
      { zone: 2, holderName: 'Casey Nguyen', priorEndYear: 2028 },
      { zone: 3, holderName: 'Riley Morales', priorEndYear: 2028 },
      { zone: 4, holderName: 'Quinn Foster', priorEndYear: 2026 },
      { zone: 5, holderName: 'Avery Collins', priorEndYear: 2028 },
      { zone: 6, holderName: 'Jamie Delgado', priorEndYear: 2028 },
      { zone: 7, holderName: 'Skyler Alvarez', priorEndYear: 2026 },
      { zone: 8, holderName: 'Cameron Ellis', priorEndYear: 2028 },
      { zone: 9, holderName: 'Rowan Becker', priorEndYear: 2028 },
    ];

    const swornDirectors = [
      {
        zone: 1,
        holderName: 'Alex Rivera',
        endYear: 2028,
        candidateCountInSlate: 1,
        rosterName: 'Alex Rivera, Ph.D.',
      },
      {
        zone: 2,
        holderName: 'Jordan Patel',
        endYear: 2028,
        candidateCountInSlate: 1,
        rosterName: 'Jordan Patel',
      },
      {
        zone: 3,
        holderName: 'Morgan Chen',
        endYear: 2028,
        candidateCountInSlate: 2,
        rosterName: 'Morgan Chen',
        leadingOfficialSummaryName: 'Morgan Chen',
      },
      {
        zone: 4,
        holderName: 'Peyton Navarro',
        endYear: 2030,
        candidateCountInSlate: 2,
        rosterName: 'Peyton Navarro',
        leadingOfficialSummaryName: 'Peyton Navarro',
      },
      {
        zone: 5,
        holderName: 'Sage Whitaker',
        endYear: 2030,
        candidateCountInSlate: 1,
        rosterName: 'Sage Whitaker',
      },
      {
        zone: 6,
        holderName: 'Hayden Ortiz',
        endYear: 2030,
        candidateCountInSlate: 1,
        rosterName: 'Hayden Ortiz',
      },
      {
        zone: 7,
        holderName: 'Reese Bennett',
        endYear: 2030,
        candidateCountInSlate: 1,
        rosterName: 'Reese Bennett',
      },
    ];

    const result = reconcileLrsdBoardTransition({
      transitionConfirmed: true,
      transitionDate: '2026-03-20',
      transitionYear: 2026,
      historicalZones,
      swornDirectors,
    });

    expect(result.reviewIssues).toEqual([]);
    expect(result.historicalZones).toHaveLength(9);
    expect(result.historicalZones.map((z) => z.status)).toEqual(Array(9).fill('superseded'));
    expect(result.historicalZones.map((z) => z.carriedOverToReusedZone)).toEqual(
      Array(9).fill(false),
    );
    expect(result.invalidatedFutureEndYearsCount).toBe(6);

    expect(result.currentZones).toHaveLength(7);
    expect(result.singleCandidateZoneCount).toBe(5);
    expect(result.contestedZoneCount).toBe(2);
    expect(result.currentZones.every((z) => z.status === 'confirmed')).toBe(true);
    expect(result.currentZones.map((z) => z.endDateDerived)).toEqual(Array(7).fill(false));
    expect(result.currentZones.map((z) => z.carriedOverFromOldZone)).toEqual(Array(7).fill(false));
    expect(result.currentZones.slice(0, 3).map((z) => z.endYear)).toEqual([2028, 2028, 2028]);
    expect(result.currentZones.slice(3).map((z) => z.endYear)).toEqual([2030, 2030, 2030, 2030]);
  });

  it('reconciles all 10 Little Rock City Director positions, isolates Ward 5 no_contest_hold, and tracks the 4 explicit 2028-11-07 slots', () => {
    const reconciled = reconcileLittleRockCityDirectors([
      {
        slotKind: 'ward',
        slotNumber: 1,
        earlierEndYear: 2026,
        rosterHolderName: 'Alex Rivera',
        drawLineCount: 2,
        resultLineCount: 2,
      },
      {
        slotKind: 'ward',
        slotNumber: 2,
        earlierEndYear: 2026,
        rosterHolderName: 'Jordan Patel',
        drawLineCount: 5,
        resultLineCount: 5,
      },
      {
        slotKind: 'ward',
        slotNumber: 3,
        earlierEndYear: 2026,
        rosterHolderName: 'Morgan Chen',
        drawLineCount: 2,
        resultLineCount: 2,
      },
      {
        slotKind: 'ward',
        slotNumber: 4,
        earlierEndYear: 2028,
        rosterHolderName: 'Taylor Brooks',
        drawLineCount: 0,
        resultLineCount: 0,
        explicitNextElectionDate: LR_CITY_EXPLICIT_2028_ELECTION_DATE,
      },
      {
        slotKind: 'ward',
        slotNumber: 5,
        earlierEndYear: 2026,
        rosterHolderName: 'Casey Nguyen',
        drawLineCount: 0,
        resultLineCount: 0,
      },
      {
        slotKind: 'ward',
        slotNumber: 6,
        earlierEndYear: 2026,
        rosterHolderName: 'Riley Morales',
        drawLineCount: 2,
        resultLineCount: 2,
      },
      {
        slotKind: 'ward',
        slotNumber: 7,
        earlierEndYear: 2026,
        rosterHolderName: 'Quinn Foster',
        drawLineCount: 3,
        resultLineCount: 3,
      },
      {
        slotKind: 'at_large',
        slotNumber: 8,
        earlierEndYear: 2028,
        rosterHolderName: 'Avery Collins',
        drawLineCount: 0,
        resultLineCount: 0,
        explicitNextElectionDate: LR_CITY_EXPLICIT_2028_ELECTION_DATE,
      },
      {
        slotKind: 'at_large',
        slotNumber: 9,
        earlierEndYear: 2028,
        rosterHolderName: 'Jamie Delgado',
        drawLineCount: 0,
        resultLineCount: 0,
        explicitNextElectionDate: LR_CITY_EXPLICIT_2028_ELECTION_DATE,
      },
      {
        slotKind: 'at_large',
        slotNumber: 10,
        earlierEndYear: 2028,
        rosterHolderName: 'Emery Lawson',
        drawLineCount: 0,
        resultLineCount: 0,
        explicitNextElectionDate: LR_CITY_EXPLICIT_2028_ELECTION_DATE,
      },
    ]);

    expect(reconciled.charterValid).toBe(true);
    expect(reconciled.slotCount).toBe(10);
    expect(reconciled.explicit2028Slots).toEqual([
      'Little Rock City Director Ward 4',
      'Little Rock City Director Position 8',
      'Little Rock City Director Position 9',
      'Little Rock City Director Position 10',
    ]);
    expect(reconciled.noContestHoldSlots).toEqual(['Little Rock City Director Ward 5']);
    expect(reconciled.contested2026Slots).toHaveLength(5);

    const ward5 = reconciled.slots.find((s) => s.slotKind === 'ward' && s.slotNumber === 5);
    expect(ward5?.requiresUnopposedCertAndServiceProof).toBe(true);
  });

  it('flags Pulaski County body collisions, blocks premature district separation/ward changes, and classifies historical term checks', () => {
    expect(
      evaluateArBodyCollision({
        officeTitle: 'Constable',
        unitName: 'Pulaski County',
        subLabels: ['Big Rock Township', 'Hill Township'],
      })?.kind,
    ).toBe('constable_township_split');

    expect(
      evaluateArBodyCollision({
        officeTitle: 'Circuit and County Clerk',
        unitName: 'Pulaski County',
      })?.kind,
    ).toBe('combined_circuit_and_county_clerk');

    expect(
      evaluateArBodyCollision({
        officeTitle: 'City Clerk/Treasurer',
        unitName: 'Maumelle',
      })?.kind,
    ).toBe('combined_city_clerk_treasurer');

    expect(
      evaluateArBodyCollision({
        officeTitle: 'School Board Director',
        unitName: 'Jacksonville North Pulaski School District',
        subLabels: ['Zone 1', 'At-Large Position 1'],
      })?.kind,
    ).toBe('zoned_plus_at_large_school_board');

    // Ballot question or raw vote tally alone NEVER creates an operating district or changes wards
    expect(
      evaluateArDistrictSeparationVote({
        measureTitle: 'Proposed Sherwood School District Separation',
        electionDate: '2027-03-02',
        legalEffectiveActionConfirmed: false,
        adoptedBoundariesVerified: false,
      }),
    ).toMatchObject({
      canCreateOperatingDistrictOrChangeWards: false,
      status: 'hold_pending_effective_action',
    });

    expect(
      evaluateArDistrictSeparationVote({
        measureTitle: 'Jacksonville Ward Representation Initiative',
        electionDate: '2026-11-03',
        votesFor: 3063,
        votesAgainst: 3024,
        legalEffectiveActionConfirmed: false,
        adoptedBoundariesVerified: false,
      }).canCreateOperatingDistrictOrChangeWards,
    ).toBe(false);

    expect(
      evaluateArDistrictSeparationVote({
        measureTitle: 'Possible November 9 Special Election',
        electionDate: '2027-11-09',
        legalEffectiveActionConfirmed: false,
        adoptedBoundariesVerified: false,
        callingDocumentIssued: false,
      }).status,
    ).toBe('hold_pending_call');

    // Historical directory term checks never treat position overlap as winner proof
    expect(
      classifyPulaskiHistoricalTermCheck({
        endYear: 2026,
        cycleYear: 2026,
        supersededByReorganization: false,
        hasRelatedCycleEvidence: true,
      }),
    ).toEqual({ bucket: 'due_2026_with_2026_evidence', positionOverlapProvesWinner: false });

    expect(
      classifyPulaskiHistoricalTermCheck({
        endYear: 2028,
        cycleYear: 2026,
        supersededByReorganization: true,
        hasRelatedCycleEvidence: false,
      }).bucket,
    ).toBe('superseded_by_reorganization');
  });
});
