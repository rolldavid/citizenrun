import { describe, expect, it } from 'vitest';
import {
  HAWKINS_COUNTY_RESULTS_URL,
  buildVersionedCountySnapshot,
  cleanTnContestTitle,
  detectTnCanvassLayout,
  evaluateTnCanvassCertification,
  parseTnCountyCanvassLines,
  parseTnCountyCanvassPdf,
} from './tn-county-canvass.ts';
import { parseTnPickettLocalDirectoryPdf } from '../state-local-rosters/south-local-tn.ts';
import { rowCarriesContact } from '../state-local-rosters/types.ts';

describe('Tennessee county canvass parser', () => {
  it('parses old ES&S layout (VOTE FOR n, VOTES= x, E A W TOTAL % Name) and checks totals', () => {
    const lines = [
      'Official Results - August 6, 2026',
      'Clay County, Tennessee',
      'VOTE FOR 1',
      'VOTES= 950 School Board Member District 2',
      'E A W TOTAL %',
      '300 50 250 600 63.16% Jordan Vale (R)',
      '150 20 175 345 36.32% Morgan Hale (D)',
      '2 1 2 5 0.53% Write-In',
      'VOTE FOR 1',
      'VOTES= 400 Constable District 1',
      '200 10 190 400 100.00% Avery Stone',
    ];

    expect(detectTnCanvassLayout(lines)).toBe('old_ess');
    const res = parseTnCountyCanvassLines(lines, {
      countyName: 'Clay County',
      fileName: '08-06-2026_ElectionResults.pdf',
    });
    expect(res.certification.accepted).toBe(true);
    expect(res.layout).toBe('old_ess');
    expect(res.contests).toHaveLength(2);
    expect(res.withheld).toHaveLength(0);

    const school = res.contests.find(
      (c) => c.tally.contestName === 'School Board Member District 2',
    );
    expect(school?.verification).toBe('verified');
    expect(school?.tally.magnitude).toBe(1);
    expect(school?.tally.candidates.map((c) => [c.name, c.votes, c.partyText])).toEqual([
      ['Jordan Vale', 600, 'REP'],
      ['Morgan Hale', 345, 'DEM'],
    ]);
    expect(school?.tally.writeInTotal).toBe(5);
  });

  it('withholds old ES&S contests with arithmetic mismatch', () => {
    const lines = [
      'Official Results',
      'VOTE FOR 1',
      'VOTES= 500 School Board Member District 3',
      '100 50 150 300 100.00% Casey Brook',
    ];
    const res = parseTnCountyCanvassLines(lines, { countyName: 'Macon County' });
    expect(res.contests).toHaveLength(0);
    expect(res.withheld).toHaveLength(1);
    expect(res.withheld[0]?.verification).toBe('withheld_arithmetic_mismatch');
  });

  it('parses MicroVote totals without leaking first candidate into title and carries town section headers onto bare School Board contests', () => {
    const lines = [
      'Official Results',
      'McMinn County, Tennessee',
      'COUNTY GENERAL',
      'School Board District 1',
      '1 Quinn Park - REP 410',
      '2 Rowan Cedar - DEM 290',
      'Total Votes 700',
      'CITY OF ETOWAH',
      'School Board',
      '1 Taylor Finch - NP 180',
      '2 Devon Crest - NP 120',
      'Total Votes 300',
      'CITY OF ATHENS',
      'School Board',
      '1 Riley Shaw - NP 520',
      'Total Votes 520',
    ];

    expect(detectTnCanvassLayout(lines)).toBe('microvote_totals');
    const res = parseTnCountyCanvassLines(lines, { countyName: 'McMinn County' });
    expect(res.contests).toHaveLength(3);
    expect(res.contests.map((c) => [c.tally.contestName, c.tally.jurisdictionText])).toEqual([
      ['School Board District 1', 'McMinn County'],
      ['Etowah City School Board', 'Etowah'],
      ['Athens City School Board', 'Athens'],
    ]);
    // Verify no candidate name leaked into any contest title.
    for (const contest of res.contests) {
      expect(contest.tally.contestName).not.toMatch(/Quinn|Taylor|Riley/);
    }
  });

  it('parses MicroVote precinct column totals cleanly', () => {
    const lines = [
      'Official Results',
      'DeKalb County, Tennessee',
      'Precinct Totals',
      'School Board District 4',
      'Skyler Moss - REP Totals: 615',
      'Harper Lane - DEM Totals: 385',
      'Total Votes 1,000',
    ];
    expect(detectTnCanvassLayout(lines)).toBe('microvote_precinct');
    const res = parseTnCountyCanvassLines(lines, { countyName: 'DeKalb County' });
    expect(res.contests).toHaveLength(1);
    expect(res.contests[0]?.tally.contestName).toBe('School Board District 4');
    expect(res.contests[0]?.tally.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Harper Lane', 385],
      ['Skyler Moss', 615],
    ]);
  });

  it('strips running Hart page headers and Electionware column headers out of contest titles', () => {
    expect(
      cleanTnContestTitle(
        'Official Precinct Results School Board District 2 TOTAL VOTE % Election Day Early Absentee',
      ),
    ).toBe('School Board District 2');

    const hartLines = [
      'Cumulative Results Report',
      'Official Precinct Results',
      'State Primary and County General',
      'Carroll County, Tennessee',
      'August 6, 2026',
      'Carroll County School Board District 1',
      'Vote for 1',
      'Choice Party Absentee Early Election Day Total',
      'Cameron Reed REP 10 90 100 200',
      'Parker Bell DEM 5 45 50 100',
      'Cast Votes 15 135 150 300',
    ];
    const hartRes = parseTnCountyCanvassLines(hartLines, {
      countyName: 'Carroll County',
      fileName: 'Official-Precinct-Results-8-13-2026.pdf',
    });
    expect(hartRes.layout).toBe('hart');
    expect(hartRes.contests).toHaveLength(1);
    expect(hartRes.contests[0]?.tally.contestName).toBe('Carroll County School Board District 1');
    expect(hartRes.contests[0]?.tally.contestName).not.toMatch(/Cumulative|Official|Primary/);

    const ewLines = [
      'Summary Results Report',
      'Official Results',
      'Hardin County, Tennessee',
      'School Board District 3 TOTAL VOTE % Election Day Early Voting Absentee',
      'Vote For 1',
      'Ellis Glen 450 100.00% 200 200 50',
      'Total Votes Cast 450',
      'Contest Totals 450',
    ];
    const ewRes = parseTnCountyCanvassLines(ewLines, { countyName: 'Hardin County' });
    expect(ewRes.layout).toBe('electionware');
    expect(ewRes.contests).toHaveLength(1);
    expect(ewRes.contests[0]?.tally.contestName).toBe('School Board District 3');
  });

  it('strictly refuses unofficial and election-night papers by banner or filename', () => {
    const unofficialBanner = parseTnCountyCanvassLines(
      [
        'UNOFFICIAL ELECTION NIGHT RESULTS',
        'VOTE FOR 1',
        'VOTES= 100 School Board District 1',
        '50 10 40 100 100.00% Avery Stone',
      ],
      { countyName: 'Anderson County' },
    );
    expect(unofficialBanner.certification.accepted).toBe(false);
    expect(unofficialBanner.tallies).toHaveLength(0);

    const unofficialFilename = evaluateTnCanvassCertification('Summary Results', {
      fileName: '8-6-26-Unofficial-Results.pdf',
    });
    expect(unofficialFilename.accepted).toBe(false);
    expect(unofficialFilename.reason).toBe('rejected_unofficial');
  });

  it('supports OCR hook for image-only scan PDFs and queues needsOcr when absent', async () => {
    // Minimal valid single-page blank PDF (image-only / zero text layer).
    const blankPdf = new TextEncoder().encode(
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 612 792]/Parent 2 0 R>>endobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000056 00000 n \n0000000111 00000 n \ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n178\n%%EOF',
    );
    const noHook = await parseTnCountyCanvassPdf(blankPdf, { countyName: 'Bedford County' });
    expect(noHook.needsOcr).toBe(true);
    expect(noHook.usedOcr).toBe(false);
    expect(noHook.tallies).toHaveLength(0);

    const withHook = await parseTnCountyCanvassPdf(blankPdf, {
      countyName: 'Bedford County',
      ocrExtractLines: () => [
        'Official Certified Results',
        'School Board District 5',
        '1 Drew Mercer - REP 320',
        'Total Votes 320',
      ],
    });
    expect(withHook.needsOcr).toBe(false);
    expect(withHook.usedOcr).toBe(true);
    expect(withHook.contests).toHaveLength(1);
    expect(withHook.contests[0]?.tally.contestName).toBe('School Board District 5');
  });

  it('builds immutable versioned archival snapshots for Hawkins County overwriting URL', () => {
    const augBytes = new TextEncoder().encode('august-6-2026-certified-pdf-bytes');
    const novBytes = new TextEncoder().encode('november-3-2026-certified-pdf-bytes');
    const snap1 = buildVersionedCountySnapshot({
      countyFips: '47073',
      sourceUrl: HAWKINS_COUNTY_RESULTS_URL,
      electionDate: '2026-08-06',
      retrievedOn: '2026-08-20',
      bytes: augBytes,
    });
    const snap2 = buildVersionedCountySnapshot({
      countyFips: '47073',
      sourceUrl: HAWKINS_COUNTY_RESULTS_URL,
      electionDate: '2026-11-03',
      retrievedOn: '2026-11-16',
      bytes: novBytes,
      previousSha256: snap1.sha256,
    });
    expect(snap1.objectKey).toMatch(
      /^datasets\/tn-county-canvass\/47073\/2026-08-06\/2026-08-20-[0-9a-f]{12}\.pdf$/,
    );
    expect(snap2.objectKey).not.toBe(snap1.objectKey);
    expect(snap2.overwrittenFromPriorSha256).toBe(snap1.sha256);
  });

  it('parses undated Pickett County OfficeHolders.pdf with asOf: null and zero contacts', () => {
    const pages = [
      [
        [{ str: 'Pickett County Office Holders', x: 50, y: 750 }],
        [
          { str: 'County Mayor', x: 50, y: 720 },
          { str: 'Jordan Vale 555-0101 mayor@example.invalid', x: 260, y: 720 },
        ],
        [
          { str: 'Sheriff', x: 50, y: 700 },
          { str: 'Morgan Hale 123 Main St', x: 260, y: 700 },
        ],
        [{ str: 'County Commission', x: 50, y: 670 }],
        [
          { str: 'District 1', x: 50, y: 650 },
          { str: 'Avery Stone', x: 260, y: 650 },
        ],
        [{ str: 'Board of Education', x: 50, y: 620 }],
        [
          { str: 'District 2', x: 50, y: 600 },
          { str: 'Casey Brook', x: 260, y: 600 },
        ],
        [{ str: 'Town of Byrdstown', x: 50, y: 570 }],
        [
          { str: 'Mayor', x: 50, y: 550 },
          { str: 'Quinn Park', x: 260, y: 550 },
        ],
        [
          { str: 'Alderman', x: 50, y: 530 },
          { str: 'Rowan Cedar', x: 260, y: 530 },
        ],
      ],
    ];
    const rows = parseTnPickettLocalDirectoryPdf(pages, {
      directory: 'tn-pickett-local-directory',
      state: 'TN',
      county: 'Pickett',
      sourceUrl: 'https://www.pickettelection.info/OfficeHolders.pdf',
      readOn: '2026-12-29',
    });
    expect(rows).toHaveLength(6);
    for (const r of rows) {
      expect(r.asOf).toBeNull();
      expect(rowCarriesContact(r)).toBe(false);
    }
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder.full])).toEqual([
      ['Pickett County', 'County Mayor', null, 'Jordan Vale'],
      ['Pickett County', 'Sheriff', null, 'Morgan Hale'],
      ['Pickett County', 'County Commission', 'District 1', 'Avery Stone'],
      ['Pickett County Schools', 'Board of Education', 'District 2', 'Casey Brook'],
      ['Byrdstown', 'Mayor', null, 'Quinn Park'],
      ['Byrdstown', 'Board of Aldermen', null, 'Rowan Cedar'],
    ]);
  });
});
