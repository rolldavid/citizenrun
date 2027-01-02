import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { writeXlsx } from '../../lib/xlsx.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import { kindFromLabel } from './contest.ts';
import {
  OH_RC_3511_16_WATCH_SCHEDULE,
  SOURCE,
  SOURCE_IDS,
  listOhNoCandidateDiscoveryTargets,
  parseOhCandidateLabel,
  parseOhContestHeading,
  parseOhWorkbook,
  resolveOhNoCandidateProvenance,
} from './oh.ts';
import { expandJointGovernorTallies } from './ticket-split.ts';
import { ResultsFormatError } from './types.ts';

describe('oh-sos-results', () => {
  it('follows the register: a challenged host stays offline and resolves through the inventory', async () => {
    expect(SOURCE_IDS).toEqual([SOURCE.id]);
    const entry = (await loadSources()).find((e) => e.id === SOURCE.id);
    expect(entry).toMatchObject({ state: 'OH', results_host: true, election_night_reads: false });
    expect(entry?.notes ?? '').toMatch(/^Host challenged the check/u);
    expect(entry?.certified_label).toBeUndefined();
    expect(SOURCE).toMatchObject({
      state: 'OH',
      status: 'robots',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 2,
    });
  });

  it('makes no network requests for listDates or fetchDate', async () => {
    const { ctx, fetcher } = scriptedRun(() => ({
      kind: 'body',
      contentType: 'text/html',
      body: '<html></html>',
    }));
    await expect(SOURCE.listDates(ctx)).resolves.toBeNull();
    await expect(SOURCE.fetchDate(ctx, '2024-11-05', null)).resolves.toBeNull();
    expect(fetcher.requests).toEqual([]);
  });

  it('parses candidate labels for party codes, write-ins, and nonpartisan markers', () => {
    expect(parseOhCandidateLabel('Alex Mercer (D)')).toEqual({
      name: 'Alex Mercer',
      partyText: 'DEM',
      writeIn: false,
    });
    expect(parseOhCandidateLabel('Jordan  Vance (R)')).toEqual({
      name: 'Jordan Vance',
      partyText: 'REP',
      writeIn: false,
    });
    expect(parseOhCandidateLabel('Morgan Reed (L)')).toEqual({
      name: 'Morgan Reed',
      partyText: 'LIB',
      writeIn: false,
    });
    expect(parseOhCandidateLabel('Casey  Quinn (WI)*')).toEqual({
      name: 'Casey Quinn',
      partyText: null,
      writeIn: true,
    });
    expect(parseOhCandidateLabel('Taylor Brooks (-)')).toEqual({
      name: 'Taylor Brooks',
      partyText: null,
      writeIn: false,
    });
    expect(parseOhCandidateLabel('Riley Park')).toEqual({
      name: 'Riley Park',
      partyText: null,
      writeIn: false,
    });
  });

  it('parses contest headings for districts, counties, and multi-line term notes', () => {
    expect(parseOhContestHeading('Representative to Congress - District 03 \n ')).toEqual({
      contestName: 'Representative to Congress - District 03',
      districtText: 'District 3',
      countyText: null,
    });
    expect(
      parseOhContestHeading('County Commissioner - Franklin County \n Term Commencing 01/02/2025'),
    ).toEqual({
      contestName: 'County Commissioner - Franklin County Term Commencing 01/02/2025',
      districtText: null,
      countyText: 'Franklin County',
    });
    expect(parseOhContestHeading('County Council District 7 - Cuyahoga County \n ')).toEqual({
      contestName: 'County Council District 7 - Cuyahoga County',
      districtText: 'District 7',
      countyText: 'Cuyahoga County',
    });
    expect(parseOhContestHeading('County Council At-Large  - Summit County \n ')).toEqual({
      contestName: 'County Council At-Large - Summit County',
      districtText: 'At-Large',
      countyText: 'Summit County',
    });
  });

  it('parses a statewide general canvass workbook from Master without double-counting category tabs', async () => {
    const raw = await writeXlsx([
      {
        name: 'Contents',
        rows: [
          ['November 3, 2026 General Official Canvass\nTable of Contents'],
          ['Master'],
          ['U.S. Congress'],
        ],
      },
      {
        name: 'Master',
        rows: [
          [
            'November 3, 2026 General Official Canvass\n*Write-in candidates will be displayed with a (WI) designation and not party affiliation.',
            null,
            null,
            null,
            null,
            null,
            'U.S. Senator \n Unexpired Term Ending 01/03/2029',
            null,
            null,
            'Representative to Congress - District 03 \n ',
            null,
            'Justice of the Supreme Court \n Term Commencing 01/01/2027',
            null,
          ],
          [
            'County Name',
            'Region Name',
            'Media Market',
            'Registered Voters',
            'Ballots Counted',
            'Official Voter Turnout',
            'Alex Mercer (D)',
            'Jordan Vance (R)',
            'Casey Quinn (WI)*',
            'Morgan Reed (D)',
            'Taylor Brooks (L)',
            'Riley Park (R)',
            'Avery Chen (D)',
          ],
          ['Total', null, null, 2000, 1400, 0.7, 720, 650, 15, 510, 90, 680, 705],
          ['Percentage', null, null, null, null, null, 0.52, 0.47, 0.01, 0.85, 0.15, 0.49, 0.51],
          ['Franklin', 'Central', 'Columbus', 1200, 850, 0.71, 500, 340, 10, 510, 90, 380, 460],
          ['Delaware', 'Central', 'Columbus', 800, 550, 0.69, 220, 310, 5, 0, 0, 300, 245],
        ],
      },
      {
        // Category tab repeats a subset of Master and must not be added twice.
        name: 'U.S. Congress',
        rows: [
          [
            'November 3, 2026 General Official Canvass',
            null,
            null,
            null,
            null,
            null,
            'U.S. Senator',
          ],
          [
            'County Name',
            'Region Name',
            'Media Market',
            'Registered Voters',
            'Ballots Counted',
            'Official Voter Turnout',
            'Alex Mercer (D)',
          ],
          ['Total', null, null, 2000, 1400, 0.7, 720],
          ['Percentage', null, null, null, null, null, 1],
          ['Franklin', 'Central', 'Columbus', 1200, 850, 0.71, 500],
          ['Delaware', 'Central', 'Columbus', 800, 550, 0.69, 220],
        ],
      },
    ]);

    const tallies = await SOURCE.parse(raw, '2026-11-03');
    expect(tallies).toEqual([
      {
        contestName: 'Justice of the Supreme Court Term Commencing 01/01/2027',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: 'November 3, 2026 General Official Canvass',
        magnitude: 1,
        candidates: [
          { name: 'Avery Chen', partyText: 'DEM', votes: 705, writeIn: false },
          { name: 'Riley Park', partyText: 'REP', votes: 680, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'Representative to Congress - District 03',
        jurisdictionText: 'Franklin County',
        districtText: 'District 3',
        partyText: null,
        electionLabel: 'November 3, 2026 General Official Canvass',
        magnitude: 1,
        candidates: [
          { name: 'Morgan Reed', partyText: 'DEM', votes: 510, writeIn: false },
          { name: 'Taylor Brooks', partyText: 'LIB', votes: 90, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'U.S. Senator Unexpired Term Ending 01/03/2029',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: 'November 3, 2026 General Official Canvass',
        magnitude: 1,
        candidates: [
          { name: 'Alex Mercer', partyText: 'DEM', votes: 720, writeIn: false },
          { name: 'Casey Quinn', partyText: null, votes: 15, writeIn: true },
          { name: 'Jordan Vance', partyText: 'REP', votes: 650, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
    expect(kindFromLabel(tallies[0]?.electionLabel ?? null)).toBe('general');
  });

  it('parses precinct-level county workbooks including nonpartisan judicial seats and duplicate headings', async () => {
    const raw = await writeXlsx([
      {
        name: 'Contents',
        rows: [['November 5, 2024 General Election Official Canvass']],
      },
      {
        name: 'Master',
        rows: [
          [
            'November 5, 2024 General Election Official Canvass\nAll Judge of the Court of Common Pleas races are non-partisan.\n*Write-in candidates will be displayed with a (WI) designation and not party affiliation.\n*Precinct-level data is not available for write-in candidates.',
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            'County Commissioner - Adams County \n Term Commencing 01/02/2025',
            null,
            'Judge of the Court of Common Pleas - Juvenile Division - Cuyahoga County \n Term Commencing 01/02/2025',
            'Judge of the Court of Common Pleas - Juvenile Division - Cuyahoga County \n Term Commencing 01/02/2025',
            'Judge of the Court of Common Pleas - Probate Division - Richland County \n Term Commencing 02/09/2025',
          ],
          [
            'County Name',
            'Precinct Name',
            'Precinct Code',
            'Region Name',
            'Media Market',
            'Registered Voters',
            'Ballots Counted',
            'Official Voter Turnout',
            'Dakota Lane (R)',
            'Jamie Fox (WI)*',
            'Pat Sterling',
            'Sam Holloway',
            'Drew Carver (-)',
          ],
          ['Total', null, null, null, null, 300, 210, 0.7, 95, 0, 60, 55, 42],
          ['Percentage', null, null, null, null, null, null, null, 1, 0, 1, 1, 1],
          ['Adams', 'PRECINCT A', 'AAA', 'Southwest', 'Cincinnati', 100, 70, 0.7, 50, 0, 0, 0, 0],
          [
            'Adams',
            'PRECINCT B',
            'AAB',
            'Southwest',
            'Cincinnati',
            100,
            65,
            0.65,
            45,
            null,
            0,
            0,
            0,
          ],
          ['Cuyahoga', 'WARD 01', 'C01', 'Northeast', 'Cleveland', 60, 45, 0.75, 0, 0, 60, 55, 0],
          [
            'Richland',
            'WARD 02',
            'R02',
            'North Central',
            'Cleveland',
            40,
            30,
            0.75,
            0,
            0,
            0,
            0,
            42,
          ],
        ],
      },
    ]);

    const tallies = await SOURCE.parse(raw, '2024-11-05');
    expect(tallies).toHaveLength(4);
    expect(tallies[0]).toEqual({
      contestName: 'County Commissioner - Adams County Term Commencing 01/02/2025',
      jurisdictionText: 'Adams County',
      districtText: null,
      partyText: null,
      electionLabel: 'November 5, 2024 General Election Official Canvass',
      magnitude: 1,
      candidates: [
        { name: 'Dakota Lane', partyText: 'REP', votes: 95, writeIn: false },
        { name: 'Jamie Fox', partyText: null, votes: 0, writeIn: true },
      ],
      writeInTotal: 0,
    });
    const cuyahogaSeats = tallies.filter((t) => t.jurisdictionText === 'Cuyahoga County');
    expect(cuyahogaSeats).toHaveLength(2);
    expect(cuyahogaSeats.map((t) => t.candidates[0]?.name)).toEqual([
      'Pat Sterling',
      'Sam Holloway',
    ]);
    const richlandSeat = tallies.find((t) => t.jurisdictionText === 'Richland County');
    expect(richlandSeat?.candidates).toEqual([
      { name: 'Drew Carver', partyText: null, votes: 42, writeIn: false },
    ]);
  });

  it('infers primary party on partisan primary workbooks, including write-in-only primary contests', async () => {
    const raw = await writeXlsx([
      {
        name: 'Master',
        rows: [
          [
            'March 19, 2024 Presidential Primary Election Official Canvass\n*Write-in candidates will be displayed with a (WI) designation and not party affiliation.',
            null,
            null,
            null,
            null,
            null,
            'U.S. Senator \n ',
            null,
            'State Representative - District 24 \n ',
          ],
          [
            'County Name',
            'Region Name',
            'Media Market',
            'Registered Voters',
            'Ballots Counted',
            'Official Voter Turnout',
            'Alex Mercer (D)',
            'Morgan Reed (D)',
            'Casey Quinn (WI)*',
          ],
          ['Total', null, null, 1000, 400, 0.4, 260, 120, 18],
          ['Percentage', null, null, null, null, null, 0.68, 0.32, 1],
          ['Franklin', 'Central', 'Columbus', 1000, 400, 0.4, 260, 120, 18],
        ],
      },
    ]);

    const tallies = await SOURCE.parse(raw, '2024-03-19');
    expect(tallies).toHaveLength(2);
    for (const tally of tallies) {
      expect(tally.partyText).toBe('DEM');
      expect(kindFromLabel(tally.electionLabel)).toBe('primary');
    }
  });

  it('parses special congressional workbooks with Congressional District metadata column', async () => {
    const raw = await writeXlsx([
      {
        name: 'Contents',
        rows: [['June 11, 2024 Special 6th District Congressional General Election']],
      },
      {
        name: 'Master',
        rows: [
          [
            'June 11, 2024 Special 6th District \nCongressional General Election Official Canvass\n*Write-in candidates will be displayed with a (WI) designation and not party affiliation.',
            null,
            null,
            null,
            null,
            'Representative to Congress - District 06 \n Unexpired Term Ending 01/03/2025',
            null,
            null,
          ],
          [
            'County Name',
            'Congressional District',
            'Registered Voters',
            'Ballots Counted',
            'Official Voter Turnout',
            'Alex Mercer (D)',
            'Casey Quinn (WI)*',
            'Jordan Vance (R)',
          ],
          ['Total', null, 5000, 600, 0.12, 270, 5, 325],
          ['Percentage', null, null, null, null, 0.45, 0.01, 0.54],
          ['Belmont', '6', 3000, 360, 0.12, 170, 2, 188],
          ['Carroll', '6', 2000, 240, 0.12, 100, 3, 137],
        ],
      },
    ]);

    const tallies = await SOURCE.parse(raw, '2024-06-11');
    expect(tallies).toEqual([
      {
        contestName: 'Representative to Congress - District 06 Unexpired Term Ending 01/03/2025',
        jurisdictionText: null,
        districtText: 'District 6',
        partyText: null,
        electionLabel:
          'June 11, 2024 Special 6th District Congressional General Election Official Canvass',
        magnitude: 1,
        candidates: [
          { name: 'Alex Mercer', partyText: 'DEM', votes: 270, writeIn: false },
          { name: 'Casey Quinn', partyText: null, votes: 5, writeIn: true },
          { name: 'Jordan Vance', partyText: 'REP', votes: 325, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
    expect(kindFromLabel(tallies[0]?.electionLabel ?? null)).toBe('special');
  });

  it('returns empty tallies for official Ohio auxiliary non-candidate workbooks', async () => {
    // Statewide Issue (with leading blank row)
    const issueRaw = await writeXlsx([
      {
        name: 'Statewide Issues',
        rows: [
          [null],
          [
            'November 5, 2024 General Election Official Canvass',
            null,
            null,
            null,
            null,
            null,
            'State Issue 1 Proposed Amendment',
          ],
          [
            'County Name',
            'Region Name',
            'Media Market',
            'Registered Voters',
            'Ballots Counted',
            'Official Voter Turnout',
            'Yes',
            'No',
          ],
          ['Total', null, null, 1000, 700, 0.7, 300, 380],
          ['Percentage', null, null, null, null, null, 0.44, 0.56],
          ['Adams', 'Southwest', 'Cincinnati', 1000, 700, 0.7, 300, 380],
        ],
      },
    ]);
    await expect(SOURCE.parse(issueRaw, '2024-11-05')).resolves.toEqual([]);

    // Turnout by County
    const turnoutRaw = await writeXlsx([
      {
        name: 'Turnout by County',
        rows: [
          ['November 3, 2026 General Official Canvass\nCounty Level Voter Turnout Report'],
          [
            'County Name',
            'Region Name',
            'Media Market',
            'Registered Voters',
            'Ballots Counted',
            'Official Voter Turnout',
          ],
          ['Total', null, null, 1000, 600, 0.6],
          ['Adams', 'Southwest', 'Cincinnati', 1000, 600, 0.6],
        ],
      },
    ]);
    await expect(SOURCE.parse(turnoutRaw, '2026-11-03')).resolves.toEqual([]);

    // Turnout by Party
    const partyTurnoutRaw = await writeXlsx([
      {
        name: 'Turnout By County By Party',
        rows: [
          ['March 19, 2024 Primary Election Official Canvass Ballots Cast'],
          [
            'County Name',
            'Region Name',
            'Media Market',
            'Registered Voters',
            'Total Ballots Cast',
            'Democratic Ballots Cast',
            'Republican Ballots Cast',
          ],
          ['Total', null, null, 1000, 300, 100, 195],
          ['Adams', 'Southwest', 'Cincinnati', 1000, 300, 100, 195],
        ],
      },
    ]);
    await expect(SOURCE.parse(partyTurnoutRaw, '2024-03-19')).resolves.toEqual([]);

    // Local Issues Summary, Absentee Report, Provisional Report, Post-Election Audit Totals
    const auxFixtures = [
      {
        name: 'Issues Summary',
        rows: [
          [
            'County',
            'Region',
            'Media Market',
            'Subdivision Type',
            'Subdivision Name',
            'Question Type',
            'Purpose',
          ],
          ['Adams', 'Southwest', 'Cincinnati', 'County', 'Adams', 'Tax Levy', 'Operating'],
        ],
      },
      {
        name: '11.5.2024 Absentee Report',
        rows: [
          [
            'County',
            'Total number of absentee ballots cast (including domestic, military & overseas)',
            'Total number of absentee ballots counted (including domestic, military & overseas)',
          ],
          ['Statewide', 1000, 995],
        ],
      },
      {
        name: '11.5.2024 Provisional Report',
        rows: [
          ['County Name', 'Total Provisional Ballots Counted', 'Rejected - Not Registered'],
          ['Statewide', 500, 40],
        ],
      },
      {
        name: 'Sheet1',
        rows: [
          [
            'County',
            'Type of Audit',
            'Total Votes Cast in the Election',
            'Total Ballots Audited',
            'Percentage of Total Ballots Audited',
          ],
          ['Adams', 'Precincts', 1000, 50, 0.05],
        ],
      },
    ];
    for (const sheet of auxFixtures) {
      const raw = await writeXlsx([sheet]);
      await expect(SOURCE.parse(raw, '2024-11-05')).resolves.toEqual([]);
    }
  });

  it('rejects non-XLSX inputs, unknown layouts, mismatched dates, and broken vote sums', async () => {
    const csv = new TextEncoder().encode('Office,Candidate,Votes\nMayor,Alex Mercer,1\n');
    await expect(SOURCE.parse(csv, '2024-11-05')).rejects.toThrow(ResultsFormatError);
    await expect(SOURCE.parse(new Uint8Array(), '2024-11-05')).rejects.toThrow(ResultsFormatError);

    const unknownXlsx = await writeXlsx([
      {
        name: 'Sheet1',
        rows: [
          ['Office', 'Candidate', 'Votes'],
          ['Governor', 'Alex Mercer', 100],
        ],
      },
    ]);
    await expect(SOURCE.parse(unknownXlsx, '2024-11-05')).rejects.toThrow(ResultsFormatError);

    const wrongDateXlsx = await writeXlsx([
      {
        name: 'Master',
        rows: [
          [
            'November 3, 2026 General Official Canvass',
            null,
            null,
            null,
            null,
            null,
            'U.S. Senator',
          ],
          [
            'County Name',
            'Region Name',
            'Media Market',
            'Registered Voters',
            'Ballots Counted',
            'Official Voter Turnout',
            'Alex Mercer (D)',
          ],
          ['Total', null, null, 100, 50, 0.5, 50],
          ['Percentage', null, null, null, null, null, 1],
          ['Adams', 'Southwest', 'Cincinnati', 100, 50, 0.5, 50],
        ],
      },
    ]);
    await expect(SOURCE.parse(wrongDateXlsx, '2024-11-05')).rejects.toThrow(ResultsFormatError);

    const badSumXlsx = await writeXlsx([
      {
        name: 'Master',
        rows: [
          [
            'November 5, 2024 General Election Official Canvass',
            null,
            null,
            null,
            null,
            null,
            'U.S. Senator',
          ],
          [
            'County Name',
            'Region Name',
            'Media Market',
            'Registered Voters',
            'Ballots Counted',
            'Official Voter Turnout',
            'Alex Mercer (D)',
          ],
          ['Total', null, null, 100, 50, 0.5, 999],
          ['Percentage', null, null, null, null, null, 1],
          ['Adams', 'Southwest', 'Cincinnati', 100, 50, 0.5, 50],
        ],
      },
    ]);
    await expect(parseOhWorkbook(badSumXlsx, '2024-11-05')).rejects.toThrow(ResultsFormatError);

    const negativeVotesXlsx = await writeXlsx([
      {
        name: 'Master',
        rows: [
          [
            'November 5, 2024 General Election Official Canvass',
            null,
            null,
            null,
            null,
            null,
            'U.S. Senator',
          ],
          [
            'County Name',
            'Region Name',
            'Media Market',
            'Registered Voters',
            'Ballots Counted',
            'Official Voter Turnout',
            'Alex Mercer (D)',
          ],
          ['Total', null, null, 100, 50, 0.5, -5],
          ['Percentage', null, null, null, null, null, 1],
          ['Adams', 'Southwest', 'Cincinnati', 100, 50, 0.5, -5],
        ],
      },
    ]);
    await expect(parseOhWorkbook(negativeVotesXlsx, '2024-11-05')).rejects.toThrow(
      ResultsFormatError,
    );
  });

  it('parses all 131 Ohio 2026 legislative and congressional seats plus a splittable Governor ticket', async () => {
    const banner: (string | null)[] = [
      'November 3, 2026 General Official Canvass',
      null,
      null,
      null,
      null,
      null,
    ];
    const header: (string | null)[] = [
      'County Name',
      'Region Name',
      'Media Market',
      'Registered Voters',
      'Ballots Counted',
      'Official Voter Turnout',
    ];
    const totalRow: (string | number | null)[] = ['Total', null, null, 100000, 70000, 0.7];
    const pctRow: (string | number | null)[] = ['Percentage', null, null, null, null, null];
    const franklin: (string | number | null)[] = [
      'Franklin',
      'Central',
      'Columbus',
      60000,
      42000,
      0.7,
    ];
    const cuyahoga: (string | number | null)[] = [
      'Cuyahoga',
      'Northeast',
      'Cleveland',
      40000,
      28000,
      0.7,
    ];

    const addRace = (
      heading: string,
      dLabel: string,
      rLabel: string,
      fD: number,
      cD: number,
      fR: number,
      cR: number,
    ) => {
      banner.push(heading, null);
      header.push(dLabel, rLabel);
      totalRow.push(fD + cD, fR + cR);
      pctRow.push(0.55, 0.45);
      franklin.push(fD, fR);
      cuyahoga.push(cD, cR);
    };

    addRace(
      'Governor and Lieutenant Governor',
      'Alice Mercer and Jordan Vance (D)',
      'Morgan Reed and Casey Quinn (R)',
      22000,
      15000,
      18000,
      12000,
    );
    for (let i = 1; i <= 15; i += 1) {
      const label = String(i);
      addRace(
        `Representative to Congress - District ${label.padStart(2, '0')}`,
        `Taylor House ${label} (D)`,
        `Riley House ${label} (R)`,
        1000 + i,
        500,
        900 + i,
        400,
      );
    }
    for (let i = 1; i <= 33; i += 2) {
      const label = String(i);
      addRace(
        `State Senator - District ${label.padStart(2, '0')}`,
        `Avery Sen ${label} (D)`,
        `Quinn Sen ${label} (R)`,
        800 + i,
        300,
        750 + i,
        250,
      );
    }
    for (let i = 1; i <= 99; i += 1) {
      const label = String(i);
      addRace(
        `State Representative - District ${label.padStart(2, '0')}`,
        `Parker Rep ${label} (D)`,
        `Logan Rep ${label} (R)`,
        600 + i,
        200,
        550 + i,
        150,
      );
    }

    const raw = await writeXlsx([
      {
        name: 'Master',
        rows: [banner, header, totalRow, pctRow, franklin, cuyahoga],
      },
    ]);

    const tallies = await parseOhWorkbook(raw, '2026-11-03');
    const usHouse = tallies.filter((t) => t.contestName.startsWith('Representative to Congress'));
    const ohSenate = tallies.filter((t) => t.contestName.startsWith('State Senator'));
    const ohHouse = tallies.filter((t) => t.contestName.startsWith('State Representative'));

    expect(usHouse).toHaveLength(15);
    expect(ohSenate).toHaveLength(17);
    expect(ohHouse).toHaveLength(99);
    expect(usHouse.length + ohSenate.length + ohHouse.length).toBe(131);

    const expanded = expandJointGovernorTallies(tallies);
    expect(expanded.refused).toBe(0);
    const gov = expanded.tallies.find((t) => t.contestName === 'Governor and Lieutenant Governor');
    const lg = expanded.tallies.find((t) => t.contestName === 'Lieutenant Governor');
    expect(gov?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Alice Mercer', 37000],
      ['Morgan Reed', 30000],
    ]);
    expect(lg?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Jordan Vance', 37000],
      ['Casey Quinn', 30000],
    ]);
  });

  it('exposes Ohio certified no-candidate provenance and village discovery targets without ever asserting vacancy', async () => {
    const targets = await listOhNoCandidateDiscoveryTargets();
    expect(targets.length).toBeGreaterThanOrEqual(340);
    const first = targets[0];
    expect(first).toBeDefined();
    expect(first?.priority).toBe('high');

    const prov = await resolveOhNoCandidateProvenance(first?.unitKey ?? '', 'city-council');
    expect(prov).not.toBeNull();
    expect(prov?.status).toBe('no_candidates_filed');
    expect(prov?.assertsVacant).toBe(false);
    expect(prov?.message.toLowerCase()).toContain('no candidate ran');
    expect(OH_RC_3511_16_WATCH_SCHEDULE).toHaveLength(2);
  });
});
