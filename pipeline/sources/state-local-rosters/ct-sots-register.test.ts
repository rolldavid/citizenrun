import { Readable } from 'node:stream';
import { nameKey } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CT_EMS_BASE_URL,
  CT_EMS_ELECTION_2023,
  CT_EMS_ELECTION_2025,
  CT_MUNICIPAL_2023_DATE,
  CT_MUNICIPAL_2025_DATE,
  CT_REGISTER_TOWN_CLERK_TERM_END,
  CT_REGISTER_UNION_CLERK_TERM_END,
  CT_RTM_TOWNS,
  CT_SOTS_BASE_URL,
  CT_SOTS_REGISTER,
  CT_SOTS_REGIONAL_URL,
  ctStaleTownsByWinnerMatch,
  buildCtBallotIndex,
  ctBallotContestsFromTallies,
  extractCtOneSeatOfficialWinners,
  normalizeCtRtmDistrict,
  parseCtEmsElection,
  parseCtOfficerNames,
  parseCtRegionalSchoolBoards,
  parseCtRegisterTownPage,
  parseCtRtmMembers,
  readCtSotsRegister,
  splitCtOfficerBlocks,
  stripCtCandidatePii,
} from './ct-sots-register.ts';

function streamFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  responses: Readonly<
    Record<string, { readonly status?: number; readonly body: string } | 'challenge'>
  >,
): Fetcher & { readonly streamRequests: FetchRequest[] } {
  const base = fakeFetcher(bucket, {});
  const streamRequests: FetchRequest[] = [];
  return {
    ...base,
    streamRequests,
    async stream(req, consumer) {
      streamRequests.push(req);
      const ans = responses[req.url];
      if (ans === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
      if (ans === 'challenge') return { kind: 'challenge', status: 403 };
      const status = ans.status ?? 200;
      const bytes = new TextEncoder().encode(ans.body);
      const result = await consumer(Readable.from([bytes]), {
        status,
        contentType: req.url.endsWith('.json') ? 'application/json' : 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status,
        bytes: bytes.byteLength,
        aborted: result === 'abort',
      };
    },
  };
}

/** Realistic live Connecticut Register Section VII HTML (`Office, Name, Name.--Next Office, Name`). */
const LIVE_FORMAT_TOWN_HTML = `<!doctype html>
<html>
<body>
<main>
  <p>Register and Manual Spring 2026</p>
  <h2>ANDOVER. Tolland County.</h2>
  <p>Tel., (860) 555-0101. P.O. Box 100 Example, Andover 06232. clerk@example.org</p>
  <p>TOWN OFFICERS.--Clerk and Reg. of Vital Statistics, Carol Lee [R]; Address, 100 Example Rd., Andover 06232; Tel., (860) 555-0101.--Selectmen, First Selectman, Jeffrey Maguire [R], Paula King [D], Adrian Mandeville [R].--Board of Education, Shannon Louden [D], Chm., Gerard Cremé [R], Celeste Willard [U], Brian St. Pierre [D], Caitlin Greenhouse [R].--Board of Finance, Diane St. John [R], Chm., Marc Brinker [R], Vacancy, Chris Parker [D]; Alternates, Pat Alternate [D], Sam Sub [R].--Regional Board of Education, Should Be Skipped [D].--Library Trustees, Alice Reader [D], Bob Pages [R].--Town Manager, Eric Anderson.--Chief of Police, John Patrol.--Inland Wetlands Commission, Wayne Marsh [D].--Justices of the Peace, Skip Justice [D].</p>

  <h2>HARTFORD. Hartford County.</h2>
  <p>CITY OFFICERS.--Mayor, Arunan Arulampalam [D].--Court of Common Council, Shirley Surgeon [D], Pres., Thomas Clarke II [D], Kelly Bilodeau [D], Joshua Michtom [W].--Corporation Counsel, Howard Rifkin.</p>

  <h2>BOROUGH OF BANTAM. Litchfield County.</h2>
  <p>BOROUGH OFFICERS.--Warden, Richard Sheldon [R].--Board of Burgesses, Curtis Banno [D], Laura Mitchell [R], David Park [U].</p>

  <h2>HADDAM. Middlesex County.</h2>
  <p>TOWN OFFICERS.--Selectmen, First Selectman, Robert McGarry [R], Kate Anderson [D], John Smith [R].--Board of Finance, Old Chair [R], Old Member [D].</p>

  <h2>GRISWOLD. New London County.</h2>
  <p>TOWN OFFICERS.--Town Treasurer, Arthur Caldwell [R].--Board of Finance, Stale Person [R], Second Stale [D].--Board of Education, Fresh Leader [D], Fresh Two [R].</p>

  <h2>GREENWICH. Fairfield County.</h2>
  <p>TOWN OFFICERS.--Representative Town Meeting, District 1: Alice Green [D], Bob Harbor [R]; District 2: Carol Sound [R]; Ex Officio, Mayor Skip [R].</p>

  <h2>WESTPORT. Fairfield County.</h2>
  <p>TOWN OFFICERS.--Representative Town Meeting, District One: Dana Shore [D], Evan Cove [R]; District Two: Fran Beach [D].</p>

  <h2>FAIRFIELD. Fairfield County.</h2>
  <p>TOWN OFFICERS.--Representative Town Meeting, Grace Hill [D], Henry Meadow [R], Unmatched Person [D].</p>
</main>
</body>
</html>`;

const SAMPLE_REGIONAL_HTML = `<!doctype html>
<html>
<body>
<main>
  <p>Register and Manual Spring 2026</p>
  <h3>Regional School District No. 1</h3>
  <p>Bd. Members.--Patricia Mechare [D], Chm.; Jonathan Moore [R]; Jennifer Weigel [D]; Scott Fellows [R]; Keith Bond [U]; Margaret Rice [D]. Supt.--Lisa Carter.</p>
  <h3>Region 2</h3>
  <p>Bd. Members.--Only One [D]; Too Few [R]. Supt.--Sam Hill.</p>
</main>
</body>
</html>`;

const EMS_2025_LOOKUP = {
  townData: {
    '1': { NM: 'Andover' },
    '61': { NM: 'Haddam' },
    '58': { NM: 'Griswold' },
    '57': { NM: 'Greenwich' },
    '51': { NM: 'Fairfield' },
    '145': { NM: 'Union' },
  },
  partyData: {
    D: { NM: 'Democratic' },
    R: { NM: 'Republican' },
    WF: { NM: 'Working Families' },
  },
  officeData: {
    '100': { NM: 'First Selectman' },
    '101': { NM: 'Board of Selectmen' },
    '102': { NM: 'Board of Education' },
    '103': { NM: 'Board of Finance' },
    '104': { NM: 'Town Clerk' },
    '105': { NM: 'Town Treasurer' },
    '106': { NM: 'Board of Assessment Appeals Five Year Term Begins 2026' },
    '107': { NM: 'Representative Town Meeting', DN: 'District 1' },
    '108': { NM: 'Representative Town Meeting', DN: 'District 2' },
    '109': { NM: 'Representative Town Meeting', DN: 'District 4' },
    '110': { NM: 'Representative Town Meeting', DN: 'District 7' },
  },
  candidateData: {
    // Include realistic home-address `AD` fields to verify immediate PII stripping!
    '1': { NM: 'Jeffrey Maguire', P: 'R', AD: '123 Example St, Andover, CT 06232' },
    '2': { NM: 'Paula King', P: 'D', AD: '100 Example Ln, Andover, CT 06232' },
    '3': { NM: 'Adrian Mandeville', P: 'R', AD: '200 Example Rd, Andover, CT 06232' },
    '4': { NM: 'Shannon Louden', P: 'D', AD: '300 Example St, Andover, CT 06232' },
    '5': { NM: 'Brian St. Pierre', P: 'D', AD: '400 Example Rd, Andover, CT 06232' },
    '6': { NM: 'Diane St. John', P: 'R', AD: '500 Example Dr, Andover, CT 06232' },
    '7': { NM: 'Christopher Parker', P: 'D', AD: '600 Example Ave, Andover, CT 06232' },
    '8': { NM: 'Carol Lee', P: 'R', AD: '700 Example Rd, Andover, CT 06232' },
    '9': { NM: 'Carol Lee', P: 'WF', AD: '700 Example Rd, Andover, CT 06232' },
    // Haddam 2025: Alice New defeated 2023 winner Robert McGarry!
    '20': { NM: 'Alice New', P: 'D', AD: '100 Sample Rd, Haddam, CT 06438' },
    '21': { NM: 'Robert McGarry', P: 'R', AD: '200 Sample Rd, Haddam, CT 06438' },
    '22': { NM: 'Kate Anderson', P: 'D', AD: '300 Sample Rd, Haddam, CT 06438' },
    '23': { NM: 'John Smith', P: 'R', AD: '400 Sample Rd, Haddam, CT 06438' },
    '24': { NM: 'Fresh FinanceLeader', P: 'D', AD: '500 Sample Rd, Haddam, CT 06438' },
    // Griswold 2025: Martin Brooks defeated 2023 winner Arthur Caldwell; Finance stale; Education fresh!
    '30': { NM: 'Martin Brooks', P: 'D', AD: '100 Sample St, Griswold, CT 06351' },
    '31': { NM: 'Arthur Caldwell', P: 'R', AD: '200 Sample St, Griswold, CT 06351' },
    '32': { NM: 'Missing TopFinance', P: 'D', AD: '300 Sample St, Griswold, CT 06351' },
    '33': { NM: 'Stale Person', P: 'R', AD: '400 Sample St, Griswold, CT 06351' },
    '34': { NM: 'Fresh Leader', P: 'D', AD: '500 Sample St, Griswold, CT 06351' },
    '35': { NM: 'Fresh Two', P: 'R', AD: '600 Sample St, Griswold, CT 06351' },
    // Greenwich & Fairfield RTM
    '40': { NM: 'Alice Green', P: 'D', AD: '100 Sample Ave, Greenwich, CT 06830' },
    '41': { NM: 'Bob Harbor', P: 'R', AD: '200 Sample Ave, Greenwich, CT 06830' },
    '42': { NM: 'Carol Sound', P: 'R', AD: '300 Sample Ave, Greenwich, CT 06830' },
    '50': { NM: 'Grace Hill', P: 'D', AD: '100 Sample Way, Fairfield, CT 06824' },
    '51': { NM: 'Henry Meadow', P: 'R', AD: '200 Sample Way, Fairfield, CT 06824' },
    // Union Town Clerk (May cycle -> termEnd 2027-06-30)
    '60': { NM: 'Heidi Bradrick', P: 'R', AD: '100 Sample Hwy, Union, CT 06076' },
  },
};

const EMS_2025_ELECTION = {
  townStatus: {
    '1': 'Official',
    '61': 'Official',
    '58': 'Official',
    '57': 'Official',
    '51': 'Official',
    '145': 'Official',
  },
  townVotes: {
    '1': {
      '100': [
        { CID: '1', PID: 'R', V: 910 },
        { CID: '2', PID: 'D', V: 620 },
      ],
      '101': [
        { CID: '2', PID: 'D', V: 740 },
        { CID: '3', PID: 'R', V: 700 },
      ],
      '102': [
        { CID: '4', PID: 'D', V: 820 },
        { CID: '5', PID: 'D', V: 790 },
      ],
      '103': [
        { CID: '6', PID: 'R', V: 850 },
        { CID: '7', PID: 'D', V: 710 },
      ],
      // Cross-endorsement (fusion): Carol Lee on R (500) + WF (200) = 700
      '104': [
        { CID: '8', PID: 'R', V: 500 },
        { CID: '9', PID: 'WF', V: 200 },
      ],
    },
    '61': {
      '100': [
        { CID: '20', PID: 'D', V: 1450 },
        { CID: '21', PID: 'R', V: 1210 },
      ],
      '101': [
        { CID: '22', PID: 'D', V: 1300 },
        { CID: '23', PID: 'R', V: 1180 },
      ],
      '103': [{ CID: '24', PID: 'D', V: 1100 }],
    },
    '58': {
      '105': [
        { CID: '30', PID: 'D', V: 1620 },
        { CID: '31', PID: 'R', V: 1310 },
      ],
      '103': [
        { CID: '32', PID: 'D', V: 1500 },
        { CID: '33', PID: 'R', V: 900 },
      ],
      '102': [
        { CID: '34', PID: 'D', V: 1410 },
        { CID: '35', PID: 'R', V: 1290 },
      ],
    },
    '57': {
      '107': [
        { CID: '40', PID: 'D', V: 510 },
        { CID: '41', PID: 'R', V: 490 },
      ],
      '108': [{ CID: '42', PID: 'R', V: 430 }],
    },
    '51': {
      '109': [{ CID: '50', PID: 'D', V: 640 }],
      '110': [{ CID: '51', PID: 'R', V: 615 }],
    },
    '145': {
      '104': [{ CID: '60', PID: 'R', V: 210 }],
    },
  },
};

const EMS_2023_LOOKUP = {
  townData: {
    '1': { NM: 'Andover' },
    '61': { NM: 'Haddam' },
    '58': { NM: 'Griswold' },
  },
  partyData: {
    D: { NM: 'Democratic' },
    R: { NM: 'Republican' },
  },
  officeData: {
    '100': { NM: 'First Selectman' },
    '103': { NM: 'Board of Finance' },
    '105': { NM: 'Town Treasurer' },
  },
  candidateData: {
    '10': { NM: 'Marc Brinker', P: 'R', AD: '800 Example Rd, Andover, CT 06232' },
    '21': { NM: 'Robert McGarry', P: 'R', AD: '200 Sample Rd, Haddam, CT 06438' },
    '31': { NM: 'Arthur Caldwell', P: 'R', AD: '200 Sample St, Griswold, CT 06351' },
  },
};

const EMS_2023_ELECTION = {
  townStatus: { '1': 'Official', '61': 'Official', '58': 'Official' },
  townVotes: {
    '1': { '103': [{ CID: '10', PID: 'R', V: 780 }] },
    '61': { '100': [{ CID: '21', PID: 'R', V: 1380 }] },
    '58': { '105': [{ CID: '31', PID: 'R', V: 1400 }] },
  },
};

describe('Connecticut SOTS Register and Manual Section VII reader', () => {
  it('splits live `Office, Name, Name` blocks cleanly, drops Alternates and contact tails, and preserves St. surnames and Jr.', () => {
    const live =
      'TOWN OFFICERS.--Clerk and Reg. of Vital Statistics, Carol Lee [R]; Address, 100 Example Rd., Andover 06232; Tel., (860) 555-0101.--Selectmen, First Selectman, Brian St. Pierre, Jr. [D], Paula King [R].--Board of Finance, Diane St. John [R], Chm., Marc Brinker [R]; Alternates, Pat Alternate [D].';
    const blocks = splitCtOfficerBlocks(live);
    expect(blocks).toEqual([
      'Clerk and Reg. of Vital Statistics, Carol Lee [R]',
      'Selectmen, First Selectman, Brian St. Pierre, Jr. [D], Paula King [R]',
      'Board of Finance, Diane St. John [R], Chm., Marc Brinker [R]',
    ]);
    expect(blocks.join(' ')).not.toContain('Pat Alternate');
    expect(blocks.join(' ')).not.toContain('100 Example Rd');
    expect(blocks.join(' ')).not.toContain('555-0101');

    // Backwards compatibility with legacy `Office.--Name; Name` format.
    const legacyBlocks = splitCtOfficerBlocks(
      'Board of Selectmen.--First Selectman, Brian St. Pierre [D]; Paula King [R]. Board of Finance.--Diane St. John [R], Chm.',
    );
    expect(legacyBlocks).toHaveLength(2);
    expect(legacyBlocks[0]).toContain('Brian St. Pierre');
    expect(legacyBlocks[1]).toContain('Diane St. John');
  });

  it('immediately strips home-address (`AD`) and contact columns from CT EMS candidate records with zero PII', () => {
    const clean = stripCtCandidatePii({
      ID: '42',
      NM: 'Jane Doe',
      P: 'D',
      AD: '100 Example Street, Hartford, CT 06103',
      HomeAddress: '100 Example St',
      Phone: '860-555-1234',
      Email: 'jane@example.org',
      OID: '100',
    });
    expect(clean).toEqual({
      id: '42',
      name: 'Jane Doe',
      party: 'Democratic',
      officeId: '100',
      townId: null,
      district: null,
    });
    expect(JSON.stringify(clean)).not.toContain('Maple');
    expect(JSON.stringify(clean)).not.toContain('555-1234');
    expect(JSON.stringify(clean)).not.toContain('example.org');

    // Candidate name carrying embedded personal contact info is rejected by looksPersonal.
    expect(stripCtCandidatePii({ ID: '43', NM: 'jane@example.org' })).toBeNull();
    expect(stripCtCandidatePii({ ID: '44', NM: '123 Main St' })).toBeNull();

    const parsed = parseCtEmsElection({
      electionYear: 2025,
      electionDate: CT_MUNICIPAL_2025_DATE,
      lookupJson: EMS_2025_LOOKUP,
      electionJson: EMS_2025_ELECTION,
      sourceUrl: `${CT_EMS_BASE_URL}97/1/Electiondata.json`,
    });
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toMatch(
      /Example St|Example Ln|Sample Rd|Sample Ave|Sample Way|Sample Hwy/iu,
    );
    expect(serialized).not.toMatch(/06232|06438|06351|06830|06824|06076/u);

    // Fusion votes for Carol Lee (R 500 + WF 200) are summed under one candidate with both lines.
    const andoverClerk = parsed.find((c) => c.townKey === 'andover' && c.bodyKey === 'town_clerk');
    expect(andoverClerk?.candidates).toHaveLength(1);
    expect(andoverClerk?.candidates[0]).toMatchObject({
      name: 'Carol Lee',
      votes: 700,
      partyLines: ['Republican', 'Working Families'],
    });
  });

  it('enforces ST-CT-02 one-seat 2025 official winner precedence and blocks 2023 winners who lost in 2025', () => {
    const contests2025 = parseCtEmsElection({
      electionYear: 2025,
      electionDate: CT_MUNICIPAL_2025_DATE,
      lookupJson: EMS_2025_LOOKUP,
      electionJson: EMS_2025_ELECTION,
      sourceUrl: `${CT_EMS_BASE_URL}97/1/Electiondata.json`,
    });
    const contests2023 = parseCtEmsElection({
      electionYear: 2023,
      electionDate: CT_MUNICIPAL_2023_DATE,
      lookupJson: EMS_2023_LOOKUP,
      electionJson: EMS_2023_ELECTION,
      sourceUrl: `${CT_EMS_BASE_URL}83/1/Electiondata.json`,
    });
    const ballotIndex = buildCtBallotIndex([...contests2025, ...contests2023]);

    const winners = extractCtOneSeatOfficialWinners(ballotIndex, { readOn: '2026-12-26' });
    const summary = winners.map((r) => [
      r.unit.name,
      r.officeTitle,
      r.holder?.full,
      r.termEnd,
      r.asOf,
    ]);

    expect(summary).toContainEqual(['Haddam', 'First Selectman', 'Alice New', null, '2025-11-04']);
    expect(summary).toContainEqual([
      'Griswold',
      'Town Treasurer',
      'Martin Brooks',
      null,
      '2025-11-04',
    ]);
    // Town clerks sit until Jan 3, 2028 (termEnd 2028-01-02); Union sits until July 1, 2027 (termEnd 2027-06-30).
    expect(summary).toContainEqual([
      'Andover',
      'Town Clerk',
      'Carol Lee',
      CT_REGISTER_TOWN_CLERK_TERM_END,
      '2025-11-04',
    ]);
    expect(summary).toContainEqual([
      'Union',
      'Town Clerk',
      'Heidi Bradrick',
      CT_REGISTER_UNION_CLERK_TERM_END,
      '2025-11-04',
    ]);

    // Defeated 2023 winners are tracked and NEVER emitted by parseCtRegisterTownPage with ballotIndex.
    const haddamWinner = ballotIndex.oneSeat2025Winners.get('haddam|first_selectman');
    expect(haddamWinner?.supersededKeys.has(nameKey('Robert', 'McGarry') ?? '')).toBe(true);

    const parsed = parseCtRegisterTownPage(LIVE_FORMAT_TOWN_HTML, {
      sourceUrl: `${CT_SOTS_BASE_URL}towns---a-b`,
      readOn: '2026-12-26',
      ballotIndex,
    });

    // Neither Robert McGarry (Haddam 2023 First Selectman) nor Arthur Caldwell (Griswold 2023 Treasurer)
    // can be reinstated by the older Register!
    expect(
      parsed.rows.some((r) => r.unit.name === 'Haddam' && r.officeTitle === 'First Selectman'),
    ).toBe(false);
    expect(
      parsed.rows.some((r) => r.unit.name === 'Griswold' && r.officeTitle === 'Town Treasurer'),
    ).toBe(false);
    expect(JSON.stringify(parsed.rows)).not.toContain('Robert McGarry');
    expect(JSON.stringify(parsed.rows)).not.toContain('Arthur Caldwell');

    // Unofficial town status and tied one-seat contests are held and never seated as official winners.
    const unofficialOrTie = parseCtEmsElection({
      electionYear: 2025,
      electionDate: CT_MUNICIPAL_2025_DATE,
      lookupJson: {
        townData: { '1': { NM: 'Kent' }, '2': { NM: 'Lyme' } },
        officeData: { '10': { NM: 'First Selectman' } },
        candidateData: {
          '1': { NM: 'Unofficial Leader', P: 'D', AD: '100 Example St, Kent, CT 06757' },
          '2': { NM: 'Tied One', P: 'D', AD: '200 Example St, Lyme, CT 06371' },
          '3': { NM: 'Tied Two', P: 'R', AD: '300 Example St, Lyme, CT 06371' },
        },
      },
      electionJson: {
        townStatus: { '1': 'Unofficial', '2': 'Official' },
        townVotes: {
          '1': { '10': [{ CID: '1', V: 500 }] },
          '2': {
            '10': [
              { CID: '2', V: 400 },
              { CID: '3', V: 400 },
            ],
          },
        },
      },
      sourceUrl: `${CT_EMS_BASE_URL}97/1/Electiondata.json`,
    });
    expect(
      extractCtOneSeatOfficialWinners(buildCtBallotIndex(unofficialOrTie), {
        readOn: '2026-12-26',
      }),
    ).toEqual([]);

    // Meanwhile Haddam Selectmen (Kate Anderson & John Smith) DO pass because their body is fresh!
    expect(
      parsed.rows
        .filter((r) => r.unit.name === 'Haddam' && r.officeTitle === 'Selectman')
        .map((r) => r.holder?.full),
    ).toEqual(['John Smith', 'Kate Anderson']);
  });

  it('enforces ST-CT-01 ballot cross-check, nickname matching, and per-body age checking including deferred-start exemption', () => {
    const contests2025 = parseCtEmsElection({
      electionYear: 2025,
      electionDate: CT_MUNICIPAL_2025_DATE,
      lookupJson: EMS_2025_LOOKUP,
      electionJson: EMS_2025_ELECTION,
      sourceUrl: `${CT_EMS_BASE_URL}97/1/Electiondata.json`,
    });
    const contests2023 = parseCtEmsElection({
      electionYear: 2023,
      electionDate: CT_MUNICIPAL_2023_DATE,
      lookupJson: EMS_2023_LOOKUP,
      electionJson: EMS_2023_ELECTION,
      sourceUrl: `${CT_EMS_BASE_URL}83/1/Electiondata.json`,
    });
    const ballotIndex = buildCtBallotIndex([...contests2025, ...contests2023]);

    const parsed = parseCtRegisterTownPage(LIVE_FORMAT_TOWN_HTML, {
      sourceUrl: `${CT_SOTS_BASE_URL}towns---a-b`,
      readOn: '2026-12-26',
      ballotIndex,
    });

    const andoverFinance = parsed.rows
      .filter((r) => r.unit.name === 'Andover' && r.bodyName === 'Board of Finance')
      .map((r) => r.holder?.full);
    // Diane St. John (2025 top winner), Marc Brinker (2023 ballot), Chris Parker (matches Christopher Parker!)
    // Vacancy skipped without wiping Chris Parker; Pat Alternate dropped; Library Trustees skipped (not on ballot).
    expect(andoverFinance).toEqual(['Chris Parker', 'Diane St. John', 'Marc Brinker']);
    expect(parsed.rows.some((r) => r.bodyName === 'Library Board')).toBe(false);

    // Andover BOE: Shannon Louden and Brian St. Pierre stood on 2025 ballot; Gerard Cremé, Celeste Willard,
    // Caitlin Greenhouse did NOT stand in 2023/2025 mock ballots -> held!
    const andoverBoe = parsed.rows
      .filter((r) => r.unit.name === 'Andover School District')
      .map((r) => r.holder?.full);
    expect(andoverBoe).toEqual(['Brian St. Pierre', 'Shannon Louden']);

    // Per-body age check in Griswold (one of the 25 stale towns):
    // - Board of Finance is MISSING its 2025 top vote-getter (Missing TopFinance) -> ENTIRE body held!
    // - Board of Education HAS its 2025 top vote-getter (Fresh Leader) -> body PASSES!
    expect(
      parsed.rows.some((r) => r.unit.name === 'Griswold' && r.bodyName === 'Board of Finance'),
    ).toBe(false);
    expect(
      parsed.unread.some(
        (u) => u.includes('Griswold') && u.includes('Board of Finance') && u.includes('stale'),
      ),
    ).toBe(true);
    expect(
      parsed.rows
        .filter((r) => r.unit.name === 'Griswold School District')
        .map((r) => r.holder?.full),
    ).toEqual(['Fresh Leader', 'Fresh Two']);

    // Deferred-start contest (`Five Year Term Begins 2026`) MUST NOT falsely flag a body as stale!
    const deferredTallies = ctBallotContestsFromTallies(
      [
        {
          contestName: 'Board of Assessment Appeals Five Year Term Begins 2026',
          jurisdictionText: 'Andover',
          districtText: 'Andover',
          partyText: null,
          electionLabel: 'Municipal',
          magnitude: null,
          candidates: [
            { name: 'Future Starter', partyText: 'Democratic', votes: 900, writeIn: false },
          ],
          writeInTotal: 0,
        },
        {
          contestName: 'Board of Assessment Appeals',
          jurisdictionText: 'Andover',
          districtText: 'Andover',
          partyText: null,
          electionLabel: 'General',
          magnitude: null,
          candidates: [
            { name: 'Current Member', partyText: 'Republican', votes: 600, writeIn: false },
          ],
          writeInTotal: 0,
        },
      ],
      CT_MUNICIPAL_2025_DATE,
      'https://electionhistory.ct.gov/search',
    );
    const deferred2023 = ctBallotContestsFromTallies(
      [
        {
          contestName: 'Board of Assessment Appeals',
          jurisdictionText: 'Andover',
          districtText: 'Andover',
          partyText: null,
          electionLabel: 'General',
          magnitude: null,
          candidates: [
            { name: 'Current Member', partyText: 'Republican', votes: 600, writeIn: false },
          ],
          writeInTotal: 0,
        },
      ],
      CT_MUNICIPAL_2023_DATE,
      'https://electionhistory.ct.gov/search',
    );
    const deferredIdx = buildCtBallotIndex([...deferredTallies.slice(0, 1), ...deferred2023]);
    expect(deferredIdx.bodies.get('andover|board_of_assessment_appeals')?.top2025Leaders).toEqual(
      [],
    );
    const deferredHtml = `<html><body><main><h2>ANDOVER. Tolland County.</h2><p>TOWN OFFICERS.--Board of Assessment Appeals, Current Member [R].</p></main></body></html>`;
    const deferredParsed = parseCtRegisterTownPage(deferredHtml, {
      sourceUrl: `${CT_SOTS_BASE_URL}towns---a-b`,
      readOn: '2026-12-26',
      ballotIndex: deferredIdx,
    });
    expect(deferredParsed.rows.map((r) => r.holder?.full)).toEqual(['Current Member']);
  });

  it('reads the seven Representative Town Meetings, normalizes District One, drops Ex Officio, and assigns Fairfield/Groton districts from ballots without guessing', () => {
    expect(CT_RTM_TOWNS.size).toBe(7);
    expect(normalizeCtRtmDistrict('District One')).toBe('District 1');
    expect(normalizeCtRtmDistrict('Dist. 12')).toBe('District 12');
    expect(normalizeCtRtmDistrict('3rd District')).toBe('District 3');

    const westportMembers = parseCtRtmMembers(
      'District One: Dana Shore [D], Evan Cove [R]; District Two: Fran Beach [D]; Ex Officio, Mayor Skip [R]',
    );
    expect(westportMembers.map((m) => [m.seat, m.full])).toEqual([
      ['District 1', 'Dana Shore'],
      ['District 1', 'Evan Cove'],
      ['District 2', 'Fran Beach'],
    ]);

    const contests2025 = parseCtEmsElection({
      electionYear: 2025,
      electionDate: CT_MUNICIPAL_2025_DATE,
      lookupJson: EMS_2025_LOOKUP,
      electionJson: EMS_2025_ELECTION,
      sourceUrl: `${CT_EMS_BASE_URL}97/1/Electiondata.json`,
    });
    const ballotIndex = buildCtBallotIndex(contests2025);
    const parsed = parseCtRegisterTownPage(LIVE_FORMAT_TOWN_HTML, {
      sourceUrl: `${CT_SOTS_BASE_URL}towns---f-g`,
      readOn: '2026-12-26',
      ballotIndex,
    });

    // Greenwich: districts printed directly on Register page, Ex Officio dropped.
    const greenwichRtm = parsed.rows
      .filter((r) => r.unit.name === 'Greenwich' && r.bodyName === 'Representative Town Meeting')
      .map((r) => [r.seat, r.holder?.full]);
    expect(greenwichRtm).toEqual([
      ['District 1', 'Alice Green'],
      ['District 1', 'Bob Harbor'],
      ['District 2', 'Carol Sound'],
    ]);

    // Fairfield: Register prints no districts; districts come from 2025 ballot, unmatched person held.
    const fairfieldRtm = parsed.rows
      .filter((r) => r.unit.name === 'Fairfield' && r.bodyName === 'Representative Town Meeting')
      .map((r) => [r.seat, r.holder?.full]);
    expect(fairfieldRtm).toEqual([
      ['District 4', 'Grace Hill'],
      ['District 7', 'Henry Meadow'],
    ]);
    expect(JSON.stringify(parsed.rows)).not.toContain('Unmatched Person');
    expect(JSON.stringify(parsed.rows)).not.toContain('Mayor Skip');
  });

  it('parses towns, consolidated cities, boroughs, and inline Winchester/Shelton markup without appointed staff or PII', () => {
    const parsed = parseCtRegisterTownPage(LIVE_FORMAT_TOWN_HTML, {
      sourceUrl: `${CT_SOTS_BASE_URL}towns---a-b`,
      readOn: '2026-12-26',
    });

    const summary = parsed.rows.map((r) => [
      r.unit.kind,
      r.unit.name,
      r.officeTitle,
      r.holder?.full,
      r.party,
      r.role,
    ]);

    expect(summary).toContainEqual([
      'town',
      'Andover',
      'Town Clerk',
      'Carol Lee',
      'Republican',
      null,
    ]);
    expect(summary).toContainEqual([
      'town',
      'Andover',
      'First Selectman',
      'Jeffrey Maguire',
      'Republican',
      'First Selectman',
    ]);
    expect(summary).toContainEqual([
      'school_district',
      'Andover School District',
      'Board of Education Member',
      'Brian St. Pierre',
      'Democratic',
      null,
    ]);
    expect(summary).toContainEqual([
      'city',
      'Hartford',
      'Mayor',
      'Arunan Arulampalam',
      'Democratic',
      null,
    ]);
    expect(summary).toContainEqual([
      'borough',
      'Bantam',
      'Warden',
      'Richard Sheldon',
      'Republican',
      null,
    ]);
    expect(summary).toContainEqual([
      'borough',
      'Bantam',
      'Burgess',
      'Curtis Banno',
      'Democratic',
      null,
    ]);

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('Should Be Skipped');
    expect(serialized).not.toContain('Eric Anderson');
    expect(serialized).not.toContain('John Patrol');
    expect(serialized).not.toContain('Howard Rifkin');
    expect(serialized).not.toContain('Wayne Marsh');
    expect(serialized).not.toContain('Skip Justice');
    expect(serialized).not.toContain('Robert McGarry');
    expect(serialized).not.toContain('555-0101');
    expect(serialized).not.toContain('clerk@example.org');
    expect(serialized).not.toContain('Box 328');
    expect(parsed.unread.some((line) => line.includes('Haddam'))).toBe(true);

    const inlineHtml = `<!doctype html><html><body><main>
      <p>Register and Manual Spring 2026</p>
      <p>SHELTON. Fairfield County. CITY OFFICERS.--Mayor, Mark Lauretti [R].--Board of Education, Kathy Yolish [R], Chm., Amy Romano [D].</p>
      <p>WINCHESTER. (Consolidated Town and City of Winsted) Litchfield County.
      TOWN OFFICERS.--Board of Finance, Nora Mocarski [D], Steven Sedlack [R].--Board of Assessment Appeals, Linda Groppo [D], John Wiarda [R].--Constables, George Closson [R], David Villa [D].</p>
    </main></body></html>`;

    const inlineParsed = parseCtRegisterTownPage(inlineHtml, {
      sourceUrl: `${CT_SOTS_BASE_URL}towns---w`,
      readOn: '2026-12-26',
    });
    const inlineSummary = inlineParsed.rows.map((r) => [
      r.unit.kind,
      r.unit.name,
      r.officeTitle,
      r.holder?.full,
    ]);
    expect(inlineSummary).toContainEqual(['city', 'Shelton', 'Mayor', 'Mark Lauretti']);
    expect(inlineSummary).toContainEqual([
      'school_district',
      'Shelton School District',
      'Board of Education Member',
      'Kathy Yolish',
    ]);
    expect(inlineSummary).toContainEqual([
      'town',
      'Winchester',
      'Board of Finance Member',
      'Nora Mocarski',
    ]);
    expect(inlineSummary).toContainEqual([
      'town',
      'Winchester',
      'Board of Assessment Appeals Member',
      'Linda Groppo',
    ]);
    expect(inlineSummary).toContainEqual(['town', 'Winchester', 'Constable', 'George Closson']);
  });

  it('parses regional school boards with minimum five members and holds undersized boards', () => {
    const parsed = parseCtRegionalSchoolBoards(SAMPLE_REGIONAL_HTML, {
      sourceUrl: CT_SOTS_REGIONAL_URL,
      readOn: '2026-12-26',
    });
    expect(parsed.rows).toHaveLength(6);
    expect(parsed.rows[0]?.unit).toEqual({
      state: 'CT',
      name: 'Regional School District 1',
      kind: 'school_district',
      county: null,
    });
    expect(parsed.rows[0]?.termYears).toBe(4);
    expect(parsed.rows[0]?.bodySize).toBe(6);
    expect(JSON.stringify(parsed.rows)).not.toContain('Lisa Carter');
    expect(parsed.unread.some((line) => line.includes('Regional School District 2'))).toBe(true);
  });

  it('streams EMS 2023/2025 ballots and Register pages strictly in memory, seating 2025 winners first with zero PII', async () => {
    const bucket = createMemoryBucket();
    const fetcher = streamFetcher(bucket, {
      [`${CT_EMS_BASE_URL}${String(CT_EMS_ELECTION_2025)}/Version.json`]: {
        body: JSON.stringify({ version: '17500' }),
      },
      [`${CT_EMS_BASE_URL}${String(CT_EMS_ELECTION_2025)}/17500/Lookupdata.json`]: {
        body: JSON.stringify(EMS_2025_LOOKUP),
      },
      [`${CT_EMS_BASE_URL}${String(CT_EMS_ELECTION_2025)}/17500/Electiondata.json`]: {
        body: JSON.stringify(EMS_2025_ELECTION),
      },
      [`${CT_EMS_BASE_URL}${String(CT_EMS_ELECTION_2023)}/Version.json`]: {
        body: JSON.stringify({ version: '17252' }),
      },
      [`${CT_EMS_BASE_URL}${String(CT_EMS_ELECTION_2023)}/17252/Lookupdata.json`]: {
        body: JSON.stringify(EMS_2023_LOOKUP),
      },
      [`${CT_EMS_BASE_URL}${String(CT_EMS_ELECTION_2023)}/17252/Electiondata.json`]: {
        body: JSON.stringify(EMS_2023_ELECTION),
      },
      [`${CT_SOTS_BASE_URL}towns---a-b`]: { body: LIVE_FORMAT_TOWN_HTML },
      [CT_SOTS_REGIONAL_URL]: { body: SAMPLE_REGIONAL_HTML },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-26T12:00:00Z') });

    const result = await readCtSotsRegister(ctx, {
      slugs: ['towns---a-b'],
      includeRegional: true,
    });
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.directory).toBe(CT_SOTS_REGISTER.key);
    expect(result.counts.documents).toBe(4);
    expect(fetcher.streamRequests.every((r) => r.transientStream === true)).toBe(true);

    // Official Nov 4, 2025 winners are seated first and NOT duplicated or replaced by older Register.
    const haddamFirstSel = result.rows.filter(
      (r) => r.unit.name === 'Haddam' && r.officeTitle === 'First Selectman',
    );
    expect(haddamFirstSel).toHaveLength(1);
    expect(haddamFirstSel[0]?.holder?.full).toBe('Alice New');

    const griswoldTreas = result.rows.filter(
      (r) => r.unit.name === 'Griswold' && r.officeTitle === 'Town Treasurer',
    );
    expect(griswoldTreas).toHaveLength(1);
    expect(griswoldTreas[0]?.holder?.full).toBe('Martin Brooks');

    const andoverClerk = result.rows.filter(
      (r) => r.unit.name === 'Andover' && r.officeTitle === 'Town Clerk',
    );
    expect(andoverClerk).toHaveLength(1);
    expect(andoverClerk[0]?.termEnd).toBe(CT_REGISTER_TOWN_CLERK_TERM_END);

    // Zero PII anywhere in returned rows or unreadLines, and zero bucket writes.
    const serialized = JSON.stringify({ rows: result.rows, unread: result.unreadLines });
    expect(serialized).not.toMatch(
      /Example St|Example Ln|Sample Rd|Sample Ave|Sample Way|Sample Hwy/iu,
    );
    expect(serialized).not.toContain('Robert McGarry');
    expect(serialized).not.toContain('Arthur Caldwell');

    const keys: string[] = [];
    for await (const entry of bucket.list('')) keys.push(entry.key);
    expect(keys).toEqual([]);
  });

  it('fails closed when EMS ballots are unavailable and returns refused when first page challenges', async () => {
    const bucket = createMemoryBucket();
    const noEmsFetcher = streamFetcher(bucket, {
      [`${CT_SOTS_BASE_URL}towns---a-b`]: { body: LIVE_FORMAT_TOWN_HTML },
    });
    const ctxNoEms = fixtureContext({
      bucket,
      fetcher: noEmsFetcher,
      now: new Date('2026-12-26T12:00:00Z'),
    });
    const failed = await readCtSotsRegister(ctxNoEms, { slugs: ['towns---a-b'] });
    expect(failed.kind).toBe('fetch_error');

    const challengeFetcher = streamFetcher(bucket, {
      [`${CT_SOTS_BASE_URL}towns---a-b`]: 'challenge',
    });
    const ctxChallenge = fixtureContext({
      bucket,
      fetcher: challengeFetcher,
      now: new Date('2026-12-26T12:00:00Z'),
    });
    const refused = await readCtSotsRegister(ctxChallenge, {
      slugs: ['towns---a-b'],
      skipBallotFetch: true,
    });
    expect(refused.kind).toBe('refused');
  });

  it('drops staff job titles behind a comma and the staff person in front of them while keeping elected members', () => {
    const sewer = parseCtOfficerNames(
      'Alice Fixture, Chm., Bob Staffperson, Business Mgr., Carol Operatorperson, Chief Operator, Dave Elected, Treas.',
    );
    expect(sewer.map((p) => [p.full, p.role])).toEqual([
      ['Alice Fixture', 'Chair'],
      ['Dave Elected', 'Treasurer'],
    ]);

    const library = parseCtOfficerNames(
      'Erin Trustee, Pres., Finley Stafflib, Head Librarian, Gray Trustee',
    );
    expect(library.map((p) => [p.full, p.role])).toEqual([
      ['Erin Trustee', 'President'],
      ['Gray Trustee', null],
    ]);

    const finance = parseCtOfficerNames(
      'Harper Member, Chm., Jordan Finperson, Financial Dir., Morgan Member',
    );
    expect(finance.map((p) => [p.full, p.role])).toEqual([
      ['Harper Member', 'Chair'],
      ['Morgan Member', null],
    ]);
  });

  it('parses linked strong/b town headings, loose-text towns, br-preceded headings, and boards after Representative Town Meeting', () => {
    const complexHtml = `<!doctype html><html><body><main>
      <p>Register and Manual Spring 2026</p>
      <p><a href="#farmington"><strong>FARMINGTON</strong></a>. Hartford County. TOWN OFFICERS. Town Council, Jordan Linked, Morgan Linked.--Board of Education, Taylor School, Casey School.</p>
      <p><a href="#glastonbury"><b>GLASTONBURY</b></a>. Hartford County. TOWN OFFICERS. Town Council, Avery Bold, Quinn Bold.</p>
      <p>PLAINVILLE. Hartford County. TOWN OFFICERS. Town Council, Riley Plain.<br>PLYMOUTH. Litchfield County. TOWN OFFICERS. Mayor, Skyler Plymouth.--Town Council, Devon Plymouth, Ellis Plymouth.</p>
      DARIEN. Fairfield County. TOWN OFFICERS. Board of Selectmen, 1st, Finley Darien, Harper Darien.--Representative Town Meeting, Ignored Rtm One, Ignored Rtm Two.--Board of Finance, Logan Finance, Parker Finance.--Board of Education, Reese Darien, Sawyer Darien.
      EASTFORD. Windham County. TOWN OFFICERS. Board of Selectmen, 1st, Sidney Eastford, Peyton Eastford.
      KILLINGWORTH. Middlesex County. TOWN OFFICERS. Board of Selectmen, 1st, Kendall Killing, Hayden Killing.
      PRESTON. New London County. TOWN OFFICERS. Board of Selectmen, 1st, Drew Preston, Blake Preston.
      WINCHESTER. (Consolidated Town and City of Winsted) Litchfield County. TOWN OFFICERS. Board of Finance, Jamie Winsted, Toby Winsted.
    </main></body></html>`;

    const parsed = parseCtRegisterTownPage(complexHtml, {
      sourceUrl: `${CT_SOTS_BASE_URL}towns---f-g`,
      readOn: '2026-12-29',
    });

    const summary = parsed.rows.map((r) => [
      r.unit.kind,
      r.unit.name,
      r.officeTitle,
      r.holder?.full,
    ]);
    expect(summary).toContainEqual(['town', 'Farmington', 'Council Member', 'Jordan Linked']);
    expect(summary).toContainEqual([
      'school_district',
      'Farmington School District',
      'Board of Education Member',
      'Taylor School',
    ]);
    expect(summary).toContainEqual(['town', 'Glastonbury', 'Council Member', 'Avery Bold']);
    expect(summary).toContainEqual(['town', 'Plainville', 'Council Member', 'Riley Plain']);
    expect(summary).toContainEqual(['town', 'Plymouth', 'Mayor', 'Skyler Plymouth']);
    expect(summary).toContainEqual(['town', 'Plymouth', 'Council Member', 'Devon Plymouth']);
    // Ensure Plymouth did not bleed into Plainville.
    expect(
      summary.some((entry) => entry[1] === 'Plainville' && entry[3] === 'Skyler Plymouth'),
    ).toBe(false);
    // Loose-text towns + boards listed after Representative Town Meeting in Darien.
    expect(summary).toContainEqual(['town', 'Darien', 'First Selectman', 'Finley Darien']);
    expect(summary).toContainEqual(['town', 'Darien', 'Board of Finance Member', 'Logan Finance']);
    expect(summary).toContainEqual([
      'school_district',
      'Darien School District',
      'Board of Education Member',
      'Reese Darien',
    ]);
    expect(summary).toContainEqual([
      'town',
      'Darien',
      'Representative Town Meeting Member',
      'Ignored Rtm One',
    ]);
    expect(summary).toContainEqual(['town', 'Eastford', 'First Selectman', 'Sidney Eastford']);
    expect(summary).toContainEqual(['town', 'Killingworth', 'First Selectman', 'Kendall Killing']);
    expect(summary).toContainEqual(['town', 'Preston', 'First Selectman', 'Drew Preston']);
    expect(summary).toContainEqual([
      'town',
      'Winchester',
      'Board of Finance Member',
      'Jamie Winsted',
    ]);
  });

  it('flags towns as stale when fewer than 60% of recent ballot winners appear in Register rows', () => {
    const parsed = parseCtRegisterTownPage(
      `<!doctype html><html><body><main>
        <h2>ANDOVER. Tolland County.</h2>
        <p>TOWN OFFICERS.--Board of Selectmen.--First Selectman, Jordan Fresh [R]; Morgan Fresh [D]; Taylor Fresh [R].</p>
        <h2>ASHFORD. Tolland County.</h2>
        <p>TOWN OFFICERS.--Board of Selectmen.--First Selectman, Old Alpha [R]; Old Beta [D]; Taylor Shared [R].</p>
      </main></body></html>`,
      {
        sourceUrl: `${CT_SOTS_BASE_URL}towns---a-b`,
        readOn: '2026-12-29',
      },
    );
    const stale = ctStaleTownsByWinnerMatch(
      parsed.rows,
      new Map([
        ['Andover', ['Jordan Fresh', 'Morgan Fresh', 'Taylor Fresh']],
        ['Ashford', ['New Winner One', 'New Winner Two', 'Taylor Shared']],
      ]),
    );
    expect(stale.has('ashford')).toBe(true);
    expect(stale.has('andover')).toBe(false);
  });

  it('parses live Register comma-separated office blocks, strips comma alternates, and classifies all elected town boards', () => {
    const liveFormatHtml = `<!doctype html><html><body><main>
      <p>Register and Manual Spring 2026</p>
      <h2>ASHFORD. Tolland County.</h2>
      <p>TOWN OFFICERS. Town Clerk, Jordan Clerk.--Board of Selectmen, 1st, Morgan First, Taylor Select, Casey Silver-Sample.--Planning &amp; Zoning Commission, Avery Silver-Sample, Quinn Planner, Riley Planner; Alternates, Skip Alternate, Second Alternate.--Zoning Board of Appeals, Alice Parker, Robert Green, Dana White.--Library Board of Directors, Carol Stone, David Reed.--Police Commission, Helen Brooks, Thomas Gray.--Water Pollution Control Authority, Frank Miller, Linda Cole.</p>
    </main></body></html>`;

    const parsed = parseCtRegisterTownPage(liveFormatHtml, {
      sourceUrl: `${CT_SOTS_BASE_URL}towns---a-b`,
      readOn: '2026-12-27',
    });

    const summary = parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.role]);
    expect(summary).toContainEqual([
      'Ashford',
      'First Selectman',
      'Morgan First',
      'First Selectman',
    ]);
    expect(summary).toContainEqual(['Ashford', 'Selectman', 'Taylor Select', null]);
    expect(summary).toContainEqual([
      'Ashford',
      'Planning and Zoning Commission Member',
      'Quinn Planner',
      null,
    ]);
    expect(summary).toContainEqual([
      'Ashford',
      'Zoning Board of Appeals Member',
      'Alice Parker',
      null,
    ]);
    expect(summary).toContainEqual(['Ashford', 'Library Trustee', 'Carol Stone', null]);
    expect(summary).toContainEqual(['Ashford', 'Police Commissioner', 'Helen Brooks', null]);
    expect(JSON.stringify(parsed.rows)).not.toContain('Skip Alternate');
    expect(JSON.stringify(parsed.rows)).not.toContain('Second Alternate');
  });
});
