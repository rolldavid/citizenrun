import { describe, expect, it } from 'vitest';
import {
  classifyBoardResignationEvent,
  classifyElectionStageEvidence,
  classifyExOfficioControlBody,
  disambiguateDistrictByCounty,
  extractSubdistrictSeat,
  guardDocumentEditionFreshness,
  isExcludedSpecialDistrictRole,
} from './district-service-crosswalk.ts';

describe('district-service-crosswalk', () => {
  it('classifies Antigo D0201 ex-officio alderpersons as zero separate elected seats', () => {
    const antigo = classifyExOfficioControlBody({
      text: 'Antigo Lake District Annual Notice (September 8, 2026): City of Antigo alderpersons serve as the commissioners of the Inland Lake Protection and Rehabilitation District.',
      explicitElectedSeats: 3,
    });
    expect(antigo.kind).toBe('ex_officio_municipal');
    expect(antigo.separateElectedSeats).toBe(0);
    expect(antigo.createSeparateElection).toBe(false);

    const separate = classifyExOfficioControlBody({
      text: 'Three directly elected commissioners chosen by electors at the annual meeting.',
      explicitElectedSeats: 3,
    });
    expect(separate.kind).toBe('separate_elected_board');
    expect(separate.separateElectedSeats).toBe(3);
    expect(separate.createSeparateElection).toBe(true);

    const unknown = classifyExOfficioControlBody({
      text: 'Taxing district D0699 listed on special district levy schedule.',
    });
    expect(unknown.kind).toBe('method_unknown');
    expect(unknown.separateElectedSeats).toBeNull();
    expect(unknown.createSeparateElection).toBe(false);
  });

  it('disambiguates Deer Lake D0632 (Lincoln/Bradley) vs D0477 (Waushara) by county', () => {
    const candidates = [
      {
        id: 'dor:D0632',
        taxCode: 'D0632',
        name: 'Deer Lake Protection and Rehabilitation District',
        state: 'WI',
        counties: ['Lincoln County'],
        municipalities: ['Town of Bradley'],
      },
      {
        id: 'dor:D0477',
        taxCode: 'D0477',
        name: 'Deer Lake Protection and Rehabilitation District',
        state: 'WI',
        counties: ['Waushara County'],
        municipalities: ['Town of Wautoma'],
      },
    ] as const;

    const matched = disambiguateDistrictByCounty(
      {
        name: 'Deer Lake District',
        state: 'WI',
        counties: ['Lincoln'],
        municipalities: ['Bradley'],
      },
      candidates,
    );
    expect(matched.kind).toBe('matched');
    if (matched.kind === 'matched') {
      expect(matched.candidate.taxCode).toBe('D0632');
      expect(matched.matchedCounties).toEqual(['lincoln']);
      expect(matched.matchedMunicipalities).toEqual(['bradley']);
    }

    const conflict = disambiguateDistrictByCounty(
      {
        name: 'Deer Lake District',
        state: 'WI',
        counties: ['Oneida'],
      },
      candidates,
    );
    expect(conflict.kind).toBe('county_conflict');
  });

  it('guards against Adair path-vs-content year mismatch and March vs July Knox editions', () => {
    const adair = guardDocumentEditionFreshness({
      url: 'https://adaircountypwsd1.com/wp-content/uploads/2026/02/2022-Guide-Report.pdf',
      contentText: 'Adair County PWSD #1 2022 Guide Report and Consumer Confidence Summary',
      readOn: '2026-12-30',
    });
    expect(adair.accepted).toBe(false);
    if (!adair.accepted) {
      expect(adair.reason).toBe('path_content_date_mismatch');
      expect(adair.pathYear).toBe(2026);
      expect(adair.contentYear).toBe(2022);
    }

    const marchKnox = guardDocumentEditionFreshness({
      url: 'https://knoxcountyne.gov/wp-content/uploads/sites/37/2026/03/Township-Officers-March-10-2026.pdf',
      contentText: 'Knox County Township Officers Directory - March 10, 2026',
      existingEditionDate: '2026-07-09',
      readOn: '2026-12-30',
    });
    expect(marchKnox.accepted).toBe(false);
    if (!marchKnox.accepted) {
      expect(marchKnox.reason).toBe('older_than_existing_edition');
      expect(marchKnox.editionDate).toBe('2026-03-10');
    }

    const julyKnox = guardDocumentEditionFreshness({
      url: 'https://knoxcountyne.gov/wp-content/uploads/sites/37/2026/07/2026-7-9-Township-Officers.pdf',
      contentText: 'Knox County Township Officers Directory - July 9, 2026',
      existingEditionDate: '2026-03-10',
      readOn: '2026-12-30',
    });
    expect(julyKnox.accepted).toBe(true);
    expect(julyKnox.editionDate).toBe('2026-07-09');
  });

  it('tracks Thurston County Anderson and Blackbird township resignations separately without terminating offices', () => {
    const anderson = classifyBoardResignationEvent({
      unitKey: 'census:186445',
      boardName: 'Anderson Township Board',
      minutesDate: '2026-08-10',
      letterReceivedDate: '2026-07-31',
      effectiveDate: null,
      resignedCount: 3,
      temporaryCountyManagement: true,
    });
    const blackbird = classifyBoardResignationEvent({
      unitKey: 'census:169964',
      boardName: 'Blackbird Township Board',
      minutesDate: '2026-09-21',
      letterReceivedDate: null,
      effectiveDate: null,
      resignedCount: 3,
      temporaryCountyManagement: true,
    });

    expect(anderson.separateEventKey).not.toBe(blackbird.separateEventKey);
    expect(anderson.effectiveDate).toBeNull();
    expect(anderson.letterReceivedDate).toBe('2026-07-31');
    expect(anderson.officesTerminated).toBe(false);
    expect(anderson.vacancyStatus).toBe('pending_effective_date_and_appointment_check');
    expect(blackbird.officesTerminated).toBe(false);
    expect(blackbird.requiresAppointmentRecheck).toBe(true);
  });

  it('separates sample ballots, primary canvasses, draft minutes, and election notices from approved rolls', () => {
    const butler = classifyElectionStageEvidence({
      title: 'Sample Ballot for Publication General 2026',
      bodyText: 'Alexis Township Board - Vote for Three: Alice Rivera, Devon Carter, Jordan Patel',
    });
    expect(butler.stage).toBe('sample_ballot');
    expect(butler.infersWinners).toBe(false);
    expect(butler.promotesHolders).toBe(false);

    const lyon = classifyElectionStageEvidence({
      title: 'Township Trustee Final After Primary Canvass',
      bodyText: 'Primary Election Canvass results for county townships',
    });
    expect(lyon.stage).toBe('primary_canvass');
    expect(lyon.separateFromGeneral).toBe(true);
    expect(lyon.promotesHolders).toBe(false);

    const roundLakeDraft = classifyElectionStageEvidence({
      title: '2025 Q3 DRAFT RLMD Annual Meeting Minutes',
      bodyText: 'Three candidates received 25 votes each in a mediated initial stagger.',
    });
    expect(roundLakeDraft.stage).toBe('draft_minutes');
    expect(roundLakeDraft.hasMediatedStagger).toBe(true);
    expect(roundLakeDraft.promotesHolders).toBe(false);

    const roundLakeNotice = classifyElectionStageEvidence({
      title: '2026 RLMD Q3 Meeting Notice',
      bodyText: 'Notice of Annual Meeting calling a treasurer election.',
    });
    expect(roundLakeNotice.stage).toBe('election_notice');
    expect(roundLakeNotice.promotesHolders).toBe(false);

    const approved = classifyElectionStageEvidence({
      title: 'Approved Board Organizational Minutes',
      bodyText: 'Certified general canvass and approved minutes confirm the elected commissioners.',
      isApproved: true,
    });
    expect(approved.stage).toBe('approved_minutes_or_canvass');
    expect(approved.promotesHolders).toBe(true);
  });

  it('excludes repeated municipal representatives and nonvoting staff, and extracts subdistrict seats', () => {
    const silverLakeReps = new Set(['morgan ellis']);
    expect(isExcludedSpecialDistrictRole('Secretary', 'Morgan Ellis', silverLakeReps)).toBe(true);
    expect(isExcludedSpecialDistrictRole('Nonvoting Staff - Lake Manager', 'Taylor Brooks')).toBe(
      true,
    );
    expect(
      isExcludedSpecialDistrictRole('Commissioner / Treasurer', 'Casey Quinn', silverLakeReps),
    ).toBe(false);

    expect(extractSubdistrictSeat('Subdistrict 2')).toBe('Subdistrict 2');
    expect(extractSubdistrictSeat('Director, Sub-District #5')).toBe('Subdistrict 5');
    expect(extractSubdistrictSeat('Ward 3 Director')).toBe('Ward 3');
    expect(extractSubdistrictSeat('Zone 4')).toBe('Zone 4');
    expect(extractSubdistrictSeat('President')).toBeNull();
  });
});
