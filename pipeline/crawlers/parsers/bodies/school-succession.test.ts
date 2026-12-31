import { describe, expect, it } from 'vitest';
import {
  joinLaSalleFilingToRoster,
  reconcileDistrictBoardCount,
  resolveSchoolSuccession,
  triageSchoolObservations,
  validateSchoolPortalJoin,
} from './school-succession.ts';

describe('school succession, portal quarantine, 6-to-9 count review, and observation triage (CR-52)', () => {
  it('quarantines the Nebraska sandycreek portal from New York census:210693 while preserving the NY office and holding the NE umbrella', () => {
    const nyCollision = validateSchoolPortalJoin({
      portalUrl: 'https://meeting.sparqdata.com/Public/Organization/sandycreek',
      targetState: 'NY',
      targetUnitKey: 'census:210693',
      portalPrintedStates: ['NE'],
    });
    expect(nyCollision.allowed).toBe(false);
    expect(nyCollision.status).toBe('quarantined_cross_state_portal');
    expect(nyCollision.preserveTargetOffice).toBe(true);

    const umbrellaSandyCreek = validateSchoolPortalJoin({
      portalUrl: 'https://meeting.sparqdata.com/Public/Organization/sandycreek',
      targetState: 'NE',
      targetUnitKey: 'census:198306',
      portalPrintedStates: ['NE'],
    });
    expect(umbrellaSandyCreek.allowed).toBe(false);
    expect(umbrellaSandyCreek.status).toBe('held_umbrella_governance_review');

    const umbrellaLawrenceNelson = validateSchoolPortalJoin({
      portalUrl: 'https://meeting.sparqdata.com/Public/Organization/lawrence-nelson',
      targetState: 'NE',
      targetUnitKey: 'census:198306',
      portalPrintedStates: ['NE'],
    });
    expect(umbrellaLawrenceNelson.allowed).toBe(false);
    expect(umbrellaLawrenceNelson.status).toBe('held_umbrella_governance_review');

    // Valid in-state join to Sandy Creek Schools itself passes when state agrees.
    const validNe = validateSchoolPortalJoin({
      portalUrl: 'https://meeting.sparqdata.com/Public/Organization/sandycreek',
      targetState: 'NE',
      targetUnitKey: 'state-code:18-0501-000',
      portalPrintedStates: ['NE'],
    });
    expect(validNe.allowed).toBe(true);
    expect(validNe.status).toBe('allowed');
  });

  it('maps both Exeter-Milligan and Friend predecessors to ONE Exeter-Milligan-Friend successor on/after 2025-07-01 without backfilling closed boards', () => {
    const exeterPost = resolveSchoolSuccession({
      unitKey: 'census:188386',
      stateId: '30-0001-000',
      observationDate: '2026-09-08',
    });
    const friendPost = resolveSchoolSuccession({
      unitKey: 'census:181032',
      stateId: '76-0068-000',
      observationDate: '2026-09-08',
    });

    expect(exeterPost).toEqual({
      kind: 'mapped_to_successor',
      successorStateId: '76-0090-000',
      successorName: 'Exeter-Milligan-Friend Public Schools',
      effectiveDate: '2025-07-01',
      retirePredecessorActiveSeats: true,
      retainPredecessorHistory: true,
      allowPredecessorBackfill: false,
    });
    expect(friendPost).toEqual(exeterPost);

    // Pre-dissolution meeting on Sparq 185 stays scoped to predecessor history.
    const exeterPre = resolveSchoolSuccession({
      unitKey: 'census:188386',
      stateId: '30-0001-000',
      observationDate: '2025-06-15',
    });
    expect(exeterPre).toEqual({
      kind: 'predecessor_historical_only',
      predecessorUnitKey: 'census:188386',
      predecessorStateId: '30-0001-000',
      effectiveEndDate: '2025-07-01',
      allowPredecessorBackfill: false,
    });
  });

  it('flags Logan View and Chase County 6-to-9 discrepancies for clerk review without trimming or double-counting departures, and enforces NE 79-564 nonmember officers', () => {
    const nineNames = [
      'Alex Rivera',
      'Jordan Patel',
      'Morgan Chen',
      'Taylor Brooks',
      'Casey Nguyen',
      'Riley Morales',
      'Quinn Foster',
      'Avery Collins',
      'Jamie Delgado',
    ];

    // Logan View: 9-0 in August, 8-0 + 1 absent in September -> 9 corroborated vs 6 modeled.
    const loganView = reconcileDistrictBoardCount({
      unitKey: 'census:108810',
      stateId: '27-0594-000',
      modeledSeats: 6,
      districtPageMembers: nineNames.map((name) => ({ name, role: 'Member' })),
      filedMinutesParticipants: [
        ...nineNames.map((name) => ({
          name,
          meetingDate: '2026-08-10',
          attendance: 'present' as const,
          voted: true,
        })),
        ...nineNames.map((name, idx) => ({
          name,
          meetingDate: '2026-09-14',
          attendance: idx === 8 ? ('absent' as const) : ('present' as const),
          voted: idx !== 8,
        })),
      ],
    });
    expect(loganView).toMatchObject({
      modeledSeats: 6,
      corroboratedVotingCount: 9,
      status: 'clerk_size_review_required',
      allowSilentTrimToTemplate: false,
      requiresClerkSizeConfirmation: true,
    });

    // Chase County: 9 distinct members with one member repeated on a 6:24 pm departure update.
    const chaseCounty = reconcileDistrictBoardCount({
      unitKey: 'census:215833',
      stateId: '15-0010-000',
      modeledSeats: 6,
      districtPageMembers: nineNames.map((name) => ({ name, role: 'Member' })),
      filedMinutesParticipants: [
        ...nineNames.map((name) => ({
          name,
          meetingDate: '2026-09-08',
          attendance: 'present' as const,
          voted: true,
        })),
        {
          name: 'Jamie Delgado',
          meetingDate: '2026-09-08',
          attendance: 'departed_update',
          voted: false,
        },
      ],
    });
    expect(chaseCounty.corroboratedVotingCount).toBe(9);
    expect(chaseCounty.status).toBe('clerk_size_review_required');

    // Cambridge: 7 cards including 1 non-voting secretary vs 6 voting members in minutes (NE § 79-564).
    const sixNames = nineNames.slice(0, 6);
    const cambridge = reconcileDistrictBoardCount({
      unitKey: 'census:180866',
      stateId: '33-0021-000',
      modeledSeats: 6,
      districtPageMembers: [
        ...sixNames.map((name) => ({ name, role: 'Board Member' })),
        { name: 'Samira Vance', role: 'Board Secretary' },
      ],
      filedMinutesParticipants: sixNames.map((name) => ({
        name,
        meetingDate: '2026-09-29',
        attendance: 'present',
        voted: true,
      })),
    });
    expect(cambridge).toMatchObject({
      status: 'nonmember_officer_excluded',
      corroboratedVotingCount: 6,
      heldNonmemberOfficers: ['Samira Vance'],
      requiresClerkSizeConfirmation: false,
    });
  });

  it('reproduces CR-52 observation triage buckets (84 direct, 60 corroborated, 67 page leads, 19 disputed/old/secretary, 6 successor separate)', () => {
    const items = [
      ...Array.from({ length: 84 }, (_, i) => ({
        id: `d-${String(i)}`,
        visibleHtmlConfirmed: true,
        corroboratedByFiledMinutes: false,
      })),
      ...Array.from({ length: 60 }, (_, i) => ({
        id: `c-${String(i)}`,
        visibleHtmlConfirmed: true,
        corroboratedByFiledMinutes: true,
      })),
      ...Array.from({ length: 67 }, (_, i) => ({
        id: `p-${String(i)}`,
        visibleHtmlConfirmed: false,
        corroboratedByFiledMinutes: false,
      })),
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `old-${String(i)}`,
        visibleHtmlConfirmed: true,
        corroboratedByFiledMinutes: false,
        hasStaleHeader: true,
      })),
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `conf-${String(i)}`,
        visibleHtmlConfirmed: true,
        corroboratedByFiledMinutes: false,
        hasConflictingLists: true,
      })),
      {
        id: 'sec-0',
        visibleHtmlConfirmed: true,
        corroboratedByFiledMinutes: false,
        isPossibleNonmemberSecretary: true,
      },
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `succ-${String(i)}`,
        visibleHtmlConfirmed: false,
        corroboratedByFiledMinutes: true,
        isSuccessorHistorical: true,
      })),
    ];

    const summary = triageSchoolObservations(items);
    expect(summary.directHtml).toBe(84);
    expect(summary.corroborated).toBe(60);
    expect(summary.pageLeadsHeld).toBe(67);
    expect(summary.disputedOrOldOrSecretaryHeld).toBe(19);
    expect(summary.successorHistoricalSeparate).toBe(6);
  });

  it('joins LaSalle County IL filings by G/H prefix and full name while holding surname-only filings', () => {
    const joined = joinLaSalleFilingToRoster(
      [
        {
          filingName: 'Alex Rivera',
          districtPrefix: 'G',
          districtNumber: '230',
          term: '4-year',
          township: 'Rutland',
        },
        {
          filingName: 'Jordan Patel',
          districtPrefix: 'G',
          districtNumber: '230',
          term: '4-year',
          township: 'Rutland',
        },
        {
          filingName: 'Morgan Chen',
          districtPrefix: 'H',
          districtNumber: '280',
          term: '4-year',
          township: 'Mendota',
        },
        {
          filingName: 'Brooks',
          districtPrefix: 'H',
          districtNumber: '280',
          term: '4-year',
          township: 'Mendota',
        },
        // Same name in wrong G vs H prefix must NOT match!
        {
          filingName: 'Alex Rivera',
          districtPrefix: 'H',
          districtNumber: '230',
          term: '4-year',
          township: 'Rutland',
        },
      ],
      [
        { name: 'Alex Rivera', districtPrefix: 'G', districtNumber: '230' },
        { name: 'Jordan Patel', districtPrefix: 'G', districtNumber: '230' },
        { name: 'Morgan Chen', districtPrefix: 'H', districtNumber: '280' },
        { name: 'Taylor Brooks', districtPrefix: 'H', districtNumber: '280' },
      ],
    );

    expect(joined.map((j) => [j.districtCode, j.status, j.certifiesRoster])).toEqual([
      ['G230', 'exact_full_name_match', false],
      ['G230', 'exact_full_name_match', false],
      ['H280', 'exact_full_name_match', false],
      ['H280', 'surname_only_hold', false],
      ['H230', 'unmatched_candidate', false],
    ]);
  });
});
