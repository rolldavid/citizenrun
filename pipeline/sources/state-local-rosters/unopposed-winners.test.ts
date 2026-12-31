import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadUnopposedRules } from '../../lib/data-files.ts';
import {
  NEZ_PERCE_UNOPPOSED_PAST_RESULTS_URL,
  NEZ_PERCE_UNOPPOSED_RECENT_CYCLES,
  buildUtahPmnSearchQueries,
  computeUtahStatutoryTermEnd,
  containsPii,
  deriveUnopposedBySetSubtraction,
  isPiiColumnHeader,
  mergeNezPerceUnopposedPapers,
  officeLevelFromTypeId,
  parseCaCfmr009Report,
  parseCancellationNotice,
  parseExplicitUnopposedReport,
  parseFlUnopposedCsv,
  parseLaUnopposedCsv,
  parseNezPerceUnopposedLines,
  parseNezPerceUnopposedPdf,
  parseSanDiegoUnopposedCsv,
  parseSloSufficientCandidatesNotice,
  resolveUnopposedRule,
  scrubPiiText,
  stripPiiRecord,
} from './unopposed-winners.ts';
import type { SetSubtractionInput, SoleCandidatePolicy } from './unopposed-winners.ts';

function assertZeroPiiOutput(result: unknown, forbiddenSnippets: readonly string[]): void {
  const serialized = JSON.stringify(result);
  for (const snippet of forbiddenSnippets) {
    expect(serialized).not.toContain(snippet);
  }
  expect(containsPii(serialized)).toBe(false);
}

describe('PII stripping helpers', () => {
  it('identifies and strips home address, phone, email, and voter ID columns in memory', () => {
    const raw = {
      Office: 'City Council, District 2',
      Candidate: 'Maria Elena Garcia',
      Status: 'Unopposed',
      Residence_Address: '742 Evergreen Terrace',
      MailingAddress: 'PO Box 412',
      Phone: '(555) 234-5678',
      Email: 'maria.garcia@example.org',
      Voter_ID: 'VUID-9948271',
      DOB: '1978-04-12',
    };

    expect(isPiiColumnHeader('Residence_Address')).toBe(true);
    expect(isPiiColumnHeader('Voter_ID')).toBe(true);
    expect(isPiiColumnHeader('Office')).toBe(false);

    const { clean, strippedCount } = stripPiiRecord(raw);
    expect(strippedCount).toBe(6);
    expect(clean).toEqual({
      Office: 'City Council, District 2',
      Candidate: 'Maria Elena Garcia',
      Status: 'Unopposed',
    });
  });

  it('scrubs inline and labeled PII from free text before parsing', () => {
    const raw = [
      'Office: Mayor - Vote For: 1',
      'Candidate: Samuel Adams',
      'Residence Address: 123 Oak Street, Apt 4B',
      'Phone: 916-555-0199',
      'Email: sam@example.net',
      'Voter ID: CA8849201',
      'Status: Qualified | On Ballot: No',
    ].join('\n');

    const { text, strippedCount } = scrubPiiText(raw);
    expect(strippedCount).toBeGreaterThanOrEqual(4);
    expect(text).not.toContain('123 Oak Street');
    expect(text).not.toContain('916-555-0199');
    expect(text).not.toContain('sam@example.net');
    expect(text).not.toContain('CA8849201');
    expect(text).toContain('Samuel Adams');
  });
});

describe('Path A — Explicit Source Status Flag', () => {
  it('parses CA CFMR009 block-text report, skips On Ballot: Yes, emits vacancies, and strips PII', () => {
    const fixture = [
      'COUNTY OF SACRAMENTO - CANDIDATE LISTING (CFMR009)',
      '--------------------------------------------------',
      'Sacramento Municipal Utility District, Ward 3 - Vote For: 1',
      'Candidate: Elena Ramirez',
      'Residence Address: 4510 Maple Ave, Sacramento CA 95814',
      'Phone: (916) 555-0142',
      'Email: elena.ramirez@example.test',
      'Voter ID: 10948273',
      'Party: Nonpartisan',
      'Status: Qualified',
      'On Ballot: No',
      '',
      'Elk Grove Water District Board - Vote For: 3',
      'Candidate: Marcus Vance | Party: Nonpartisan | Status: Qualified | On Ballot: No',
      'Residence Address: 881 Pine Rd',
      'Candidate: Hannah Lin | Party: Nonpartisan | Status: Qualified | On Ballot: No',
      'Candidate: Robert Dole | Party: Nonpartisan | Status: Withdrawn | On Ballot: No',
      '',
      'City of Folsom Mayor - Vote For: 1',
      'Candidate: Alice Wong | Status: Qualified | On Ballot: Yes',
      'Candidate: David Kim | Status: Qualified | On Ballot: Yes',
    ].join('\n');

    const result = parseCaCfmr009Report(fixture, {
      jurisdiction: 'Sacramento County',
      electionDate: '2026-11-03',
      sourceUrl: 'https://elections.saccounty.gov/cfmr009.txt',
    });

    expect(result.strippedPiiCount).toBeGreaterThanOrEqual(5);
    expect(result.winners).toHaveLength(3);
    expect(result.winners.map((w) => [w.officeTitle, w.candidateName, w.magnitude])).toEqual([
      ['Sacramento Municipal Utility District, Ward 3', 'Elena Ramirez', 1],
      ['Elk Grove Water District Board', 'Marcus Vance', 3],
      ['Elk Grove Water District Board', 'Hannah Lin', 3],
    ]);
    expect(result.winners[0]).toMatchObject({
      path: 'explicit_status_flag',
      state: 'CA',
      seat: 'Ward 3',
      statusFlag: 'On Ballot: No',
      sourceFormat: 'ca-cfmr009',
    });

    // Elk Grove Water District had 2 qualified of 3 seats -> 1 unfilled seat vacancy
    expect(result.vacancies).toEqual([
      {
        state: 'CA',
        jurisdiction: 'Sacramento County',
        officeTitle: 'Elk Grove Water District Board',
        seat: null,
        electionDate: '2026-11-03',
        magnitude: 3,
        qualifiedCount: 2,
        unfilledSeats: 1,
        reason: 'underfilled_unopposed',
        sourceFormat: 'ca-cfmr009',
        sourceUrl: 'https://elections.saccounty.gov/cfmr009.txt',
      },
    ]);

    assertZeroPiiOutput(result, [
      '4510 Maple Ave',
      '881 Pine Rd',
      '(916) 555-0142',
      'elena.ramirez@example.test',
      '10948273',
    ]);
  });

  it('parses real CFMR009 clerk PDF layout for San Joaquin, Tehama, and San Luis Obispo while stripping all PII', () => {
    const sjFixture = [
      'November 3 2026 General Election - 11/3/2026',
      'Contests: 2519 to 7753 -',
      'Candidate List',
      'Qualified Candidates Only',
      'All Qualified Dates',
      'Contest',
      'San Joaquin Delta CCD Trustee Area 3 On Ballot: No2533 Vote For: 1',
      'JANET RIVERAQualified 1 Candidate Stmt Filed? Yes - 7/31/2026',
      'Delta College Trustee',
      'Res: 1200 Maple St, Stockton CA 95202 Mail: PO Box 44 Main: (209) 555-0199',
      'Email: jrivera@example.test',
      'example.orgWebsite:',
      'San Joaquin Delta CCD Trustee Area 4 On Ballot: Yes2534 Vote For: 1',
      'CHARLES R. JENNINGSQualified 1 Candidate Stmt Filed? No',
      'TONY SHAHQualified 2 Candidate Stmt Filed? Yes - 7/15/2026',
      'Lockeford Community Services District On Ballot: No4100 Vote For: 3',
      'CARLOS MENDEZQualified 1 Candidate Stmt Filed? No',
      'Res: Do Not Release Res Addr Mail: Do Not Release Mail Addr',
    ].join('\n');

    const sj = parseCaCfmr009Report(sjFixture, {
      jurisdiction: 'San Joaquin County',
      electionDate: '2026-11-03',
      sourceUrl: 'https://www.sjgov.org/cfmr009.pdf',
    });

    expect(sj.strippedPiiCount).toBeGreaterThanOrEqual(4);
    expect(sj.winners.map((w) => [w.officeTitle, w.seat, w.candidateName, w.magnitude])).toEqual([
      ['San Joaquin Delta CCD Trustee Area 3', 'Trustee Area 3', 'JANET RIVERA', 1],
      ['Lockeford Community Services District', null, 'CARLOS MENDEZ', 3],
    ]);
    expect(sj.vacancies).toHaveLength(1);
    expect(sj.vacancies[0]).toMatchObject({
      officeTitle: 'Lockeford Community Services District',
      magnitude: 3,
      qualifiedCount: 1,
      unfilledSeats: 2,
      reason: 'underfilled_unopposed',
    });
    assertZeroPiiOutput(sj, [
      '1200 Maple St',
      'PO Box 44',
      '(209) 555-0199',
      'jrivera@example.test',
      'example.org',
    ]);

    const tehamaFixture = [
      'November 3 2026 General Election - 11/3/2026',
      'Contest',
      'Antelope School District Governing Board Member On Ballot: No3010 Vote For: 3',
      'MARIA TORRESQualified 1 Candidate Stmt Filed? No',
      'KEVIN BROOKSQualified 2 Candidate Stmt Filed? No',
      'Email: kbrooks@example.test',
      'Corning Union Elementary Governing Board Member On Ballot: No3020 Vote For: 3',
      'ONE FILERQualified 1 Candidate Stmt Filed? No',
      'TWO FILERQualified 2 Candidate Stmt Filed? No',
      'THREE FILERQualified 3 Candidate Stmt Filed? No',
      'FOUR FILERQualified 4 Candidate Stmt Filed? No',
    ].join('\n');

    const tehama = parseCaCfmr009Report(tehamaFixture, {
      jurisdiction: 'Tehama County',
      electionDate: '2026-11-03',
      sourceUrl: 'https://www.tehama.gov/cfmr009.pdf',
    });
    expect(tehama.winners.map((w) => w.candidateName)).toEqual(['MARIA TORRES', 'KEVIN BROOKS']);
    expect(tehama.rejected).toHaveLength(1);
    expect(tehama.rejected[0]?.reason).toBe('contested_exceeds_magnitude');
    assertZeroPiiOutput(tehama, ['kbrooks@example.test']);

    const slo2024Fixture = [
      'November 5 2024 General Election - 11/5/2024',
      'Contest',
      'San Luis Obispo County Board of Education GOVERNING BOARD MEMBER TA1 On Ballot: No3611 Vote For: 1',
      'Diane A WardQualified 1 Candidate Stmt Filed? No',
      'Res: Not Authorized to Release Mail: PO Box 3242',
      'Paso Robles CA 93447',
      'Email: dward@example.test',
    ].join('\n');

    const slo2024 = parseCaCfmr009Report(slo2024Fixture, {
      jurisdiction: 'San Luis Obispo County',
      electionDate: '2024-11-05',
      sourceUrl: 'https://www.slocounty.ca.gov/cfmr009-2024.pdf',
    });
    expect(slo2024.winners).toHaveLength(1);
    expect(slo2024.winners[0]).toMatchObject({
      candidateName: 'Diane A Ward',
      seat: 'Trustee Area 1',
      statusFlag: 'On Ballot: No',
    });
    assertZeroPiiOutput(slo2024, ['PO Box 3242', 'Paso Robles CA 93447', 'dward@example.test']);
  });

  it('parses San Luis Obispo Elections Code 10515 notice (sufficient candidates vs unfilled vacancies)', () => {
    const sloNotice = [
      'COUNTY OF SAN LUIS OBISPO',
      'OFFICES WITH SUFFICIENT CANDIDATES - For the following office(s), the number of qualified',
      'candidates does not exceed the number of positions to be filled:',
      'COMMUNITY SERVICES DISTRICTS',
      'HERITAGE RANCH COMMUNITY SERVICES DISTRICT DIRECTOR – MICHAEL CAMOU, BILL BARKER,',
      'JR.',
      'SCHOOL DISTRICTS',
      'SAN LUIS OBISPO COUNTY BOARD OF EDUCATION, GOVERNING BOARD MEMBER – TRUSTEE AREA 2',
      '– KATHRYN MADONNA',
      'OFFICES WITH NO CANDIDATE OR AN INSUFFICIENT NUMBER OF CANDIDATES',
      'COMMUNITY SERVICES DISTRICTS',
      'AVILA BEACH COMMUNITY SERVICES DISTRICT DIRECTOR – NO CANDIDATES FILED / 3 REMAINING',
      'OFFICES OPEN',
    ].join('\n');

    const parsed = parseSloSufficientCandidatesNotice(sloNotice, {
      jurisdiction: 'San Luis Obispo County',
      electionDate: '2026-11-03',
      sourceUrl: 'https://www.slocounty.ca.gov/slo-2026.pdf',
    });
    expect(parsed.winners.map((w) => [w.officeTitle, w.seat, w.candidateName])).toEqual([
      ['HERITAGE RANCH COMMUNITY SERVICES DISTRICT DIRECTOR', null, 'MICHAEL CAMOU'],
      ['HERITAGE RANCH COMMUNITY SERVICES DISTRICT DIRECTOR', null, 'BILL BARKER, JR.'],
      [
        'SAN LUIS OBISPO COUNTY BOARD OF EDUCATION, GOVERNING BOARD MEMBER – TRUSTEE AREA 2',
        'TRUSTEE AREA 2',
        'KATHRYN MADONNA',
      ],
    ]);
    expect(parsed.vacancies).toHaveLength(1);
    expect(parsed.vacancies[0]).toMatchObject({
      officeTitle: 'AVILA BEACH COMMUNITY SERVICES DISTRICT DIRECTOR',
      unfilledSeats: 3,
      reason: 'no_qualified_candidates',
    });
  });

  it('parses CA CFMR009 CSV export while stripping PII columns', () => {
    const csv = [
      'Contest,Vote For,Candidate Name,Party,On Ballot,Status,Home Address,Phone,Email,VoterID',
      '"Mesa Water District, Division 2",1,Clara Oswald,Nonpartisan,No,Qualified,"999 Cedar Blvd",714-555-0188,clara@example.org,V998877',
      '"City Council, District 1",1,John Smith,Nonpartisan,Yes,Qualified,"100 Oak St",714-555-0100,john@example.org,V112233',
    ].join('\n');

    const result = parseExplicitUnopposedReport('ca-cfmr009', csv, {
      jurisdiction: 'Orange County',
      electionDate: '2026-11-03',
      sourceUrl: 'https://ocvote.gov/cfmr009.csv',
    });

    expect(result.strippedPiiCount).toBe(8);
    expect(result.winners).toHaveLength(1);
    expect(result.winners[0]?.candidateName).toBe('Clara Oswald');
    expect(result.winners[0]?.seat).toBe('Division 2');
    assertZeroPiiOutput(result, ['999 Cedar Blvd', '714-555-0188', 'clara@example.org', 'V998877']);
  });

  it('parses San Diego Election=NO + Winner=YES CSV with PII stripping and vacancy detection', () => {
    const csv = [
      'Office,Vote For,Candidate,Election,Winner,Status,Mailing Address,Telephone,Email,Voter_ID',
      '"Alpine Union School District Board",2,Patricia Gomez,NO,YES,Qualified,"44 Hill Rd",619-555-0111,pgomez@example.com,SD-44112',
      '"Alpine Union School District Board",2,Thomas Blake,NO,NO,Withdrawn,"45 Hill Rd",619-555-0112,tblake@example.com,SD-44113',
      '"San Diego City Council, District 4",1,Jordan Ellis,YES,NO,Qualified,"88 Bay Dr",619-555-0113,jellis@example.com,SD-44114',
    ].join('\n');

    const result = parseSanDiegoUnopposedCsv(csv, {
      electionDate: '2026-11-03',
      sourceUrl: 'https://sdvote.com/candidates.csv',
    });

    expect(result.strippedPiiCount).toBe(12);
    expect(result.winners).toHaveLength(1);
    expect(result.winners[0]).toMatchObject({
      state: 'CA',
      jurisdiction: 'San Diego County',
      officeTitle: 'Alpine Union School District Board',
      candidateName: 'Patricia Gomez',
      statusFlag: 'Election=NO, Winner=YES',
      sourceFormat: 'ca-san-diego',
    });
    expect(result.vacancies).toHaveLength(1);
    expect(result.vacancies[0]?.unfilledSeats).toBe(1);
    assertZeroPiiOutput(result, ['44 Hill Rd', '619-555-0111', 'pgomez@example.com', 'SD-44112']);
  });

  it('parses FL Unopposed / Elected candidate list and excludes active/withdrawn/disqualified rows', () => {
    const csv = [
      'County,OfficeTitle,FirstName,LastName,Party,Status,VoteFor,Addr1,Phone,Email,VoterID',
      'Pinellas,"Clerk of the Circuit Court",Ken,Burke,REP,Unopposed,1,"123 Palm Ave",727-555-0190,kburke@example.org,FL-102938',
      'Pinellas,"School Board, District 1",Laura,Hine,NPA,Elected,1,"456 Gulf Blvd",727-555-0191,lhine@example.org,FL-102939',
      'Pinellas,"County Commissioner, District 3",Chris,Latvala,REP,Active,1,"789 Bay St",727-555-0192,clat@example.org,FL-102940',
      'Pinellas,"Tax Collector",Charles,Thomas,REP,Withdrawn,1,"321 Oak Ln",727-555-0193,cthom@example.org,FL-102941',
    ].join('\n');

    const result = parseFlUnopposedCsv(csv, {
      electionDate: '2026-11-03',
      sourceUrl: 'https://dos.elections.myflorida.com/candidates.csv',
    });

    expect(result.strippedPiiCount).toBe(16);
    expect(result.winners).toHaveLength(2);
    expect(result.winners.map((w) => [w.candidateName, w.statusFlag, w.party])).toEqual([
      ['Ken Burke', 'Unopposed', 'REP'],
      ['Laura Hine', 'Elected', 'NPA'],
    ]);
    assertZeroPiiOutput(result, [
      '123 Palm Ave',
      '727-555-0190',
      'kburke@example.org',
      'FL-102938',
    ]);
  });

  it('parses LA Unopposed qualifying export and strips PII columns', () => {
    const csv = [
      'Parish,Office,CandidateName,Party,QualifyingStatus,Seats,StreetAddress,Phone,Email,VUID',
      'Orleans,"Assessor",Erroll Williams,DEM,Unopposed,1,"500 Canal St",504-555-0122,ewill@example.org,LA-55001',
      'Orleans,"Sheriff",Susan Hutson,DEM,Qualified,1,"600 Poydras St",504-555-0123,shutson@example.org,LA-55002',
      'Caddo,"Coroner",Todd Thoma,REP,Disqualified,1,"700 Texas Ave",318-555-0124,tthoma@example.org,LA-55003',
    ].join('\n');

    const result = parseLaUnopposedCsv(csv, {
      electionDate: '2026-11-03',
      sourceUrl: 'https://voterportal.sos.la.gov/qualifying.csv',
    });

    expect(result.strippedPiiCount).toBe(12);
    expect(result.winners).toHaveLength(1);
    expect(result.winners[0]).toMatchObject({
      state: 'LA',
      jurisdiction: 'Orleans',
      officeTitle: 'Assessor',
      candidateName: 'Erroll Williams',
      party: 'DEM',
      statusFlag: 'Unopposed',
      sourceFormat: 'la-unopposed',
    });
    assertZeroPiiOutput(result, ['500 Canal St', '504-555-0122', 'ewill@example.org', 'LA-55001']);
  });
});

describe('Path B — Exact Set Subtraction (all 5 safety invariants)', () => {
  function baseInput(overrides: Partial<SetSubtractionInput> = {}): SetSubtractionInput {
    return {
      state: 'CA',
      policy: 'off_ballot_declared',
      snapshotDate: '2026-08-20',
      finalDeadlineDate: '2026-08-14',
      electionDate: '2026-11-03',
      sourceUrl: 'https://county.example.gov/qualified-filers.csv',
      filers: [
        {
          contestKey: 'water-board-div-1',
          officeTitle: 'Valley Water District, Division 1',
          jurisdiction: 'Fresno County',
          magnitude: 1,
          candidateName: 'Angela Morales',
          party: null,
          status: 'Qualified',
        },
      ],
      contestedBallotKeys: new Set(['city-mayor']),
      ...overrides,
    };
  }

  it('Invariant 1: hard-blocks writein_can_beat and on_ballot policies', () => {
    const blockedPolicies: readonly [SoleCandidatePolicy, string][] = [
      ['writein_can_beat', 'policy_blocked_writein_can_beat'],
      ['on_ballot', 'policy_blocked_on_ballot'],
    ];

    for (const [policy, expectedReason] of blockedPolicies) {
      const result = deriveUnopposedBySetSubtraction(baseInput({ policy }));
      expect(result.winners).toEqual([]);
      expect(result.vacancies).toEqual([]);
      expect(result.rejected).toHaveLength(1);
      expect(result.rejected[0]?.reason).toBe(expectedReason);
    }
  });

  it('Invariant 1: requires explicit post-deadline cancellationOrderProof for off_ballot_if_local_vote', () => {
    const withoutProof = deriveUnopposedBySetSubtraction(
      baseInput({ policy: 'off_ballot_if_local_vote', cancellationOrderProof: null }),
    );
    expect(withoutProof.winners).toEqual([]);
    expect(withoutProof.rejected[0]?.reason).toBe('missing_cancellation_order');

    const preDeadlineProof = deriveUnopposedBySetSubtraction(
      baseInput({
        policy: 'off_ballot_if_local_vote',
        cancellationOrderProof: {
          documentRef: 'Res. 2026-41',
          orderDate: '2026-08-14', // same day as finalDeadlineDate -> rejected
          sourceUrl: 'https://county.example.gov/res-2026-41.pdf',
        },
      }),
    );
    expect(preDeadlineProof.winners).toEqual([]);
    expect(preDeadlineProof.rejected[0]?.reason).toBe('missing_cancellation_order');

    const withValidProof = deriveUnopposedBySetSubtraction(
      baseInput({
        policy: 'off_ballot_if_local_vote',
        cancellationOrderProof: {
          documentRef: 'Res. 2026-42',
          orderDate: '2026-08-18',
          sourceUrl: 'https://county.example.gov/res-2026-42.pdf',
        },
      }),
    );
    expect(withValidProof.winners).toHaveLength(1);
    expect(withValidProof.winners[0]?.statutoryBasis).toContain('Res. 2026-42');
  });

  it('Invariant 2: rejects pre-deadline and same-day snapshots (snapshotDate > finalDeadlineDate)', () => {
    const before = deriveUnopposedBySetSubtraction(
      baseInput({ snapshotDate: '2026-08-10', finalDeadlineDate: '2026-08-14' }),
    );
    expect(before.winners).toEqual([]);
    expect(before.rejected[0]?.reason).toBe('pre_deadline_snapshot');

    const sameDay = deriveUnopposedBySetSubtraction(
      baseInput({ snapshotDate: '2026-08-14', finalDeadlineDate: '2026-08-14' }),
    );
    expect(sameDay.winners).toEqual([]);
    expect(sameDay.rejected[0]?.reason).toBe('pre_deadline_snapshot');
  });

  it('Invariant 3: excludes Withdrawn, Disqualified, and Did Not Qualify filers', () => {
    const result = deriveUnopposedBySetSubtraction(
      baseInput({
        filers: [
          {
            contestKey: 'fire-board-seat-a',
            officeTitle: 'Central Fire District Board, Seat A',
            jurisdiction: 'Fresno County',
            magnitude: 1,
            candidateName: 'Daniel Ortiz',
            status: 'Qualified',
          },
          {
            contestKey: 'fire-board-seat-a',
            officeTitle: 'Central Fire District Board, Seat A',
            jurisdiction: 'Fresno County',
            magnitude: 1,
            candidateName: 'Brenda Cole',
            status: 'Withdrawn',
          },
          {
            contestKey: 'fire-board-seat-a',
            officeTitle: 'Central Fire District Board, Seat A',
            jurisdiction: 'Fresno County',
            magnitude: 1,
            candidateName: 'Victor Ruiz',
            status: 'Disqualified',
          },
          {
            contestKey: 'fire-board-seat-a',
            officeTitle: 'Central Fire District Board, Seat A',
            jurisdiction: 'Fresno County',
            magnitude: 1,
            candidateName: 'Nora Hayes',
            status: 'Did Not Qualify',
          },
        ],
      }),
    );

    expect(result.winners).toHaveLength(1);
    expect(result.winners[0]?.candidateName).toBe('Daniel Ortiz');
    expect(result.vacancies).toEqual([]);
  });

  it('Invariant 4: rejects contests present in contested ballot set or exceeding magnitude', () => {
    const result = deriveUnopposedBySetSubtraction(
      baseInput({
        contestedBallotKeys: ['Water Board Div 1'],
        filers: [
          {
            contestKey: 'water-board-div-1',
            officeTitle: 'Valley Water District, Division 1',
            magnitude: 1,
            candidateName: 'Angela Morales',
            status: 'Qualified',
          },
          {
            contestKey: 'school-board-at-large',
            officeTitle: 'Unified School Board, At-Large',
            magnitude: 2,
            candidateName: 'Grace Park',
            status: 'Qualified',
          },
          {
            contestKey: 'school-board-at-large',
            officeTitle: 'Unified School Board, At-Large',
            magnitude: 2,
            candidateName: 'Henry Chen',
            status: 'Qualified',
          },
          {
            contestKey: 'school-board-at-large',
            officeTitle: 'Unified School Board, At-Large',
            magnitude: 2,
            candidateName: 'Isabel Soto',
            status: 'Qualified',
          },
        ],
      }),
    );

    expect(result.winners).toEqual([]);
    expect(result.rejected.map((r) => [r.contestKey, r.reason])).toEqual([
      ['water-board-div-1', 'present_in_contested_ballot'],
      ['school-board-at-large', 'contested_exceeds_magnitude'],
    ]);
  });

  it('Invariant 5: emits explicit unfilledSeats vacancy signals when qualified < magnitude (partial and zero)', () => {
    const result = deriveUnopposedBySetSubtraction(
      baseInput({
        filers: [
          {
            contestKey: 'hospital-board',
            officeTitle: 'Sierra Hospital District Board',
            jurisdiction: 'Fresno County',
            magnitude: 3,
            candidateName: 'Rachel Novak',
            status: 'Qualified',
          },
          {
            contestKey: 'cemetery-board',
            officeTitle: 'Kings Cemetery District Board',
            jurisdiction: 'Fresno County',
            magnitude: 2,
            candidateName: 'Gary Fisher',
            status: 'Withdrawn',
          },
        ],
      }),
    );

    expect(result.winners).toHaveLength(1);
    expect(result.winners[0]?.candidateName).toBe('Rachel Novak');
    expect(result.vacancies).toEqual([
      {
        state: 'CA',
        jurisdiction: 'Fresno County',
        officeTitle: 'Sierra Hospital District Board',
        seat: null,
        electionDate: '2026-11-03',
        magnitude: 3,
        qualifiedCount: 1,
        unfilledSeats: 2,
        reason: 'underfilled_unopposed',
        sourceFormat: 'set-subtraction',
        sourceUrl: 'https://county.example.gov/qualified-filers.csv',
      },
      {
        state: 'CA',
        jurisdiction: 'Fresno County',
        officeTitle: 'Kings Cemetery District Board',
        seat: null,
        electionDate: '2026-11-03',
        magnitude: 2,
        qualifiedCount: 0,
        unfilledSeats: 2,
        reason: 'no_qualified_candidates',
        sourceFormat: 'set-subtraction',
        sourceUrl: 'https://county.example.gov/qualified-filers.csv',
      },
    ]);
  });
});

describe('Path C — Cancellation Notices (UT PMN, DE, AZ 16-410/16-822, TX Forms 13-1/13-2)', () => {
  it('parses UT Public Notice Website (PMN) cancellation notice under UT Code 20A-1-206', () => {
    const notice = [
      'PUBLIC NOTICE OF CANCELLATION OF MUNICIPAL ELECTION',
      'Pursuant to Utah Code 20A-1-206, the City of Midway hereby cancels the municipal election.',
      'Office | Candidate',
      'Mayor (Seats: 1) | Celeste Johnson',
      'City Council, At-Large (Seats: 2) | Craig Simons',
      'Phone: (435) 555-0190',
      'Address: 75 N 100 W Main Street',
    ].join('\n');

    const result = parseCancellationNotice('ut-pmn', notice, {
      jurisdiction: 'Midway',
      electionDate: '2025-11-04',
      sourceUrl: 'https://www.utah.gov/pmn/files/12345.html',
    });

    expect(result.winners).toHaveLength(2);
    expect(result.winners[0]).toMatchObject({
      path: 'cancellation_notice',
      state: 'UT',
      officeTitle: 'Mayor',
      candidateName: 'Celeste Johnson',
      sourceFormat: 'ut-pmn',
    });
    expect(result.winners[0]?.statutoryBasis).toContain('20A-1-206');
    expect(result.vacancies).toHaveLength(1);
    expect(result.vacancies[0]?.unfilledSeats).toBe(1);
    assertZeroPiiOutput(result, ['(435) 555-0190', 'Main Street']);
  });

  it('parses DE election-canceled notice with declared winners and unfilled seat vacancy', () => {
    const notice = [
      'NOTICE OF CANCELLATION OF ELECTION',
      'Town of Bethany Beach — Election Canceled because no contest exceeds seats open.',
      'Town Council, Seat 1: Rosemary Hardiman - Declared Elected',
      'Town Council, Seat 2: Patrick Sheplee - Declared Elected',
      'Town Council, Seat 3 (Seats: 1): No qualified candidates filed',
    ].join('\n');

    const result = parseCancellationNotice('de-canceled', notice, {
      jurisdiction: 'Bethany Beach',
      electionDate: '2026-09-12',
      sourceUrl: 'https://elections.delaware.gov/municipal/bethany-canceled.html',
    });

    expect(result.winners).toHaveLength(2);
    expect(result.winners.map((w) => w.candidateName)).toEqual([
      'Rosemary Hardiman',
      'Patrick Sheplee',
    ]);
    expect(result.vacancies).toHaveLength(1);
    expect(result.vacancies[0]).toMatchObject({
      state: 'DE',
      officeTitle: 'Town Council, Seat 3',
      unfilledSeats: 1,
      reason: 'no_qualified_candidates',
    });
  });

  it('parses AZ A.R.S. 16-410 / 16-822 cancellation resolution including prose declarations', () => {
    const notice = [
      'BOARD OF SUPERVISORS RESOLUTION CANCELING SCHOOL BOARD ELECTION',
      'Pursuant to A.R.S. 16-410, the Maricopa County Board of Supervisors cancels the election.',
      'Elena Vance is hereby appointed in lieu of election to the office of Mesa Unified School District Governing Board.',
      'Precinct Committeeman, Precinct 14: Robert Alvarez (REP)',
      'Email: clerk@example.test',
    ].join('\n');

    const result = parseCancellationNotice('az-cancellation', notice, {
      jurisdiction: 'Maricopa County',
      electionDate: '2026-11-03',
      sourceUrl: 'https://maricopa.gov/bos/resolutions/2026-16-410.pdf',
    });

    expect(result.winners).toHaveLength(2);
    expect(result.winners.map((w) => [w.officeTitle, w.candidateName, w.party])).toEqual([
      ['Mesa Unified School District Governing Board', 'Elena Vance', null],
      ['Precinct Committeeman, Precinct 14', 'Robert Alvarez', 'REP'],
    ]);
    expect(result.winners[0]?.statutoryBasis).toContain('16-410');
    assertZeroPiiOutput(result, ['clerk@example.test']);
  });

  it('parses TX SOS Forms 13-1 / 13-2 Order of Cancellation and Certification of Unopposed Candidates', () => {
    const notice = [
      'Form 13-2 — ORDER OF CANCELLATION (Texas Election Code Sec. 2.053)',
      'Certification of Unopposed Candidates (Form 13-1) having been received:',
      'Mayor | Javier Mendez - Declared Elected',
      'City Council, Place 2 | Susan Thornton - Declared Elected',
      'City Council, Place 4 | Kevin Brooks - Declared Elected',
      'Residence Address: 201 Congress Ave, Austin TX 78701',
      'Voter ID: VUID-88271625',
    ].join('\n');

    const result = parseCancellationNotice('tx-form-13', notice, {
      jurisdiction: 'City of Round Rock',
      electionDate: '2026-05-02',
      sourceUrl: 'https://roundrocktexas.gov/elections/form-13-2.pdf',
    });

    expect(result.winners).toHaveLength(3);
    expect(result.winners.map((w) => [w.officeTitle, w.seat, w.candidateName])).toEqual([
      ['Mayor', null, 'Javier Mendez'],
      ['City Council, Place 2', 'Place 2', 'Susan Thornton'],
      ['City Council, Place 4', 'Place 4', 'Kevin Brooks'],
    ]);
    expect(result.winners[0]?.statutoryBasis).toContain('Form 13-1 / Form 13-2');
    assertZeroPiiOutput(result, ['201 Congress Ave', 'VUID-88271625']);
  });

  it('returns empty results cleanly when a document is not a cancellation notice', () => {
    const unrelated = 'Notice of Public Hearing on Annual Municipal Budget\nMayor: Jane Doe';
    const result = parseCancellationNotice('ut-pmn', unrelated, {
      sourceUrl: 'https://www.utah.gov/pmn/budget.html',
    });
    expect(result.winners).toEqual([]);
    expect(result.vacancies).toEqual([]);
  });

  it('parses Yavapai County Board of Supervisors resolutions, skips 0-seat Ventura Ranch, and keeps dual-board holders', () => {
    const res2179 = [
      'YAVAPAI COUNTY BOARD OF SUPERVISORS',
      'RESOLUTION NO. 2179',
      'WHEREAS, A.R.S. § 16-410(A) provides that the county board of supervisors may cancel the election.',
      'WHEREAS, two positions on the Board of Directors for Congress Domestic Water Improvement District were open for election and two persons filed nominating papers;',
      'zero positions on the Board of Directors for Ventura Ranch Water Improvement District were open for election and no one filed nominating papers;',
      'three positions on the Board of Directors for Big Park Domestic Wastewater Improvement District were open for election and two persons filed nominating papers;',
      'one position on the Board of Directors for Ash Fork Sanitary District was open for election, and one person filed nominating papers;',
      'two positions on the Board of Directors for American Ranch Domestic Water Improvement District were open for election and no persons filed nominating papers;',
      'NOW, THEREFORE, BE IT RESOLVED that the November 3, 2026 elections are canceled and the following persons who filed nominating papers are appointed:',
      'American Ranch Domestic Water Improvement District – No persons filed',
      'Congress Domestic Water Improvement District – Billy Bourgeois and Michael Miller',
      'Ventura Ranch Domestic Water Improvement District – No persons filed',
      'Big Park Domestic Wastewater Improvement Distric\tt – Patricia Hennessy and David Sheets',
      'Ash Fork Sanitary District – Don Wood',
      'Approved and Adopted by the Yavapai County Board of Supervisors this 19th day of August 2026.',
    ].join('\n');

    const result = parseCancellationNotice('az-cancellation', res2179, {
      jurisdiction: 'Yavapai County',
      electionDate: '2026-11-03',
      sourceUrl: 'https://public.destinyhosted.com/yavapdocs/2026/BOS/res2179.pdf',
    });

    expect(result.winners.map((w) => [w.officeTitle, w.candidateName, w.termYears])).toEqual([
      ['Congress Domestic Water Improvement District', 'Billy Bourgeois', 4],
      ['Congress Domestic Water Improvement District', 'Michael Miller', 4],
      ['Big Park Domestic Wastewater Improvement District', 'Patricia Hennessy', 4],
      ['Big Park Domestic Wastewater Improvement District', 'David Sheets', 4],
      ['Ash Fork Sanitary District', 'Don Wood', 4],
    ]);
    // American Ranch (2 unfilled) and Big Park (1 unfilled) emit vacancies; Ventura Ranch (0 open) does NOT.
    expect(result.vacancies.some((v) => /Ventura Ranch/iu.test(v.officeTitle))).toBe(false);
    expect(
      result.vacancies.find((v) => /American Ranch/iu.test(v.officeTitle))?.unfilledSeats,
    ).toBe(2);
    expect(result.vacancies.find((v) => /Big Park/iu.test(v.officeTitle))?.unfilledSeats).toBe(1);
  });

  it('parses Navajo County school and special district resolutions, strips Write in prefixes, and holds 3-for-2 overfills', () => {
    const navajoSchools = [
      'RESOLUTION NO -24',
      'A RESOLUTION OF THE NAVAJO COUNTY BOARD OF SUPERVISORS, CANCELLING THE ELECTIONS PURSUANT TO ARS § 15-424(E)',
      'Exhibit A',
      'Winslow USD #1',
      'For Three (4yr. term)',
      'Debbie A. Martinez',
      'Write in - Isabel Britton',
      'Holbrook USD #3',
      'Each for 4 yr. term',
      'Vacant- Ward #3',
      'V. Craig Stuart – Ward #4',
      'Cedar USD #25',
      'Write in - Matthew Duran – 4 yr. term',
      'Write in - Iris Yessilth – 2 yr. term',
      'NAVIT – Holbrook USD #3 -4 yr. term',
      'Write in - Kamron Reidhead',
    ].join('\n');

    const schoolRes = parseCancellationNotice('az-cancellation', navajoSchools, {
      jurisdiction: 'Navajo County',
      electionDate: '2024-11-05',
      sourceUrl: 'https://public.destinyhosted.com/navajdocs/2024/BOS/4182.pdf',
    });

    expect(
      schoolRes.winners.map((w) => [w.officeTitle, w.seat, w.candidateName, w.termYears]),
    ).toEqual([
      ['Winslow USD #1', null, 'Debbie A. Martinez', 4],
      ['Winslow USD #1', null, 'Isabel Britton', 4],
      ['Holbrook USD #3', 'Ward 4', 'V. Craig Stuart', 4],
      ['Cedar USD #25', null, 'Matthew Duran', 4],
      ['Cedar USD #25', null, 'Iris Yessilth', 2],
      ['NAVIT - Holbrook USD #3', null, 'Kamron Reidhead', 4],
    ]);
    for (const w of schoolRes.winners) {
      expect(w.candidateName).not.toMatch(/write[\s-]*in/iu);
      expect(w.officeTitle).not.toMatch(/write[\s-]*in/iu);
    }

    const navajoSanitary = [
      'A RESOLUTION OF THE NAVAJO COUNTY BOARD OF SUPERVISORS, CANCELLING THE ELECTIONS PURSUANT TO ARS § 48-2010 (A)',
      'Exhibit A',
      'Heber Overgaard Sanitary Dist.\t(2 Positions Available)',
      'Vacant\t4 year Term',
      'Vacant\t4 year Term',
      '(2 Positions Available)',
      'Pinetop Sanitary Dist.',
      'Kenny Keith\t4 year Term',
      'John Beeler\t4 year Term',
      'Patrick Place\t4 year Term',
    ].join('\n');

    const sanitaryRes = parseCancellationNotice('az-cancellation', navajoSanitary, {
      jurisdiction: 'Navajo County',
      electionDate: '2024-11-05',
      sourceUrl: 'https://public.destinyhosted.com/navajdocs/2024/BOS/4184.pdf',
    });

    expect(sanitaryRes.winners).toHaveLength(0);
    expect(sanitaryRes.rejected).toHaveLength(1);
    expect(sanitaryRes.rejected[0]).toMatchObject({
      officeTitle: 'Pinetop Sanitary Dist.',
      reason: 'contested_exceeds_magnitude',
    });
    expect(sanitaryRes.vacancies).toHaveLength(1);
    expect(sanitaryRes.vacancies[0]?.unfilledSeats).toBe(2);
  });

  it('parses Graham County CANCEABLE list, memo body, and Request for Appointment while stripping all PII', () => {
    const grahamList = [
      '2024 GENERAL - NOVEMBER 5TH',
      'BONITA SCHOOL DIST. 16\tSEATS AVAILABLE\tNAME\tNONPARTISAN BALLOT SECTION TWO',
      'COUNCIL MEMBER BONITA\t1',
      'MACUMBER, WENDE',
      'WHETTEN, JAY',
      'GIFT THATCHER\tSEATS AVAILABLE\tNAME\tCANCEABLE',
      'COUNCIL MEMBER THATCHER\t1\tMERRIMAN, BK',
      'HOSPITAL DIST\tSEATS AVAILABLE\tNAME',
      'GOODMAN, STEVE',
      'BOARD MEMBER MT. GRAHAM\t2',
      'PALMER, JIM',
    ].join('\n');

    const listRes = parseCancellationNotice('az-cancellation', grahamList, {
      jurisdiction: 'Graham County',
      electionDate: '2024-11-05',
      sourceUrl: 'https://public.destinyhosted.com/grahadocs/2024/BOS/508.pdf',
    });
    expect(listRes.winners.map((w) => [w.officeTitle, w.candidateName])).toEqual([
      ['GIFT THATCHER', 'BK Merriman'],
      ['MT. GRAHAM Hospital District', 'Steve Goodman'],
      ['MT. GRAHAM Hospital District', 'Jim Palmer'],
    ]);

    const appointmentPdf = [
      'REQUEST FOR APPOINTMENT',
      'To: Graham County Board of Supervisors Date: November 10, 2026',
      'Request is hereby made that the following named person be appointed to the Safford Rural Fire District Board.',
      'Name: Kent Larson',
      'Address: 100 Example Rd.',
      'Safford, Az 85546',
      'Phone Number: 555-555-0142',
      'This position is currently vacant because there were insufficient candidates during the last election.',
    ].join('\n');

    const apptRes = parseCancellationNotice('az-cancellation', appointmentPdf, {
      jurisdiction: 'Graham County',
      electionDate: '2026-11-03',
      sourceUrl: 'https://public.destinyhosted.com/grahadocs/2026/BOS/1453.pdf',
    });
    expect(apptRes.winners.map((w) => [w.officeTitle, w.candidateName])).toEqual([
      ['Safford Rural Fire District', 'Kent Larson'],
    ]);
    assertZeroPiiOutput(apptRes, ['100 Example Rd', '555-555-0142', '85546']);
  });

  it('parses the real Pinal County AZ Resolution 082626-ED-01 (Aug 26, 2026) with 77 winners across 37 bodies, 9 vacancies, and zero PII', () => {
    const fixturePath = join(
      dirname(fileURLToPath(import.meta.url)),
      '__fixtures__',
      'pinal-2026-08-26-ed01.txt',
    );
    const raw = readFileSync(fixturePath, 'utf8');
    const result = parseCancellationNotice('az-cancellation', raw, {
      sourceUrl:
        'https://public.destinyhosted.com/pinaldocs/2026/BOS/20260826_233/2300_RESOLUTION%20NO%20082626-ED-01.pdf',
    });

    expect(result.winners).toHaveLength(77);
    expect(new Set(result.winners.map((w) => w.jurisdiction)).size).toBe(37);
    expect(result.vacancies).toHaveLength(9);
    expect(result.rejected).toEqual([]);
    expect(result.strippedPiiCount).toBeGreaterThanOrEqual(1);
    expect(result.winners.every((w) => w.county === 'Pinal County')).toBe(true);
    expect(result.winners.every((w) => w.electionDate === '2026-11-03')).toBe(true);
    expect(result.winners.every((w) => w.holder !== null)).toBe(true);

    // Page headers must never become district names, and chairman/clerk signatures must never seat.
    expect(result.winners.some((w) => /RESOLUTION NO/i.test(w.jurisdiction ?? ''))).toBe(false);
    expect(
      result.winners.some((w) => /Jeffrey McClure|Natasha Kennedy/i.test(w.candidateName)),
    ).toBe(false);

    // Multi-page district continuation preserves the district across page breaks.
    const jayson = result.winners.find((w) => w.candidateName === 'Jayson Hunt');
    expect(jayson).toMatchObject({
      jurisdiction: 'EAST VALLEY INSTITUTE OF TECHNOLOGY',
      seat: 'District 9',
      termYears: 4,
      districtCategory: 'school',
    });
    const bernardo = result.winners.find((w) => w.candidateName === 'Bernardo Vargas');
    expect(bernardo).toMatchObject({
      jurisdiction: 'VIILLA GRANDE DOMESTIC WATER IMPROVEMENT DISTRICT',
      districtCategory: 'water',
    });
    const monica = result.winners.find((w) => w.candidateName === 'Monica Denogean');
    expect(monica).toMatchObject({
      jurisdiction: 'SUPERIOR UNIFIED SCHOOL DISTRICT #22',
      districtCategory: 'school',
    });
    // Seat labels are separated from candidate names.
    const linda = result.winners.find((w) => w.candidateName === 'Linda Good');
    expect(linda).toMatchObject({
      jurisdiction: 'CENTRAL ARIZONA VALLEY INSTITUTE OF TECHNOLOGY',
      seat: 'Casa Grande Union High School District Seat',
    });

    assertZeroPiiOutput(result, ['PO Box 827']);
  });
});

describe('State rule table resolution and municipal Class C write-in hold', () => {
  it('holds sole municipal/town candidates until canvass in Class C states without copying party or county rules', async () => {
    const rules = await loadUnopposedRules();

    // Split states: party/county rule must NEVER leak onto municipal/town offices.
    expect(
      resolveUnopposedRule(rules, { state: 'NC', officeTypeId: 'city-council' }),
    ).toMatchObject({ ruleClass: 'C', policy: 'writein_can_beat' });
    expect(
      resolveUnopposedRule(rules, { state: 'NC', officeTypeId: 'county-commission' }),
    ).toMatchObject({ ruleClass: 'B', policy: 'on_ballot' });

    expect(
      resolveUnopposedRule(rules, { state: 'NY', officeTypeId: 'city-council' }),
    ).toMatchObject({ ruleClass: 'C', policy: 'writein_can_beat' });
    expect(
      resolveUnopposedRule(rules, { state: 'NY', officeTypeId: 'party-committee' }),
    ).toMatchObject({ ruleClass: 'A', policy: 'off_ballot_declared' });

    for (const state of [
      'MN',
      'ME',
      'KS',
      'MD',
      'VA',
      'ND',
      'SC',
      'IA',
      'MA',
      'RI',
      'NH',
      'DC',
      'OR',
      'WY',
      'VT',
    ]) {
      const townRule = resolveUnopposedRule(rules, { state, officeTypeId: 'city-council' });
      expect(townRule.ruleClass).toBe('C');
      expect(townRule.policy).toBe('writein_can_beat');
    }

    // Arkansas: county clerk / city council off-ballot Class A; mayor / circuit clerk stays on ballot Class B.
    expect(
      resolveUnopposedRule(rules, { state: 'AR', officeTypeId: 'county-clerk' }),
    ).toMatchObject({ ruleClass: 'A', policy: 'off_ballot_declared' });
    expect(
      resolveUnopposedRule(rules, { state: 'AR', officeTypeId: 'city-council' }),
    ).toMatchObject({ ruleClass: 'A', policy: 'off_ballot_declared' });
    expect(resolveUnopposedRule(rules, { state: 'AR', officeTypeId: 'mayor' })).toMatchObject({
      ruleClass: 'B',
      policy: 'on_ballot',
    });

    // California: school boards seated off-ballot without supervisors order; special districts require order.
    expect(
      resolveUnopposedRule(rules, { state: 'CA', officeTypeId: 'school-board' }),
    ).toMatchObject({ ruleClass: 'A', policy: 'off_ballot_declared' });
    expect(
      resolveUnopposedRule(rules, { state: 'CA', officeTypeId: 'water-district-board' }),
    ).toMatchObject({ ruleClass: 'A', policy: 'off_ballot_if_local_vote' });

    // Set subtraction hard-blocks a Class C municipal contest using the resolved policy.
    const ncTownPolicy = resolveUnopposedRule(rules, {
      state: 'NC',
      officeTypeId: 'city-council',
    }).policy;
    const blocked = deriveUnopposedBySetSubtraction({
      state: 'NC',
      policy: ncTownPolicy,
      snapshotDate: '2026-09-01',
      finalDeadlineDate: '2026-08-15',
      electionDate: '2026-11-03',
      sourceUrl:
        'https://s3.amazonaws.com/dl.ncsbe.gov/Elections/2026/Candidate%20Filing/Candidate_Listing_2026.csv',
      filers: [
        {
          contestKey: 'nc-town-council-seat-1',
          officeTitle: 'Town Council, Seat 1',
          jurisdiction: 'Bakersville',
          magnitude: 1,
          candidateName: 'Morgan Ellis',
          status: 'Qualified',
        },
      ],
      contestedBallotKeys: [],
    });
    expect(blocked.winners).toEqual([]);
    expect(blocked.rejected[0]?.reason).toBe('policy_blocked_writein_can_beat');
  });

  it('scopes township routing by state, preserves consolidated city-county offices, requires CT notice metadata, and routes PUD/public-power to special_district (CR-84)', async () => {
    const rules = await loadUnopposedRules();

    // MN: townships route to Class C canvass hold (Row 42), while MN county stays Class B.
    expect(
      resolveUnopposedRule(rules, {
        state: 'MN',
        officeTypeId: 'township-trustee',
        officeTitle: 'Maple Township Supervisor',
      }),
    ).toMatchObject({ ruleClass: 'C', policy: 'writein_can_beat' });
    expect(
      resolveUnopposedRule(rules, {
        state: 'MN',
        officeTypeId: 'county-commission',
      }),
    ).toMatchObject({ ruleClass: 'B', policy: 'on_ballot' });

    // KS: townships route to KS township-specific Class C canvass hold (NOT county/first-class city Class B).
    const ksTownship = resolveUnopposedRule(rules, {
      state: 'KS',
      officeTypeId: 'township-trustee',
      officeTitle: 'Cedar Township Trustee',
    });
    expect(ksTownship).toMatchObject({ ruleClass: 'C', policy: 'writein_can_beat' });
    expect(ksTownship.matchedRule?.scope).toBe('townships');
    expect(
      resolveUnopposedRule(rules, {
        state: 'KS',
        officeTypeId: 'county-commission',
      }),
    ).toMatchObject({ ruleClass: 'B', policy: 'on_ballot' });

    // IN: townships stay on Row 29 (`county, township` Class B on_ballot), NEVER flipped to municipal Class A!
    const inTownship = resolveUnopposedRule(rules, {
      state: 'IN',
      officeTypeId: 'township-trustee',
      officeTitle: 'Center Township Trustee',
    });
    expect(inTownship).toMatchObject({ ruleClass: 'B', policy: 'on_ballot' });
    expect(inTownship.matchedRule?.scope).toContain('township');

    // ME: towns & townships route to Class C (Row 39), separate from ME county/state Class B.
    expect(
      resolveUnopposedRule(rules, {
        state: 'ME',
        officeTypeId: 'township-trustee',
        officeTitle: 'Pine Township Selectboard',
      }),
    ).toMatchObject({ ruleClass: 'C', policy: 'writein_can_beat' });
    expect(
      resolveUnopposedRule(rules, { state: 'ME', officeTypeId: 'county-commission' }),
    ).toMatchObject({ ruleClass: 'B', policy: 'on_ballot' });

    // MO: townships stay gated (NEVER blindly flipped to Class A Row 43!), while small-place
    // nonpartisan municipal seats still resolve to Row 43.
    const moTownship = resolveUnopposedRule(rules, {
      state: 'MO',
      officeTypeId: 'township-trustee',
      officeTitle: 'Prairie Township Trustee',
      partisan: false,
    });
    expect(moTownship.ruleClass).not.toBe('A');
    expect(moTownship.policy).toBe('writein_can_beat');
    expect(
      resolveUnopposedRule(rules, {
        state: 'MO',
        officeTypeId: 'city-council',
        officeTitle: 'Village of Oakdale Board of Trustees',
        partisan: false,
      }),
    ).toMatchObject({ ruleClass: 'A', policy: 'off_ballot_if_local_vote' });

    // CT: title containing "Vacancy" alone MUST stay Class B regular municipal; C.G.S. § 9-224a
    // Class A requires explicit contest notice metadata + confirmed municipal authority!
    expect(
      resolveUnopposedRule(rules, {
        state: 'CT',
        officeTypeId: 'city-council',
        officeTitle: 'Board of Finance - To Fill a Vacancy',
      }),
    ).toMatchObject({ ruleClass: 'B', policy: 'on_ballot' });
    expect(
      resolveUnopposedRule(rules, {
        state: 'CT',
        officeTypeId: 'city-council',
        officeTitle: 'Town Council',
        isMunicipalVacancyElection: true,
        isMunicipalAuthority: false,
      }),
    ).toMatchObject({ ruleClass: 'B', policy: 'on_ballot' });
    expect(
      resolveUnopposedRule(rules, {
        state: 'CT',
        officeTypeId: 'city-council',
        officeTitle: 'Town Council',
        isMunicipalVacancyElection: true,
        isMunicipalAuthority: true,
      }),
    ).toMatchObject({ ruleClass: 'A', policy: 'off_ballot_declared', statute: 'C.G.S. 9-224a' });

    // Consolidated city-counties preserve county-level capacity for county-function offices.
    expect(officeLevelFromTypeId('city-officer', 'City and County of San Francisco Sheriff')).toBe(
      'county',
    );
    expect(
      officeLevelFromTypeId('city-clerk', 'City and County of Denver Clerk and Recorder'),
    ).toBe('county');
    expect(officeLevelFromTypeId(null, 'Consolidated City-County Prosecutor')).toBe('county');
    expect(officeLevelFromTypeId('city-council', 'City and County of Denver City Council')).toBe(
      'municipal',
    );

    // Special districts (`public-power-board`, PUD, utility district, `Dist.`) route to
    // `special_district` BEFORE municipal fallback (CA Row 10, Cal. Elec. Code 10515).
    expect(
      officeLevelFromTypeId('public-power-board', 'Truckee Donner Public Utility District'),
    ).toBe('special_district');
    expect(officeLevelFromTypeId(null, 'Tahoe City Public Utility District')).toBe(
      'special_district',
    );
    expect(officeLevelFromTypeId(null, 'Tahoe City PUD Director')).toBe('special_district');
    expect(officeLevelFromTypeId(null, 'Heber Sanitary Dist.')).toBe('special_district');
    const caPud = resolveUnopposedRule(rules, {
      state: 'CA',
      officeTypeId: 'public-power-board',
      officeTitle: 'Tahoe City Public Utility District',
    });
    expect(caPud).toMatchObject({
      ruleClass: 'A',
      policy: 'off_ballot_if_local_vote',
      statute: 'Cal. Elec. Code 10515',
    });
  });

  it('parses all real Utah PMN cancellation layouts while excluding clerks/recorders, drafts, contested races, and home addresses', () => {
    expect(buildUtahPmnSearchQueries()).toEqual([
      { title: 'cancel', agenda: 'elected', maxRowsPerWindow: 25 },
      { title: 'cancel', agenda: 'election', maxRowsPerWindow: 25 },
    ]);
    expect(computeUtahStatutoryTermEnd('2025-11-04', 4)).toBe('2029-12-31');
    expect(computeUtahStatutoryTermEnd('2023-11-07', 2)).toBe('2025-12-31');

    // Form 1: heading + lines below, including "4 YEAR - Name" variant, Utah grid address PII, and Town Clerk signature
    const form1 = [
      'Description/Agenda:',
      'NOTICE OF CANCELLATION OF MUNICIPAL ELECTION (Utah Code 20A-1-206)',
      'CANDIDATE DECLARED ELECTED TO OFFICE OF MAYOR:',
      'Nolan Jensen, 125 N 200 E, Bicknell, UT 84715',
      'CANDIDATES DECLARED ELECTED TO OFFICE OF TOWN COUNCIL:',
      '4 YEAR - Grace Smith',
      '2 YEAR - Karl Sorensen',
      'Karen Blackwood, Town Clerk',
      'Notice of Special Accommodations:',
      'Contact Town Clerk Karen Blackwood at (435) 555-0111.',
    ].join('\n');
    const r1 = parseCancellationNotice('ut-pmn', form1, {
      jurisdiction: 'Bicknell',
      electionDate: '2025-11-04',
      sourceUrl: 'https://www.utah.gov/pmn/sitemap/notice/1001.html',
    });
    expect(r1.winners.map((w) => [w.officeTitle, w.candidateName, w.termYears, w.termEnd])).toEqual(
      [
        ['Mayor', 'Nolan Jensen', undefined, undefined],
        ['Town Council', 'Grace Smith', 4, '2029-12-31'],
        ['Town Council', 'Karl Sorensen', 2, '2027-12-31'],
      ],
    );
    expect(r1.winners.some((w) => w.officeTitle.includes('4 YEAR'))).toBe(false);
    expect(r1.winners.some((w) => w.candidateName.includes('Karen Blackwood'))).toBe(false);
    assertZeroPiiOutput(r1, ['125 N 200 E', '84715', '555-0111']);

    // Form 2: office + name on one line without separator, CITY RECORDER signature excluded
    const form2 = [
      'NOTICE OF ELECTION CANCELLATION',
      'Pursuant to Utah Code 20A-1-206, the following candidates were declared elected for the term from January 1, 2026 through December 31, 2029.',
      'Mayor Rex Worthington',
      'Council Member Alice Porter',
      'CITY RECORDER: Lisa Stone',
    ].join('\n');
    const r2 = parseCancellationNotice('ut-pmn', form2, {
      jurisdiction: 'Orderville',
      electionDate: '2025-11-04',
      sourceUrl: 'https://www.utah.gov/pmn/sitemap/notice/1002.html',
    });
    expect(r2.winners.map((w) => [w.officeTitle, w.candidateName, w.termEnd])).toEqual([
      ['Mayor', 'Rex Worthington', '2029-12-31'],
      ['Council Member', 'Alice Porter', '2029-12-31'],
    ]);
    expect(r2.winners.some((w) => w.candidateName === 'Lisa Stone')).toBe(false);

    // Form 3A, 3B, 3C: running text + statutory term-end fix for +1 year typo + contested section stop
    const form3 = [
      'NOTICE OF CANCELLATION OF ELECTION',
      'Pursuant to 20A-1-206 the following are considered to be elected to office: Mark Lewis (Mayor), Beth Foster (council), Carl Benson (council).',
      'Contested Races Remaining on the Ballot:',
      'Mayor | Contested Opponent',
    ].join('\n');
    const r3 = parseCancellationNotice('ut-pmn', form3, {
      jurisdiction: 'Meadow',
      electionDate: '2025-11-04',
      sourceUrl: 'https://www.utah.gov/pmn/sitemap/notice/1003.html',
    });
    expect(r3.winners.map((w) => [w.officeTitle, w.candidateName])).toEqual([
      ['Mayor', 'Mark Lewis'],
      ['Council Member', 'Beth Foster'],
      ['Council Member', 'Carl Benson'],
    ]);

    const form3b = [
      'Notice of Cancellation of Municipal Election (20A-1-206).',
      'The Mayoral seat will be filled on January 6, 2026 by: Mary C. Adams. Two Council Member seats will be filled on January 6, 2026 by: John West and Janet Morales.',
    ].join('\n');
    const r3b = parseCancellationNotice('ut-pmn', form3b, {
      jurisdiction: 'Fielding',
      electionDate: '2025-11-04',
      sourceUrl: 'https://www.utah.gov/pmn/sitemap/notice/1004.html',
    });
    expect(r3b.winners.map((w) => [w.officeTitle, w.candidateName])).toEqual([
      ['Mayor', 'Mary C. Adams'],
      ['Council Member', 'John West'],
      ['Council Member', 'Janet Morales'],
    ]);

    const form3c = [
      'Notice of Cancellation of Election (20A-1-206)',
      'Jennifer Dawson - Mayor - 4 year term (Jan. 1, 2026 - Dec. 31, 2030)',
    ].join('\n');
    const r3c = parseCancellationNotice('ut-pmn', form3c, {
      jurisdiction: 'Escalante',
      electionDate: '2025-11-04',
      sourceUrl: 'https://www.utah.gov/pmn/sitemap/notice/1005.html',
    });
    expect(r3c.winners).toHaveLength(1);
    expect(r3c.winners[0]).toMatchObject({
      officeTitle: 'Mayor',
      candidateName: 'Jennifer Dawson',
      termYears: 4,
      // Printed Dec. 31, 2030 is off by one year; statutory 4-year term ends 2029-12-31.
      termEnd: '2029-12-31',
    });

    // Draft resolution is NOT yet a cancellation and must emit 0 winners.
    const draft = [
      'AGENDA ITEM: Draft Resolution to consider canceling the municipal election under 20A-1-206',
      'Mayor | Prospective Candidate',
    ].join('\n');
    const rDraft = parseCancellationNotice('ut-pmn', draft, {
      jurisdiction: 'Hinckley',
      electionDate: '2025-11-04',
      sourceUrl: 'https://www.utah.gov/pmn/sitemap/notice/1006.html',
    });
    expect(rDraft.winners).toEqual([]);
    expect(rDraft.rejected[0]?.reason).toBe('missing_cancellation_order');
  });

  it('parses Nez Perce County 3-column odd-year unopposed PDFs, merges newer cycles over older ones, preserves holdovers on No candidate filed, and caps board size', async () => {
    expect(NEZ_PERCE_UNOPPOSED_PAST_RESULTS_URL).toBe(
      'https://nezpercecountyelections.gov/past-election-results/',
    );
    expect(NEZ_PERCE_UNOPPOSED_RECENT_CYCLES).toEqual([
      '2025-11-04',
      '2025-05-20',
      '2023-11-07',
      '2023-05-16',
    ]);

    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([792, 612]);
    const col1 = [
      'Wheatland Fire Protection District',
      'Subdistrict 1: Avery Sample',
      'Subdistrict 2: No candidate filed',
      'Subdistrict 1: Avery Sample',
    ];
    const col2 = [
      'Genesee Cemetery Maintenance District',
      'Zone 1: Blake Holder',
      'Zone 2: Casey Newcomer (4-Year Term)',
    ];
    const col3 = [
      'Culdesac Joint School District 342',
      'Trustee Zone 3: Devon Trustee',
      'Trustee Zone 4: Ellis Candidate (208) 555-0199',
    ];
    for (const [x, lines] of [
      [30, col1],
      [250, col2],
      [480, col3],
    ] as const) {
      let y = 560;
      for (const line of lines) {
        page.drawText(line, { x, y, size: 9, font });
        y -= 14;
      }
    }
    const pdf2025 = new Uint8Array(await doc.save());

    const nov2025 = await parseNezPerceUnopposedPdf(pdf2025, {
      electionDate: '2025-11-04',
      sourceUrl: 'https://nezpercecountyelections.gov/wp-content/uploads/2025/11/unopposed.pdf',
      columns: [0, 220, 450],
    });
    expect(nov2025.winners.map((w) => [w.jurisdiction, w.seat, w.candidateName])).toEqual([
      ['Wheatland Fire Protection District', 'Subdistrict 1', 'Avery Sample'],
      ['Genesee Cemetery Maintenance District', 'Zone 1', 'Blake Holder'],
      ['Genesee Cemetery Maintenance District', 'Zone 2', 'Casey Newcomer'],
      ['Culdesac Joint School District 342', 'Trustee Zone 3', 'Devon Trustee'],
      ['Culdesac Joint School District 342', 'Trustee Zone 4', 'Ellis Candidate'],
    ]);
    expect(nov2025.vacancies).toHaveLength(1);
    expect(nov2025.vacancies[0]).toMatchObject({
      jurisdiction: 'Wheatland Fire Protection District',
      seat: 'Subdistrict 2',
      reason: 'no_qualified_candidates',
    });
    expect(nov2025.strippedPiiCount).toBeGreaterThanOrEqual(1);
    assertZeroPiiOutput(nov2025, ['555-0199']);

    const nov2023 = parseNezPerceUnopposedLines(
      [
        'Wheatland Fire Protection District',
        'Subdistrict 1: Prior Older',
        'Subdistrict 2: Morgan Incumbent',
        'Subdistrict 3: Quinn Third',
        'Subdistrict 4: Overflow Extra',
      ],
      {
        electionDate: '2023-11-07',
        sourceUrl: 'https://nezpercecountyelections.gov/wp-content/uploads/2023/11/unopposed.pdf',
      },
    );

    const merged = mergeNezPerceUnopposedPapers(
      [
        { electionDate: '2023-11-07', result: nov2023 },
        { electionDate: '2025-11-04', result: nov2025 },
      ],
      {
        maxSeatsByBoard: new Map([['wheatland fire protection district', 3]]),
      },
    );

    const wheatland = merged.winners.filter(
      (w) => w.jurisdiction === 'Wheatland Fire Protection District',
    );
    expect(wheatland).toHaveLength(3);
    expect(wheatland.map((w) => [w.seat, w.candidateName, w.electionDate])).toEqual([
      ['Subdistrict 1', 'Avery Sample', '2025-11-04'],
      ['Subdistrict 2', 'Morgan Incumbent', '2023-11-07'],
      ['Subdistrict 3', 'Quinn Third', '2023-11-07'],
    ]);

    const viaPathC = parseCancellationNotice(
      'id-nez-perce-unopposed',
      [
        'Nez Perce County Unopposed Candidates Elected Without Election',
        'Wheatland Fire Protection District',
        'Subdistrict 1: Avery Sample',
      ].join('\n'),
      {
        electionDate: '2025-11-04',
        sourceUrl: NEZ_PERCE_UNOPPOSED_PAST_RESULTS_URL,
      },
    );
    expect(viaPathC.winners).toHaveLength(1);
    expect(viaPathC.winners[0]?.candidateName).toBe('Avery Sample');
  });
});
