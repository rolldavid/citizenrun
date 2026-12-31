import { join } from 'node:path';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { resolveResultContest } from './contest.ts';
import type { InventoryResolveContext } from './contest.ts';
import { STATE_RESULTS_SOURCES } from './index.ts';
import {
  WY_2026_PRIMARY_PBP_SOURCES,
  WY_COUNTY_ALL_DATES,
  WY_COUNTY_GENERAL_DATES,
  WY_COUNTY_SOURCE_ID,
  WY_COUNTY_TEXT_SOURCES,
  WY_PRIMARY_2026_DATE,
  buildWy2026PrimaryPbPUrl,
  parseWyAlbanyRecountPdf,
  parseWyCountyTextPdf,
  parseWyPrimaryPbPPrecinctCommittees,
  parseWyRotatedPrecinctPdf,
  resolveWyCounty,
  wyCountyResults,
  wyCountySourceFromStored,
  wyCountyStoredFileName,
} from './wy-county-results.ts';
import type { StoredExport } from './types.ts';

const FIXTURE_DIR = join(import.meta.dirname, '../__fixtures__/state-results-3/wy-county');

async function loadFixture(file: string): Promise<Uint8Array> {
  const { bytes } = await readSavedSample(join(FIXTURE_DIR, file));
  return bytes;
}

async function syntheticPortraitPages(pages: readonly (readonly string[])[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([612, 792]);
    let y = 740;
    for (const line of lines) {
      page.drawText(line, { x: 30, y, size: 9, font });
      y -= 14;
    }
  }
  return new Uint8Array(await doc.save());
}

describe('wy-county-results', () => {
  it('registers all four Wyoming county text files in STATE_RESULTS_SOURCES.WY', () => {
    expect(WY_COUNTY_TEXT_SOURCES).toHaveLength(4);
    expect(WY_COUNTY_GENERAL_DATES).toEqual(['2024-11-05', '2026-11-03']);
    expect(STATE_RESULTS_SOURCES.WY?.map((s) => s.id)).toEqual([
      'wy-sos-results',
      WY_COUNTY_SOURCE_ID,
      'wy-november-canvass',
    ]);
    expect(wyCountyResults.expectedExportUrls?.('2026-11-03')).toHaveLength(3);
    expect(wyCountyResults.expectedExportUrls?.('2024-11-05')).toHaveLength(1);
    for (const entry of WY_COUNTY_TEXT_SOURCES) {
      const stored: StoredExport = {
        date: entry.electionDate,
        objectKey: `datasets/wy-county-results/${wyCountyStoredFileName(entry)}`,
        url: entry.url,
        sha256: 'a'.repeat(64),
        etag: null,
        lastModified: null,
        fetchedAt: '2026-12-27T10:42:00.000Z',
      };
      expect(wyCountySourceFromStored(stored)?.key).toBe(entry.key);
    }
  });

  it('parses the live Fremont 2026 rotated precinct sample with multi-page continuations, 4-line wrapped names, and zero false contests', async () => {
    const bytes = await loadFixture('fremont-2026-sample.pdf');
    const source = WY_COUNTY_TEXT_SOURCES[0];
    if (source === undefined) throw new Error('missing Fremont source');
    const parsed = await parseWyCountyTextPdf(bytes, source);

    expect(parsed.certification).toMatchObject({ accepted: true, certified: true });
    expect(parsed.withheld).toEqual([]);
    expect(parsed.tallies).toHaveLength(7);

    const byName = new Map(parsed.tallies.map((t) => [t.contestName, t] as const));
    expect(byName.get('US SENATOR')).toMatchObject({
      jurisdictionText: 'Fremont County',
      magnitude: 1,
      writeInTotal: 63,
      candidates: [
        { name: 'BYRD', partyText: 'DEM', votes: 4936, writeIn: false },
        { name: 'HAGEMAN', partyText: 'REP', votes: 7981, writeIn: false },
      ],
    });
    expect(byName.get('COMM DIST 1 DISTRICT 1')).toMatchObject({
      magnitude: 1,
      writeInTotal: 16,
      candidates: [
        { name: 'MOSSBURG', partyText: 'REP', votes: 576, writeIn: false },
        { name: 'WAGON', partyText: 'IND', votes: 810, writeIn: false },
      ],
    });
    expect(byName.get('LANDER MAYOR')).toMatchObject({
      magnitude: 1,
      writeInTotal: 14,
      candidates: [
        { name: 'MICHELLE B. MOTHERWAY', partyText: null, votes: 1535, writeIn: false },
        { name: 'MISSY WHITE', partyText: null, votes: 1355, writeIn: false },
      ],
    });
    // 4-line wrapped adjacent columns stay cleanly separated and repair mid-word wraps.
    expect(byName.get('SCHOOL TRUSTEES ARAPAHOE#38')).toMatchObject({
      magnitude: 2,
      writeInTotal: 23,
      candidates: [
        { name: 'BRIDGER B HANWAY', partyText: null, votes: 145, writeIn: false },
        { name: 'CHARLENE GAMBLER BROWN', partyText: null, votes: 109, writeIn: false },
        { name: 'KEITH W. SPOONHUNTER SR.', partyText: null, votes: 93, writeIn: false },
        { name: 'PAT MOSS', partyText: null, votes: 90, writeIn: false },
        { name: 'WILLIMENA (BILLIE) SPOONHUNTER', partyText: null, votes: 62, writeIn: false },
      ],
    });
    // No-candidate-on-ballot contest preserves magnitude and write-in total.
    expect(byName.get('CONS SUPER LOWER WR AT LRG')).toMatchObject({
      magnitude: 1,
      candidates: [],
      writeInTotal: 720,
      noBallotCandidate: true,
    });
  });

  it('parses the live Johnson 2026 rotated precinct sample including named write-in winner Bryce Perry', async () => {
    const bytes = await loadFixture('johnson-2026-sample.pdf');
    const source = WY_COUNTY_TEXT_SOURCES[1];
    if (source === undefined) throw new Error('missing Johnson source');
    const parsed = await parseWyCountyTextPdf(bytes, source);

    expect(parsed.certification).toMatchObject({ accepted: true, certified: true });
    expect(parsed.withheld).toEqual([]);
    expect(parsed.tallies).toHaveLength(3);

    const byName = new Map(parsed.tallies.map((t) => [t.contestName, t] as const));
    expect(byName.get('COUNTY COMMISSIONERS')).toMatchObject({
      jurisdictionText: 'Johnson County',
      magnitude: 2,
      writeInTotal: 108,
      candidates: [
        { name: 'BILL NOVOTNY', partyText: 'REP', votes: 2616, writeIn: false },
        { name: 'JEFF SHELLEY', partyText: 'REP', votes: 2803, writeIn: false },
      ],
    });
    expect(byName.get('SCHOOL BOARD TRUSTEE AT LARGE')?.candidates.map((c) => c.name)).toContain(
      'BRYAN BERGSTRESER',
    );
    expect(byName.get('POWDER RIVER FIRE DIST TRUSTEE')).toMatchObject({
      magnitude: 2,
      writeInTotal: 0,
    });
    const powderCands = byName.get('POWDER RIVER FIRE DIST TRUSTEE')?.candidates ?? [];
    expect(powderCands.find((c) => c.name === 'MATT CARR')).toEqual({
      name: 'MATT CARR',
      partyText: null,
      votes: 207,
      writeIn: false,
    });
    expect(powderCands.find((c) => c.name === 'Bryce Perry')).toEqual({
      name: 'Bryce Perry',
      partyText: null,
      votes: 102,
      writeIn: true,
    });
  });

  it('parses the full live Washakie 2024 precinct summary cleanly across all 5 precincts without NO-row title leaks', async () => {
    const bytes = await loadFixture('washakie-2024-precinct-summary.pdf');
    const source = WY_COUNTY_TEXT_SOURCES[2];
    if (source === undefined) throw new Error('missing Washakie source');
    const parsed = await parseWyCountyTextPdf(bytes, source);

    expect(parsed.certification).toMatchObject({ accepted: true, certified: true });
    expect(parsed.withheld).toEqual([]);
    expect(parsed.tallies).toHaveLength(17);
    expect(parsed.skippedBallotQuestions).toBe(30);

    const byName = new Map(parsed.tallies.map((t) => [t.contestName, t] as const));
    expect(byName.get('COUNTY COMMISSIONER')).toMatchObject({
      jurisdictionText: 'Washakie County',
      magnitude: 1,
      writeInTotal: 100,
      candidates: [{ name: 'TOM SCHMELTZER', partyText: 'REP', votes: 3435, writeIn: false }],
    });
    expect(byName.get('MAYOR - CITY OF WORLAND')).toMatchObject({
      magnitude: 1,
      writeInTotal: 15,
      candidates: [
        { name: 'JIM GILL', partyText: null, votes: 764, writeIn: false },
        { name: 'REBECCA GEORGE', partyText: null, votes: 1373, writeIn: false },
      ],
    });
    expect(byName.get('WASHAKIE CO SCHOOL DIST 1')).toMatchObject({
      magnitude: 3,
      writeInTotal: 27,
    });
    expect(byName.get('WASHAKIE CO SCHOOL DIST 2')).toMatchObject({
      magnitude: 3,
      writeInTotal: 24,
    });
    // 2YR and 4YR contests stay separate.
    expect(byName.get('WORLAND COUNCILMEMBER WARD 2 2YR')?.magnitude).toBe(1);
    expect(byName.get('WORLAND COUNCILMEMBER WARD 2 4YR')?.magnitude).toBe(2);
    expect(byName.get('TEN SLEEP CEMETERY DIST TRUSTEE 2YR')?.magnitude).toBe(1);
    expect(byName.get('TEN SLEEP CEMETERY DIST TRUSTEE 4YR')?.magnitude).toBe(2);
  });

  it('parses the live Albany 2026 second recount (file 8519), passes the guard despite historical Unofficial memo text, and supersedes 8518', async () => {
    const bytes = await loadFixture('albany-2026-recount-sample.pdf');
    const source = WY_COUNTY_TEXT_SOURCES[3];
    if (source === undefined) throw new Error('missing Albany recount source');
    const parsed = await parseWyCountyTextPdf(bytes, source);

    expect(parsed.certification).toMatchObject({ accepted: true, certified: true });
    expect(parsed.withheld).toEqual([]);
    expect(parsed.tallies).toEqual([
      {
        contestName: 'COUNTY COMMISSIONER',
        jurisdictionText: 'Albany County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 2,
        candidates: [
          { name: 'CHRIS CLEVEN', partyText: 'REP', votes: 4979, writeIn: false },
          { name: 'MERAV BEN DAVID', partyText: 'DEM', votes: 5388, writeIn: false },
          { name: 'PETE GOSAR', partyText: 'DEM', votes: 6885, writeIn: false },
          { name: 'TERRI JONES', partyText: 'REP', votes: 5415, writeIn: false },
        ],
        writeInTotal: 66,
      },
    ]);

    // Multi-page recount packet whose page 3 quotes "Unofficial Results" from Nov 3 still passes,
    // while a genuinely unofficial summary page is rejected.
    const packetWithMemo = await syntheticPortraitPages([
      [
        'MEMORANDUM',
        'Pursuant to Wyoming Statute 22-16-112(b), the recount is now the official result.',
      ],
      [
        'Summary Results Report BEN-DAVID REQUESTED RECOUNT',
        '2026 General Election OFFICIAL RESULTS',
        'November 3, 2026 Albany County, Wyoming',
        'COUNTY COMMISSIONER',
        'Vote For 2',
        'TOTAL',
        'DEM PETE GOSAR 6,885',
        'REP TERRI JONES 5,415',
        'DEM MERAV BEN DAVID 5,3 88',
        'REP CHRIS CLEVEN 4,979',
        'Write-In Totals 66',
        'Total Votes Cast 22,733',
      ],
      ['November 5, 2026', 'Pursuant to the Unofficial Results of November 3, 2026'],
    ]);
    const packetParsed = await parseWyAlbanyRecountPdf(packetWithMemo);
    expect(packetParsed.tallies).toHaveLength(1);
    expect(packetParsed.tallies[0]?.contestName).toBe('COUNTY COMMISSIONER');

    const genuinelyUnofficial = await syntheticPortraitPages([
      [
        'Summary Results Report UNOFFICIAL RESULTS',
        'COUNTY COMMISSIONER',
        'Vote For 2',
        'DEM PETE GOSAR 6,800',
        'Total Votes Cast 6,800',
      ],
    ]);
    await expect(parseWyAlbanyRecountPdf(genuinelyUnofficial)).rejects.toThrow(
      /missing certified/iu,
    );

    // aggregateDateExports drops superseded Albany 8518 County Commissioner rows when 8519 is present.
    const agg = wyCountyResults.aggregateDateExports?.([
      {
        stored: {
          date: '2026-11-03',
          objectKey: 'datasets/wy-county-results/albany-8518.pdf',
          url: 'https://www.albanycountywy.gov/DocumentCenter/View/8518',
          sha256: '1'.repeat(64),
          etag: null,
          lastModified: null,
          fetchedAt: '2026-12-27T10:00:00.000Z',
        },
        tallies: [
          {
            contestName: 'COUNTY COMMISSIONER',
            jurisdictionText: 'Albany County',
            districtText: null,
            partyText: null,
            electionLabel: '2026 General Election',
            magnitude: 2,
            candidates: [{ name: 'PETE GOSAR', partyText: 'DEM', votes: 6880, writeIn: false }],
            writeInTotal: 0,
          },
          {
            contestName: 'COUNTY SHERIFF',
            jurisdictionText: 'Albany County',
            districtText: null,
            partyText: null,
            electionLabel: '2026 General Election',
            magnitude: 1,
            candidates: [
              { name: 'AARON APPELHANS', partyText: 'DEM', votes: 8000, writeIn: false },
            ],
            writeInTotal: 0,
          },
        ],
        certifiedStated: true,
      },
      {
        stored: {
          date: '2026-11-03',
          objectKey: 'datasets/wy-county-results/56001-albany-2026-recount-2026-11-03.pdf',
          url: source.url,
          sha256: '2'.repeat(64),
          etag: null,
          lastModified: null,
          fetchedAt: '2026-12-27T10:42:00.000Z',
        },
        tallies: parsed.tallies,
        certifiedStated: true,
      },
    ]);
    expect(agg?.[0]?.tallies.map((t) => t.contestName)).toEqual(['COUNTY SHERIFF']);
    expect(agg?.[1]?.tallies.map((t) => t.contestName)).toEqual(['COUNTY COMMISSIONER']);
  });

  it('withholds a rotated precinct contest when the precinct sum differs from the printed Totals row', async () => {
    // Take the valid Johnson sample and corrupt one precinct vote digit by flipping a single page
    // via a synthetic rotated page where precinct sum (10 + 20 = 30) disagrees with Totals (35).
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    page.setRotation({ angle: 90, type: 'degrees' as never });
    // Draw rotated banner, title, Vote For, horizontal column headers, 2 precincts, and bad Totals.
    const drawRot = (text: string, x: number, y: number, size = 8): void => {
      page.drawText(text, { x, y, size, font, rotate: { angle: 90, type: 'degrees' as never } });
    };
    drawRot('OFFICIAL RESULTS', 30, 660, 11);
    drawRot('COUNTY SHERIFF', 74, 240, 10);
    drawRot('VOTE FOR 1', 86, 260, 8);
    page.drawText('REP JANE DOE', { x: 100, y: 195, size: 8, font });
    page.drawText('Write-in Totals', { x: 100, y: 237, size: 8, font });
    page.drawText('Overvotes', { x: 100, y: 279, size: 8, font });
    page.drawText('Undervotes', { x: 100, y: 321, size: 8, font });
    page.drawText('Contest Total', { x: 100, y: 363, size: 8, font });

    drawRot('PRECINCT 1', 166, 23, 8);
    drawRot('10', 166, 186, 8);
    drawRot('0', 166, 237, 8);
    drawRot('0', 166, 279, 8);
    drawRot('2', 166, 321, 8);
    drawRot('12', 166, 363, 8);

    drawRot('PRECINCT 2', 179, 23, 8);
    drawRot('20', 179, 186, 8);
    drawRot('0', 179, 237, 8);
    drawRot('0', 179, 279, 8);
    drawRot('3', 179, 321, 8);
    drawRot('23', 179, 363, 8);

    // Corrupted Totals row: prints 35 instead of 30!
    drawRot('Totals', 192, 23, 8);
    drawRot('35', 192, 186, 8);
    drawRot('0', 192, 237, 8);
    drawRot('0', 192, 279, 8);
    drawRot('5', 192, 321, 8);
    drawRot('40', 192, 363, 8);

    const bytes = new Uint8Array(await doc.save());
    const parsed = await parseWyRotatedPrecinctPdf(bytes, { county: 'Johnson County' });
    expect(parsed.tallies).toEqual([]);
    expect(parsed.withheld).toHaveLength(1);
    expect(parsed.withheld[0]).toMatchObject({
      contestName: 'COUNTY SHERIFF',
      verification: 'withheld_arithmetic_mismatch',
    });
  });

  it('resolves local Wyoming contests strictly inside the reporting county while excluding state:WY and separating 2YR special terms', () => {
    const parse: ParseContext = {
      state: 'WY',
      today: '2026-12-27',
      jurisdictions: [
        { key: 'state:WY', kind: 'state', name: 'Wyoming', parentKey: null },
        { key: 'census:56043', kind: 'county', name: 'Washakie County', parentKey: null },
        { key: 'census:56043w', kind: 'city', name: 'Worland city', parentKey: null },
        {
          key: 'census:56043s2',
          kind: 'school_district',
          name: 'Washakie County School District 2',
          parentKey: null,
        },
        { key: 'census:56001', kind: 'county', name: 'Albany County', parentKey: null },
      ],
      offices: [
        {
          slug: 'wy-us-senate',
          title: 'United States Senator',
          jurisdictionKey: 'state:WY',
          districtKey: 'tiger:state:56',
          officeTypeId: 'us-senate',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'wy-washakie-county-board-of-county-commissioners',
          title: 'Washakie County Board of County Commissioners',
          jurisdictionKey: 'census:56043',
          districtKey: 'census:56043',
          officeTypeId: 'county-commission',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'wy-worland-city-mayor',
          title: 'Worland Mayor',
          jurisdictionKey: 'census:56043w',
          districtKey: 'census:56043w',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'wy-worland-city-council-ward-2',
          title: 'Worland City Council Ward 2',
          jurisdictionKey: 'census:56043w',
          districtKey: 'census:56043w',
          officeTypeId: 'city-council',
          seats: 3,
          placeholder: false,
        },
        {
          slug: 'wy-washakie-county-school-district-2-board-of-trustees',
          title: 'Washakie County School District 2 Board of Trustees',
          jurisdictionKey: 'census:56043s2',
          districtKey: 'census:56043s2',
          officeTypeId: 'school-board',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'wy-albany-county-board-of-county-commissioners',
          title: 'Albany County Board of County Commissioners',
          jurisdictionKey: 'census:56001',
          districtKey: 'census:56001',
          officeTypeId: 'county-commission',
          seats: 3,
          placeholder: false,
        },
      ],
      elections: [],
      checkedAt: '2026-12-27T00:00:00.000Z',
      districts: [],
      tracks: [],
      officeholders: [],
    };
    const inventory: InventoryResolveContext = {
      rules: [],
      units: [
        {
          key: 'census:56043',
          kind: 'county',
          name: 'Washakie County',
          folded: 'washakie county',
          active: true,
          countyGeoids: ['56043'],
        },
        {
          key: 'census:56043w',
          kind: 'city',
          name: 'Worland city',
          folded: 'worland city',
          active: true,
          countyGeoids: ['56043'],
        },
        {
          key: 'census:56043s2',
          kind: 'school_district',
          name: 'Washakie County School District 2',
          folded: 'washakie county school district 2',
          active: true,
          countyGeoids: ['56043'],
        },
        {
          key: 'census:56001',
          kind: 'county',
          name: 'Albany County',
          folded: 'albany county',
          active: true,
          countyGeoids: ['56001'],
        },
      ],
      offices: [],
    };
    const mk = (contestName: string, jurisdictionText: string) => ({
      contestName,
      jurisdictionText,
      districtText: null,
      partyText: null,
      electionLabel: '2024 General Election',
      magnitude: 1,
      candidates: [{ name: 'Jane Candidate', partyText: 'REP', votes: 500, writeIn: false }],
      writeInTotal: 5,
    });

    // Statewide race is excluded from county-scoped WY resolution.
    expect(
      resolveWyCounty(
        mk('UNITED STATES SENATE', 'Washakie County'),
        '2024-11-05',
        parse,
        wyCountyResults,
        inventory,
      ),
    ).toBeNull();

    expect(
      resolveResultContest(
        'WY',
        mk('COUNTY COMMISSIONER', 'Washakie County'),
        '2024-11-05',
        'https://www.washakiecountywy.gov/DocumentCenter/View/309',
        parse,
        wyCountyResults,
        inventory,
      ),
    ).toMatchObject({
      officeSlug: 'wy-washakie-county-board-of-county-commissioners',
      kind: 'general',
    });

    expect(
      resolveResultContest(
        'WY',
        mk('MAYOR - CITY OF WORLAND', 'Washakie County'),
        '2024-11-05',
        'https://www.washakiecountywy.gov/DocumentCenter/View/309',
        parse,
        wyCountyResults,
        inventory,
      ),
    ).toMatchObject({ officeSlug: 'wy-worland-city-mayor', kind: 'general' });

    expect(
      resolveResultContest(
        'WY',
        mk('WORLAND COUNCILMEMBER WARD 2 4YR', 'Washakie County'),
        '2024-11-05',
        'https://www.washakiecountywy.gov/DocumentCenter/View/309',
        parse,
        wyCountyResults,
        inventory,
      ),
    ).toMatchObject({ officeSlug: 'wy-worland-city-council-ward-2', kind: 'general' });

    expect(
      resolveResultContest(
        'WY',
        mk('WORLAND COUNCILMEMBER WARD 2 2YR', 'Washakie County'),
        '2024-11-05',
        'https://www.washakiecountywy.gov/DocumentCenter/View/309',
        parse,
        wyCountyResults,
        inventory,
      ),
    ).toMatchObject({ officeSlug: 'wy-worland-city-council-ward-2', kind: 'special' });

    expect(
      resolveResultContest(
        'WY',
        mk('WASHAKIE CO SCHOOL DIST 2', 'Washakie County'),
        '2024-11-05',
        'https://www.washakiecountywy.gov/DocumentCenter/View/309',
        parse,
        wyCountyResults,
        inventory,
      ),
    ).toMatchObject({
      officeSlug: 'wy-washakie-county-school-district-2-board-of-trustees',
      kind: 'general',
    });

    expect(
      resolveResultContest(
        'WY',
        mk('COUNTY COMMISSIONER', 'Albany County'),
        '2026-11-03',
        'https://www.albanycountywy.gov/DocumentCenter/View/8519',
        parse,
        wyCountyResults,
        inventory,
      ),
    ).toMatchObject({
      officeSlug: 'wy-albany-county-board-of-county-commissioners',
      kind: 'general',
    });
  });

  it('registers all 23 Wyoming county 2026 Primary PbP PDFs with _TBC suffix for Lincoln and Platte', async () => {
    expect(WY_2026_PRIMARY_PBP_SOURCES).toHaveLength(23);
    expect(WY_COUNTY_ALL_DATES).toEqual(['2024-11-05', '2026-08-18', '2026-11-03']);
    expect(
      await wyCountyResults.listDates({} as Parameters<typeof wyCountyResults.listDates>[0]),
    ).toEqual(['2024-11-05', '2026-08-18', '2026-11-03']);
    expect(wyCountyResults.expectedExportUrls?.(WY_PRIMARY_2026_DATE)).toHaveLength(23);

    const expectedCounties = [
      'Albany',
      'Big Horn',
      'Campbell',
      'Carbon',
      'Converse',
      'Crook',
      'Fremont',
      'Goshen',
      'Hot Springs',
      'Johnson',
      'Laramie',
      'Lincoln',
      'Natrona',
      'Niobrara',
      'Park',
      'Platte',
      'Sheridan',
      'Sublette',
      'Sweetwater',
      'Teton',
      'Uinta',
      'Washakie',
      'Weston',
    ];
    expect(WY_2026_PRIMARY_PBP_SOURCES.map((s) => s.countyName)).toEqual(expectedCounties);
    expect(new Set(WY_2026_PRIMARY_PBP_SOURCES.map((s) => s.countyFips)).size).toBe(23);

    for (const source of WY_2026_PRIMARY_PBP_SOURCES) {
      const built = buildWy2026PrimaryPbPUrl(source.countyName);
      expect(source.url).toBe(built);
      expect(
        source.url.startsWith('https://sos.wyo.gov/Elections/Docs/2026/Results/Primary/'),
      ).toBe(true);
      if (source.countyName === 'Lincoln' || source.countyName === 'Platte') {
        expect(source.tbcSuffix).toBe(true);
        expect(source.url).toBe(
          `https://sos.wyo.gov/Elections/Docs/2026/Results/Primary/2026_${source.countyName}_County_Primary_PbP_TBC.pdf`,
        );
      } else {
        expect(source.tbcSuffix).toBe(false);
        expect(source.url).toBe(
          `https://sos.wyo.gov/Elections/Docs/2026/Results/Primary/2026_${source.countyName.replace(/\s+/gu, '_')}_County_Primary_PbP.pdf`,
        );
      }

      const stored: StoredExport = {
        date: WY_PRIMARY_2026_DATE,
        objectKey: `datasets/wy-county-results/${wyCountyStoredFileName(source)}`,
        url: source.url,
        sha256: 'b'.repeat(64),
        etag: null,
        lastModified: null,
        fetchedAt: '2026-12-30T12:00:00.000Z',
      };
      expect(wyCountySourceFromStored(stored)?.key).toBe(source.key);
    }
  });

  it('parses precinct committeeman and committeewoman contests by party and precinct from PbP text', () => {
    const pbpText = [
      '2026 Primary Election Precinct by Precinct Official Results',
      'Laramie County, Wyoming',
      '',
      'REPUBLICAN PARTY',
      'Precinct Committeeman 1-1',
      'Vote For 2',
      'Alex M. Porter                   48',
      'Jordan K. Vance                  37',
      'Write-In                          4',
      '',
      'Precinct Committeewoman 1-1',
      'Vote For 1',
      'Morgan L. Reed                   52',
      'Write-In                          2',
      '',
      'DEMOCRATIC PARTY',
      'Precinct Committeeman Precinct 2-3',
      'Vote For 1',
      'Casey R. Morales                 29',
      'Write-In: Sam T. Brooks           6',
      '',
      'United States Representative',
      'Vote For 1',
      'Fixture Candidate               840',
    ].join('\n');

    const parsed = parseWyPrimaryPbPPrecinctCommittees(pbpText, 'Laramie', WY_PRIMARY_2026_DATE);
    expect(parsed.hasPrecinctCommittees).toBe(true);
    expect(parsed.reason).toBeNull();
    expect(parsed.county).toBe('Laramie County');
    expect(parsed.contests).toEqual([
      {
        county: 'Laramie County',
        electionDate: WY_PRIMARY_2026_DATE,
        party: 'republican',
        role: 'committeeman',
        precinct: '1-1',
        voteFor: 2,
        candidates: [
          { name: 'Alex M. Porter', votes: 48, writeIn: false },
          { name: 'Jordan K. Vance', votes: 37, writeIn: false },
        ],
        writeInTotal: 4,
      },
      {
        county: 'Laramie County',
        electionDate: WY_PRIMARY_2026_DATE,
        party: 'republican',
        role: 'committeewoman',
        precinct: '1-1',
        voteFor: 1,
        candidates: [{ name: 'Morgan L. Reed', votes: 52, writeIn: false }],
        writeInTotal: 2,
      },
      {
        county: 'Laramie County',
        electionDate: WY_PRIMARY_2026_DATE,
        party: 'democratic',
        role: 'committeeman',
        precinct: '2-3',
        voteFor: 1,
        candidates: [
          { name: 'Casey R. Morales', votes: 29, writeIn: false },
          { name: 'Sam T. Brooks', votes: 6, writeIn: true },
        ],
        writeInTotal: 0,
      },
    ]);
    expect(parsed.tallies).toHaveLength(3);
  });

  it('returns an explicit structured no-precinct-committees receipt when a county PbP omits them', async () => {
    const noCommitteeText = [
      '2026 Primary Election Precinct by Precinct Official Results',
      'Platte County, Wyoming',
      'REPUBLICAN PARTY',
      'United States Senator',
      'Vote For 1',
      'Fixture Candidate One           412',
      'County Commissioner',
      'Vote For 2',
      'Fixture Candidate Two           388',
    ].join('\n');

    const receipt = parseWyPrimaryPbPPrecinctCommittees(
      noCommitteeText,
      'Platte County',
      WY_PRIMARY_2026_DATE,
    );
    expect(receipt).toEqual({
      county: 'Platte County',
      electionDate: WY_PRIMARY_2026_DATE,
      hasPrecinctCommittees: false,
      reason: 'no_precinct_committee_contests_in_pbp',
      contests: [],
      tallies: [],
    });

    const emptyReceipt = parseWyPrimaryPbPPrecinctCommittees('', 'Lincoln', WY_PRIMARY_2026_DATE);
    expect(emptyReceipt).toEqual({
      county: 'Lincoln County',
      electionDate: WY_PRIMARY_2026_DATE,
      hasPrecinctCommittees: false,
      reason: 'empty_pbp_text',
      contests: [],
      tallies: [],
    });

    // End-to-end PDF dispatch through parseWyCountyTextPdf for a Primary PbP PDF.
    const pdfBytes = await syntheticPortraitPages([noCommitteeText.split('\n')]);
    const platteSource = WY_2026_PRIMARY_PBP_SOURCES.find((s) => s.countyName === 'Platte');
    if (platteSource === undefined) throw new Error('missing Platte PbP source');
    const pdfParsed = await parseWyCountyTextPdf(pdfBytes, platteSource);
    expect(pdfParsed.tallies).toEqual([]);
    expect(pdfParsed.certification).toMatchObject({
      accepted: true,
      certified: true,
      reason: 'certified_official',
    });
    expect(pdfParsed.pbpReceipt).toMatchObject({
      hasPrecinctCommittees: false,
      reason: 'no_precinct_committee_contests_in_pbp',
    });
  });
});
