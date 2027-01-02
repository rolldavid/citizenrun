import { describe, expect, it } from 'vitest';
import {
  NJ_OFFICIAL_COUNTY_PDFS,
  NJ_RUNOFF_HELD_MUNICIPALITIES,
  SOURCE_IDS,
  applyNjRecountOverride,
  cleanNjPdfContestTitle,
  isNjNonCandidateChoice,
  njCountyPdfEntriesForDate,
  njCountyPdfEntryFromStored,
  njCountyPdfResults,
  njMunicipalTermStartDate,
  normalizeNjPdfCandidateChoice,
  parseCamdenCanvasserLines,
  parseColumnSummedNjSummaryLines,
  parseNjCountySummaryPdf,
  shouldHoldNjBoardForOverSeatUnexpired,
  shouldHoldNjMunicipalityForRunoff,
} from './nj-county-pdfs.ts';
import type { ContestTally } from './types.ts';

describe('New Jersey official county summary PDF results reader', () => {
  it('registers verified Camden, Hunterdon, Sussex (with Andover recount), and Salem PDFs', () => {
    expect(SOURCE_IDS).toEqual(['nj-county-results']);
    const counties = new Set(NJ_OFFICIAL_COUNTY_PDFS.map((e) => e.county));
    expect([...counties].sort()).toEqual([
      'Camden County',
      'Hunterdon County',
      'Salem County',
      'Sussex County',
    ]);
    const recount = NJ_OFFICIAL_COUNTY_PDFS.find((e) => e.recountForMunicipality !== undefined);
    expect(recount?.recountForMunicipality).toBe('Andover Township');
    expect(recount?.certifiedOn).toBe('2026-12-14');
    expect(recount?.url).toBe('https://sussexcountyclerk.org/DocumentCenter/View/4970');

    const salem2025 = NJ_OFFICIAL_COUNTY_PDFS.find(
      (e) => e.slug === 'salem' && e.date === '2025-11-04',
    );
    expect(salem2025?.sumChannelColumns).toBe(true);
    expect(njCountyPdfEntriesForDate('2026-11-03').length).toBe(5);
  });

  it('resolves stored county PDF metadata by URL and by FIPS-prefixed object key', () => {
    const camden2026 = NJ_OFFICIAL_COUNTY_PDFS[0];
    expect(camden2026).toBeDefined();
    if (camden2026 === undefined) return;
    expect(
      njCountyPdfEntryFromStored({
        url: camden2026.url,
        objectKey: 'results/nj-county-results/2026-11-03/34007-camden-2026-11-03.pdf',
        date: '2026-11-03',
      })?.county,
    ).toBe('Camden County');

    expect(
      njCountyPdfEntryFromStored({
        url: 'https://example.invalid/fallback.pdf',
        objectKey: 'results/nj-county-results/2025-11-04/34033-salem-2025-11-04.pdf',
        date: '2025-11-04',
      })?.sumChannelColumns,
    ).toBe(true);
  });

  it('sums ballot-channel columns for Salem 2025 summary PDFs lacking a Total column', () => {
    const lines = [
      'Official Election Summary Report',
      'Election Day Early Voting Mail-In Provisional',
      'Woodstown Borough Council',
      'Vote For 2',
      'Jordan Rivera REP 412 85 110 7',
      'Casey Morgan REP 398 79 102 5',
      'Taylor Brooks DEM 301 64 95 4',
      'Write-In 3 1 0 0',
      'Pilesgrove Township Committee',
      'Vote For 1',
      'Alex Chen REP 820 140 215 9',
    ];
    const tallies = parseColumnSummedNjSummaryLines(lines, {
      county: 'Salem County',
      electionLabel: '2025 General Election',
    });
    expect(tallies).toHaveLength(2);
    const woodstown = tallies.find((t) => t.contestName === 'Woodstown Borough Council');
    expect(woodstown?.jurisdictionText).toBe('Salem County');
    expect(woodstown?.magnitude).toBe(2);
    expect(woodstown?.writeInTotal).toBe(4);
    expect(woodstown?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Casey Morgan', 584],
      ['Jordan Rivera', 614],
      ['Taylor Brooks', 464],
    ]);
    const pilesgrove = tallies.find((t) => t.contestName === 'Pilesgrove Township Committee');
    expect(pilesgrove?.candidates[0]?.votes).toBe(1184);
  });

  it('supersedes Andover Township November tallies with the December 14, 2026 recount certificate', () => {
    const base: ContestTally[] = [
      {
        contestName: 'Andover Township - Township Committee',
        districtText: null,
        jurisdictionText: 'Sussex County',
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        writeInTotal: 2,
        candidates: [
          { name: 'Morgan Ellis', partyText: 'REP', votes: 1205, writeIn: false },
          { name: 'Devon Park', partyText: 'DEM', votes: 1201, writeIn: false },
        ],
      },
      {
        contestName: 'Sparta Township - Township Council',
        districtText: null,
        jurisdictionText: 'Sussex County',
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 2,
        writeInTotal: 5,
        candidates: [
          { name: 'Jamie Quinn', partyText: null, votes: 4200, writeIn: false },
          { name: 'Robin Patel', partyText: null, votes: 4100, writeIn: false },
        ],
      },
    ];
    const recount: ContestTally[] = [
      {
        contestName: 'Andover Township - Township Committee',
        districtText: null,
        jurisdictionText: 'Sussex County',
        partyText: null,
        electionLabel: '2026 General Election Recount',
        magnitude: 1,
        writeInTotal: 2,
        candidates: [
          { name: 'Devon Park', partyText: 'DEM', votes: 1208, writeIn: false },
          { name: 'Morgan Ellis', partyText: 'REP', votes: 1204, writeIn: false },
        ],
      },
    ];

    const merged = applyNjRecountOverride(base, recount, 'Andover Township');
    expect(merged).toHaveLength(2);
    const andover = merged.find((t) => t.contestName.includes('Andover Township'));
    expect(andover?.candidates[0]?.name).toBe('Devon Park');
    expect(andover?.candidates[0]?.votes).toBe(1208);
    expect(merged.some((t) => t.contestName.includes('Sparta'))).toBe(true);
  });

  it('enforces NJ runoff holds, unexpired-term over-seat holds, and statutory term start dates', () => {
    expect([...NJ_RUNOFF_HELD_MUNICIPALITIES].sort()).toEqual([
      'bayonne',
      'hillside',
      'hoboken',
      'jersey city',
      'newark',
    ]);
    expect(shouldHoldNjMunicipalityForRunoff('City of Newark', false)).toBe(true);
    expect(shouldHoldNjMunicipalityForRunoff('Hoboken city', true)).toBe(false);
    expect(shouldHoldNjMunicipalityForRunoff('Summit city', false)).toBe(false);

    expect(
      shouldHoldNjBoardForOverSeatUnexpired({
        winnerCount: 6,
        seatCount: 5,
        hasUnexpiredTerm: true,
      }),
    ).toBe(true);
    expect(
      shouldHoldNjBoardForOverSeatUnexpired({
        winnerCount: 5,
        seatCount: 5,
        hasUnexpiredTerm: true,
      }),
    ).toBe(false);

    expect(njMunicipalTermStartDate('2026-11-03', 'partisan_november')).toBe('2027-01-01');
    expect(njMunicipalTermStartDate('2026-11-03', 'nonpartisan_november')).toBe('2027-01-15');
    expect(njMunicipalTermStartDate('2026-05-12', 'nonpartisan_may')).toBe('2026-07-01');
  });

  it('lists all four election dates on the registered StateResultsSource', async () => {
    expect(await njCountyPdfResults.listDates({} as never)).toEqual([
      '2023-11-07',
      '2024-11-05',
      '2025-11-04',
      '2026-11-03',
    ]);
  });

  it('strips column headers from titles, rejects Times Cast as a choice, and cleanly parses Camden 2023-2026 candidate names and totals', () => {
    expect(
      cleanNjPdfContestTitle('Gibbsboro Borough Council Election Day Early Voting Mail-In Total'),
    ).toBe('Gibbsboro Borough Council');
    expect(cleanNjPdfContestTitle('Election Day Early Voting Mail-In Provisional Total')).toBe('');
    expect(isNjNonCandidateChoice('Times Cast')).toBe(true);
    expect(isNjNonCandidateChoice('Registered Voters')).toBe(true);
    expect(isNjNonCandidateChoice('Morgan Ellis')).toBe(false);

    // Rejects truncated surname + party letter while preserving full given + surname.
    expect(normalizeNjPdfCandidateChoice('Ellis D', null)).toBeNull();
    expect(normalizeNjPdfCandidateChoice('Morgan Ellis (D)', null)).toEqual({
      name: 'Morgan Ellis',
      partyText: 'DEM',
    });
    expect(normalizeNjPdfCandidateChoice('Rivera, Jordan', 'R')).toEqual({
      name: 'Jordan Rivera',
      partyText: 'REP',
    });

    // Salem 2025: Times Cast rows are never accepted as candidates and titles are stripped of column headers.
    const salemLines = [
      'Official Election Summary Report',
      'Woodstown Borough Council Election Day Early Voting Mail-In Provisional',
      'Vote For 2',
      'Times Cast 900 120 200 15',
      'Registered Voters 2400 2400 2400 2400',
      'Morgan Ellis REP 210 45 150 9',
      'Jordan Rivera DEM 180 40 120 6',
      'Personal Choice 4 1 2 0',
    ];
    const salemTallies = parseColumnSummedNjSummaryLines(salemLines, {
      county: 'Salem County',
      electionLabel: '2025 General Election',
    });
    expect(salemTallies).toHaveLength(1);
    expect(salemTallies[0]?.contestName).toBe('Woodstown Borough Council');
    expect(salemTallies[0]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Jordan Rivera', 346],
      ['Morgan Ellis', 414],
    ]);

    // Camden 2023-2026: preserves full names and verified totals (414, never concatenated digits).
    const camdenLines = [
      'Camden County Board of Canvassers',
      'Gibbsboro Borough Council Election Day Early Mail-In Total Percent',
      'Vote For 2',
      'Times Cast 235 173 6 414 100.0%',
      'Casey Brooks (D) 235 173 6 414 54.2%',
      'Devon Park (R) 190 150 10 350 45.8%',
      'Chesilhurst Borough Council Party Machine VBM Provisional Total',
      'Vote For 1',
      'Robin Chen DEM 120 80 15 215 100.0%',
    ];
    const camdenTallies = parseCamdenCanvasserLines(camdenLines, {
      county: 'Camden County',
      electionLabel: '2026 General Election',
    });
    expect(camdenTallies).toHaveLength(2);
    const gibbsboro = camdenTallies.find((t) => t.contestName === 'Gibbsboro Borough Council');
    expect(gibbsboro?.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Casey Brooks', 'DEM', 414],
      ['Devon Park', 'REP', 350],
    ]);
    const chesilhurst = camdenTallies.find((t) => t.contestName === 'Chesilhurst Borough Council');
    expect(chesilhurst?.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Robin Chen', 'DEM', 215],
    ]);
  });

  it('drops vote-percentage fragment headers and handles a scan-only recount supplement PDF without failing', async () => {
    expect(cleanNjPdfContestTitle('1 0.02% CHARGE OF PV')).toBe('');
    expect(cleanNjPdfContestTitle('12 1.50% WRITE-IN')).toBe('');

    // Minimal valid empty-page PDF (no text layer, like a scanned signed recount certificate).
    const blankPdf = new TextEncoder().encode(
      [
        '%PDF-1.4',
        '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
        '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
        '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj',
        'xref',
        '0 4',
        '0000000000 65535 f ',
        '0000000009 00000 n ',
        '0000000054 00000 n ',
        '0000000105 00000 n ',
        'trailer<</Size 4/Root 1 0 R>>',
        'startxref',
        '168',
        '%%EOF',
      ].join('\n'),
    );

    const recountResult = await parseNjCountySummaryPdf(blankPdf, {
      county: 'Sussex County',
      date: '2026-11-03',
      recountForMunicipality: 'Andover Township',
    });
    expect(recountResult.tallies).toEqual([]);

    await expect(
      parseNjCountySummaryPdf(blankPdf, {
        county: 'Sussex County',
        date: '2026-11-03',
      }),
    ).rejects.toThrow('no extractable text');
  });

  it('strips Hunterdon/Sussex sticky page-heading patterns while preserving regional vs town school boards', () => {
    expect(cleanNjPdfContestTitle('TOWNSHIP COMMITTEE Delaware Township Day Voting Ballots')).toBe(
      'TOWNSHIP COMMITTEE Delaware Township',
    );
    expect(cleanNjPdfContestTitle('BOROUGH COUNCIL Andover Borough Day Voting y')).toBe(
      'BOROUGH COUNCIL Andover Borough',
    );
    expect(
      cleanNjPdfContestTitle(
        'Official Election Summary Report TOWNSHIP COMMITTEE Frankford Township Early Voting Mail-In Ballots',
      ),
    ).toBe('TOWNSHIP COMMITTEE Frankford Township');
    expect(cleanNjPdfContestTitle('Day Voting Ballots')).toBe('');
    expect(cleanNjPdfContestTitle('Day Voting y')).toBe('');

    // Regional school board names stay intact and distinct from town boards.
    expect(
      cleanNjPdfContestTitle(
        'BOARD OF EDUCATION North Hunterdon-Voorhees Regional High School Day Voting Ballots',
      ),
    ).toBe('BOARD OF EDUCATION North Hunterdon-Voorhees Regional High School');
    expect(
      cleanNjPdfContestTitle('BOARD OF EDUCATION High Point Regional High School Day Voting y'),
    ).toBe('BOARD OF EDUCATION High Point Regional High School');
    expect(
      cleanNjPdfContestTitle(
        'BOARD OF EDUCATION Delaware Valley Regional High School Election Day Early Voting Mail-In Ballots',
      ),
    ).toBe('BOARD OF EDUCATION Delaware Valley Regional High School');
  });

  it('uses the line preceding Vote For N as the contest title for Camden County even when titles end in ward/district numbers', () => {
    const camdenLines = [
      'Official Election Summary Report',
      'CITY OF CAMDEN COUNCIL WARD 1',
      'Vote For 1',
      'Morgan Ellis (D) 1,240 620 40 1,900 72.5%',
      'Jordan Rivera (R) 500 200 20 720 27.5%',
      'CITY OF CAMDEN COUNCIL WARD 2',
      'Vote For 1',
      'Casey Brooks (D) 1,400 700 50 2,150 80.0%',
      'Devon Park (R) 350 180 10 540 20.0%',
      'BOROUGH OF BARRINGTON',
      'BOARD OF EDUCATION',
      'Vote For 3',
      'Robin Chen 800 400 25 1,225 34.0%',
      'Avery Taylor 790 380 20 1,190 33.0%',
      'Quinn North 780 370 15 1,165 32.0%',
    ];
    const tallies = parseCamdenCanvasserLines(camdenLines, {
      county: 'Camden County',
      electionLabel: '2026 General Election',
    });
    expect(tallies.map((t) => [t.contestName, t.magnitude, t.candidates.length])).toEqual([
      ['BOROUGH OF BARRINGTON BOARD OF EDUCATION', 3, 3],
      ['CITY OF CAMDEN COUNCIL WARD 1', 1, 2],
      ['CITY OF CAMDEN COUNCIL WARD 2', 1, 2],
    ]);
    const ward1 = tallies.find((t) => t.contestName === 'CITY OF CAMDEN COUNCIL WARD 1');
    const ward2 = tallies.find((t) => t.contestName === 'CITY OF CAMDEN COUNCIL WARD 2');
    expect(ward1?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Jordan Rivera', 720],
      ['Morgan Ellis', 1900],
    ]);
    expect(ward2?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Casey Brooks', 2150],
      ['Devon Park', 540],
    ]);
  });
});
