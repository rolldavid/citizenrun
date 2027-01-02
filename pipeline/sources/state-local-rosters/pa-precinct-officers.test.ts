import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  paMunicipalElectionSeats,
  paPrecinctBoardSeats,
} from '../../stages/local/pa-precinct-officers.ts';
import {
  LEHIGH_PRECINCT_CODES,
  PA_COUNTY_RESULT_SPECS,
  PA_DISSOLVED_2025_PRECINCTS,
  PA_LANCASTER_BOARD_AGENDA,
  PA_PHILADELPHIA_ELECTION_BOARD,
  PA_PRECINCT_OFFICERS,
  PA_PRECINCT_OFFICER_LIVE_HOSTS,
  PA_PRECINCT_OFFICER_SOURCES,
  PA_REUSED_CODES_2025_2026,
  buildPaPrecinctIndex,
  confirmLancasterBoardHolders,
  isDissolvedOrReused2025Precinct,
  isNov2025GeneralDocument,
  isUnnamedWriteInLabel,
  mergeLotsIntoContests,
  mergePaPrecinctOfficerRows,
  mergeWriteInContests,
  municipalWinnersToDirectoryRows,
  municipalityKind,
  normalizeCountyPrecinctLabel,
  normalizeOfficerName,
  officersToDirectoryRows,
  paPrecinctBoardPeriod,
  parseAlleghenyWprdcCsv,
  parseBeaverLotsLines,
  parseBoardContestHeading,
  parseClarityBoardSummaryJson,
  parseClearVoteSovcLines,
  parseDauphinBoardHtml,
  parseDominionSummaryLines,
  parseElectionwareMunicipalLines,
  parseElectionwareSummaryLines,
  parseElectionwareWriteInReportLines,
  parseForestResultsWorkbook,
  parseGemsTwoColumnLines,
  parseLancasterAgendaLines,
  parseLancasterApiJson,
  parseMonroeMunicipalityHtml,
  parseMontgomeryLotsLines,
  parseMunicipalContestHeading,
  parseNorthumberlandWriteInWinnersLines,
  parsePerryAcceptedWriteInsWorkbook,
  parsePhiladelphiaBoardPage,
  parsePhiladelphiaBoardWorkbook,
  parseSchuylkillWriteInWinnersLines,
  parseSullivanOcrText,
  parseVerityCumulativeLines,
  parseWyomingTotalsLines,
  readLancasterBoardAgenda,
  readPaPrecinctOfficers,
  readPhiladelphiaElectionBoard,
  resolvePaMunicipalContests,
  resolvePaPrecinctContests,
  stripPersonalContactFromCandidateText,
  type PaBoardContest,
  type PaPrecinctLookupRef,
} from './pa-precinct-officers.ts';
import { rowCarriesContact } from './types.ts';

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__', 'pa-precinct-officers');

function readFixture(name: string): string {
  return readFileSync(join(FIXTURE_DIR, name), 'utf8');
}

async function buildXlsxBuffer(
  rows: readonly (readonly (string | number | null)[])[],
): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Sheet1');
  for (const row of rows) sheet.addRow([...row]);
  const ab = await wb.xlsx.writeBuffer();
  return new Uint8Array(ab);
}

describe('PA precinct election board officers — metadata & period', () => {
  it('registers the three directory sources with robots-checked hosts only', () => {
    expect(PA_PRECINCT_OFFICER_SOURCES.map((s) => s.key)).toEqual([
      'pa-philadelphia-election-board',
      'pa-precinct-officers',
      'pa-lancaster-board-agenda',
    ]);
    expect(PA_COUNTY_RESULT_SPECS.length).toBeGreaterThanOrEqual(51);
    expect(PA_PRECINCT_OFFICER_LIVE_HOSTS).toContain('clearfieldcountypa.gov');
    expect(PA_PRECINCT_OFFICER_LIVE_HOSTS).toContain('schuylkillcountypa.gov');
    expect(PA_PRECINCT_OFFICER_LIVE_HOSTS).toContain('www.co.somerset.pa.us');
    expect(PA_PRECINCT_OFFICER_LIVE_HOSTS).toContain('records.ccpa.net');
    expect(Object.keys(LEHIGH_PRECINCT_CODES)).toHaveLength(158);
    expect(Object.keys(PA_REUSED_CODES_2025_2026)).toHaveLength(7);
    expect(PA_DISSOLVED_2025_PRECINCTS['42095']?.length).toBe(29);
  });

  it('enforces the 2026-2030 statutory four-year term period', () => {
    expect(paPrecinctBoardPeriod('2026-01-04')).toBe(false);
    expect(paPrecinctBoardPeriod('2026-01-05')).toBe(true);
    expect(paPrecinctBoardPeriod('2026-12-27')).toBe(true);
    expect(paPrecinctBoardPeriod('2030-01-06')).toBe(true);
    expect(paPrecinctBoardPeriod('2030-01-07')).toBe(false);
  });
});

describe('Five binding safety rules', () => {
  it('Rule 1: deduplicates repeated contests (Tioga-style) and rejects non-Nov-2025/primary files', () => {
    expect(
      isNov2025GeneralDocument(
        'Summary Results Report Municipal Election November 4, 2025 OFFICIAL RESULTS',
      ),
    ).toBe(true);
    expect(
      isNov2025GeneralDocument('Summary Results Report Municipal Primary Election May 20, 2025'),
    ).toBe(false);
    expect(
      isNov2025GeneralDocument('Summary Results Report 2026 GENERAL ELECTION November 3, 2026'),
    ).toBe(false);
    expect(isNov2025GeneralDocument('MUNICIPALITIES NOVEMBER 7, 2017 MUNICIPAL ELECTION')).toBe(
      false,
    );

    const copy1: PaBoardContest = {
      countyGeoid: '42117',
      countyName: 'Tioga',
      role: 'judge',
      rawPrecinct: 'Bloss Township',
      candidates: [
        { rawName: 'Pamela J DeRemer', votes: 109, party: 'republican', isWriteIn: false },
      ],
      unresolvedWriteInVotes: 1,
      sourceUrl: 'https://www.tiogacountypa.us/test.pdf',
      asOf: '2025-11-04',
    };
    const copy2: PaBoardContest = {
      ...copy1,
      candidates: [
        { rawName: 'Pamela J DeRemer', votes: 109, party: 'republican', isWriteIn: false },
        { rawName: 'Write-In: Robin Sample', votes: 1, party: null, isWriteIn: true },
      ],
      hasNamedWriteIns: true,
    };
    const res = resolvePaPrecinctContests([copy1, copy2]);
    expect(res.duplicateContestsDropped).toBe(1);
    expect(res.seated).toHaveLength(1);
    expect(res.seated[0]?.holder.full).toBe('Pamela J. DeRemer');

    // Conflicting ballot totals for the same precinct+role must be held rather than guessed.
    const conflictCopy: PaBoardContest = {
      ...copy1,
      candidates: [
        { rawName: 'Pamela J DeRemer', votes: 99, party: 'republican', isWriteIn: false },
      ],
    };
    const conflictRes = resolvePaPrecinctContests([copy1, conflictCopy]);
    expect(conflictRes.seated).toHaveLength(0);
    expect(conflictRes.held.some((h) => h.reason === 'duplicate_contest_conflict')).toBe(true);
  });

  it('Rule 2: prevents one person from holding both Judge and Inspector in the same precinct', () => {
    const judgeContest: PaBoardContest = {
      countyGeoid: '42095',
      countyName: 'Northampton',
      role: 'judge',
      rawPrecinct: 'Allen Twsp North',
      candidates: [{ rawName: 'Alice Sample', votes: 42, party: 'democratic', isWriteIn: false }],
      unresolvedWriteInVotes: 0,
      sourceUrl: 'https://www.norcopa.gov/test.pdf',
      asOf: '2025-11-04',
    };
    const inspectorContest: PaBoardContest = {
      countyGeoid: '42095',
      countyName: 'Northampton',
      role: 'inspector',
      rawPrecinct: 'Allen Twsp North',
      candidates: [
        { rawName: 'Alice Sample', votes: 38, party: 'democratic', isWriteIn: false },
        { rawName: 'Jordan Sample', votes: 25, party: 'republican', isWriteIn: false },
      ],
      unresolvedWriteInVotes: 0,
      sourceUrl: 'https://www.norcopa.gov/test.pdf',
      asOf: '2025-11-04',
    };
    const res = resolvePaPrecinctContests([judgeContest, inspectorContest]);
    expect(res.seated.map((s) => [s.role, s.holder.full])).toEqual([
      ['judge', 'Alice Sample'],
      ['inspector', 'Jordan Sample'],
    ]);
    expect(
      res.held.some(
        (h) => h.reason === 'double_office_same_precinct' && h.candidateName === 'Alice Sample',
      ),
    ).toBe(true);
  });

  it('Rule 3: joins strictly by code AND normalized name, rejecting dissolved/reused 2025 precincts', () => {
    const currentPrecincts: PaPrecinctLookupRef[] = [
      {
        districtKey: 'precinct:PA:42095:000010',
        countyGeoid: '42095',
        countyName: 'Northampton',
        precinctCode: '10',
        precinctCodes: ['10'],
        name: 'ALLEN X NORTH',
      },
      {
        // Reused code 20: was BANGOR W 1 in Nov 2025, now BANGOR X NORTH in 2026!
        districtKey: 'precinct:PA:42095:000020',
        countyGeoid: '42095',
        countyName: 'Northampton',
        precinctCode: '20',
        precinctCodes: ['20'],
        name: 'BANGOR X NORTH',
      },
    ];
    const index = buildPaPrecinctIndex(currentPrecincts);

    const fixtureLines = readFixture('county-results-sample.txt').split('\n');
    const contests = parseElectionwareSummaryLines(fixtureLines, {
      countyGeoid: '42095',
      countyName: 'Northampton',
      url: 'https://www.norcopa.gov/test.pdf',
      declaredWinners: true,
    });
    const res = resolvePaPrecinctContests(contests, { precinctIndex: index });

    // ALLEN TWSP NORTH matches current inventory; BANGOR W 1 is rejected as dissolved/reused!
    expect(res.seated.map((s) => [s.precinctName, s.position, s.holder.full])).toEqual([
      ['ALLEN X NORTH', 'Judge of Elections', 'Alice Sample'],
      ['ALLEN X NORTH', 'Majority Inspector', 'Jordan Sample'],
      ['ALLEN X NORTH', 'Minority Inspector', 'Taylor Sample'],
    ]);
    expect(
      res.held.some(
        (h) => h.reason === 'dissolved_or_reused_precinct' && h.precinctLabel.includes('BANGOR'),
      ),
    ).toBe(true);

    // Even passing state precinct code 20 with old name BANGOR W 1 MUST NOT match BANGOR X NORTH!
    const codeOnlyAttempt: PaBoardContest = {
      countyGeoid: '42095',
      countyName: 'Northampton',
      role: 'judge',
      rawPrecinct: 'BANGOR W 1',
      precinctCode: '20',
      candidates: [{ rawName: 'Casey Sample', votes: 84, party: 'republican', isWriteIn: false }],
      unresolvedWriteInVotes: 0,
      sourceUrl: 'https://www.norcopa.gov/test.pdf',
      asOf: '2025-11-04',
    };
    const codeRes = resolvePaPrecinctContests([codeOnlyAttempt], { precinctIndex: index });
    expect(codeRes.seated).toHaveLength(0);
    expect(codeRes.held[0]?.reason).toBe('dissolved_or_reused_precinct');
  });

  it('Rule 4: enforces top-1 Judge / top-2 Inspector, holds ties, blocks unnamed write-ins, requires >=2 write-in votes, and holds 4+ precinct write-in names', () => {
    const contests: PaBoardContest[] = [
      // Judge tie (15 vs 15) -> held open
      {
        countyGeoid: '42011',
        countyName: 'Berks',
        role: 'judge',
        rawPrecinct: 'Albany Township',
        candidates: [
          { rawName: 'Alex Alpha', votes: 15, party: 'democratic', isWriteIn: false },
          { rawName: 'Blake Beta', votes: 15, party: 'republican', isWriteIn: false },
        ],
        unresolvedWriteInVotes: 0,
        sourceUrl: 'https://www.berkspa.gov/test.pdf',
        asOf: '2025-11-04',
      },
      // Inspector: 1st has 100, 2nd & 3rd tied at 20 -> ONLY 1st seated, 2nd held open
      {
        countyGeoid: '42011',
        countyName: 'Berks',
        role: 'inspector',
        rawPrecinct: 'Albany Township',
        candidates: [
          { rawName: 'Morgan First', votes: 100, party: 'republican', isWriteIn: false },
          { rawName: 'Casey TiedA', votes: 20, party: 'democratic', isWriteIn: false },
          { rawName: 'Drew TiedB', votes: 20, party: 'democratic', isWriteIn: false },
        ],
        unresolvedWriteInVotes: 0,
        sourceUrl: 'https://www.berkspa.gov/test.pdf',
        asOf: '2025-11-04',
      },
      // Inspector: single write-in vote held; unresolved write-in pool >= candidate votes blocks 2nd seat
      {
        countyGeoid: '42011',
        countyName: 'Berks',
        role: 'inspector',
        rawPrecinct: 'Amity 1',
        candidates: [
          { rawName: 'Pat Ballot', votes: 80, party: 'republican', isWriteIn: false },
          { rawName: 'Sam Single', votes: 1, party: null, isWriteIn: true },
        ],
        unresolvedWriteInVotes: 0,
        sourceUrl: 'https://www.berkspa.gov/test.pdf',
        asOf: '2025-11-04',
      },
      // Unresolved write-in pool beats ballot candidate (50 <= 60) -> held
      {
        countyGeoid: '42011',
        countyName: 'Berks',
        role: 'judge',
        rawPrecinct: 'Amity 2',
        candidates: [{ rawName: 'Jamie Low', votes: 50, party: 'democratic', isWriteIn: false }],
        unresolvedWriteInVotes: 60,
        sourceUrl: 'https://www.berkspa.gov/test.pdf',
        asOf: '2025-11-04',
      },
      // Unnamed write-ins only -> never invents a name
      {
        countyGeoid: '42011',
        countyName: 'Berks',
        role: 'judge',
        rawPrecinct: 'Amity 3',
        candidates: [
          { rawName: 'Write-In', votes: 14, party: null, isWriteIn: true },
          { rawName: 'Scattered', votes: 5, party: null, isWriteIn: true },
        ],
        unresolvedWriteInVotes: 19,
        sourceUrl: 'https://www.berkspa.gov/test.pdf',
        asOf: '2025-11-04',
      },
      // 4+ precinct write-in abuse filter: same write-in name wins 4 precincts in Berks -> all 4 held!
      ...['Bern 1', 'Bern 2', 'Bern 3', 'Bern 4'].map((p): PaBoardContest => ({
        countyGeoid: '42011',
        countyName: 'Berks',
        role: 'judge',
        rawPrecinct: p,
        candidates: [{ rawName: 'Joker Protest', votes: 5, party: null, isWriteIn: true }],
        unresolvedWriteInVotes: 0,
        hasNamedWriteIns: true,
        sourceUrl: 'https://www.berkspa.gov/test.pdf',
        asOf: '2025-11-04',
      })),
    ];

    const res = resolvePaPrecinctContests(contests);
    expect(res.seated.map((s) => [s.precinctName, s.position, s.holder.full])).toEqual([
      ['ALBANY ~T', 'Majority Inspector', 'Morgan First'],
      ['AMITY 1', 'Majority Inspector', 'Pat Ballot'],
    ]);
    expect(res.held.filter((h) => h.reason === 'tie')).toHaveLength(2);
    expect(res.held.filter((h) => h.reason === 'single_write_in_vote')).toHaveLength(1);
    expect(res.held.filter((h) => h.reason === 'unnamed_write_in')).toHaveLength(2);
    expect(res.held.filter((h) => h.reason === 'write_in_four_or_more_seats')).toHaveLength(4);
    expect(isUnnamedWriteInLabel('Write-In Totals')).toBe(true);
    expect(isUnnamedWriteInLabel('Scattered')).toBe(true);
    expect(isUnnamedWriteInLabel('Not Assigned')).toBe(true);
  });

  it('Rule 5: strictly strips addresses, phones, and emails in Philadelphia, Wyoming, and Schuylkill', async () => {
    expect(stripPersonalContactFromCandidateText('JANE SAMPLE 123 MAIN ST LACEYVILLE 18623')).toBe(
      'JANE SAMPLE',
    );
    expect(stripPersonalContactFromCandidateText('JOHN SAMPLE 570-555-0199 john@example.com')).toBe(
      'JOHN SAMPLE',
    );

    // Philadelphia XLSX with Address / City, State / Zip columns + Rule 2 dual-office worker
    const philaXlsx = await buildXlsxBuffer([
      ['Precint', 'Ward', 'Division', 'Position', 'Name', 'Address', 'City, State', 'Zip', 'Notes'],
      [
        '01-01',
        '01',
        '01',
        'JUDGE',
        'ALEXANDER SAMPLE',
        '1234 BROAD ST',
        'PHILADELPHIA, PA',
        '19148',
        '',
      ],
      [
        '01-01',
        '01',
        '01',
        'MAJORITY INSPECTOR',
        'ALEXANDER SAMPLE',
        '1234 BROAD ST',
        'PHILADELPHIA, PA',
        '19148',
        '',
      ],
      [
        '01-01',
        '01',
        '01',
        'MINORITY INSPECTOR',
        'KIMBERLY SAMPLE',
        '5678 PASSYUNK AVE',
        'PHILADELPHIA, PA',
        '19148',
        'Court Appointed 10/15/2026',
      ],
    ]);
    const phila = await parsePhiladelphiaBoardWorkbook(philaXlsx, {
      sourceUrl: 'https://vote.phila.gov/media/current_election_board_12.02.2026.xlsx',
      asOf: '2026-12-02',
      readOn: '2026-12-27',
    });
    expect(phila.officers).toHaveLength(2);
    expect(phila.held.some((h) => h.reason === 'double_office_same_precinct')).toBe(true);
    expect(phila.courtAppointedCount).toBe(1);
    const { rows, droppedContact } = officersToDirectoryRows(
      phila.officers,
      PA_PHILADELPHIA_ELECTION_BOARD.key,
      '2026-12-27',
    );
    expect(droppedContact).toBe(0);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('BROAD ST');
    expect(JSON.stringify(rows)).not.toContain('PASSYUNK');
    expect(JSON.stringify(rows)).not.toContain('19148');

    // Wyoming PDF lines with street address right after vote count + Not Interested line
    const wyomingContests = parseWyomingTotalsLines(
      [
        'BRAINTRIM TOWNSHIP',
        'MUNICIPAL ELECTION',
        'NOVEMBER 4, 2025',
        'JUDGE OF ELECTIONS 4 YEARS -- VOTE ONE',
        'JANE SAMPLE - REP 113  123 SR 6 LACEYVILLE 18623',
        'scattered 1',
        'INSPECTOR OF ELECTIONS 4 YEARS -- VOTE ONE',
        'PATRICIA DECLINED 5 Not Interested',
        'ROBIN SAMPLE - DEM 84  42 RIVER RD MESHOPPEN',
      ],
      'https://wyomingcountypa.gov/test.pdf',
    );
    const wyRes = resolvePaPrecinctContests(wyomingContests);
    expect(wyRes.seated.map((s) => [s.role, s.holder.full, s.party])).toEqual([
      ['judge', 'Jane Sample', 'republican'],
      ['inspector', 'Robin Sample', 'democratic'],
    ]);
    expect(JSON.stringify(wyRes.seated)).not.toContain('SR 6');
    expect(JSON.stringify(wyRes.seated)).not.toContain('RIVER RD');

    // Schuylkill write-in winners lines with trailing address columns
    const schuylkillContests = parseSchuylkillWriteInWinnersLines(
      [
        'ASHLAND 2ND Judge of Ele 1 Seat 4yr Darleen Sample Write-In 3 100 CENTER ST ASHLAND PA 17921',
        'BLYTHE TWP Judge of Ele 1 Seat 4yr Hanna Sample Write-In 6 200 OAK RD POTTSVILLE PA 17901',
      ],
      'https://schuylkillcountypa.gov/test.pdf',
    );
    const schRes = resolvePaPrecinctContests(schuylkillContests);
    expect(schRes.seated.map((s) => s.holder.full)).toEqual(['Darleen Sample', 'Hanna Sample']);
    expect(JSON.stringify(schRes.seated)).not.toContain('CENTER ST');
    expect(JSON.stringify(schRes.seated)).not.toContain('17921');
  });
});

describe('County and city format parsers', () => {
  it('parses Philadelphia page HTML link and ISO as-of date', () => {
    const discovered = parsePhiladelphiaBoardPage(readFixture('philadelphia-board-page.html'));
    expect(discovered).toEqual({
      xlsxUrl: 'https://vote.phila.gov/media/current_election_board_12.02.2026.xlsx',
      asOf: '2026-12-02',
    });
  });

  it('maps Lehigh short codes and Chester/Monroe/Lebanon aliases cleanly', () => {
    expect(normalizeCountyPrecinctLabel('42077', 'WHI11')).toEqual({
      normalized: 'WHITEHALL DISTRICT 11',
      stateCodeHint: '1450',
    });
    expect(normalizeCountyPrecinctLabel('42089', '01-2').normalized).toBe('BARRETT DISTRICT 2');
    expect(normalizeCountyPrecinctLabel('42029', '155 N Coventry W-1').normalized).toBe(
      'NORTH COVENTRY WEST 1',
    );
    expect(normalizeCountyPrecinctLabel('42075', 'Leb 1st Ward East 01E').normalized).toBe(
      'LEBANON 1 WARD EAST',
    );
    expect(parseBoardContestHeading('JUDGE OF ELECTION - A1')).toEqual({
      role: 'judge',
      rawPrecinct: 'A1',
      precinctCode: null,
    });
  });

  it('parses Dominion summary + Montgomery Casting of Lots (including MINORITY & MAJORITY&MINORITY)', () => {
    const domContests = parseDominionSummaryLines(
      [
        'Abington 2-2 Inspector of Election (Vote for 1)',
        'Candidate Party Election Day Mail-in Provisional Total',
        'CANDICE SAMPLE DEM 200 179 0 379',
        'EILEEN SAMPLE WRITE-IN 1 0 0 1',
        'MICHAEL SAMPLE WRITE-IN 1 0 0 1',
        'Total Votes 202 179 0 381',
      ],
      {
        countyGeoid: '42091',
        countyName: 'Montgomery',
        url: 'https://webapp07.montcopa.org/test.pdf',
      },
    );
    const lots = parseMontgomeryLotsLines([
      'Abington 2-2 Inspector of Election (MINORITY) EILEEN SAMPLE 5',
      'Abington 2-2 Inspector of Election (MINORITY) MICHAEL SAMPLE 12',
      'Abington 8-1 Inspector of Election (MAJORITY & MINORITY) JAMES SAMPLE 4',
      'Abington 8-1 Inspector of Election (MAJORITY & MINORITY) ROSSINI SAMPLE 9',
      'Abington 8-1 Inspector of Election (MAJORITY & MINORITY) BRADLEY SAMPLE 17',
    ]);
    const merged = mergeLotsIntoContests(domContests, lots, {
      countyGeoid: '42091',
      countyName: 'Montgomery',
      url: 'https://assets.montgomerycountypa.gov/lots.pdf',
    });
    const res = resolvePaPrecinctContests(merged);
    expect(res.seated.map((s) => [s.precinctName, s.position, s.holder.full])).toEqual([
      ['ABINGTON 2 2', 'Majority Inspector', 'Candice Sample'],
      ['ABINGTON 2 2', 'Minority Inspector', 'Eileen Sample'],
      ['ABINGTON 8 1', 'Majority Inspector', 'James Sample'],
      ['ABINGTON 8 1', 'Minority Inspector', 'Rossini Sample'],
    ]);
  });

  it('parses Beaver Casting of Lots and Lackawanna/Lawrence/Northumberland write-in supplements', () => {
    const beaverLots = parseBeaverLotsLines([
      '17 Ambridge Borough 02-01 Judge of Election 1 4 Years David Sample 1 Winner',
      '17 Ambridge Borough 02-01 Judge of Election 1 4 Years Dan Sample 2',
    ]);
    expect(beaverLots).toHaveLength(2);
    expect(beaverLots[0]?.explicitWinner).toBe(true);

    const lackWi = parseElectionwareWriteInReportLines(
      [
        'JUDGE OF ELECTION Archbald W-02 P-01 Total Write-In Votes : 12',
        'David R. Sample  **WINNER 2',
        'Zachary Sample 2',
        'Scattered 8',
        'Not Assigned 0',
      ],
      {
        countyGeoid: '42069',
        countyName: 'Lackawanna',
        url: 'https://www.lackawannacounty.org/wi.pdf',
      },
    );
    const lackRes = resolvePaPrecinctContests(lackWi);
    expect(lackRes.seated.map((s) => s.holder.full)).toEqual(['David R. Sample']);

    const northWi = parseNorthumberlandWriteInWinnersLines(
      [
        'Coal Twp 2 Judge of Elections Lisa Sample',
        'Point Twp. West Insepctor of Elections Theresa Sample',
      ],
      'https://www.northumberlandcountypa.gov/writeins.pdf',
    );
    const northRes = resolvePaPrecinctContests(northWi);
    expect(northRes.seated.map((s) => [s.role, s.holder.full])).toEqual([
      ['judge', 'Lisa Sample'],
      ['inspector', 'Theresa Sample'],
    ]);

    const merged = mergeWriteInContests([], northWi);
    expect(merged).toHaveLength(2);
  });

  it('parses GEMS 2-column, ClearVote SOVC, Perry XLSX, and Forest XLSX', async () => {
    const gems = parseGemsTwoColumnLines(
      [
        'BEAVER TWP INSPECTOR OF ELECTION 4 YEAR TERM',
        'Vote For 1',
        'PATRICIA A. SAMPLE 259 98.48%',
        'Maria Sample (W) 2 0.76%',
        'Write-in 2 0.76%',
      ],
      { countyGeoid: '42037', countyName: 'Columbia', url: 'https://www.columbiapa.org/test.pdf' },
    );
    expect(resolvePaPrecinctContests(gems).seated.map((s) => s.holder.full)).toEqual([
      'Patricia A. Sample',
      'Maria Sample',
    ]);

    const cv = parseClearVoteSovcLines(
      [
        'Anthony Judge of Elections (Vote for 1), 649 registered voters',
        'Arlene F. Sample 238 98.35% 213 25',
        'Write-in 4 1.65% 4 0',
      ],
      {
        countyGeoid: '42081',
        countyName: 'Lycoming',
        url: 'https://lycomingcountypa.gov/test.pdf',
      },
    );
    expect(resolvePaPrecinctContests(cv).seated.map((s) => s.holder.full)).toEqual([
      'Arlene F. Sample',
    ]);

    const perryXlsx = await buildXlsxBuffer([
      ['TOWNSHIP/BOROUGH', 'OFFICE & TERM', 'NAME OF ACCEPTING WRITE-IN'],
      ['BLAIN BOROUGH', null, null],
      [null, 'MINORITY INSPECTOR-4 YR', 'ANDREA SAMPLE'],
      ['HOWE TOWNSHIP', 'JUDGE OF ELECTION -4 YR', 'PAMELA SAMPLE'],
    ]);
    const perryContests = await parsePerryAcceptedWriteInsWorkbook(
      perryXlsx,
      'https://perryco.org/test.xlsx',
    );
    expect(
      resolvePaPrecinctContests(perryContests).seated.map((s) => [
        s.precinctName,
        s.position,
        s.holder.full,
      ]),
    ).toEqual([
      ['BLAIN ~B', 'Minority Inspector', 'Andrea Sample'],
      ['HOWE ~T', 'Judge of Elections', 'Pamela Sample'],
    ]);

    const forestXlsx = await buildXlsxBuffer([
      ['JUDGE OF ELECTIONS', 'JUDGE OF ELECTIONS', 'JUDGE OF ELECTIONS'],
      [null, 'Barnett', 'Borough'],
      ['SCOTT SAMPLE', 112, null],
      ['MONA SAMPLE', null, 98],
    ]);
    const forestContests = await parseForestResultsWorkbook(
      forestXlsx,
      'https://www.co.forest.pa.us/Final%20Results.xlsx',
    );
    expect(
      resolvePaPrecinctContests(forestContests).seated.map((s) => [s.precinctName, s.holder.full]),
    ).toEqual([
      ['BARNETT', 'Scott Sample'],
      ['TIONESTA ~B', 'Mona Sample'],
    ]);
  });

  it('parses Lancaster JSON API + Agenda confirm-only last-seen, Allegheny CSV, Dauphin HTML, Monroe HTML, Clarity JSON, and Sullivan OCR', () => {
    const lancContests = parseLancasterApiJson(
      {
        ballotItems: [
          {
            name: [{ text: 'JUDGE OF ELECTION LANCASTER CITY - 1-1' }],
            reportingStatus: { asOf: '2025-11-24T18:35:33Z' },
            summaryResults: {
              ballotOptions: [
                {
                  name: [{ text: 'ALICE SAMPLE' }],
                  voteCount: 145,
                  party: { name: [{ text: 'DEM' }] },
                },
                { name: [{ text: 'Write-In' }], voteCount: 4, party: null },
              ],
            },
          },
        ],
      },
      'https://electionresults.lancastercountypa.gov/data',
    );
    const lancRes = resolvePaPrecinctContests(lancContests);
    expect(lancRes.seated).toHaveLength(1);

    const agenda = parseLancasterAgendaLines(
      readFixture('lancaster-agenda-sample.txt').split('\n'),
      '2026-11-02',
    );
    expect(agenda.agendaDate).toBe('2026-11-02');
    // Clerk row excluded; only Judge/Majority/Minority Inspector kept.
    expect(agenda.entries).toHaveLength(3);
    const confirmed = confirmLancasterBoardHolders(lancRes.seated, agenda.entries);
    expect(confirmed.size).toBe(1);

    const allegheny = parseAlleghenyWprdcCsv(
      [
        '_id,contest_name,choice_name,party_name,total_votes',
        '1,"Judge of Election McDonald (Vote For 1)",Sarah Sample,DEM,220',
        '2,"Judge of Election McDonald (Vote For 1)",Write-in,NON,5',
      ].join('\n'),
      'https://data.wprdc.org/dump',
    );
    expect(resolvePaPrecinctContests(allegheny).seated[0]?.precinctName).toBe(
      'MC DONALD DISTRICT 5',
    );

    const dauphin = parseDauphinBoardHtml(
      `<table>
        <tr class="bg-steelblue"><td>HARRISBURG 1-1 JUDGE OF ELECTIONS <span>( Vote For 1 )</span></td></tr>
        <tr class="bg-white"><td><div class="col-xs-8"><strong><span class="party">DEM</span><span>. </span>JANE SAMPLE</strong></div><div class="col-md-12">134</div></td></tr>
      </table>`,
      'https://elections.dauphincounty.gov/?key=40&race=JUDGE%20OF%20ELECTION',
    );
    expect(resolvePaPrecinctContests(dauphin).seated[0]?.holder.full).toBe('Jane Sample');

    const monroe = parseMonroeMunicipalityHtml(
      `<h4>JUDGE OF ELECTION 01-1 (Vote for 1)</h4>
       <table><tbody><tr><td>ROBIN SAMPLE</td><td>REP</td><td>91</td></tr></tbody></table>`,
      'https://agencies2.monroecountypa.gov/ElectionResults/Municipality?mun=01&id=8',
    );
    expect(resolvePaPrecinctContests(monroe).seated[0]?.precinctName).toBe('BARRETT DISTRICT 1');

    const clarity = parseClarityBoardSummaryJson(
      [
        {
          C: 'York Township 4-1 Judge of Elections',
          CH: ['Taylor Sample', 'Write-in'],
          P: ['REP', ''],
          V: [312, 4],
        },
      ],
      {
        countyGeoid: '42133',
        countyName: 'York',
        url: 'https://results.enr.clarityelections.com/PA/York/124704/',
      },
    );
    expect(resolvePaPrecinctContests(clarity).seated[0]?.holder.full).toBe('Taylor Sample');

    const sullivan = parseSullivanOcrText(
      'CHERRY TOWNSHIP JUDGE OF ELECTION\nREP MARY SAMPLE 114\nWrite-In 2\n',
      'https://www.sullivancountypa.gov/s/FINAL-Official-Results-Nov-4-2025.pdf',
    );
    expect(resolvePaPrecinctContests(sullivan).seated[0]?.holder.full).toBe('Mary Sample');
    expect(normalizeOfficerName('DOE, JANE M')).toMatchObject({ full: 'Jane M. Doe' });
  });
});

describe('Live readers and s09-local placement', () => {
  it('runs readPhiladelphiaElectionBoard, readLancasterBoardAgenda, and readPaPrecinctOfficers via RunContext', async () => {
    const philaXlsx = await buildXlsxBuffer([
      ['Precint', 'Ward', 'Division', 'Position', 'Name', 'Address', 'City, State', 'Zip', 'Notes'],
      [
        '01-01',
        '01',
        '01',
        'JUDGE',
        'ALEXANDER SAMPLE',
        '123 BROAD ST',
        'PHILADELPHIA, PA',
        '19148',
        '',
      ],
    ]);
    const pageBytes = Buffer.from(readFixture('philadelphia-board-page.html'), 'utf8');
    const lancJson = Buffer.from(
      JSON.stringify({
        ballotItems: [
          {
            name: [{ text: 'JUDGE OF ELECTION LANCASTER CITY - 1-1' }],
            reportingStatus: { asOf: '2025-11-24T00:00:00Z' },
            summaryResults: {
              ballotOptions: [{ name: [{ text: 'ALICE SAMPLE' }], voteCount: 90, party: null }],
            },
          },
        ],
      }),
      'utf8',
    );
    const cache = new Map<string, Uint8Array>([
      [PA_PHILADELPHIA_ELECTION_BOARD.url, pageBytes],
      [PA_LANCASTER_BOARD_AGENDA.url, Buffer.from('%PDF-1.4')],
      [
        'https://electionresults.lancastercountypa.gov/results/public/api/elections/lancaster-county-pa/2025GeneralElection/data',
        lancJson,
      ],
    ]);

    const ctx = {
      today: '2026-12-27',
      fetcher: {
        fetch: (req: { url: string }) =>
          Promise.resolve({
            kind: 'ok',
            cacheKey: req.url,
            finalUrl: req.url,
            contentType: 'application/octet-stream',
          }),
        stream: async (
          req: { url: string },
          consume: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
        ) => {
          const chunks: AsyncIterable<Uint8Array> = {
            [Symbol.asyncIterator]: () => {
              let done = false;
              return {
                next: () => {
                  if (done) return Promise.resolve({ done: true, value: undefined });
                  done = true;
                  return Promise.resolve({ done: false, value: philaXlsx });
                },
              };
            },
          };
          await consume(chunks);
          return { kind: 'streamed', aborted: false, status: 200, finalUrl: req.url };
        },
      },
      bucket: {
        getBytes: (key: string) => Promise.resolve(cache.get(key) ?? null),
      },
    } as unknown as RunContext;

    const philaRead = await readPhiladelphiaElectionBoard(ctx);
    expect(philaRead.kind).toBe('ok');
    if (philaRead.kind === 'ok') {
      expect(philaRead.rows).toHaveLength(1);
      const firstRow = philaRead.rows[0];
      expect(firstRow?.holder?.full).toBe('Alexander Sample');
      expect(firstRow ? rowCarriesContact(firstRow) : true).toBe(false);
    }

    const agendaLines = readFixture('lancaster-agenda-sample.txt').split('\n');
    const agendaRead = await readLancasterBoardAgenda(ctx, () =>
      Promise.resolve([
        agendaLines.map((str, idx) => ({ str, x: 10, y: 800 - idx * 12, width: str.length * 6 })),
      ]),
    );
    expect(agendaRead.kind).toBe('ok');
    if (agendaRead.kind === 'ok') {
      expect(agendaRead.rows).toHaveLength(3);
      expect(agendaRead.rows[0]?.asOf).toBe('2026-11-02');
    }

    const lancSpec = PA_COUNTY_RESULT_SPECS.find((s) => s.countyGeoid === '42071');
    const countyRead = await readPaPrecinctOfficers(ctx, {
      specs: lancSpec ? [lancSpec] : [],
    });
    expect(countyRead.kind).toBe('ok');
    if (countyRead.kind === 'ok') {
      expect(countyRead.rows).toHaveLength(1);
      expect(countyRead.rows[0]?.directory).toBe(PA_PRECINCT_OFFICERS.key);
    }
  });

  it('places Philadelphia and County election board holders onto expanded per-precinct county-clerk offices', () => {
    const units: BJurisdiction[] = [
      {
        source_key: 'tiger:county:42133',
        state: 'PA',
        name: 'York County',
        kind: 'county',
        parent_key: 'state:PA',
        census_active: true,
        field_meta: {},
      } as BJurisdiction,
      {
        source_key: 'tiger:place:4260000',
        state: 'PA',
        name: 'Philadelphia city',
        kind: 'city',
        parent_key: 'state:PA',
        census_active: true,
        field_meta: {},
      } as BJurisdiction,
    ];

    const refs: OfficeRefRow[] = [
      {
        slug: 'pa-york-county-judge-of-elections-precinct-york-w-4-p-1',
        jurisdiction_key: 'tiger:county:42133',
        jurisdiction_kind: 'county',
        county_geoid: '42133',
        district_key: 'precinct:PA:42133:001413',
        office_type_id: 'county-clerk',
        seats: 1,
        origin: 's04-expand',
      } as OfficeRefRow,
      {
        slug: 'pa-york-county-inspector-of-elections-precinct-york-w-4-p-1',
        jurisdiction_key: 'tiger:county:42133',
        jurisdiction_kind: 'county',
        county_geoid: '42133',
        district_key: 'precinct:PA:42133:001413',
        office_type_id: 'county-clerk',
        seats: 2,
        origin: 's04-expand',
      } as OfficeRefRow,
      {
        slug: 'pa-philadelphia-judge-of-elections-precinct-philadelphia-w-1-p-1',
        jurisdiction_key: 'tiger:place:4260000',
        jurisdiction_kind: 'city',
        county_geoid: '42101',
        district_key: 'precinct:PA:42101:000101',
        office_type_id: 'county-clerk',
        seats: 1,
        origin: 's04-expand',
      } as OfficeRefRow,
    ];

    const records = new Map<
      string,
      Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key' | 'partisan'>>
    >([
      [
        'pa-york-county-judge-of-elections-precinct-york-w-4-p-1',
        {
          title: 'York County Judge of Elections, Precinct YORK W 4 P 1',
          placeholder: false,
          district_key: 'precinct:PA:42133:001413',
          partisan: true,
        },
      ],
      [
        'pa-york-county-inspector-of-elections-precinct-york-w-4-p-1',
        {
          title: 'York County Inspector of Elections, Precinct YORK W 4 P 1',
          placeholder: false,
          district_key: 'precinct:PA:42133:001413',
          partisan: true,
        },
      ],
      [
        'pa-philadelphia-judge-of-elections-precinct-philadelphia-w-1-p-1',
        {
          title: 'Philadelphia Judge of Elections, Precinct PHILADELPHIA W 1 P 1',
          placeholder: false,
          district_key: 'precinct:PA:42101:000101',
          partisan: true,
        },
      ],
    ]);

    const mkHolder = (overrides: Partial<DirectoryHolder>): DirectoryHolder =>
      ({
        directory: PA_PRECINCT_OFFICERS.key,
        unit_name: 'York County',
        unit_kind: 'county',
        unit_county: 'York',
        office_title: 'Judge of Elections',
        seat: 'YORK WARD 4 PRECINCT 1',
        name: 'Taylor Sample',
        first: 'Taylor',
        middle: null,
        last: 'Sample',
        suffix: null,
        role: 'Judge of Elections',
        roster_party: 'republican',
        read_on: '2026-12-27',
        as_of: '2025-11-04',
        source_url: 'https://results.enr.clarityelections.com/PA/York/124704/',
        quote: 'York County … Judge of Elections',
        ...overrides,
      }) as DirectoryHolder;

    const yorkJudge = mkHolder({});
    // Rule 2 at placement time: same person Taylor Sample as Inspector in same precinct must NOT be placed!
    const yorkDualInspector = mkHolder({
      office_title: 'Inspector of Elections',
      role: 'Majority Inspector',
    });
    const yorkInspector1 = mkHolder({
      office_title: 'Inspector of Elections',
      role: 'Majority Inspector',
      name: 'Jordan Sample',
      first: 'Jordan',
      last: 'Sample',
    });
    const yorkInspector2 = mkHolder({
      office_title: 'Inspector of Elections',
      role: 'Minority Inspector',
      name: 'Morgan Sample',
      first: 'Morgan',
      last: 'Sample',
    });
    const philaJudge = mkHolder({
      directory: PA_PHILADELPHIA_ELECTION_BOARD.key,
      unit_name: 'Philadelphia',
      unit_kind: 'city',
      unit_county: 'Philadelphia',
      seat: '01-01',
      name: 'Alexander Sample',
      first: 'Alexander',
      last: 'Sample',
    });

    const placed = paPrecinctBoardSeats({
      rows: [yorkJudge, yorkDualInspector, yorkInspector1, yorkInspector2, philaJudge],
      units,
      refs,
      records,
      today: '2026-12-27',
    });

    expect(placed.get(yorkJudge)?.slug).toBe(
      'pa-york-county-judge-of-elections-precinct-york-w-4-p-1',
    );
    expect(placed.has(yorkDualInspector)).toBe(false);
    expect(placed.get(yorkInspector1)?.slug).toBe(
      'pa-york-county-inspector-of-elections-precinct-york-w-4-p-1',
    );
    expect(placed.get(yorkInspector2)?.slug).toBe(
      'pa-york-county-inspector-of-elections-precinct-york-w-4-p-1',
    );
    expect(placed.get(philaJudge)?.slug).toBe(
      'pa-philadelphia-judge-of-elections-precinct-philadelphia-w-1-p-1',
    );
  });

  it('holds named write-in winners when unnamed write-in votes equal or exceed their tally', () => {
    const adamsSpec = PA_COUNTY_RESULT_SPECS.find((s) => s.countyName === 'Adams');
    expect(adamsSpec).toBeDefined();
    if (adamsSpec === undefined) return;
    const contests = parseElectionwareSummaryLines(
      [
        'Summary Results Report',
        'OFFICIAL RESULTS',
        'November 4, 2025',
        'Judge of Elections Abbottstown Borough',
        'Vote For 1',
        'Write-In: Alex Sample 2 2 0 0',
        'Write-In Totals 42 42 0 0',
        'Not Assigned 40 40 0 0',
        'Contest Totals 42 42 0 0',
      ],
      adamsSpec,
    );
    expect(contests).toHaveLength(1);
    expect(contests[0]?.unresolvedWriteInVotes).toBe(40);
    const resolved = resolvePaPrecinctContests(contests);
    expect(resolved.seated).toHaveLength(0);
    expect(resolved.held).toHaveLength(1);
    expect(resolved.held[0]?.reason).toBe('unnamed_write_in');
  });

  it('retains previous rows for a county whose paper fails during a partial read', () => {
    const berksSpec = PA_COUNTY_RESULT_SPECS.find((s) => s.countyName === 'Berks');
    expect(berksSpec).toBeDefined();
    if (berksSpec === undefined) return;
    const prevBerks = { unit_name: 'Berks County', name: 'Alex Sample' };
    const prevYork = { unit_name: 'York County', name: 'Old York Sample' };
    const freshYork = { unit_name: 'York County', name: 'New York Sample' };
    const merged = mergePaPrecinctOfficerRows([prevBerks, prevYork], [freshYork], [berksSpec.url]);
    expect(merged).toEqual([freshYork, prevBerks]);
  });

  it('accepts mixed-case Rep/Dem party marks without putting them into names and keeps write-in party null', () => {
    const washSpec = PA_COUNTY_RESULT_SPECS.find((s) => s.countyName === 'Washington');
    expect(washSpec).toBeDefined();
    if (washSpec === undefined) return;

    const contests = parseElectionwareSummaryLines(
      [
        'Summary Results Report',
        'November 4, 2025',
        'Judge of Elections Canton Township 1',
        'Vote For 1',
        'Rep Morgan Example 115 90 25 0',
        'Dem Riley Example 84 60 24 0',
        'Contest Totals 199 150 49 0',
        'Inspector of Elections Canton Township 1',
        'Vote For 1',
        'Rep Write-In: Casey Fixture 6 6 0 0',
        'Write-In: Dem Avery Fixture 4 4 0 0',
        'Write-In: SCAT 9 9 0 0',
        'Write-In Totals 19 19 0 0',
        'Contest Totals 19 19 0 0',
      ],
      washSpec,
    );
    expect(contests).toHaveLength(2);
    // Scattered votes do not count as unresolved unnamed write-ins.
    expect(contests[1]?.unresolvedWriteInVotes).toBe(0);

    const resolved = resolvePaPrecinctContests(contests);
    expect(resolved.seated.map((s) => [s.role, s.holder.full, s.party, s.isWriteIn])).toEqual([
      ['judge', 'Morgan Example', 'republican', false],
      ['inspector', 'Casey Fixture', null, true],
      ['inspector', 'Avery Fixture', null, true],
    ]);
    for (const s of resolved.seated) {
      expect(s.holder.full).not.toMatch(/^(?:Rep|Dem)\s/u);
    }
    expect(normalizeOfficerName('Rep Jordan Sample')?.full).toBe('Jordan Sample');
    expect(normalizeOfficerName('Dem Taylor Sample')?.full).toBe('Taylor Sample');
  });

  it('treats "General November 4, 2025" page header as noise without seating it or splitting contests', () => {
    const tiogaSpec = PA_COUNTY_RESULT_SPECS.find((s) => s.countyName === 'Tioga');
    expect(tiogaSpec).toBeDefined();
    if (tiogaSpec === undefined) return;

    const contests = parseElectionwareSummaryLines(
      [
        'General November 4, 2025',
        'Judge of Elections Bloss Township',
        'Vote For 1',
        'General November 4, 2025 100 100 0 0',
        'REP Quinn Sample 72 60 12 0',
        'General November 4, 2025',
        'Vote For 1',
        'Write-In: Jordan Sample 3 3 0 0',
        'Contest Totals 75 63 12 0',
      ],
      tiogaSpec,
    );
    expect(contests).toHaveLength(1);
    const resolved = resolvePaPrecinctContests(contests);
    expect(resolved.seated.map((s) => s.holder.full)).toEqual(['Quinn Sample']);
  });

  it('repairs Dauphin, Lycoming, Carbon, Clarion/Indiana/Montour, Bradford headings, broken write-ins, declaredWinners, and Delaware Verity format', () => {
    expect(
      parseBoardContestHeading(
        'Judge of Elections Harrisburg 1-1 Click here for precincts results',
      ),
    ).toEqual({ role: 'judge', rawPrecinct: 'Harrisburg 1-1', precinctCode: null });

    expect(
      parseBoardContestHeading(
        'Anthony Judge of Elections (Vote for 1), 649 registered voters turnout',
      ),
    ).toEqual({ role: 'judge', rawPrecinct: 'Anthony', precinctCode: null });

    expect(parseBoardContestHeading('Lehighton Borough Judge of Elections (Vote for')).toEqual({
      role: 'judge',
      rawPrecinct: 'Lehighton Borough',
      precinctCode: null,
    });

    // Word boundary after for/of/in preserves leading letters of Indiana, Forward, and Forest Hills.
    expect(parseBoardContestHeading('Judge of Elections Indiana Borough 1')).toEqual({
      role: 'judge',
      rawPrecinct: 'Indiana Borough 1',
      precinctCode: null,
    });
    expect(parseBoardContestHeading('Judge of Elections Forward Township')).toEqual({
      role: 'judge',
      rawPrecinct: 'Forward Township',
      precinctCode: null,
    });
    expect(parseBoardContestHeading('Inspector of Elections Forest Hills 2')).toEqual({
      role: 'inspector',
      rawPrecinct: 'Forest Hills 2',
      precinctCode: null,
    });

    // Bradford lone "4" leftover from "4 Year Term".
    expect(parseBoardContestHeading('Athens Borough Judge of Elections 4')).toEqual({
      role: 'judge',
      rawPrecinct: 'Athens Borough',
      precinctCode: null,
    });

    // Mercer broken multi-line write-in name + SCATTERED exclusion.
    const mercerContests = parseElectionwareSummaryLines(
      [
        'Summary Results Report',
        'November 4, 2025',
        'Judge of Elections Hempfield Township',
        'Vote For 1',
        'Write-In: SAMANTHA 5 5 0 0',
        'SAMPLETON',
        'Write-In: SCATTERED 12 12 0 0',
        'Write-In Totals 17 17 0 0',
      ],
      {
        countyGeoid: '42085',
        countyName: 'Mercer',
        url: 'https://www.mercercountypa.gov/test.pdf',
      },
    );
    expect(mercerContests[0]?.unresolvedWriteInVotes).toBe(0);
    expect(resolvePaPrecinctContests(mercerContests).seated.map((s) => s.holder.full)).toEqual([
      'Samantha Sampleton',
    ]);

    // Berks/Beaver/Lebanon declaredWinners: single write-in winner seats when fitting open seats,
    // and reverts to standard floor when more write-ins appear than open seats.
    const berksSpec = PA_COUNTY_RESULT_SPECS.find((s) => s.countyName === 'Berks');
    const beaverSpec = PA_COUNTY_RESULT_SPECS.find((s) => s.countyName === 'Beaver');
    const lebanonSpec = PA_COUNTY_RESULT_SPECS.find((s) => s.countyName === 'Lebanon');
    expect(berksSpec?.declaredWinners).toBe(true);
    expect(beaverSpec?.declaredWinners).toBe(true);
    expect(lebanonSpec?.declaredWinners).toBe(true);
    if (berksSpec === undefined) return;

    const berksFits = parseElectionwareSummaryLines(
      [
        'Judge of Elections Albany Township',
        'Vote For 1',
        'Write-In: Morgan Declared 1 1 0 0',
        'Write-In Totals 8 8 0 0',
        'Not Assigned 7 7 0 0',
      ],
      berksSpec,
    );
    expect(berksFits[0]?.declaredWinnersOnly).toBe(true);
    expect(resolvePaPrecinctContests(berksFits).seated.map((s) => s.holder.full)).toEqual([
      'Morgan Declared',
    ]);

    const berksOverflow = parseElectionwareSummaryLines(
      [
        'Judge of Elections Albany Township',
        'Vote For 1',
        'Write-In: Alpha Candidate 1 1 0 0',
        'Write-In: Beta Candidate 1 1 0 0',
      ],
      berksSpec,
    );
    expect(berksOverflow[0]?.declaredWinnersOnly).toBe(false);
    expect(resolvePaPrecinctContests(berksOverflow).seated).toHaveLength(0);

    // Delaware County Hart Verity Cumulative Results with Aliases: ballot party kept, write-in `(W)` party dropped.
    const delSpec = PA_COUNTY_RESULT_SPECS.find((s) => s.countyGeoid === '42045');
    expect(delSpec?.format).toBe('verity-cumulative');
    expect(delSpec?.host).toBe('delcopa.gov');
    if (delSpec === undefined) return;
    const verityContests = parseVerityCumulativeLines(
      [
        'Darby Bor 1-1 Judge of Elections - (Vote for 1)',
        'Avery Ballot DEM 100 50.00% 40 20.00% 0 0.00% 140 70.00%',
        '(1) Taylor Writein REP (W) 3 1.50% 1 0.50% 0 0.00% 4 2.00%',
        'Cast Votes: 144 100.00% 41 100.00% 0 0.00% 185 100.00%',
        'Unresolved write-in votes: 0',
        'Darby Bor 1-1 Inspector of Elections - (Vote for 1)',
        '(1) Jordan Writein DEM (W) 5 60.00% 2 40.00% 0 0.00% 7 100.00%',
        'Unresolved write-in votes: 2',
      ],
      delSpec,
    );
    const verityResolved = resolvePaPrecinctContests(verityContests);
    expect(verityResolved.seated.map((s) => [s.role, s.holder.full, s.party, s.isWriteIn])).toEqual(
      [
        ['judge', 'Avery Ballot', 'democratic', false],
        ['inspector', 'Jordan Writein', null, true],
      ],
    );
  });

  it('enforces placement rules: municipality kind, ordinals, equal numbers, county label cleanup, and never two labels on one precinct', () => {
    expect(municipalityKind('Butler Borough 1')).toBe('B');
    expect(municipalityKind('Butler Township 1')).toBe('T');
    expect(municipalityKind('Butler City 1')).toBe('C');
    expect(municipalityKind('Butler 1')).toBeNull();

    const units: BJurisdiction[] = [
      {
        source_key: 'tiger:county:42019',
        state: 'PA',
        name: 'Butler County',
        kind: 'county',
        parent_key: 'state:PA',
        census_active: true,
        field_meta: {},
      } as BJurisdiction,
      {
        source_key: 'tiger:county:42045',
        state: 'PA',
        name: 'Delaware County',
        kind: 'county',
        parent_key: 'state:PA',
        census_active: true,
        field_meta: {},
      } as BJurisdiction,
      {
        source_key: 'tiger:county:42075',
        state: 'PA',
        name: 'Lebanon County',
        kind: 'county',
        parent_key: 'state:PA',
        census_active: true,
        field_meta: {},
      } as BJurisdiction,
      {
        source_key: 'tiger:county:42007',
        state: 'PA',
        name: 'Beaver County',
        kind: 'county',
        parent_key: 'state:PA',
        census_active: true,
        field_meta: {},
      } as BJurisdiction,
    ];

    const mkRef = (
      slug: string,
      countyGeoid: string,
      districtKey: string,
      seats: number,
    ): OfficeRefRow =>
      ({
        slug,
        jurisdiction_key: `tiger:county:${countyGeoid}`,
        jurisdiction_kind: 'county',
        county_geoid: countyGeoid,
        district_key: districtKey,
        office_type_id: 'county-clerk',
        seats,
        origin: 's04-expand',
      }) as OfficeRefRow;

    const refs: OfficeRefRow[] = [
      mkRef('pa-butler-judge-boro', '42019', 'precinct:PA:42019:000010', 1),
      mkRef('pa-butler-judge-twp', '42019', 'precinct:PA:42019:000020', 1),
      mkRef('pa-butler-judge-w3', '42019', 'precinct:PA:42019:000030', 1),
      mkRef('pa-butler-judge-w4', '42019', 'precinct:PA:42019:000040', 1),
      mkRef('pa-butler-judge-collide', '42019', 'precinct:PA:42019:000050', 1),
      mkRef('pa-delaware-judge-darby-boro', '42045', 'precinct:PA:42045:000100', 1),
      mkRef('pa-delaware-judge-darby-twp', '42045', 'precinct:PA:42045:000101', 1),
      mkRef('pa-lebanon-judge-w3', '42075', 'precinct:PA:42075:000200', 1),
      mkRef('pa-beaver-judge-ambridge-1', '42007', 'precinct:PA:42007:000300', 1),
    ];

    const records = new Map<
      string,
      Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key' | 'partisan'>>
    >([
      [
        'pa-butler-judge-boro',
        {
          title: 'Butler County Judge of Elections, Precinct SLIPPERY ROCK (Borough)',
          placeholder: false,
          district_key: 'precinct:PA:42019:000010',
        },
      ],
      [
        'pa-butler-judge-twp',
        {
          title: 'Butler County Judge of Elections, Precinct SLIPPERY ROCK (Township)',
          placeholder: false,
          district_key: 'precinct:PA:42019:000020',
        },
      ],
      [
        'pa-butler-judge-w3',
        {
          title: 'Butler County Judge of Elections, Precinct BUTLER W 3 NORTH',
          placeholder: false,
          district_key: 'precinct:PA:42019:000030',
        },
      ],
      [
        'pa-butler-judge-w4',
        {
          title: 'Butler County Judge of Elections, Precinct BUTLER W 4',
          placeholder: false,
          district_key: 'precinct:PA:42019:000040',
        },
      ],
      [
        'pa-butler-judge-collide',
        {
          title: 'Butler County Judge of Elections, Precinct CENTER EASTERN',
          placeholder: false,
          district_key: 'precinct:PA:42019:000050',
        },
      ],
      [
        'pa-delaware-judge-darby-boro',
        {
          title: 'Delaware County Judge of Elections, Precinct DARBY (Borough) W 1 P 1',
          placeholder: false,
          district_key: 'precinct:PA:42045:000100',
        },
      ],
      [
        'pa-delaware-judge-darby-twp',
        {
          title: 'Delaware County Judge of Elections, Precinct DARBY (Township) W 1 P 1',
          placeholder: false,
          district_key: 'precinct:PA:42045:000101',
        },
      ],
      [
        'pa-lebanon-judge-w3',
        {
          title: 'Lebanon County Judge of Elections, Precinct LEBANON W 3',
          placeholder: false,
          district_key: 'precinct:PA:42075:000200',
        },
      ],
      [
        'pa-beaver-judge-ambridge-1',
        {
          title: 'Beaver County Judge of Elections, Precinct AMBRIDGE P 1',
          placeholder: false,
          district_key: 'precinct:PA:42007:000300',
        },
      ],
    ]);

    const mkHolder = (
      unitName: string,
      county: string,
      seat: string,
      first: string,
      last: string,
    ): DirectoryHolder =>
      ({
        directory: PA_PRECINCT_OFFICERS.key,
        unit_name: unitName,
        unit_kind: 'county',
        unit_county: county,
        office_title: 'Judge of Elections',
        seat,
        name: `${first} ${last}`,
        first,
        middle: null,
        last,
        suffix: null,
        role: 'Judge of Elections',
        roster_party: null,
        read_on: '2026-12-31',
        as_of: '2025-11-04',
        source_url: 'https://example.gov/results.pdf',
        quote: `${unitName} | Judge of Elections`,
      }) as unknown as DirectoryHolder;

    // 1. Municipality kind keeps Borough vs Township of same name apart.
    const boroHolder = mkHolder('Butler County', 'Butler', 'SLIPPERY ROCK ~B', 'Alex', 'Boro');
    const twpHolder = mkHolder('Butler County', 'Butler', 'SLIPPERY ROCK ~T', 'Blake', 'Twp');
    // 2. Ordinals + direction abbreviations (`THIRD`, `NO` -> `3`, `NORTH`).
    const ordHolder = mkHolder('Butler County', 'Butler', 'BUTLER THIRD WARD NO', 'Casey', 'Ord');
    // 3. Equal numbers: `BUTLER WARD 5` must NOT match `BUTLER W 4`!
    const wrongNumHolder = mkHolder('Butler County', 'Butler', 'BUTLER WARD 5', 'Drew', 'Wrongnum');
    // 4. Two distinct labels (`CENTER EAST` and `CENTER`) both resolving to `CENTER EASTERN` must NEVER place either!
    const collideA = mkHolder('Butler County', 'Butler', 'CENTER EAST', 'Ellis', 'CollideA');
    const collideB = mkHolder('Butler County', 'Butler', 'CENTER', 'Finley', 'CollideB');
    // 5. Delaware `BOR` -> borough `'B'`, separating Darby Borough from Darby Township.
    const delawareHolder = mkHolder(
      'Delaware County',
      'Delaware',
      'DARBY BOR 1 1',
      'Gray',
      'Delco',
    );
    // 6. Lebanon trailing precinct code (`LEBANON 3 WARD 03` -> `LEBANON 3`).
    const lebanonHolder = mkHolder(
      'Lebanon County',
      'Lebanon',
      'LEBANON 3RD WARD 03',
      'Harper',
      'Leb',
    );
    // 7. Beaver municipality number (`AMBRIDGE 2 1` -> `AMBRIDGE 1`).
    const beaverHolder = mkHolder('Beaver County', 'Beaver', 'AMBRIDGE 2 1', 'Indigo', 'Beav');

    const placed = paPrecinctBoardSeats({
      rows: [
        boroHolder,
        twpHolder,
        ordHolder,
        wrongNumHolder,
        collideA,
        collideB,
        delawareHolder,
        lebanonHolder,
        beaverHolder,
      ],
      units,
      refs,
      records,
      today: '2026-12-31',
    });

    expect(placed.get(boroHolder)?.slug).toBe('pa-butler-judge-boro');
    expect(placed.get(twpHolder)?.slug).toBe('pa-butler-judge-twp');
    expect(placed.get(ordHolder)?.slug).toBe('pa-butler-judge-w3');
    expect(placed.has(wrongNumHolder)).toBe(false);
    expect(placed.has(collideA)).toBe(false);
    expect(placed.has(collideB)).toBe(false);
    expect(placed.get(delawareHolder)?.slug).toBe('pa-delaware-judge-darby-boro');
    expect(placed.get(lebanonHolder)?.slug).toBe('pa-lebanon-judge-w3');
    expect(placed.get(beaverHolder)?.slug).toBe('pa-beaver-judge-ambridge-1');
  });

  it('enables Clearfield, Cumberland, Schuylkill, and Somerset and holds Clearfield Sandy Township boards', () => {
    const clearfield = PA_COUNTY_RESULT_SPECS.find((s) => s.countyGeoid === '42033');
    const cumberland = PA_COUNTY_RESULT_SPECS.find((s) => s.countyGeoid === '42041');
    const schuylkill = PA_COUNTY_RESULT_SPECS.find((s) => s.countyGeoid === '42107');
    const somerset = PA_COUNTY_RESULT_SPECS.find((s) => s.countyGeoid === '42111');
    expect(clearfield).toMatchObject({
      countyName: 'Clearfield',
      format: 'electionware-summary',
      host: 'clearfieldcountypa.gov',
      liveFetchEnabled: true,
    });
    expect(cumberland?.liveFetchEnabled).toBe(true);
    expect(schuylkill?.liveFetchEnabled).toBe(true);
    expect(somerset?.liveFetchEnabled).toBe(true);

    expect(isDissolvedOrReused2025Precinct('42033', 'SANDY WEST')).toBe(true);
    expect(isDissolvedOrReused2025Precinct('42033', 'SANDY TREASURE LAKE')).toBe(true);
    expect(isDissolvedOrReused2025Precinct('42033', 'LAWRENCE HYDE')).toBe(false);
    expect(municipalityKind('Darby Bor 1-1')).toBe('B');
  });

  it('parses Electionware township and borough ballot winners (never write-ins) and disambiguates kindless names', () => {
    expect(parseMunicipalContestHeading('FRANKLIN SUPERVISOR 6 YEAR TERM')).toMatchObject({
      role: 'supervisor',
      rawMunicipality: 'FRANKLIN',
      muniKind: null,
      termYears: 6,
    });
    expect(parseMunicipalContestHeading('WASHINGTON MAYOR (4 Year Term)')).toMatchObject({
      role: 'mayor',
      rawMunicipality: 'WASHINGTON',
      muniKind: null,
      termYears: 4,
    });
    expect(parseMunicipalContestHeading('UNION TAX COLLECTOR')).toMatchObject({
      role: 'tax_collector',
      rawMunicipality: 'UNION',
      muniKind: null,
    });
    expect(parseMunicipalContestHeading('Judge of Elections Franklin Township')).toBeNull();
    expect(parseMunicipalContestHeading('County Commissioner')).toBeNull();

    const spec = {
      countyGeoid: '42001',
      countyName: 'Adams',
      url: 'https://adamscountypa.gov/results.pdf',
    };
    const contests = parseElectionwareMunicipalLines(
      [
        'Summary Results Report',
        'November 4, 2025',
        'FRANKLIN SUPERVISOR 6 YEAR TERM',
        'Vote For 1',
        'REP Avery Sample 420 350 70 0',
        'DEM Jordan Rival 280 210 70 0',
        'Write-In Totals 5 5 0 0',
        'WASHINGTON MAYOR',
        'Vote For 1',
        'DEM Casey Miller 310 250 60 0',
        'Write-In Totals 2 2 0 0',
        'UNION TAX COLLECTOR',
        'Vote For 1',
        'REP Taylor Collector 190 160 30 0',
        'Write-In Totals 1 1 0 0',
        'FRANKLIN TAX COLLECTOR',
        'Vote For 1',
        'REP Morgan Ambiguous 150 120 30 0',
        'Write-In Totals 0 0 0 0',
        'BUTLER AUDITOR 6 YEAR TERM',
        'Vote For 1',
        'Write-In: Quinn Writein 45 45 0 0',
        'Write-In Totals 45 45 0 0',
        'LIBERTY COUNCIL',
        'Vote For 2',
        'REP Alex Parker 210 190 20 0',
        'DEM Blake Reed 195 170 25 0',
        'REP Drew Third 140 120 20 0',
        'Write-In Totals 10 10 0 0',
        'CONEWAGO AUDITOR',
        'Vote For 1',
        'REP Pat Threatened 20 20 0 0',
        'Write-In Totals 30 30 0 0',
        'Not Assigned 30 30 0 0',
      ],
      spec,
    );

    const resolved = resolvePaMunicipalContests(contests);
    expect(resolved.winners.map((w) => [w.rawMunicipality, w.role, w.holder.full])).toEqual([
      ['FRANKLIN', 'supervisor', 'Avery Sample'],
      ['WASHINGTON', 'mayor', 'Casey Miller'],
      ['UNION', 'tax_collector', 'Taylor Collector'],
      ['FRANKLIN', 'tax_collector', 'Morgan Ambiguous'],
      ['LIBERTY', 'council', 'Alex Parker'],
      ['LIBERTY', 'council', 'Blake Reed'],
    ]);
    expect(resolved.held.map((h) => [h.rawMunicipality, h.reason])).toEqual([
      ['BUTLER', 'no_ballot_winner'],
      ['CONEWAGO', 'write_in_threat'],
    ]);

    const { rows } = municipalWinnersToDirectoryRows(
      resolved.winners,
      PA_PRECINCT_OFFICERS.key,
      '2026-12-31',
    );
    const holders: DirectoryHolder[] = rows.map(
      (r) =>
        ({
          directory: r.directory,
          unit_name: r.unit.name,
          unit_kind: r.unit.kind,
          unit_county: r.unit.county,
          office_title: r.officeTitle,
          seat: r.seat,
          name: r.holder?.full ?? null,
          first: r.holder?.first ?? null,
          middle: r.holder?.middle ?? null,
          last: r.holder?.last ?? null,
          suffix: r.holder?.suffix ?? null,
          role: r.role,
          roster_party: null,
          read_on: r.readOn,
          as_of: r.asOf,
          source_url: r.sourceUrl,
          quote: r.quote,
        }) as unknown as DirectoryHolder,
    );

    const units: BJurisdiction[] = [
      {
        source_key: 'tiger:county:42001',
        state: 'PA',
        name: 'Adams County',
        kind: 'county',
        parent_key: 'state:PA',
        census_active: true,
        field_meta: {},
      } as BJurisdiction,
      {
        source_key: 'census:4200101',
        state: 'PA',
        name: 'Franklin township',
        kind: 'township',
        parent_key: 'tiger:county:42001',
        census_active: true,
        field_meta: {},
      } as BJurisdiction,
      {
        source_key: 'census:4200102',
        state: 'PA',
        name: 'Franklin borough',
        kind: 'city',
        parent_key: 'tiger:county:42001',
        census_active: true,
        field_meta: {},
      } as BJurisdiction,
      {
        source_key: 'census:4200103',
        state: 'PA',
        name: 'Washington borough',
        kind: 'city',
        parent_key: 'tiger:county:42001',
        census_active: true,
        field_meta: {},
      } as BJurisdiction,
      {
        source_key: 'census:4200104',
        state: 'PA',
        name: 'Union township',
        kind: 'township',
        parent_key: 'tiger:county:42001',
        census_active: true,
        field_meta: {},
      } as BJurisdiction,
    ];

    const refs: OfficeRefRow[] = [
      {
        slug: 'pa-adams-county-comm',
        jurisdiction_key: 'tiger:county:42001',
        jurisdiction_kind: 'county',
        county_geoid: '42001',
        district_key: 'tiger:county:42001',
        office_type_id: 'county-commission',
        seats: 3,
        origin: 's04-expand',
      } as OfficeRefRow,
      {
        slug: 'pa-adams-franklin-twp-sup',
        jurisdiction_key: 'census:4200101',
        jurisdiction_kind: 'township',
        county_geoid: '42001',
        district_key: 'tiger:cousub:4200127312',
        office_type_id: 'township-board',
        seats: 3,
        origin: 's04-expand',
      } as OfficeRefRow,
      {
        slug: 'pa-adams-franklin-twp-tax',
        jurisdiction_key: 'census:4200101',
        jurisdiction_kind: 'township',
        county_geoid: '42001',
        district_key: 'tiger:cousub:4200127312',
        office_type_id: 'township-officer',
        seats: 1,
        origin: 's04-expand',
      } as OfficeRefRow,
      {
        slug: 'pa-adams-franklin-boro-tax',
        jurisdiction_key: 'census:4200102',
        jurisdiction_kind: 'city',
        county_geoid: '42001',
        district_key: 'tiger:place:4200127300',
        office_type_id: 'city-officer',
        seats: 1,
        origin: 's04-expand',
      } as OfficeRefRow,
      {
        slug: 'pa-adams-washington-boro-mayor',
        jurisdiction_key: 'census:4200103',
        jurisdiction_kind: 'city',
        county_geoid: '42001',
        district_key: 'tiger:place:4200181300',
        office_type_id: 'mayor',
        seats: 1,
        origin: 's04-expand',
      } as OfficeRefRow,
      {
        slug: 'pa-adams-union-twp-tax',
        jurisdiction_key: 'census:4200104',
        jurisdiction_kind: 'township',
        county_geoid: '42001',
        district_key: 'tiger:cousub:4200178200',
        office_type_id: 'township-officer',
        seats: 1,
        origin: 's04-expand',
      } as OfficeRefRow,
    ];

    const records = new Map<
      string,
      Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key' | 'partisan'>>
    >([
      [
        'pa-adams-county-comm',
        {
          title: 'Adams County Commissioners',
          placeholder: false,
          district_key: 'tiger:county:42001',
        },
      ],
      [
        'pa-adams-franklin-twp-sup',
        {
          title: 'Franklin township Board of Supervisors',
          placeholder: false,
          district_key: 'tiger:cousub:4200127312',
        },
      ],
      [
        'pa-adams-franklin-twp-tax',
        {
          title: 'Franklin township Tax Collector',
          placeholder: false,
          district_key: 'tiger:cousub:4200127312',
        },
      ],
      [
        'pa-adams-franklin-boro-tax',
        {
          title: 'Franklin borough Tax Collector',
          placeholder: false,
          district_key: 'tiger:place:4200127300',
        },
      ],
      [
        'pa-adams-washington-boro-mayor',
        {
          title: 'Washington borough Mayor',
          placeholder: false,
          district_key: 'tiger:place:4200181300',
        },
      ],
      [
        'pa-adams-union-twp-tax',
        {
          title: 'Union township Tax Collector',
          placeholder: false,
          district_key: 'tiger:cousub:4200178200',
        },
      ],
    ]);

    const placed = paMunicipalElectionSeats({
      rows: holders,
      units,
      refs,
      records,
      today: '2026-12-31',
    });

    const slugByPerson = new Map([...placed.entries()].map(([h, target]) => [h.name, target.slug]));
    expect(slugByPerson.get('Avery Sample')).toBe('pa-adams-franklin-twp-sup');
    expect(slugByPerson.get('Casey Miller')).toBe('pa-adams-washington-boro-mayor');
    expect(slugByPerson.get('Taylor Collector')).toBe('pa-adams-union-twp-tax');
    expect(slugByPerson.has('Morgan Ambiguous')).toBe(false);
  });

  it('extracts multi-seat supervisor, commissioner, auditor, council, mayor, tax collector, and school director Electionware winners while keeping Ward Township intact and stripping write-in noise', () => {
    const lines = [
      'Summary Results Report',
      'OFFICIAL RESULTS',
      'November 4, 2025',
      'SUPERVISOR Ward Township 6yr',
      'Vote For 2',
      'REP Avery Sample 412 300 112 0',
      'DEM Jordan Example 389 280 109 0',
      'REP Quinn Runnerup 210 150 60 0',
      'Write-In: Skyler',
      'Wrappedname 5 5 0 0',
      'Write-In Totals 8 8 0 0',
      'Not Assigned 3 3 0 0',
      'TOWNSHIP COMMISSIONER ANNVILLE',
      'Vote For 2',
      'REP Riley Fixture 520 400 120 0',
      'DEM Morgan Placeholder 495 390 105 0',
      'Write-In Totals 2 2 0 0',
      'AUDITOR Ward Township 6yr',
      'Vote For 2',
      'REP Casey Demo 310 210 100 0',
      'DEM Parker Crossfile 120 90 30 0',
      'REP Parker Crossfile 140 100 40 0',
      'Write-In Totals 4 4 0 0',
      'Council President City of Reading',
      'Vote For 1',
      'DEM Rowan Synthetic 6150 4000 2150 0',
      'Write-In Totals 10 10 0 0',
      'PETERS WARD A COUNCIL',
      'Vote For 1',
      'REP Jamie Testname 812 600 212 0',
      'Wellsboro Borough Ward One Mayor',
      'Vote For 1',
      'REP Drew Sample 740 500 240 0',
      'SCHOOL DIRECTOR-4 YR BUTLER SD',
      '(Vote For 2)',
      'DEM/REP Dakota Boardmember 2100 1500 600 0',
      'REP Harper Trustee 1980 1400 580 0',
      'DEM Ellis Third 1420 1000 420 0',
      'Write-In Totals 15 15 0 0',
      'SCHOOL DIRECTOR COMMODORE PERRY A',
      'Vote For 1',
      'REP Peyton Schoolwinner 640 480 160 0',
      'Write-In: Threatened Writein 640 480 160 0',
      'Write-In Totals 640 480 160 0',
      'County Commissioner',
      'Vote For 2',
      'REP Ignored Countywide 9999 7000 2999 0',
    ];

    const contests = parseElectionwareMunicipalLines(lines, {
      countyGeoid: '42117',
      countyName: 'Tioga',
      url: 'https://example.gov/electionware-summary.pdf',
    });
    const { winners, held } = resolvePaMunicipalContests(contests);

    expect(
      winners.map((w) => [w.role, w.rawMunicipality, w.holder.full, w.party, w.votes]),
    ).toEqual([
      ['supervisor', 'Ward Township', 'Avery Sample', 'republican', 412],
      ['supervisor', 'Ward Township', 'Jordan Example', 'democratic', 389],
      ['commissioner', 'ANNVILLE', 'Riley Fixture', 'republican', 520],
      ['commissioner', 'ANNVILLE', 'Morgan Placeholder', 'democratic', 495],
      ['auditor', 'Ward Township', 'Casey Demo', 'republican', 310],
      ['auditor', 'Ward Township', 'Parker Crossfile', 'D/R', 260],
      ['council', 'City of Reading', 'Rowan Synthetic', 'democratic', 6150],
      ['council', 'PETERS', 'Jamie Testname', 'republican', 812],
      ['mayor', 'Wellsboro Borough', 'Drew Sample', 'republican', 740],
      ['school_director', 'BUTLER SD', 'Dakota Boardmember', null, 2100],
      ['school_director', 'BUTLER SD', 'Harper Trustee', 'republican', 1980],
    ]);

    // Write-in threat holds Commodore Perry seat; County Commissioner is excluded entirely.
    expect(held).toEqual([
      {
        countyGeoid: '42117',
        countyName: 'Tioga',
        role: 'school_director',
        rawMunicipality: 'COMMODORE PERRY',
        reason: 'write_in_threat',
      },
    ]);

    const { rows, droppedContact } = municipalWinnersToDirectoryRows(
      winners,
      PA_PRECINCT_OFFICERS.key,
      '2027-01-02',
    );
    expect(droppedContact).toBe(0);
    expect(rows).toHaveLength(11);
    expect(rows.find((r) => r.holder?.full === 'Dakota Boardmember')?.unit.kind).toBe(
      'school_district',
    );
    expect(rows.find((r) => r.holder?.full === 'Dakota Boardmember')?.officeTitle).toBe(
      'School Director',
    );
    expect(rows.find((r) => r.holder?.full === 'Riley Fixture')?.officeTitle).toBe('Commissioner');
    expect(JSON.stringify(rows)).not.toMatch(/Wrappedname|Ignored Countywide|Threatened/i);
  });

  it('places PA Electionware First Class Township Commissioners, City of prefixes, and School Directors while refusing generic cross-county school names', () => {
    const units: BJurisdiction[] = [
      {
        source_key: 'census:420110',
        kind: 'county',
        name: 'Berks County',
        state: 'PA',
        census_id: '420110',
        parent_key: null,
        population: 428000,
        website: null,
        timezone: 'America/New_York',
        budget_cents: null,
        budget_year: null,
        census_active: true,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      },
      {
        source_key: 'census:420111',
        kind: 'city',
        name: 'Reading city',
        state: 'PA',
        census_id: '420111',
        parent_key: 'census:420110',
        population: 95000,
        website: null,
        timezone: 'America/New_York',
        budget_cents: null,
        budget_year: null,
        census_active: true,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      },
      {
        source_key: 'census:420112',
        kind: 'township',
        name: 'Muhlenberg township',
        state: 'PA',
        census_id: '420112',
        parent_key: 'census:420110',
        population: 21000,
        website: null,
        timezone: 'America/New_York',
        budget_cents: null,
        budget_year: null,
        census_active: true,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      },
      {
        source_key: 'census:420113',
        kind: 'school_district',
        name: 'Antietam School District',
        state: 'PA',
        census_id: '420113',
        parent_key: 'census:420110',
        population: 12000,
        website: null,
        timezone: 'America/New_York',
        budget_cents: null,
        budget_year: null,
        census_active: true,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      },
      {
        source_key: 'census:420911',
        kind: 'school_district',
        name: 'Boyertown Area School District',
        state: 'PA',
        census_id: '420911',
        parent_key: null,
        population: 48000,
        website: null,
        timezone: 'America/New_York',
        budget_cents: null,
        budget_year: null,
        census_active: true,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      },
      {
        source_key: 'census:420912',
        kind: 'school_district',
        name: 'Central School District',
        state: 'PA',
        census_id: '420912',
        parent_key: null,
        population: 20000,
        website: null,
        timezone: 'America/New_York',
        budget_cents: null,
        budget_year: null,
        census_active: true,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      },
    ];

    const refs: OfficeRefRow[] = [
      {
        slug: 'pa-berks-county-row',
        identity: 'census:420110|county-commission|tiger:county:42011',
        origin: 's04-expand',
        template_key: 'county-commissioners',
        office_type_id: 'county-commission',
        jurisdiction_key: 'census:420110',
        jurisdiction_kind: 'county',
        district_key: 'tiger:county:42011',
        county_geoid: '42011',
        party: null,
        party_selection: null,
        partisan: true,
        schedule: 'pa_municipal',
        track_set: 'pa_partisan',
        stagger: [],
        stagger_group: null,
        seats: 3,
        body_size: 3,
        term_years: 4,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: 3,
        population: 428000,
      },
      {
        slug: 'pa-berks-reading-council',
        identity: 'census:420111|city-council|tiger:place:4263624',
        origin: 's04-expand',
        template_key: 'city-council',
        office_type_id: 'city-council',
        jurisdiction_key: 'census:420111',
        jurisdiction_kind: 'city',
        district_key: 'tiger:place:4263624',
        county_geoid: '42011',
        party: null,
        party_selection: null,
        partisan: true,
        schedule: 'pa_municipal',
        track_set: 'pa_partisan',
        stagger: [],
        stagger_group: null,
        seats: 7,
        body_size: 7,
        term_years: 4,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: 7,
        population: 95000,
      },
      {
        slug: 'pa-berks-muhlenberg-comm',
        identity: 'census:420112|township-board|tiger:cousub:4201152160',
        origin: 's04-expand',
        template_key: 'township-commissioners',
        office_type_id: 'township-board',
        jurisdiction_key: 'census:420112',
        jurisdiction_kind: 'township',
        district_key: 'tiger:cousub:4201152160',
        county_geoid: '42011',
        party: null,
        party_selection: null,
        partisan: true,
        schedule: 'pa_municipal',
        track_set: 'pa_partisan',
        stagger: [],
        stagger_group: null,
        seats: 5,
        body_size: 5,
        term_years: 4,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: 5,
        population: 21000,
      },
      {
        slug: 'pa-berks-antietam-sd',
        identity: 'census:420113|school-board|tiger:unsd:4202490',
        origin: 's04-expand',
        template_key: 'school-directors',
        office_type_id: 'school-board',
        jurisdiction_key: 'census:420113',
        jurisdiction_kind: 'school_district',
        district_key: 'tiger:unsd:4202490',
        county_geoid: '42011',
        party: null,
        party_selection: null,
        partisan: true,
        schedule: 'pa_school_municipal',
        track_set: 'pa_school_cross_file',
        stagger: [],
        stagger_group: null,
        seats: 9,
        body_size: 9,
        term_years: 4,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: 9,
        population: 12000,
      },
      {
        slug: 'pa-montgomery-boyertown-sd',
        identity: 'census:420911|school-board|tiger:unsd:4203960',
        origin: 's04-expand',
        template_key: 'school-directors',
        office_type_id: 'school-board',
        jurisdiction_key: 'census:420911',
        jurisdiction_kind: 'school_district',
        district_key: 'tiger:unsd:4203960',
        county_geoid: '42091',
        party: null,
        party_selection: null,
        partisan: true,
        schedule: 'pa_school_municipal',
        track_set: 'pa_school_cross_file',
        stagger: [],
        stagger_group: null,
        seats: 9,
        body_size: 9,
        term_years: 4,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: 9,
        population: 48000,
      },
      {
        slug: 'pa-montgomery-central-sd',
        identity: 'census:420912|school-board|tiger:unsd:4205000',
        origin: 's04-expand',
        template_key: 'school-directors',
        office_type_id: 'school-board',
        jurisdiction_key: 'census:420912',
        jurisdiction_kind: 'school_district',
        district_key: 'tiger:unsd:4205000',
        county_geoid: '42091',
        party: null,
        party_selection: null,
        partisan: true,
        schedule: 'pa_school_municipal',
        track_set: 'pa_school_cross_file',
        stagger: [],
        stagger_group: null,
        seats: 9,
        body_size: 9,
        term_years: 4,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: 9,
        population: 20000,
      },
    ];

    const records = new Map([
      [
        'pa-berks-county-row',
        {
          title: 'Berks County Board of Commissioners',
          placeholder: false,
          district_key: 'tiger:county:42011',
        },
      ],
      [
        'pa-berks-reading-council',
        { title: 'Reading city Council', placeholder: false, district_key: 'tiger:place:4263624' },
      ],
      [
        'pa-berks-muhlenberg-comm',
        {
          title: 'Muhlenberg township Board of Commissioners',
          placeholder: false,
          district_key: 'tiger:cousub:4201152160',
        },
      ],
      [
        'pa-berks-antietam-sd',
        {
          title: 'Antietam School District Board of School Directors',
          placeholder: false,
          district_key: 'tiger:unsd:4202490',
        },
      ],
      [
        'pa-montgomery-boyertown-sd',
        {
          title: 'Boyertown Area School District Board of School Directors',
          placeholder: false,
          district_key: 'tiger:unsd:4203960',
        },
      ],
      [
        'pa-montgomery-central-sd',
        {
          title: 'Central School District Board of School Directors',
          placeholder: false,
          district_key: 'tiger:unsd:4205000',
        },
      ],
    ]);

    const holders: DirectoryHolder[] = [
      {
        directory: PA_PRECINCT_OFFICERS.key,
        unit_name: 'City of Reading',
        unit_kind: 'city',
        unit_county: 'Berks County',
        office_title: 'Council',
        body_name: 'Council',
        seat: '~C',
        name: 'Rowan Synthetic',
        first: 'Rowan',
        last: 'Synthetic',
        party: 'Democratic',
        term_end: null,
        read_on: '2027-01-02',
        source_url: 'https://example.gov/berks.pdf',
        quote: 'Berks County | City of Reading | Council | Rowan Synthetic | 6150 votes',
      },
      {
        directory: PA_PRECINCT_OFFICERS.key,
        unit_name: 'Muhlenberg',
        unit_kind: 'township',
        unit_county: 'Berks County',
        office_title: 'Commissioner',
        body_name: 'Board of Commissioners',
        seat: '~T',
        name: 'Riley Fixture',
        first: 'Riley',
        last: 'Fixture',
        party: 'Republican',
        term_end: null,
        read_on: '2027-01-02',
        source_url: 'https://example.gov/berks.pdf',
        quote: 'Berks County | Muhlenberg | Commissioner | Riley Fixture | 520 votes',
      },
      {
        directory: PA_PRECINCT_OFFICERS.key,
        unit_name: 'Antietam',
        unit_kind: 'school_district',
        unit_county: 'Berks County',
        office_title: 'School Director',
        body_name: 'Board of School Directors',
        seat: '~S',
        name: 'Dakota Boardmember',
        first: 'Dakota',
        last: 'Boardmember',
        party: 'D/R',
        term_end: null,
        read_on: '2027-01-02',
        source_url: 'https://example.gov/berks.pdf',
        quote: 'Berks County | Antietam | School Director | Dakota Boardmember | 2100 votes',
      },
      {
        directory: PA_PRECINCT_OFFICERS.key,
        unit_name: 'Boyertown Area School District',
        unit_kind: 'school_district',
        unit_county: 'Berks County',
        office_title: 'School Director',
        body_name: 'Board of School Directors',
        seat: '~S',
        name: 'Harper CrossCounty',
        first: 'Harper',
        last: 'CrossCounty',
        party: 'Republican',
        term_end: null,
        read_on: '2027-01-02',
        source_url: 'https://example.gov/berks.pdf',
        quote:
          'Berks County | Boyertown Area School District | School Director | Harper CrossCounty | 1980 votes',
      },
      {
        directory: PA_PRECINCT_OFFICERS.key,
        unit_name: 'Central',
        unit_kind: 'school_district',
        unit_county: 'Berks County',
        office_title: 'School Director',
        body_name: 'Board of School Directors',
        seat: '~S',
        name: 'Ellis Generic',
        first: 'Ellis',
        last: 'Generic',
        party: 'Democratic',
        term_end: null,
        read_on: '2027-01-02',
        source_url: 'https://example.gov/berks.pdf',
        quote: 'Berks County | Central | School Director | Ellis Generic | 900 votes',
      },
    ];

    const placed = paMunicipalElectionSeats({
      rows: holders,
      units,
      refs,
      records,
      today: '2027-01-02',
    });

    const slugByPerson = new Map([...placed.entries()].map(([h, target]) => [h.name, target.slug]));
    expect(slugByPerson.get('Rowan Synthetic')).toBe('pa-berks-reading-council');
    expect(slugByPerson.get('Riley Fixture')).toBe('pa-berks-muhlenberg-comm');
    expect(slugByPerson.get('Dakota Boardmember')).toBe('pa-berks-antietam-sd');
    expect(slugByPerson.get('Harper CrossCounty')).toBe('pa-montgomery-boyertown-sd');
    expect(slugByPerson.has('Ellis Generic')).toBe(false);
  });
});
