import { describe, expect, it } from 'vitest';
import {
  detectMaWeekdayConflict,
  evaluateMaFilingFormControl,
  parseMaEarlyFilingNotice,
} from './ma.ts';
import {
  isWeekendIsoDate,
  ME_EARLY_TOWN_FILING_TARGETS,
  parseMeEarlyTownFilingNotice,
} from './me.ts';

describe('CR-82: Early town filings in Maine and Massachusetts (31 explicit openings + deadline guards)', () => {
  it('captures all 8 Maine towns (25 explicit openings), preserves Penobscot Saturday Jan 2 cutoff without rolling to Monday, and separates sending-town school seats', () => {
    const penobscot = parseMeEarlyTownFilingNotice({
      town: 'Penobscot',
      sourceUrl: 'https://penobscotmaine.org/news/town-of-penobscot-nomination-papers-available',
      text: `
        Nomination papers are available starting December 10, 2026 at the Town Office.
        Papers must be returned by Saturday, January 2, 2027.
        1 Selectperson + Assessor + Overseer (3-year term)
        1 School Committee (3-year term)
        2 Finance Committee (3-year term)
      `,
    });
    expect(penobscot.returnDeadlineDate).toBe('2027-01-02');
    expect(penobscot.returnDeadlineTime24).toBeNull();
    expect(penobscot.isWeekendCutoff).toBe(true);
    expect(penobscot.autoRolledToMonday).toBe(false);
    expect(penobscot.requiresImmediateClerkHoursCheck).toBe(true);
    expect(penobscot.explicitOpeningCount).toBe(4);
    expect(penobscot.openings[0]).toMatchObject({
      position: 'Selectperson + Assessor + Overseer',
      isCombinedRole: true,
      openings: 1,
      termYears: 3,
    });
    expect(isWeekendIsoDate('2027-01-02')).toBe(true);

    const limington = parseMeEarlyTownFilingNotice({
      town: 'Limington',
      sourceUrl: 'https://limingtonmaine.gov/news/info-for-limington-residents',
      text: `
        Return nomination papers by January 4, 2027.
        1 Selectperson + Assessor + Board of Overseers (3-year term)
        1 Davis Memorial Library Trustee (5-year term)
        2 Planning Board (3-year term)
        Appointed alternate Planning Board member is not elected.
      `,
    });
    expect(limington.returnDeadlineDate).toBe('2027-01-04');
    expect(limington.isWeekendCutoff).toBe(false);
    expect(limington.explicitOpeningCount).toBe(4);

    const clifton = parseMeEarlyTownFilingNotice({
      town: 'Clifton',
      sourceUrl: 'https://cliftonme.com/',
      text: `
        Papers available December 7, 2026 at the Town Office.
        Return papers with signed candidate consent by January 15, 2027 at 4:00 p.m.
        Requires 25-100 signatures of Clifton registered voters. No fax or email accepted.
        Secret ballot election March 16, 2027.
        2 Select Board (3-year term)
        1 RSU 63 School Board (3-year term)
      `,
    });
    expect(clifton.returnDeadlineDate).toBe('2027-01-15');
    expect(clifton.returnDeadlineTime24).toBe('16:00');
    expect(clifton.minCertifiedSignatures).toBe(25);
    expect(clifton.maxCertifiedSignatures).toBe(100);
    expect(clifton.requiresSignedConsent).toBe(true);
    expect(clifton.faxAndEmailExcluded).toBe(true);
    expect(clifton.electionDate).toBe('2027-03-16');
    expect(clifton.explicitOpeningCount).toBe(3);
    expect(clifton.openings.find((o) => o.regionalDistrict === 'RSU 63')).toMatchObject({
      sendingTown: 'Clifton',
      mode: 'identity_review',
    });

    const brownville = parseMeEarlyTownFilingNotice({
      town: 'Brownville',
      sourceUrl: 'https://www.brownville.org/',
      text: `
        File with clerk by January 15, 2027 at 2:00 p.m.
        2 Selectpersons (3-year term)
        1 MSAD 41 Director (3-year term)
        1 MSAD 41 Director (1-year term)
      `,
    });
    expect(brownville.returnDeadlineTime24).toBe('14:00');
    expect(brownville.explicitOpeningCount).toBe(4);
    expect(
      brownville.openings.filter((o) => o.regionalDistrict === 'MSAD 41').map((o) => o.termYears),
    ).toEqual([3, 1]);

    const whitefield = parseMeEarlyTownFilingNotice({
      town: 'Whitefield',
      sourceUrl:
        'https://townofwhitefield.com/news-and-notices/nomination-papers-for-2027-municipal-election/',
      text: `
        Obtain papers December 10, 2026; return by January 19, 2027. Requires 25-100 local signatures.
        1 Select Board (3-year term)
        2 Planning Board (3-year term)
        1 RSU 12 School Board (3-year term)
      `,
    });
    expect(whitefield.explicitOpeningCount).toBe(4);
    expect(whitefield.openings.find((o) => o.regionalDistrict === 'RSU 12')?.sendingTown).toBe(
      'Whitefield',
    );

    const blueHill = parseMeEarlyTownFilingNotice({
      town: 'Blue Hill',
      sourceUrl: 'https://bluehillme.gov/2026/12/nomination-papers-now-available/',
      text: `
        Return papers by February 1, 2027 with at least 25 signatures. Write-in campaigns remain possible.
        2 Select Board (3-year term)
        3 Planning Board (3-year term)
        1 School Board (3-year term)
      `,
    });
    expect(blueHill.minCertifiedSignatures).toBe(25);
    expect(blueHill.writeInAllowed).toBe(true);
    expect(blueHill.explicitOpeningCount).toBe(6);

    // Palermo & Jay give no explicit opening counts; transfer station $2 != filing fee; water district held
    const palermo = parseMeEarlyTownFilingNotice({
      town: 'Palermo',
      sourceUrl: 'https://www.townofpalermo.org/',
      text: `
        Return to clerk by January 12, 2027 at 12:30 p.m. Transfer station pass is $2.
        Select Board (3-year term)
        Assessor (3-year term)
        General Assistance Administrator (3-year term)
        RSU 12 representative (3-year term)
      `,
    });
    expect(palermo.returnDeadlineTime24).toBe('12:30');
    expect(palermo.filingFeeUsd).toBeNull();
    expect(palermo.feeStatus).toBe('unknown');
    expect(palermo.explicitOpeningCount).toBe(0);
    expect(palermo.openings.find((o) => o.regionalDistrict === 'RSU 12')?.sendingTown).toBe(
      'Palermo',
    );

    const jay = parseMeEarlyTownFilingNotice({
      town: 'Jay',
      sourceUrl: 'https://www.jay-maine.org/2027-annual-town-meeting-timeline/',
      text: `
        Obtain papers January 14, 2027; return to clerk by February 25, 2027.
        Ballots available March 25, 2027. Town meeting vote April 27, 2027.
        Select Board
        RSU 73 School Board
        Water District
      `,
    });
    expect(jay.returnDeadlineDate).toBe('2027-02-25');
    expect(jay.ballotsAvailableDate).toBe('2027-03-25');
    expect(jay.electionDate).toBe('2027-04-27');
    expect(jay.explicitOpeningCount).toBe(0);
    expect(jay.openings.find((o) => o.position === 'Water District')?.mode).toBe('hold');

    const totalMaineOpenings =
      penobscot.explicitOpeningCount +
      limington.explicitOpeningCount +
      clifton.explicitOpeningCount +
      brownville.explicitOpeningCount +
      whitefield.explicitOpeningCount +
      blueHill.explicitOpeningCount +
      palermo.explicitOpeningCount +
      jay.explicitOpeningCount;
    expect(totalMaineOpenings).toBe(25);
    expect(ME_EARLY_TOWN_FILING_TARGETS[0]).toMatchObject({
      town: 'Penobscot',
      returnDate: '2027-01-02',
      isWeekendException: true,
    });
  });

  it('captures North Andover (6 openings -> 31 total ME+MA openings), Worcester May 11 weekday conflict, and MA form/fee controls', () => {
    const northAndover = parseMaEarlyFilingNotice({
      municipality: 'North Andover',
      sourceUrl:
        'https://northandoverma.news/2026/12/07/information-about-running-for-local-office/',
      text: `
        Nomination papers available December 7, 2026 at 8:00 a.m.
        Last day to obtain is February 5, 2027.
        Return for certification by February 9, 2027 at 5:00 p.m. Requires 50 certified signatures.
        2 Select Board
        2 School Committee
        1 Town Moderator
        1 Housing Authority
      `,
    });
    expect(northAndover.issueStartDate).toBe('2026-12-07');
    expect(northAndover.issueStartTime24).toBe('08:00');
    expect(northAndover.lastDayToObtainDate).toBe('2027-02-05');
    expect(northAndover.certificationReturnDate).toBe('2027-02-09');
    expect(northAndover.certificationReturnTime24).toBe('17:00');
    expect(northAndover.minCertifiedSignatures).toBe(50);
    expect(northAndover.feeStatus).toBe('unknown');
    expect(northAndover.explicitOpeningCount).toBe(6); // 25 ME + 6 North Andover = 31 explicit openings!

    const worcester = parseMaEarlyFilingNotice({
      municipality: 'Worcester',
      sourceUrl:
        'https://www.worcesterma.gov/elections/document-center/requirements-hold-local-office.pdf',
      text: `
        Local municipal offices require 100 district signatures or 300 at-large signatures (20% extra recommended).
        Papers issued March 2, 2027 at 8:45 a.m.
        Submit for signature certification May 4, 2027 at 5:00 p.m.
        Withdraw or object by Thursday, May 11, 2027 at 5:00 p.m.
        Conditional preliminary election August 31, 2027.
        Decline of nomination September 7, 2027.
        Municipal election November 2, 2027. Two public ballot order drawings will be held.

        State Representative requires 150 signatures and State Senator requires 300 signatures.
      `,
    });
    expect(worcester.issueStartDate).toBe('2027-03-02');
    expect(worcester.issueStartTime24).toBe('08:45');
    expect(worcester.certificationReturnDate).toBe('2027-05-04');
    expect(worcester.certificationReturnTime24).toBe('17:00');
    expect(worcester.withdrawalOrObjectionDate).toBe('2027-05-11');
    expect(worcester.withdrawalOrObjectionTime24).toBe('17:00');
    expect(worcester.districtCertifiedSignatures).toBe(100);
    expect(worcester.atLargeCertifiedSignatures).toBe(300);
    expect(worcester.advisoryExtraPercent).toBe(20);
    expect(worcester.openings).toHaveLength(13);
    expect(worcester.explicitOpeningCount).toBe(0); // Process packet, no open seat counts
    expect(worcester.ballotDrawingStages).toEqual([
      'preliminary_ballot_drawing',
      'municipal_ballot_drawing',
    ]);
    // Critical May 11, 2027 weekday conflict hold: May 11, 2027 is Tuesday, NOT Thursday!
    expect(worcester.weekdayConflicts).toEqual([
      {
        field: 'withdrawal_or_objection',
        printedWeekday: 'Thursday',
        isoDate: '2027-05-11',
        actualWeekday: 'Tuesday',
      },
    ]);
    expect(worcester.automatedCutoffAllowed).toBe(false);
    expect(detectMaWeekdayConflict('test', 'Thursday', '2027-05-11')?.actualWeekday).toBe(
      'Tuesday',
    );

    // Form & fee controls
    expect(
      evaluateMaFilingFormControl({ scope: 'Plympton', editionKind: '2026_only' }),
    ).toMatchObject({ canRollForwardToNextYear: false, canApplyStateZeroFeeToLocalTowns: false });

    expect(
      evaluateMaFilingFormControl({
        scope: 'Winthrop State Guide',
        editionKind: '2026_state_guide',
      }),
    ).toMatchObject({ canApplyStateZeroFeeToLocalTowns: false });

    expect(
      evaluateMaFilingFormControl({
        scope: 'Nantucket',
        editionKind: 'standing_guidance',
        printedMinSignatures: 50,
        recommendsExtraAboveMin: true,
      }).effectiveMinSignatures,
    ).toBe(50);
  });
});
