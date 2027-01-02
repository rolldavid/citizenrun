import { describe, expect, it } from 'vitest';
import {
  diffGraftonNominationSnapshots,
  evaluateAlMunicipalRunoff,
  evaluateNvReopenedFilingTrack,
  parseCentralFallsLotMinutes,
  parseLeedsQualificationLedger,
  parseMadisonClerkAllFilingsHtml,
  parseMadisonClerkFilingsHtml,
  parseNvMunicipalHeadings,
  parseNycPrimaFacieReport,
  parseOneidaPetitionLines,
  parseSafeMunicipalDate,
  parseSouthPortlandNominationLog,
} from './municipal-transitions.ts';

describe('municipal filing, hearing transitions, reopenings, runoffs, and clerk trackers', () => {
  it('parses South Portland nomination log preserving all four wrapped withdrawals and stripping addresses', () => {
    const events = parseSouthPortlandNominationLog([
      {
        office: 'City Council District 1',
        candidateName: 'Alex One',
        pickedUpOn: '07/15/2026',
        certifiedOn: '08/20/2026',
        withdrawalCell: null,
        address: '100 Private St',
      },
      {
        office: 'City Council District 2',
        candidateName: 'Jordan Two',
        pickedUpOn: '07/16/2026',
        certifiedOn: null,
        withdrawalCell: 'Withdrew\nAugust 28, 2026',
      },
      {
        office: 'City Council District 3',
        candidateName: 'Casey Three',
        pickedUpOn: '07/17/2026',
        certifiedOn: null,
        withdrawalCell: 'Withdrawn 08/25/2026',
      },
      {
        office: 'School Board District 4',
        candidateName: 'Morgan Four',
        pickedUpOn: 'N/A',
        certifiedOn: null,
        withdrawalCell: 'Withdrew 08/27/2026',
      },
      {
        office: 'School Board District 5',
        candidateName: 'Taylor Five',
        pickedUpOn: '07/18/2026',
        certifiedOn: null,
        withdrawalCell: 'Withdrew 08/29/2026',
      },
    ]);

    const withdrawals = events.filter((e) => e.eventState === 'withdrawn');
    expect(withdrawals).toHaveLength(4);
    expect(withdrawals.find((w) => w.candidateName === 'Jordan Two')?.eventDate).toBe('2026-08-28');
    expect(events.some((e) => e.note === 'pickup_date_na')).toBe(true);
    expect(JSON.stringify(events)).not.toContain('100 Private St');
  });

  it('parses Leeds qualification states (requalified, pending ethics, withdrawn) and rejects footer typo year 205', () => {
    expect(parseSafeMunicipalDate('06/24/205')).toBeNull();
    expect(parseSafeMunicipalDate('06/23/2025')).toBe('2025-06-23');

    const events = parseLeedsQualificationLedger([
      {
        office: 'District 1',
        candidateName: 'Alex One',
        statusText: 'Withdrawn',
        eventDateRaw: '06/23/2025',
      },
      {
        office: 'District 4',
        candidateName: 'Jordan Four',
        statusText: 'Requalified',
        eventDateRaw: '06/24/2025',
      },
      {
        office: 'District 3',
        candidateName: 'Casey Three',
        statusText: 'Partial - Pending Ethics Review',
        eventDateRaw: '06/20/2025',
      },
      {
        office: 'Mayor',
        candidateName: 'Morgan Mayor',
        statusText: 'Qualified',
        eventDateRaw: '06/15/205',
      },
    ]);

    expect(events.map((e) => [e.candidateName, e.eventState, e.eventDate])).toEqual([
      ['Alex One', 'withdrawn', '2025-06-23'],
      ['Jordan Four', 'requalified', '2025-06-24'],
      ['Casey Three', 'partial_qualification_pending_ethics', '2025-06-20'],
      ['Morgan Mayor', 'qualified', null],
    ]);
  });

  it('diffs paired Grafton snapshots (6/1 -> 8/3), strips addresses, and parses NYC Prima Facie, Central Falls RI, and NV headings', () => {
    const earlier = [
      {
        officeTitle: 'Select Board (2 Seats)',
        candidateAndAddress: 'Alex One 12 Main St',
        papersReturned: true,
      },
      {
        officeTitle: 'Select Board (2 Seats)',
        candidateAndAddress: 'Jordan Two 100 Sample Oak Rd',
        papersReturned: false,
      },
      {
        officeTitle: 'School Committee (2 Seats)',
        candidateAndAddress: 'Casey Three 200 Sample Pine Ave',
        papersReturned: false,
      },
      {
        officeTitle: 'Planning Board (1 Seat)',
        candidateAndAddress: 'Morgan Four, 300 Sample Elm St',
        papersReturned: false,
      },
      {
        officeTitle: 'Library Trustee',
        candidateAndAddress: 'Taylor Five 400 Sample Maple Dr',
        papersReturned: false,
      },
      {
        officeTitle: 'Moderator',
        candidateAndAddress: 'Riley Six 500 Sample Birch Ln',
        papersReturned: false,
      },
    ];
    const later = [
      {
        officeTitle: 'Select Board (2 Seat)',
        candidateAndAddress: 'Alex One 12 Main St',
        papersReturned: true,
      },
      {
        officeTitle: 'Select Board (2 Seat)',
        candidateAndAddress: 'Jordan Two 100 Sample Oak Rd',
        papersReturned: true,
      },
      {
        officeTitle: 'School Committee (2 Seats)',
        candidateAndAddress: 'Casey Three 200 Sample Pine Ave',
        papersReturned: true,
      },
      {
        officeTitle: 'Planning Board (1 Seat)',
        candidateAndAddress: 'Morgan Four, 300 Sample Elm St',
        papersReturned: false,
      },
      {
        officeTitle: 'Library Trustee',
        candidateAndAddress: 'Taylor Five 400 Sample Maple Dr',
        papersReturned: false,
      },
      {
        officeTitle: 'Moderator',
        candidateAndAddress: 'Riley Six 500 Sample Birch Ln',
        papersReturned: false,
      },
      {
        officeTitle: 'Select Board (2 Seat)',
        candidateAndAddress: 'Avery Seven 600 Sample Cedar Ct',
        papersReturned: false,
      },
      {
        officeTitle: 'School Committee (2 Seats)',
        candidateAndAddress: 'Quinn Eight 700 Sample Ash Pl',
        papersReturned: false,
      },
    ];
    const diff = diffGraftonNominationSnapshots(earlier, later);
    expect(diff).toMatchObject({
      addedPickups: 2,
      newlyReturned: 2,
      totalLaterPickups: 8,
      totalLaterReturns: 3,
      establishesBoardSize: false,
    });
    expect(JSON.stringify(diff.cleanNames)).not.toContain('Main St');

    // NYC Prima Facie: 3 tentative defects only, never disqualification; ignores non-candidate rows.
    const nyc = parseNycPrimaFacieReport([
      {
        office: 'US House 10',
        candidateName: 'Alex Ten',
        isTaggedCandidate: true,
        defectReason: 'Insufficient signatures',
        reportDate: '2026-06-15',
      },
      {
        office: 'US House 11',
        candidateName: 'Jordan Eleven',
        isTaggedCandidate: true,
        defectReason: 'Missing acceptance and cover sheet',
        reportDate: '2026-06-15',
      },
      {
        office: 'State Senate 13',
        candidateName: 'Casey Thirteen',
        isTaggedCandidate: true,
        defectReason: 'Missing acceptance',
        reportDate: '2026-06-15',
      },
      {
        office: 'State Senate 13',
        candidateName: 'Pat Objector',
        isTaggedCandidate: false,
        defectReason: 'Objector',
        reportDate: '2026-06-15',
      },
    ]);
    expect(nyc).toHaveLength(3);
    expect(
      nyc.every((e) => e.eventState === 'prima_facie_defect_tentative' && e.tentativeOnly === true),
    ).toBe(true);

    // Central Falls RI: admits ONLY approved selected_candidate entries; agenda-only & canvassers excluded.
    const ri = parseCentralFallsLotMinutes([
      {
        office: 'City Council At-Large',
        candidateName: 'Alex First',
        roleInMinutes: 'selected_candidate',
        lotOrder: 1,
        approvedInMinutes: true,
        meetingDate: '2026-09-16',
      },
      {
        office: 'City Council At-Large',
        candidateName: 'Jordan Second',
        roleInMinutes: 'selected_candidate',
        lotOrder: 2,
        approvedInMinutes: true,
        meetingDate: '2026-09-16',
      },
      {
        office: 'City Council At-Large',
        candidateName: 'Casey Canvasser',
        roleInMinutes: 'canvasser',
        lotOrder: null,
        approvedInMinutes: true,
        meetingDate: '2026-09-16',
      },
      {
        office: 'City Council At-Large',
        candidateName: 'Morgan AgendaOnly',
        roleInMinutes: 'selected_candidate',
        lotOrder: 3,
        approvedInMinutes: false,
        meetingDate: '2026-09-16',
      },
    ]);
    expect(ri.map((r) => [r.candidateName, r.note])).toEqual([
      ['Alex First', 'lot_order:1'],
      ['Jordan Second', 'lot_order:2'],
    ]);

    // Las Vegas / Washoe NV headings & deceased-on-ballot separation.
    const nv = parseNvMunicipalHeadings([
      {
        office: 'Las Vegas Ward 4',
        headingStatus: 'declared_elected_sole_candidate',
        candidateName: 'Alex Sole',
      },
      {
        office: 'Las Vegas Ward 6',
        headingStatus: 'declared_elected_in_primary',
        candidateName: 'Jordan Primary',
      },
      {
        office: 'District Court Dept 13',
        headingStatus: 'deceased_on_ballot',
        candidateName: 'Casey Deceased',
      },
      {
        office: 'Municipal Court Dept 1',
        headingStatus: 'on_ballot',
        candidateName: 'Morgan Court',
        unexpiredTermEndYear: 2028,
      },
    ]);
    expect(nv.find((e) => e.candidateName === 'Casey Deceased')?.ballotPresentOnly).toBe(true);
    expect(nv.find((e) => e.candidateName === 'Morgan Court')?.note).toBe('unexpired_through:2028');
  });

  it('tracks Churchill NV reopened sheriff filing tracks (date conflict + draft exclusion) and Huntsville AL runoffs', () => {
    const sheriff = evaluateNvReopenedFilingTrack(
      {
        office: 'Churchill County Sheriff',
        originalCloseDate: '2026-03-13',
        reopenedOpenDate: '2026-06-15',
        reopenedNoticeCloseDate: '2026-07-24',
        publishedTableCloseDate: '2026-07-26',
        isPartisanContest: true,
      },
      [
        {
          office: 'Churchill County Sheriff',
          candidateName: 'Alex March',
          filedOn: '2026-03-05',
          partyCode: 'REP',
        },
        {
          office: 'Churchill County Sheriff',
          candidateName: 'Jordan ReopenA',
          filedOn: '2026-06-15',
          partyCode: 'REP',
        },
        {
          office: 'Churchill County Sheriff',
          candidateName: 'Casey ReopenB',
          filedOn: '2026-06-15',
          partyCode: 'REP',
        },
        {
          office: 'Churchill County Sheriff',
          candidateName: 'Morgan Draft',
          filedOn: '2026-06-16',
          partyCode: 'REP',
          isDraft: true,
        },
      ],
    );

    expect(sheriff.dateConflictFlag).toBe(true);
    expect(sheriff.scheduledWatchCloseDate).toBe('2026-07-24');
    expect(sheriff.continuedWatchThroughDate).toBe('2026-07-26');
    expect(sheriff.rejectedDrafts).toBe(1);
    expect(sheriff.filingRounds.map((r) => [r.candidateName, r.round, r.declaredParty])).toEqual([
      ['Alex March', 'initial_window', 'REP'],
      ['Jordan ReopenA', 'reopened_window', 'REP'],
      ['Casey ReopenB', 'reopened_window', 'REP'],
    ]);

    // Nonpartisan school board preserves 7 seats even when 4 are up and keeps declaredParty null for NP.
    const school = evaluateNvReopenedFilingTrack(
      {
        office: 'Churchill County School Board',
        originalCloseDate: '2026-03-13',
        reopenedOpenDate: null,
        reopenedNoticeCloseDate: null,
        isPartisanContest: false,
        totalBoardSeats: 7,
        seatsUpThisCycle: 4,
      },
      [
        {
          office: 'Churchill County School Board',
          candidateName: 'Taylor Trustee',
          filedOn: '2026-03-04',
          partyCode: 'NP',
        },
      ],
    );
    expect(school.preservedBoardSize).toBe(7);
    expect(school.filingRounds[0]?.declaredParty).toBeNull();

    // Huntsville District 3 council: first-round plurality leader (46%) held for runoff until Sept 29 certification.
    const preRunoff = evaluateAlMunicipalRunoff({
      jurisdiction: 'Huntsville',
      office: 'City Council District 3',
      firstRoundCandidates: [
        { name: 'Alex Leader', votes: 460 },
        { name: 'Jordan RunnerUp', votes: 340 },
        { name: 'Casey Third', votes: 200 },
      ],
      runoffCertification: null,
    });
    expect(preRunoff).toEqual({
      office: 'City Council District 3',
      stage: 'runoff_required_hold_winner',
      certifiedWinner: null,
      runoffAdvancers: ['Alex Leader', 'Jordan RunnerUp'],
      surnameReviewRequired: false,
    });

    // Post-runoff certification with surname spelling discrepancy against oath/roster flags review.
    const postRunoff = evaluateAlMunicipalRunoff({
      jurisdiction: 'Huntsville',
      office: 'City Council District 3',
      firstRoundCandidates: [
        { name: 'Alex Leader', votes: 460 },
        { name: 'Jordan RunnerUp', votes: 340 },
        { name: 'Casey Third', votes: 200 },
      ],
      runoffCertification: { certifiedOn: '2026-09-29', winnerName: 'Jordan RunerUp' },
      rosterOrOathName: 'Jordan RunnerUp',
    });
    expect(postRunoff.stage).toBe('runoff_certified');
    expect(postRunoff.surnameReviewRequired).toBe(true);
  });

  it('parses Madison WI odd-district clerk states (including noncandidacy) and Oneida/Utica NY petition party-line mismatches', () => {
    const madisonHtml = `
      <html><body>
        <h2>Mayor</h2>
        <h3>Alex MayorCandidate</h3><p>Campaign Finance Registration</p>
        <h2>Common Council</h2>
        <h3>District 1</h3>
        <h3>Jordan One</h3><p>Campaign Finance Registration; Declaration of Candidacy; Statement of Economic Interests; Nomination Papers Audited</p>
        <h3>District 2</h3>
        <h3>Even Ignored</h3><p>Campaign Finance Registration</p>
        <h3>District 3</h3>
        <h3>Casey NonCand</h3><p>Notification of Noncandidacy (EL-163)</p>
        <h3>Morgan Challenger</h3><p>Campaign Finance Registration; Declaration of Candidacy</p>
        <h2>School Board</h2>
        <h3>Seat 1</h3><h3>Taylor School</h3><p>Declaration of Candidacy</p>
      </body></html>
    `;
    const madison = parseMadisonClerkFilingsHtml(madisonHtml);
    expect(madison).toHaveLength(3);
    expect(madison.map((m) => [m.district, m.candidateName])).toEqual([
      [1, 'Jordan One'],
      [3, 'Casey NonCand'],
      [3, 'Morgan Challenger'],
    ]);
    expect(madison[1]).toMatchObject({
      district: 3,
      noncandidacy: 'filed',
      declarationOfCandidacy: 'not_observed',
      terminatesCurrentService: false,
    });
    expect(madison[2]).toMatchObject({
      district: 3,
      financeRegistration: 'filed',
      declarationOfCandidacy: 'filed',
      economicInterest: 'not_observed',
      nominationPapersAudited: 'not_observed',
    });

    // Oneida / Utica NY petition lines across page break + supplement without truncating initial table.
    const oneida = parseOneidaPetitionLines([
      {
        petitionId: 'P-101',
        filedDate: '04/01/2025',
        office: 'Utica Common Council District 1',
        candidateName: 'Alex Rivera',
        petitionPresenter: 'Pat Presenter',
        petitionLine: 'Conservative',
        candidateParty: 'Republican',
        requiredSignatures: 25,
        scope: 'initial',
      },
      {
        // Wrapped child row after page break inherits P-101 and 04/01/2025.
        petitionId: null,
        filedDate: null,
        office: 'Utica Common Council District 1',
        candidateName: 'Alex Rivera',
        petitionPresenter: 'Pat Presenter',
        petitionLine: 'Republican',
        candidateParty: 'Republican',
        requiredSignatures: 120,
        scope: 'initial',
      },
      {
        petitionId: 'P-205',
        filedDate: '05/20/2025',
        office: 'Utica Common Council At-Large',
        candidateName: 'Jordan Chen',
        petitionLine: 'Working Families',
        candidateParty: 'Democratic',
        requiredSignatures: 40,
        scope: 'supplement',
      },
    ]);
    expect(oneida).toHaveLength(3);
    expect(oneida.filter((r) => r.partyLineMismatch)).toHaveLength(2);
    expect(oneida.map((r) => r.mutatesServingAffiliation)).toEqual([false, false, false]);
    expect(oneida.find((r) => r.petitionLine === 'Republican')?.petitionId).toBe('P-101');
    expect(oneida.find((r) => r.petitionLine === 'Republican')?.filedDate).toBe('2025-04-01');
  });

  it('ignores empty Madison milestone lines, recognizes audited papers variants, and includes Mayor in parseMadisonClerkAllFilingsHtml', () => {
    const html = `
      <html><body>
        <h2>Mayor</h2>
        <h3>Alex River</h3>
        <ul>
          <li>Campaign Finance Registration: 12/01/2026</li>
          <li>Declaration of Candidacy: 12/04/2026</li>
          <li>Statement of Economic Interests:</li>
          <li>Nomination Papers: Audited (240 valid)</li>
          <li>Email: alex.river@example.invalid</li>
        </ul>
        <h3>Jordan Blake</h3>
        <ul>
          <li>Campaign Finance Registration: Filed</li>
          <li>Declaration of Candidacy:</li>
          <li>Statement of Economic Interests: N/A</li>
          <li>Signatures Audited: Pending</li>
        </ul>
        <h2>Common Council</h2>
        <h3>District 1</h3>
        <h3>Casey Stone</h3>
        <dl>
          <dt>Campaign Finance Registration</dt><dd>12/02/2026</dd>
          <dt>Declaration of Candidacy</dt><dd>12/05/2026</dd>
          <dt>Statement of Economic Interests</dt><dd></dd>
          <dt>Papers Audited</dt><dd>Yes</dd>
        </dl>
        <h3>District 3</h3>
        <h3>Morgan Vale</h3>
        <table>
          <tr><td>Statement of Economic Interests</td><td>12/10/2026</td></tr>
          <tr><td>Valid Signatures</td><td>215</td></tr>
          <tr><td>Notification of Noncandidacy</td><td></td></tr>
        </table>
        <h2>School Board</h2>
        <h3>Seat 1</h3>
        <h3>Taylor School</h3>
        <p>Declaration of Candidacy: 12/08/2026</p>
      </body></html>
    `;

    const all = parseMadisonClerkAllFilingsHtml(html);
    expect(all.map((e) => [e.office, e.district, e.candidateName])).toEqual([
      ['Common Council', 1, 'Casey Stone'],
      ['Common Council', 3, 'Morgan Vale'],
      ['Mayor', null, 'Alex River'],
      ['Mayor', null, 'Jordan Blake'],
    ]);

    const alex = all.find((e) => e.candidateName === 'Alex River');
    expect(alex).toMatchObject({
      office: 'Mayor',
      district: null,
      financeRegistration: 'filed',
      declarationOfCandidacy: 'filed',
      economicInterest: 'not_observed',
      nominationPapersAudited: 'filed',
      noncandidacy: 'not_observed',
      filedOn: '2026-12-01',
    });

    const jordan = all.find((e) => e.candidateName === 'Jordan Blake');
    expect(jordan).toMatchObject({
      financeRegistration: 'filed',
      declarationOfCandidacy: 'not_observed',
      economicInterest: 'not_observed',
      nominationPapersAudited: 'not_observed',
    });

    const casey = all.find((e) => e.candidateName === 'Casey Stone');
    expect(casey).toMatchObject({
      district: 1,
      economicInterest: 'not_observed',
      nominationPapersAudited: 'filed',
    });

    const morgan = all.find((e) => e.candidateName === 'Morgan Vale');
    expect(morgan).toMatchObject({
      district: 3,
      economicInterest: 'filed',
      nominationPapersAudited: 'filed',
      noncandidacy: 'not_observed',
    });

    // Common Council helper stays scoped to odd council districts while honoring repaired milestone rules.
    const councilOnly = parseMadisonClerkFilingsHtml(html);
    expect(councilOnly.map((e) => e.candidateName)).toEqual(['Casey Stone', 'Morgan Vale']);
  });
});
