import { describe, expect, it } from 'vitest';
import type { BOffice, BResult } from '@citizenrun/shared';
import { office } from '../../bundle/testing/rows.ts';
import type { PipelineEnv } from '../../env.ts';
import type { ParseContext } from '../../filings/types.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { assignSlugs } from '../../lib/slug.ts';
import { buildInventory } from '../../stages/contests/inventory.ts';
import type { ContestGroup } from '../../stages/contests/inventory.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import { loadLocalContestRules } from '../../stages/contests/rules.ts';
import { deriveHolders } from '../../stages/derive/holders.ts';
import { inventoryOffices } from '../../stages/expand/inventory-offices.ts';
import type { ExpandUnit } from '../../stages/expand/units.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { tallyToResult } from './aggregate.ts';
import type { InventoryResolveContext } from './contest.ts';
import { runStateResults } from './index.ts';
import {
  KS_LOCAL_BASE_URL,
  KS_LOCAL_ELECTION_DATES,
  KS_LOCAL_HIDDEN_COUNT_SENTINEL,
  SOURCE,
  SOURCE_IDS,
  evaluateKsLocalTerm,
  extractSeatLabel,
  isKsLocalTermActive,
  ksLocalExportFilesForDate,
  ksLocalPageKindFromStored,
  ksLocalTermWindow,
  parseKsLocalHtml,
  parseKsLocalHtmlDetailed,
  secondMondayInJanuary,
} from './ks-local-2023-2025.ts';
import { ExportSidecarSchema, exportKey, readDateTallies, statesCertified } from './store.ts';
import { ResultsFormatError } from './types.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

function runCtx(
  bucket: DataBucket,
  fetcher: Fetcher = NO_FETCHER,
  now = '2026-12-26T16:00:00.000Z',
): RunContext {
  return createRunContext({
    env: ENV,
    now: new Date(now),
    bucket,
    fetcher,
    log: captureLogger().log,
  });
}

const CITY_COUNCIL_HTML = `<!doctype html>
<html>
<body>
<h1>2025 Kansas City Council Results</h1>
<h4>Goessel - City Council (Marion County):</h4><br>
Elena Navarro: 61*<br>
Pat Mercer (write-in): 12*<br>
Owen Halvorsen: 9<br>
Other (write-in): 2<br>
<h4>Overland Park - City Council - Ward 1 (Johnson County):</h4><br>
Miriam Kovacs: 4,210*<br>
Devon Alvarez: 3,890<br>
Write-In: 14<br>
<h4>Phillipsburg - City Treasurer (Phillips County):</h4><br>
Nadia Al-Mansoor: 420*<br>
Trevor Bakke: 195<br>
<h4>Hidden Count Town - City Council (Marion County):</h4><br>
Visible Winner: 40*<br>
Suppressed Runner: -2<br>
<h4>Hidden WriteIn Town - City Council (Marion County):</h4><br>
Clara Benton: 55*<br>
Other (write-in): -2<br>
<h4>WriteIn Winner Town - City Council (Marion County):</h4><br>
Other (write-in): 28*<br>
Clara Benton: 14<br>
<h4>Tied Cutoff Town - City Council (Marion County):</h4><br>
Samir Patel: 31*<br>
Hannah Brooks: 31<br>
<h4>Low Vote Town - City Council (Marion County):</h4><br>
Tiny Winner (write-in): 2*<br>
Other (write-in): 1<br>
<h4>Unstarred Town - City Council (Marion County):</h4><br>
Jordan Ellis: 88<br>
Taylor Quinn: 42<br>
<h4>Empty Town - City Council (Marion County):</h4><br>
No votes cast<br>
<h4>Goessel - City Council - Unexpired (Marion County):</h4><br>
Morgan Ruiz: 49*<br>
Casey Lindholm: 21<br>
</body>
</html>`;

const MAYOR_HTML = `<!doctype html>
<html>
<body>
<h1>2025 Kansas Mayor Results</h1>
<h4>Park (Gove County):</h4><br>
Avery Coleman: 34*<br>
Blake Foster: 12<br>
<h4>Park City (Sedgwick County):</h4><br>
Dana Morales: 980*<br>
Elliot Vance: 710<br>
Scattered: 5<br>
<h4>Mulvane (Sedgwick and Sumner Counties):</h4><br>
Reese Caldwell: 620*<br>
Drew Harmon: 410<br>
</body>
</html>`;

const USD_HTML = `<!doctype html>
<html>
<body>
<h1>2023 Kansas USD School Board Results</h1>
<h4>USD 411 (Goessel):</h4><br>
Leslie Grant: 245*<br>
Arthur Novak: 210*<br>
Sonia Reyes: 140<br>
Other (write-in): 3<br>
<h4>USD 512 (Shawnee Mission) - Position 2:</h4><br>
Victor Chang: 11,420*<br>
Gwen Holloway: 9,105<br>
</body>
</html>`;

const OTHER_HTML = `<!doctype html>
<html>
<body>
<h1>2025 Kansas Other Local Results</h1>
<h4>Community College - Johnson County Community College - Board of Trustees:</h4><br>
Priya Nair: 18,400*<br>
Caleb Thornton: 15,200*<br>
Lydia Cho: 11,050<br>
<h4>Water District - Water District 1 of Johnson County - Board - Member 3:</h4><br>
Marcus Bell: 14,900*<br>
Tessa Kline: 10,300<br>
<h4>Hospital District - Bucklin Hospital District - Board of Trustees - Ford County:</h4><br>
Nora Whitman: 312*<br>
Keith Okafor: 204<br>
</body>
</html>`;

describe('ks-local-results source metadata and uncertified copy guard', () => {
  it('declares university copy metadata and refuses certification even on official-worded bytes', async () => {
    expect(SOURCE_IDS).toEqual(['ks-local-results']);
    expect(SOURCE).toMatchObject({
      id: 'ks-local-results',
      state: 'KS',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      uncertifiedCopy: true,
      severalPerDate: true,
      backfillListedDates: true,
    });

    const stored = {
      date: '2025-11-04',
      objectKey: exportKey(SOURCE, '2025-11-04', '2026-12-26', 'complete_elex_20251104_mayor.html'),
      url: `${KS_LOCAL_BASE_URL}/complete_elex_20251104_mayor.html`,
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-26T16:00:00.000Z',
    };
    const officialWordedBytes = Buffer.from(
      '<html><h1>Official Certified Results</h1><h4>Goessel (Marion County):</h4><br>A: 10*<br></html>',
      'utf8',
    );
    await expect(SOURCE.certifiedStored?.(stored, officialWordedBytes)).resolves.toBe(false);
    await expect(statesCertified(SOURCE, stored, officialWordedBytes)).resolves.toBe(false);
  });

  it('lists 2023, 2024, and 2025 archive dates and builds expected URLs per date', async () => {
    const ctx = runCtx(createMemoryBucket());
    expect(KS_LOCAL_ELECTION_DATES).toEqual(['2023-11-07', '2024-11-05', '2025-11-04']);
    await expect(SOURCE.listDates(ctx)).resolves.toEqual([
      '2023-11-07',
      '2024-11-05',
      '2025-11-04',
    ]);
    expect(SOURCE.expectedExportUrls?.('2023-11-07')).toEqual([
      `${KS_LOCAL_BASE_URL}/complete_elex_20231107_mayor.html`,
      `${KS_LOCAL_BASE_URL}/complete_elex_20231107_citycouncil.html`,
      `${KS_LOCAL_BASE_URL}/complete_elex_20231107_usd.html`,
      `${KS_LOCAL_BASE_URL}/complete_elex_20231107_other.html`,
    ]);
    expect(SOURCE.expectedExportUrls?.('2024-11-05')).toEqual([
      `${KS_LOCAL_BASE_URL}/complete_elex_2024_gen_other.html`,
    ]);
    expect(SOURCE.expectedExportUrls?.('2025-11-04')).toHaveLength(4);
    expect(ksLocalExportFilesForDate('2026-11-03')).toEqual([]);
    expect(
      ksLocalPageKindFromStored({
        objectKey: 'datasets/ks-local-results-20251104/2026-12-26/complete_elex_20251104_usd.html',
        url: `${KS_LOCAL_BASE_URL}/complete_elex_20251104_usd.html`,
      }),
    ).toBe('usd');
  });
});

describe('ks-local-results HTML parsing and quality guards', () => {
  it('enforces -2 hidden-count fail-closed, write-in guards, and winner verification', () => {
    expect(KS_LOCAL_HIDDEN_COUNT_SENTINEL).toBe(-2);
    const parsed = parseKsLocalHtmlDetailed(CITY_COUNCIL_HTML, '2025-11-04', 'citycouncil');
    expect(parsed.certified).toBe(false);
    expect(parsed.sourceKind).toBe('university_copy');

    expect(parsed.tallies.map((t) => [t.contestName, t.districtText, t.magnitude])).toEqual([
      ['Goessel - City Council', null, 2],
      ['Goessel - City Council (Unexpired)', null, 1],
      ['Low Vote Town - City Council', null, 1],
      ['Overland Park - City Council', 'Ward 1', 1],
      ['Phillipsburg - City Treasurer', null, 1],
      ['Tied Cutoff Town - City Council', null, 1],
    ]);

    const goessel = parsed.tallies.find((t) => t.contestName === 'Goessel - City Council');
    expect(goessel).toMatchObject({
      jurisdictionText: 'Marion County',
      districtText: null,
      electionLabel: '2025 Local Election (WSU IKE Lab University Copy)',
      magnitude: 2,
      writeInTotal: 2,
      candidates: [
        { name: 'Elena Navarro', partyText: null, votes: 61, writeIn: false, isWinner: true },
        { name: 'Pat Mercer', partyText: null, votes: 12, writeIn: true, isWinner: true },
        { name: 'Owen Halvorsen', partyText: null, votes: 9, writeIn: false },
      ],
    });
    // Aggregate write-in lines are NEVER placed in candidates.
    expect(goessel?.candidates.some((c) => /other|write-in|scattered/iu.test(c.name))).toBe(false);

    const overlandPark = parsed.tallies.find(
      (t) => t.contestName === 'Overland Park - City Council',
    );
    expect(overlandPark?.writeInTotal).toBe(14);
    expect(overlandPark?.candidates).toEqual([
      { name: 'Miriam Kovacs', partyText: null, votes: 4210, writeIn: false, isWinner: true },
      { name: 'Devon Alvarez', partyText: null, votes: 3890, writeIn: false },
    ]);

    // Tiebreaker star and 1-or-2-vote starred winners are now shown individually!
    const tiedTown = parsed.tallies.find(
      (t) => t.contestName === 'Tied Cutoff Town - City Council',
    );
    expect(tiedTown?.candidates).toEqual([
      { name: 'Samir Patel', partyText: null, votes: 31, writeIn: false, isWinner: true },
      { name: 'Hannah Brooks', partyText: null, votes: 31, writeIn: false },
    ]);
    const lowVoteTown = parsed.tallies.find(
      (t) => t.contestName === 'Low Vote Town - City Council',
    );
    expect(lowVoteTown?.candidates).toEqual([
      { name: 'Tiny Winner', partyText: null, votes: 2, writeIn: true, isWinner: true },
    ]);

    // Only hidden (-2) counts, starred aggregate write-in lines, unstarred, and empty contests fail closed.
    expect(parsed.withheld).toEqual([
      { heading: 'Hidden Count Town - City Council (Marion County):', reason: 'hidden_vote_count' },
      {
        heading: 'Hidden WriteIn Town - City Council (Marion County):',
        reason: 'hidden_vote_count',
      },
      {
        heading: 'WriteIn Winner Town - City Council (Marion County):',
        reason: 'write_in_winner_unnamed',
      },
      { heading: 'Unstarred Town - City Council (Marion County):', reason: 'no_verified_winner' },
      { heading: 'Empty Town - City Council (Marion County):', reason: 'empty_contest' },
    ]);
  });

  it('preserves literal "City" in Kansas city names ("Park" vs "Park City") and keeps multi-county cities unscoped', () => {
    const tallies = parseKsLocalHtml(MAYOR_HTML, '2025-11-04', 'mayor');
    expect(tallies.map((t) => [t.contestName, t.jurisdictionText, t.writeInTotal])).toEqual([
      ['Mulvane - Mayor', null, 0],
      ['Park - Mayor', 'Gove County', 0],
      ['Park City - Mayor', 'Sedgwick County', 5],
    ]);
  });

  it('parses USD school board and other special-district / community-college pages', () => {
    const usdTallies = parseKsLocalHtml(USD_HTML, '2023-11-07', 'usd');
    expect(usdTallies).toMatchObject([
      {
        contestName: 'USD 411 (Goessel) - Board of Education',
        jurisdictionText: null,
        districtText: null,
        electionLabel: '2023 Local Election (WSU IKE Lab University Copy)',
        magnitude: 2,
        writeInTotal: 3,
      },
      {
        contestName: 'USD 512 (Shawnee Mission) - Board of Education',
        jurisdictionText: null,
        districtText: 'Position 2',
        electionLabel: '2023 Local Election (WSU IKE Lab University Copy)',
        magnitude: 1,
        writeInTotal: 0,
      },
    ]);

    const otherTallies = parseKsLocalHtml(OTHER_HTML, '2025-11-04', 'other');
    expect(otherTallies.map((t) => [t.contestName, t.jurisdictionText, t.districtText])).toEqual([
      ['Bucklin Hospital District - Special District Board', 'Ford County', null],
      ['Johnson County Community College - Board of Trustees', null, null],
      ['Water District 1 of Johnson County - Water District Board', null, 'Position 3'],
    ]);
  });

  it('fails closed with ResultsFormatError on placeholder or empty HTML', () => {
    expect(() =>
      parseKsLocalHtml('<html><h1>Coming soon.</h1><p>No data yet.</p></html>', '2025-11-04'),
    ).toThrow(ResultsFormatError);
  });

  it('extracts collision-free compound, ordinal, Roman, precinct, directional, and alphanumeric seat labels', () => {
    expect(extractSeatLabel('District 1 Position 1')).toBe('District 1 Position 1');
    expect(extractSeatLabel('District 1 Position 3')).toBe('District 1 Position 3');
    expect(extractSeatLabel('Position 2 District 2')).toBe('District 2 Position 2');
    expect(extractSeatLabel('Position 3 District 2')).toBe('District 2 Position 3');
    expect(extractSeatLabel('District A, Position 4')).toBe('District A Position 4');
    expect(extractSeatLabel('District B Position 5')).toBe('District B Position 5');
    expect(extractSeatLabel('District I, Position II')).toBe('District 1 Position 2');
    expect(extractSeatLabel('District II, Position I')).toBe('District 2 Position 1');
    expect(extractSeatLabel('District 1-4 Position 1')).toBe('District 1 Position 1');
    expect(extractSeatLabel('Position 1, Sub-District 2')).toBe('Subdistrict 2 Position 1');
    expect(extractSeatLabel('1st Ward Position #1')).toBe('Ward 1 Position 1');
    expect(extractSeatLabel('4th Ward Position #1')).toBe('Ward 4 Position 1');
    expect(extractSeatLabel('Ward 1 Position 2')).toBe('Ward 1 Position 2');
    expect(extractSeatLabel('Precinct 1, Member 2')).toBe('Precinct 1 Position 2');
    expect(extractSeatLabel('Precinct I Position 2')).toBe('Precinct 1 Position 2');
    expect(extractSeatLabel('At-Large Position #7')).toBe('Position 7');
    expect(extractSeatLabel('Position 6 At-Large')).toBe('Position 6');
    expect(extractSeatLabel('At-Large 1')).toBe('Position 1');
    expect(extractSeatLabel('Northeast District')).toBe('Northeast District');
    expect(extractSeatLabel('Southwest District')).toBe('Southwest District');
    expect(extractSeatLabel('2nd Ward')).toBe('Ward 2');
    expect(extractSeatLabel('Ward III')).toBe('Ward 3');
    expect(extractSeatLabel('Precinct 4')).toBe('Precinct 4');
    expect(extractSeatLabel('Position 1A')).toBe('Position 1A');
    expect(extractSeatLabel('Position 4 of 1-4')).toBe('Position 4');
    expect(extractSeatLabel('Position 1-4')).toBe('Position 1');
    expect(extractSeatLabel('Number 3')).toBe('Position 3');
    expect(extractSeatLabel('Member 3 4 5')).toBeNull();
    expect(extractSeatLabel('District 2 Position 1 and 2')).toBe('District 2');
    expect(extractSeatLabel('Position 5 & 6 (District 1)')).toBe('District 1');
    expect(extractSeatLabel('At-Large')).toBeNull();
  });

  it('keeps multi-position wards, USDs, Wyandotte Unified Government, short terms, and per-county extension seats distinct', () => {
    const complexCouncilHtml = `<!doctype html><html><body>
      <h1>2023 Kansas City Council Results</h1>
      <h4>Humboldt - City Council - Ward 1 Position 1 (Allen County):</h4><br>Alice One: 80*<br>Bob One: 30<br>
      <h4>Humboldt - City Council - Ward 1 Position 2 (Allen County):</h4><br>Cara Two: 75*<br>Dan Two: 25<br>
      <h4>Clay Center - City Council - 1st Ward Position #1 (Clay County):</h4><br>Eli Ward1: 90*<br>Fay Ward1: 40<br>
      <h4>Clay Center - City Council - 2nd Ward Position #1 (Clay County):</h4><br>Gus Ward2: 95*<br>Hal Ward2: 45<br>
      <h4>Hutchinson - City Council - At-Large (Reno County):</h4><br>Ina Large: 4100*<br>Jon Large: 3200<br>
      <h4>Hutchinson - City Council - Northeast District (Reno County):</h4><br>Kim North: 1400*<br>Leo North: 900<br>
      <h4>Hutchinson - City Council - Southeast District (Reno County):</h4><br>Mia South: 1300*<br>Ned South: 800<br>
      <h4>Osawatomie - City Council - Precinct 1, Member 2 (Miami County):</h4><br>Ora P1: 110*<br>Pat P1: 70<br>
      <h4>Osawatomie - City Council - Precinct 2, Member 2 (Miami County):</h4><br>Quin P2: 120*<br>Ray P2: 65<br>
      <h4>Everest - City Council - (2 year term) (Brown County):</h4><br>Sue Short: 50*<br>Tom Short: 20<br>
      <h4>Everest - City Council - (4 year term) (Brown County):</h4><br>Uma Full: 65*<br>Vic Full: 35<br>
    </body></html>`;
    const cc = parseKsLocalHtml(complexCouncilHtml, '2025-11-04', 'citycouncil');
    expect(cc.map((t) => [t.contestName, t.districtText])).toEqual([
      ['Clay Center - City Council', 'Ward 1 Position 1'],
      ['Clay Center - City Council', 'Ward 2 Position 1'],
      ['Everest - City Council', null],
      ['Everest - City Council (Unexpired)', null],
      ['Humboldt - City Council', 'Ward 1 Position 1'],
      ['Humboldt - City Council', 'Ward 1 Position 2'],
      ['Hutchinson - City Council', null],
      ['Hutchinson - City Council', 'Northeast District'],
      ['Hutchinson - City Council', 'Southeast District'],
      ['Osawatomie - City Council', 'Precinct 1 Position 2'],
      ['Osawatomie - City Council', 'Precinct 2 Position 2'],
    ]);

    const complexUsdHtml = `<!doctype html><html><body>
      <h1>2023 Kansas USD School Board Results</h1>
      <h4>USD 107 (Rock Hills) - District 1 Position 1:</h4><br>Ann A: 200*<br>Ben A: 100<br>
      <h4>USD 107 (Rock Hills) - District 1 Position 3:</h4><br>Cal B: 210*<br>Dee B: 110<br>
      <h4>USD 107 (Rock Hills) - Position 7:</h4><br>Eve C: 250*<br>Fay C: 120<br>
      <h4>USD 421 (Lyndon) - Position 1A:</h4><br>Gil D: 180*<br>Hal D: 90<br>
      <h4>USD 421 (Lyndon) - Position 2B:</h4><br>Ivy E: 170*<br>Jay E: 85<br>
      <h4>USD 283 (Elk Valley) - District I, Position II:</h4><br>Kay F: 90*<br>Lou F: 40<br>
      <h4>USD 283 (Elk Valley) - District II, Position I:</h4><br>Max G: 95*<br>Nia G: 45<br>
      <h4>USD 376 (Sterling) - (2 year term):</h4><br>Otis H: 310*<br>Pia H: 200<br>
      <h4>USD 376 (Sterling):</h4><br>Quinn I: 420*<br>Rae I: 300<br>
    </body></html>`;
    const usd = parseKsLocalHtml(complexUsdHtml, '2023-11-07', 'usd');
    expect(usd.map((t) => [t.contestName, t.districtText])).toEqual([
      ['USD 107 (Rock Hills) - Board of Education', 'District 1 Position 1'],
      ['USD 107 (Rock Hills) - Board of Education', 'District 1 Position 3'],
      ['USD 107 (Rock Hills) - Board of Education', 'Position 7'],
      ['USD 283 (Elk Valley) - Board of Education', 'District 1 Position 2'],
      ['USD 283 (Elk Valley) - Board of Education', 'District 2 Position 1'],
      ['USD 376 (Sterling) - Board of Education', null],
      ['USD 376 (Sterling) - Board of Education (Unexpired)', null],
      ['USD 421 (Lyndon) - Board of Education', 'Position 1A'],
      ['USD 421 (Lyndon) - Board of Education', 'Position 2B'],
    ]);

    const complexOtherHtml = `<!doctype html><html><body>
      <h1>2025 Kansas Other Local Results</h1>
      <h4>County - Wyandotte - Unified Government CEO/Mayor:</h4><br>Mayor One: 9000*<br>Mayor Two: 7000<br>
      <h4>County - Wyandotte - Unified Government Commission - District 1:</h4><br>Dist One: 2100*<br>Dist OneB: 1500<br>
      <h4>County - Wyandotte - Unified Government Commission - At-Large District 2:</h4><br>AtLarge One: 8500*<br>AtLarge Two: 6500<br>
      <h4>Extension District - Post Rock #1 - Extension Board - Jewell County Position 3:</h4><br>Jewell One: 400*<br>Jewell Two: 250<br>
      <h4>Extension District - Post Rock #1 - Extension Board - Lincoln County Position 3:</h4><br>Lincoln One: 380*<br>Lincoln Two: 210<br>
    </body></html>`;
    const other = parseKsLocalHtml(complexOtherHtml, '2025-11-04', 'other');
    expect(other.map((t) => [t.contestName, t.jurisdictionText, t.districtText])).toEqual([
      ['Kansas City - City Council', 'Wyandotte County', null],
      ['Kansas City - City Council', 'Wyandotte County', 'District 1'],
      ['Kansas City - Mayor', 'Wyandotte County', null],
      ['Post Rock #1 (Jewell County) - Special District Board', 'Jewell County', 'Position 3'],
      ['Post Rock #1 (Lincoln County) - Special District Board', 'Lincoln County', 'Position 3'],
    ]);
  });
});

describe('Kansas statutory term-end dates and ended-term guard', () => {
  it('computes exact second Mondays in January for Kansas local handovers', () => {
    expect(secondMondayInJanuary(2024)).toBe('2024-01-08');
    expect(secondMondayInJanuary(2025)).toBe('2025-01-13');
    expect(secondMondayInJanuary(2026)).toBe('2026-01-12');
    expect(secondMondayInJanuary(2027)).toBe('2027-01-11');
    expect(secondMondayInJanuary(2028)).toBe('2028-01-10');
    expect(secondMondayInJanuary(2029)).toBe('2029-01-08');
    expect(secondMondayInJanuary(2030)).toBe('2030-01-14');
  });

  it('enforces that 2-year 2023 terms ended Jan 2026, 4-year 2023 run to Jan 2028, and 2025 take office Jan 2026', () => {
    expect(ksLocalTermWindow('2023-11-07', 2)).toEqual({
      electionDate: '2023-11-07',
      termStart: '2024-01-08',
      termEnd: '2026-01-12',
      termYears: 2,
      unexpired: false,
    });
    expect(ksLocalTermWindow('2023-11-07', 4)).toEqual({
      electionDate: '2023-11-07',
      termStart: '2024-01-08',
      termEnd: '2028-01-10',
      termYears: 4,
      unexpired: false,
    });
    expect(ksLocalTermWindow('2025-11-04', 4)).toEqual({
      electionDate: '2025-11-04',
      termStart: '2026-01-12',
      termEnd: '2030-01-14',
      termYears: 4,
      unexpired: false,
    });
    expect(ksLocalTermWindow('2025-11-04', 4, true)).toEqual({
      electionDate: '2025-11-04',
      termStart: '2026-01-12',
      termEnd: '2028-01-10',
      termYears: 2,
      unexpired: true,
    });

    // On 2026-01-12 (handover day) and 2026-12-26:
    // - 2-year 2023 term has ENDED and must NOT stand as holder.
    expect(
      evaluateKsLocalTerm({ electionDate: '2023-11-07', termYears: 2, today: '2026-01-12' }),
    ).toBe('ended');
    expect(
      isKsLocalTermActive({ electionDate: '2023-11-07', termYears: 2, today: '2026-12-26' }),
    ).toBe(false);
    // - Unexpired 2023 term also ended on 2026-01-12.
    expect(
      isKsLocalTermActive({
        electionDate: '2023-11-07',
        termYears: 4,
        unexpired: true,
        today: '2026-01-12',
      }),
    ).toBe(false);
    // - 4-year 2023 term is active through 2028-01-09 and ends on 2028-01-10.
    expect(
      isKsLocalTermActive({ electionDate: '2023-11-07', termYears: 4, today: '2026-12-26' }),
    ).toBe(true);
    expect(
      evaluateKsLocalTerm({ electionDate: '2023-11-07', termYears: 4, today: '2028-01-10' }),
    ).toBe('ended');
    // - 2025 term is pending before 2026-01-12 and active from 2026-01-12 onward.
    expect(
      evaluateKsLocalTerm({ electionDate: '2025-11-04', termYears: 2, today: '2026-01-11' }),
    ).toBe('pending');
    expect(
      isKsLocalTermActive({ electionDate: '2025-11-04', termYears: 2, today: '2026-01-12' }),
    ).toBe(true);
    // - Unknown term length fails closed.
    expect(
      isKsLocalTermActive({ electionDate: '2023-11-07', termYears: null, today: '2026-12-26' }),
    ).toBe(false);
  });
});

describe('end-to-end runStateResults and deriveHolders guards', () => {
  it('loads 2023 and 2025 university archive results as certified: false and seats zero holders', async () => {
    const bucket = createMemoryBucket();
    const putPage = async (date: string, fileName: string, html: string) => {
      const k = exportKey(SOURCE, date, '2026-12-26', fileName);
      const written = await bucket.putBytes(k, Buffer.from(html, 'utf8'), 'text/html');
      await bucket.putJson(
        `${k}.json`,
        {
          url: `${KS_LOCAL_BASE_URL}/${fileName}`,
          fetched_at: '2026-12-26T12:00:00.000Z',
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };

    await putPage('2025-11-04', 'complete_elex_20251104_mayor.html', MAYOR_HTML);
    await putPage('2025-11-04', 'complete_elex_20251104_citycouncil.html', CITY_COUNCIL_HTML);
    await putPage('2023-11-07', 'complete_elex_20231107_usd.html', USD_HTML);

    const ctx = runCtx(bucket, NO_FETCHER, '2026-12-26T16:00:00.000Z');
    const ksParse: ParseContext = {
      state: 'KS',
      today: '2026-12-26',
      checkedAt: '2026-12-26T16:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [
        {
          slug: 'ks-goessel-city-city-council',
          title: 'Goessel city City Council',
          jurisdictionKey: 'census:208118',
          districtKey: 'census:208118',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'ks-park-city-mayor',
          title: 'Park city Mayor',
          jurisdictionKey: 'census:164740',
          districtKey: 'census:164740',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ks-park-city-city-mayor',
          title: 'Park City city Mayor',
          jurisdictionKey: 'census:164878',
          districtKey: 'census:164878',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ks-goessel-usd-411-board-of-education',
          title: 'Goessel Unified School District 411 Board of Education',
          jurisdictionKey: 'census:213411',
          districtKey: 'census:213411',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
      ],
      elections: [
        {
          key: 'ks-goessel-city-city-council|2025-11-04|general|',
          officeSlug: 'ks-goessel-city-city-council',
          date: '2025-11-04',
          kind: 'general',
          party: null,
        },
      ],
      tracks: [],
      officeholders: [],
    };
    const ksInventory: InventoryResolveContext = {
      rules: [
        {
          state: 'KS',
          source: 'ks-local-results',
          office_pattern: '^(?<unit>.+) - Mayor(?: \\(Unexpired\\))?$',
          office_type_id: 'mayor',
          unit_kind: 'city',
          unit_from: 'unit',
          strip_words: [],
          district_from: 'none',
          title: 'Mayor',
        },
        {
          state: 'KS',
          source: 'ks-local-results',
          office_pattern: '^(?<unit>.+) - City Council(?: \\(Unexpired\\))?$',
          office_type_id: 'city-council',
          unit_kind: 'city',
          unit_from: 'unit',
          strip_words: [],
          district_from: 'district',
          title: 'City Council',
        },
        {
          state: 'KS',
          source: 'ks-local-results',
          office_pattern:
            '^USD (?<usd>\\d{3})(?: \\([^)]*\\))? - Board of Education(?: \\(Unexpired\\))?$',
          office_type_id: 'school-board',
          unit_kind: 'school_district',
          unit_from: 'usd',
          strip_words: [],
          district_from: 'district',
          title: 'Board of Education',
        },
      ],
      units: [
        {
          key: 'census:201150',
          kind: 'county',
          name: 'Marion County',
          folded: foldUnitName('Marion County', []),
          countyGeoids: ['20115'],
          active: true,
        },
        {
          key: 'census:200630',
          kind: 'county',
          name: 'Gove County',
          folded: foldUnitName('Gove County', []),
          countyGeoids: ['20063'],
          active: true,
        },
        {
          key: 'census:201730',
          kind: 'county',
          name: 'Sedgwick County',
          folded: foldUnitName('Sedgwick County', []),
          countyGeoids: ['20173'],
          active: true,
        },
        {
          key: 'census:208118',
          kind: 'city',
          name: 'Goessel city',
          folded: foldUnitName('Goessel city', []),
          countyGeoids: ['20115'],
          active: true,
        },
        {
          key: 'census:164740',
          kind: 'city',
          name: 'Park city',
          folded: foldUnitName('Park city', []),
          countyGeoids: ['20063'],
          active: true,
        },
        {
          key: 'census:164878',
          kind: 'city',
          name: 'Park City city',
          folded: foldUnitName('Park City city', []),
          countyGeoids: ['20173'],
          active: true,
        },
        {
          key: 'census:213411',
          kind: 'school_district',
          name: 'Goessel Unified School District 411',
          folded: foldUnitName('Goessel Unified School District 411', []),
          countyGeoids: ['20115'],
          active: true,
        },
      ],
      offices: ksParse.offices.map((o) => ({
        slug: o.slug,
        identity: `${o.jurisdictionKey}|${o.officeTypeId}|${o.districtKey}`,
        jurisdiction_key: o.jurisdictionKey,
        office_type_id: o.officeTypeId,
        district_key: o.districtKey,
        title: o.title,
      })),
    };

    // Even with a past certification date AND archivedCertification returning a past date,
    // every university copy row MUST remain `certified: false`.
    const outcome = await runStateResults(ctx, 'KS', {
      parseContext: ksParse,
      certificationByElectionKey: new Map([
        ['ks-goessel-city-city-council|2025-11-04|general|', '2025-11-18'],
      ]),
      archivedCertification: () => '2023-11-21',
      inventory: ksInventory,
      sources: [
        { ...SOURCE, listDates: () => Promise.resolve([]), fetchDate: () => Promise.resolve(null) },
      ],
    });

    expect(outcome.rows.map((r) => [r.source_key, r.certified, r.winner_votes])).toEqual([
      ['ks-goessel-city-city-council|2025-11-04|general|', false, 12],
      ['ks-goessel-city-city-council|2025-11-04|special||short-term', false, 49],
      ['ks-goessel-usd-411-board-of-education|2023-11-07|general|', false, 210],
      ['ks-park-city-city-mayor|2025-11-04|general|', false, 980],
      ['ks-park-city-mayor|2025-11-04|general|', false, 34],
    ]);

    // Verify cached tallies also recorded `certifiedStated: false`.
    const storedMayor = {
      date: '2025-11-04',
      objectKey: exportKey(SOURCE, '2025-11-04', '2026-12-26', 'complete_elex_20251104_mayor.html'),
      url: `${KS_LOCAL_BASE_URL}/complete_elex_20251104_mayor.html`,
      sha256:
        (
          await bucket.getJson(
            `${exportKey(SOURCE, '2025-11-04', '2026-12-26', 'complete_elex_20251104_mayor.html')}.json`,
            ExportSidecarSchema,
          )
        )?.sha256 ?? '',
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-26T12:00:00.000Z',
    };
    const cached = await readDateTallies(ctx, SOURCE, '2025-11-04', [storedMayor], false);
    expect(cached.read[0]?.certifiedStated).toBe(false);

    // Passing these uncertified university rows to deriveHolders must seat ZERO officeholders.
    const offices: BOffice[] = ksParse.offices.map((o) =>
      office(o.slug, {
        title: o.title,
        jurisdiction_key: o.jurisdictionKey,
        district_key: o.districtKey,
        office_type_id: o.officeTypeId,
        seats: o.seats ?? 1,
        body_size: o.seats,
        term_years: o.officeTypeId === 'mayor' ? 2 : 4,
        partisan: false,
      }),
    );
    const derived = deriveHolders({
      today: '2026-12-26',
      state: 'KS',
      offices,
      results: outcome.rows,
      resultsCheckedAt: '2026-12-26T16:00:00.000Z',
      datasetOf: () => 'ks-local-results',
      holders: [],
      people: new Map(),
    });
    expect(derived.officeholders).toEqual([]);
  });

  it('never seats an ended 2-year 2023 Kansas winner in deriveHolders while keeping active 4-year 2023 and 2025 winners', () => {
    const ksJanRule: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'mon' },
      year_offset: 1,
    };
    const makeOffice = (slug: string, termYears: number): BOffice =>
      office(slug, {
        title: slug,
        jurisdiction_key: 'census:208118',
        district_key: 'census:208118',
        office_type_id: 'mayor',
        seats: 1,
        body_size: 1,
        term_years: termYears,
        partisan: false,
      });
    const makeResult = (slug: string, date: string, name: string): BResult => ({
      source_key: `${slug}|${date}|general|`,
      office_key: slug,
      election_key: null,
      election_date: date,
      kind: 'general',
      party: null,
      turnout_class: 'odd_year_general',
      total_votes: 100,
      winner_votes: 60,
      margin_votes: 20,
      contested: true,
      yes_votes: null,
      no_votes: null,
      retained: null,
      candidates: [
        { name, party: null, votes: 60, winner: true },
        { name: 'Runner Up', party: null, votes: 40, winner: false },
      ],
      certified: true,
      source_url: 'https://example.test/canvass',
      checked_at: '2026-12-26T16:00:00.000Z',
      takes_office_on: null,
      takes_office_basis: null,
    });

    const offices = [
      makeOffice('ks-two-year-2023-mayor', 2),
      makeOffice('ks-four-year-2023-mayor', 4),
      makeOffice('ks-two-year-2025-mayor', 2),
    ];
    const termStarts = new Map<string, TermStartRule>(offices.map((o) => [o.slug, ksJanRule]));
    const derived = deriveHolders({
      today: '2026-12-26',
      state: 'KS',
      offices,
      termStarts,
      results: [
        makeResult('ks-two-year-2023-mayor', '2023-11-07', 'Expired Winner'),
        makeResult('ks-four-year-2023-mayor', '2023-11-07', 'Active FourYear'),
        makeResult('ks-two-year-2025-mayor', '2025-11-04', 'Active TwoYear'),
      ],
      resultsCheckedAt: '2026-12-26T16:00:00.000Z',
      datasetOf: () => 'ks-county-canvass',
      holders: [],
      people: new Map(),
    });

    expect(derived.officeholders.map((h) => [h.office_key, h.since, h.term_end])).toEqual([
      ['ks-four-year-2023-mayor', '2024-01-08', '2028-01-10'],
      ['ks-two-year-2025-mayor', '2026-01-12', '2028-01-10'],
    ]);
  });

  it('fetches all four category pages for 2025-11-04 via fetchDate', async () => {
    const bucket = createMemoryBucket();
    const requested: string[] = [];
    const pages = new Map<string, string>([
      [`${KS_LOCAL_BASE_URL}/complete_elex_20251104_mayor.html`, MAYOR_HTML],
      [`${KS_LOCAL_BASE_URL}/complete_elex_20251104_citycouncil.html`, CITY_COUNCIL_HTML],
      [`${KS_LOCAL_BASE_URL}/complete_elex_20251104_usd.html`, USD_HTML],
      [`${KS_LOCAL_BASE_URL}/complete_elex_20251104_other.html`, OTHER_HTML],
    ]);
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unexpected fetch')),
      async download(req, key) {
        requested.push(req.url);
        const body = pages.get(req.url);
        if (body === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
        const written = await bucket.putBytes(key, Buffer.from(body, 'utf8'), 'text/html');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          sha256: written.sha256,
          bytes: written.bytes,
          cacheKey: key,
        };
      },
      stream: () => Promise.reject(new Error('unexpected stream')),
    };

    const ctx = runCtx(bucket, fetcher);
    const first = await SOURCE.fetchDate(ctx, '2025-11-04', null);
    expect(first).not.toBeNull();
    expect(requested).toEqual([
      `${KS_LOCAL_BASE_URL}/complete_elex_20251104_mayor.html`,
      `${KS_LOCAL_BASE_URL}/complete_elex_20251104_citycouncil.html`,
      `${KS_LOCAL_BASE_URL}/complete_elex_20251104_usd.html`,
      `${KS_LOCAL_BASE_URL}/complete_elex_20251104_other.html`,
    ]);
  });

  it('places multi-seat ward, district, and position contests cleanly onto distinct seat offices with 4-segment result keys', async () => {
    const bucket = createMemoryBucket();
    const putPage = async (date: string, fileName: string, html: string) => {
      const k = exportKey(SOURCE, date, '2026-12-26', fileName);
      const written = await bucket.putBytes(k, Buffer.from(html, 'utf8'), 'text/html');
      await bucket.putJson(
        `${k}.json`,
        {
          url: `${KS_LOCAL_BASE_URL}/${fileName}`,
          fetched_at: '2026-12-26T12:00:00.000Z',
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };

    const council2023 = `<!doctype html><html><body>
      <h1>2023 Kansas City Council Results</h1>
      <h4>Overland Park - City Council - Ward 1 (Johnson County):</h4><br>Alice Mercer: 4100*<br>Brian Holt: 3200<br>
      <h4>Overland Park - City Council - Ward 2 (Johnson County):</h4><br>Carla Novak: 3900*<br>Derek Shaw: 2800<br>
      <h4>Clay Center - City Council - Ward 1 Position 2 (Clay County):</h4><br>Elena Brooks: 180*<br>Frank Lowe: 95<br>
      <h4>Clay Center - City Council - Ward 2 Position 2 (Clay County):</h4><br>Grace Patel: 175*<br>Henry Diaz: 88<br>
      <h4>Humboldt - City Council - Ward 1 Position 1 (Allen County):</h4><br>Irene Cho: 90*<br>Jacob Reed: 40<br>
      <h4>Humboldt - City Council - Ward 1 Position 2 (Allen County):</h4><br>Karen Vega: 85*<br>Liam Frost: 35<br>
    </body></html>`;
    const usd2023 = `<!doctype html><html><body>
      <h1>2023 Kansas USD School Board Results</h1>
      <h4>USD 512 (Shawnee Mission) - Position 1:</h4><br>Maya Lin: 12100*<br>Nathan Cole: 9400<br>
      <h4>USD 512 (Shawnee Mission) - Position 3:</h4><br>Olivia Grant: 11800*<br>Peter Vance: 8700<br>
      <h4>USD 512 (Shawnee Mission) - Position 5:</h4><br>Quinn Meyer: 10900*<br>Rosa Cruz: 7900<br>
      <h4>USD 512 (Shawnee Mission) - Position 7:</h4><br>Samir Rao: 14200*<br>Tessa Kline: 11100<br>
      <h4>USD 107 (Rock Hills) - District 1 Position 1:</h4><br>Uma Ortiz: 240*<br>Victor Hale: 130<br>
      <h4>USD 107 (Rock Hills) - District 1 Position 3:</h4><br>Wendy Park: 225*<br>Xavier Bell: 115<br>
      <h4>USD 411 (Goessel):</h4><br>Leslie Grant: 245*<br>Arthur Novak: 210*<br>Sonia Reyes: 140<br>
    </body></html>`;
    const other2023 = `<!doctype html><html><body>
      <h1>2023 Kansas Other Local Results</h1>
      <h4>County - Wyandotte - Unified Government Commission - District 2:</h4><br>Yara Haddad: 2200*<br>Zane Foster: 1500<br>
      <h4>County - Wyandotte - Unified Government Commission - At-Large District 1:</h4><br>Amber Walsh: 8400*<br>Bruce Klein: 6200<br>
      <h4>Water District - Water District 1 of Johnson County - Board - Member 1:</h4><br>Chloe Banks: 15400*<br>David Moran: 11200<br>
      <h4>Water District - Water District 1 of Johnson County - Board - Member 2:</h4><br>Erika Solis: 14800*<br>Felix Quinn: 10900<br>
      <h4>Community College - Butler Community College - Board of Trustees - District 1 Position 1:</h4><br>Gavin Ross: 4200*<br>Hannah Doyle: 3100<br>
      <h4>Community College - Butler Community College - Board of Trustees - At-Large:</h4><br>Isabel Ward: 9100*<br>Julian Moss: 6800<br>
    </body></html>`;

    await putPage('2023-11-07', 'complete_elex_20231107_citycouncil.html', council2023);
    await putPage('2023-11-07', 'complete_elex_20231107_usd.html', usd2023);
    await putPage('2023-11-07', 'complete_elex_20231107_other.html', other2023);

    const ksUnits: InventoryResolveContext['units'] = [
      {
        key: 'census:200910',
        kind: 'county',
        name: 'Johnson County',
        folded: foldUnitName('Johnson County', []),
        countyGeoids: ['20091'],
        active: true,
      },
      {
        key: 'census:202090',
        kind: 'county',
        name: 'Wyandotte County',
        folded: foldUnitName('Wyandotte County', []),
        countyGeoids: ['20209'],
        active: true,
      },
      {
        key: 'census:200270',
        kind: 'county',
        name: 'Clay County',
        folded: foldUnitName('Clay County', []),
        countyGeoids: ['20027'],
        active: true,
      },
      {
        key: 'census:200010',
        kind: 'county',
        name: 'Allen County',
        folded: foldUnitName('Allen County', []),
        countyGeoids: ['20001'],
        active: true,
      },
      {
        key: 'census:208111',
        kind: 'city',
        name: 'Overland Park city',
        folded: foldUnitName('Overland Park city', []),
        countyGeoids: ['20091'],
        active: true,
      },
      {
        key: 'census:164911',
        kind: 'city',
        name: 'Kansas City city',
        folded: foldUnitName('Kansas City city', []),
        countyGeoids: ['20209'],
        active: true,
      },
      {
        key: 'census:126877',
        kind: 'city',
        name: 'Clay Center city',
        folded: foldUnitName('Clay Center city', []),
        countyGeoids: ['20027'],
        active: true,
      },
      {
        key: 'census:164758',
        kind: 'city',
        name: 'Humboldt city',
        folded: foldUnitName('Humboldt city', []),
        countyGeoids: ['20001'],
        active: true,
      },
      {
        key: 'census:213512',
        kind: 'school_district',
        name: 'Shawnee Mission Public Schools',
        folded: foldUnitName('Shawnee Mission Public Schools', []),
        countyGeoids: ['20091'],
        active: true,
      },
      {
        key: 'census:213107',
        kind: 'school_district',
        name: 'Rock Hills Unified School District 107',
        folded: foldUnitName('Rock Hills Unified School District 107', []),
        countyGeoids: ['20089'],
        active: true,
      },
      {
        key: 'census:213411',
        kind: 'school_district',
        name: 'Goessel Unified School District 411',
        folded: foldUnitName('Goessel Unified School District 411', []),
        countyGeoids: ['20115'],
        active: true,
      },
      {
        key: 'census:210341',
        kind: 'school_district',
        name: 'Butler County Community College',
        folded: foldUnitName('Butler County Community College', []),
        countyGeoids: ['20015'],
        active: true,
      },
      {
        key: 'census:148355',
        kind: 'special_district',
        name: 'Water District No. 1 of Johnson County',
        folded: foldUnitName('Water District No. 1 of Johnson County', []),
        countyGeoids: ['20091'],
        active: true,
      },
    ];

    const rules = (await loadLocalContestRules()).filter(
      (r) => r.state === 'KS' && r.source === 'ks-local-results',
    );
    const parsedTallies = [
      ...parseKsLocalHtml(council2023, '2023-11-07', 'citycouncil'),
      ...parseKsLocalHtml(usd2023, '2023-11-07', 'usd'),
      ...parseKsLocalHtml(other2023, '2023-11-07', 'other'),
    ];
    const groups: ContestGroup[] = parsedTallies.map((t) => ({
      source: 'ks-local-results',
      electionDate: '2023-11-07',
      kind: 'general',
      special: false,
      officeText: t.contestName,
      districtText: t.districtText,
      jurisdictionText: t.jurisdictionText,
      countyFips: null,
      magnitude: t.magnitude,
      sourceUrl: `${KS_LOCAL_BASE_URL}/complete_elex_20231107.html`,
      rows: 1,
    }));

    // Step 1 (s03-contests): build the Kansas contest inventory from the 2023 archive pages.
    const built = buildInventory(groups, rules, ksUnits, 'KS');
    expect(built.unplaced).toEqual([]);
    expect(built.rows).toHaveLength(19);

    // Step 2 (s04-expand): expand template offices + inventoryOffices.
    const makeExpandUnit = (key: string, kind: ExpandUnit['kind'], name: string): ExpandUnit => ({
      key,
      kind,
      name,
      population: 5000,
      censusActive: true,
      timezone: 'America/Chicago',
      unitTypeCode: null,
      functionName: null,
      schoolLevel: null,
      countyGeoid: '20091',
      placeGeoid: null,
      ownDistrictKey: `county_approx:${key}`,
      exactViaKeys: ['tiger:county:20091'],
    });
    const expandUnits = new Map<string, ExpandUnit>(
      ksUnits
        .filter((u) => u.kind !== 'county')
        .map((u) => [u.key, makeExpandUnit(u.key, u.kind, u.name)]),
    );

    // Existing stage-4 template offices BEFORE inventoryOffices:
    // - Overland Park: explicit by_district Ward 1..2
    // - Kansas City: explicit by_district District 2 + At-Large
    // - Clay Center: second-class placeholder: true (replaced by inventory)
    // - Humboldt, USD 512, USD 107, USD 411 Goessel, Butler CC, Water District 1:
    //   known-size whole-unit multi-seat boards (must stay intact, never split into per-position
    //   offices so position-less state rosters keep placing their members)
    const templateOffices = [
      {
        slug: 'ks-overland-park-city-city-council-ward-1',
        title: 'Overland Park city City Council, Ward 1',
        jurisdictionKey: 'census:208111',
        districtKey: 'parent_fallback:census:208111:ward-1',
        officeTypeId: 'city-council',
        seats: 2,
        placeholder: false,
        fromPlaceholderEntry: false,
      },
      {
        slug: 'ks-overland-park-city-city-council-ward-2',
        title: 'Overland Park city City Council, Ward 2',
        jurisdictionKey: 'census:208111',
        districtKey: 'parent_fallback:census:208111:ward-2',
        officeTypeId: 'city-council',
        seats: 2,
        placeholder: false,
        fromPlaceholderEntry: false,
      },
      {
        slug: 'ks-kansas-city-city-commission-district-2',
        title: 'Kansas City city Commission, District 2',
        jurisdictionKey: 'census:164911',
        districtKey: 'parent_fallback:census:164911:district-2',
        officeTypeId: 'city-council',
        seats: 1,
        placeholder: false,
        fromPlaceholderEntry: false,
      },
      {
        slug: 'ks-kansas-city-city-commission-at-large',
        title: 'Kansas City city Commission, At-Large',
        jurisdictionKey: 'census:164911',
        districtKey: 'county_approx:census:164911',
        officeTypeId: 'city-council',
        seats: 2,
        placeholder: false,
        fromPlaceholderEntry: false,
      },
      {
        slug: 'ks-clay-center-city-city-council',
        title: 'Clay Center city City Council',
        jurisdictionKey: 'census:126877',
        districtKey: 'county_approx:census:126877',
        officeTypeId: 'city-council',
        seats: 1,
        placeholder: true,
        fromPlaceholderEntry: true,
      },
      {
        slug: 'ks-humboldt-city-city-council',
        title: 'Humboldt city City Council',
        jurisdictionKey: 'census:164758',
        districtKey: 'county_approx:census:164758',
        officeTypeId: 'city-council',
        seats: 5,
        placeholder: false,
        fromPlaceholderEntry: false,
      },
      {
        slug: 'ks-shawnee-mission-usd-512-board-of-education',
        title: 'Shawnee Mission Public Schools Board of Education',
        jurisdictionKey: 'census:213512',
        districtKey: 'county_approx:census:213512',
        officeTypeId: 'school-board',
        seats: 7,
        placeholder: false,
        fromPlaceholderEntry: false,
      },
      {
        slug: 'ks-rock-hills-usd-107-board-of-education',
        title: 'Rock Hills Unified School District 107 Board of Education',
        jurisdictionKey: 'census:213107',
        districtKey: 'county_approx:census:213107',
        officeTypeId: 'school-board',
        seats: 7,
        placeholder: false,
        fromPlaceholderEntry: false,
      },
      {
        slug: 'ks-goessel-usd-411-board-of-education',
        title: 'Goessel Unified School District 411 Board of Education',
        jurisdictionKey: 'census:213411',
        districtKey: 'county_approx:census:213411',
        officeTypeId: 'school-board',
        seats: 7,
        placeholder: false,
        fromPlaceholderEntry: false,
      },
      {
        slug: 'ks-butler-county-cc-board-of-trustees',
        title: 'Butler County Community College Board of Trustees',
        jurisdictionKey: 'census:210341',
        districtKey: 'county_approx:census:210341',
        officeTypeId: 'community-college-board',
        seats: 6,
        placeholder: false,
        fromPlaceholderEntry: false,
      },
      {
        slug: 'ks-water-district-1-board-member',
        title: 'Water District No. 1 of Johnson County Board Member',
        jurisdictionKey: 'census:148355',
        districtKey: 'county_approx:census:148355',
        officeTypeId: 'water-district-board',
        seats: 7,
        placeholder: false,
        fromPlaceholderEntry: false,
      },
    ];
    const unitOffices = new Map<string, typeof templateOffices>();
    for (const o of templateOffices) {
      const list = unitOffices.get(o.jurisdictionKey) ?? [];
      list.push(o);
      unitOffices.set(o.jurisdictionKey, list);
    }

    const plan = inventoryOffices({
      state: 'KS',
      rows: built.rows,
      units: expandUnits,
      unitOffices,
      checkedAt: '2026-12-26T16:00:00.000Z',
      wards: new Set(),
      assignSlugs: (reqs) => assignSlugs(new Map(), reqs).assigned,
    });

    // Only placeholder Clay Center is replaced; known-size whole-unit multi-seat boards
    // (school boards, city councils, community colleges, water districts) stay intact so
    // position-less state rosters keep placing all board members cleanly.
    expect(plan.replacedPlaceholders).toEqual(['ks-clay-center-city-city-council']);
    expect(plan.offices).toHaveLength(2);

    const replacedSet = new Set(plan.replacedPlaceholders);
    const keptTemplateOffices = templateOffices.filter((o) => !replacedSet.has(o.slug));
    const finalParseOffices = [
      ...keptTemplateOffices.map((o) => ({
        slug: o.slug,
        title: o.title,
        jurisdictionKey: o.jurisdictionKey,
        districtKey: o.districtKey,
        officeTypeId: o.officeTypeId,
        seats: o.seats,
        placeholder: false,
      })),
      ...plan.offices.map((o) => ({
        slug: o.slug,
        title: o.title,
        jurisdictionKey: o.jurisdiction_key,
        districtKey: o.district_key,
        officeTypeId: o.office_type_id,
        seats: o.seats,
        placeholder: false,
      })),
    ];
    const finalInventoryOffices: InventoryResolveContext['offices'] = [
      ...keptTemplateOffices.map((o) => ({
        slug: o.slug,
        identity: `${o.jurisdictionKey}|${o.officeTypeId}|${o.districtKey}`,
        jurisdiction_key: o.jurisdictionKey,
        office_type_id: o.officeTypeId,
        district_key: o.districtKey,
        title: o.title,
      })),
      ...plan.refs.map((r) => {
        const o = plan.offices.find((row) => row.slug === r.slug);
        return {
          slug: r.slug,
          identity: r.identity,
          jurisdiction_key: r.jurisdiction_key,
          office_type_id: r.office_type_id,
          district_key: r.district_key,
          title: o?.title ?? null,
        };
      }),
    ];

    // Step 3 (s07-results): runStateResults resolves ALL 19 contests onto distinct seats!
    const ctx = runCtx(bucket, NO_FETCHER, '2026-12-26T16:00:00.000Z');
    const outcome = await runStateResults(ctx, 'KS', {
      parseContext: {
        state: 'KS',
        today: '2026-12-26',
        checkedAt: '2026-12-26T16:00:00.000Z',
        jurisdictions: [],
        districts: [],
        offices: finalParseOffices,
        elections: [],
        tracks: [],
        officeholders: [],
      },
      certificationByElectionKey: new Map(),
      archivedCertification: () => '2023-11-21',
      inventory: { rules, units: ksUnits, offices: finalInventoryOffices },
      sources: [
        { ...SOURCE, listDates: () => Promise.resolve([]), fetchDate: () => Promise.resolve(null) },
      ],
    });

    // Contests targeting explicit ward/district offices, placeholder-replaced Clay Center wards,
    // and at-large USD 411 map with standard 4-segment source_key, while multi-contest whole-unit
    // boards (school boards, Butler CC, Water District 1) map with distinct 5-segment seat keys;
    // all 19 rows remain certified: false and seat zero holders.
    expect(outcome.rows).toHaveLength(19);
    expect(outcome.coverage.mapped).toBe(19);
    expect(outcome.rows.every((r) => !r.certified)).toBe(true);
    expect(new Set(outcome.rows.map((r) => r.source_key)).size).toBe(19);
    expect(outcome.rows.filter((r) => r.source_key.split('|').length === 4)).toHaveLength(8);
    expect(outcome.rows.filter((r) => r.source_key.split('|').length === 5)).toHaveLength(11);
    expect(outcome.rows.map((r) => r.office_key)).toEqual(
      expect.arrayContaining([
        'ks-overland-park-city-city-council-ward-1',
        'ks-overland-park-city-city-council-ward-2',
        'ks-kansas-city-city-commission-district-2',
        'ks-kansas-city-city-commission-at-large',
        'ks-goessel-usd-411-board-of-education',
      ]),
    );

    // Uncertified university archive rows still seat ZERO holders in deriveHolders.
    const derived = deriveHolders({
      today: '2026-12-26',
      state: 'KS',
      offices: finalParseOffices.map((o) =>
        office(o.slug, {
          title: o.title,
          jurisdiction_key: o.jurisdictionKey,
          district_key: o.districtKey,
          office_type_id: o.officeTypeId,
          seats: o.seats,
          body_size: o.seats,
          term_years: 4,
          partisan: false,
        }),
      ),
      results: outcome.rows,
      resultsCheckedAt: '2026-12-26T16:00:00.000Z',
      datasetOf: () => 'ks-local-results',
      holders: [],
      people: new Map(),
    });
    expect(derived.officeholders).toEqual([]);
  });

  it('judges each Kansas winner individually across mixed low-vote councils, Cloud County tiebreaker stars, -2 holds, starred write-in holds, and 2025-over-2023 precedence', () => {
    const html = `<!doctype html><html><body>
      <h1>2025 Kansas City Council Results</h1>
      <h4>Mixed Council Town - City Council (Allen County):</h4><br>
      Avery Fifty: 54*<br>
      Blake Fifty: 48*<br>
      Casey Two (write-in): 2*<br>
      Devon One (write-in): 1*<br>
      Ellis Runner: 1<br>
      <h4>Glasco - City Council (Cloud County):</h4><br>
      Morgan Clear: 72*<br>
      Quinn DrawWinner: 41*<br>
      Riley DrawLoser: 41<br>
      <h4>Hidden Council - City Council (Sedgwick County):</h4><br>
      Taylor Visible: 55*<br>
      Jordan Suppressed: -2<br>
      <h4>Starred WriteIn - City Council (Marion County):</h4><br>
      Write-In: 14*<br>
      Skyler Named: 10<br>
      <h4>Zero Vote Star - Mayor (Morris County):</h4><br>
      Zero Winner (write-in): 0*<br>
    </body></html>`;

    const parsed = parseKsLocalHtmlDetailed(html, '2025-11-04', 'citycouncil');
    expect(parsed.withheld).toEqual([
      { heading: 'Hidden Council - City Council (Sedgwick County):', reason: 'hidden_vote_count' },
      {
        heading: 'Starred WriteIn - City Council (Marion County):',
        reason: 'write_in_winner_unnamed',
      },
      { heading: 'Zero Vote Star - Mayor (Morris County):', reason: 'low_vote_winner' },
    ]);

    // Mixed multi-seat council shows 50-vote winners AND 1-or-2-vote starred winners with vote counts preserved.
    const mixedTally = parsed.tallies.find(
      (t) => t.contestName === 'Mixed Council Town - City Council',
    );
    expect(mixedTally?.candidates).toEqual([
      { name: 'Avery Fifty', partyText: null, votes: 54, writeIn: false, isWinner: true },
      { name: 'Blake Fifty', partyText: null, votes: 48, writeIn: false, isWinner: true },
      { name: 'Casey Two', partyText: null, votes: 2, writeIn: true, isWinner: true },
      { name: 'Devon One', partyText: null, votes: 1, writeIn: true, isWinner: true },
      { name: 'Ellis Runner', partyText: null, votes: 1, writeIn: false },
    ]);
    if (mixedTally === undefined) throw new Error('expected mixed council tally');
    const mixedResult = tallyToResult({
      tally: mixedTally,
      officeSlug: 'ks-mixed-council-town-city-council',
      electionKey: null,
      electionDate: '2025-11-04',
      kind: 'general',
      party: null,
      turnoutClass: 'odd_year_general',
      magnitude: 4,
      officeSeats: 4,
      certified: false,
      sourceUrl: `${KS_LOCAL_BASE_URL}/complete_elex_20251104_citycouncil.html`,
      checkedAt: '2026-12-26T16:00:00.000Z',
    });
    expect('skipped' in mixedResult).toBe(false);
    if (!('skipped' in mixedResult)) {
      expect(mixedResult.candidates?.map((c) => [c.name, c.votes, c.winner])).toEqual([
        ['Avery Fifty', 54, true],
        ['Blake Fifty', 48, true],
        ['Casey Two', 2, true],
        ['Devon One', 1, true],
        ['Ellis Runner', 1, false],
      ]);
    }

    // Cloud County tiebreaker: starred tied candidate is marked winner, unstarred tied candidate is not.
    const glascoTally = parsed.tallies.find((t) => t.contestName === 'Glasco - City Council');
    expect(glascoTally?.candidates).toEqual([
      { name: 'Morgan Clear', partyText: null, votes: 72, writeIn: false, isWinner: true },
      { name: 'Quinn DrawWinner', partyText: null, votes: 41, writeIn: false, isWinner: true },
      { name: 'Riley DrawLoser', partyText: null, votes: 41, writeIn: false },
    ]);
    if (glascoTally === undefined) throw new Error('expected Glasco tally');
    const glascoResult = tallyToResult({
      tally: glascoTally,
      officeSlug: 'ks-glasco-city-council',
      electionKey: null,
      electionDate: '2025-11-04',
      kind: 'general',
      party: null,
      turnoutClass: 'odd_year_general',
      magnitude: 2,
      officeSeats: 2,
      certified: false,
      sourceUrl: `${KS_LOCAL_BASE_URL}/complete_elex_20251104_citycouncil.html`,
      checkedAt: '2026-12-26T16:00:00.000Z',
    });
    expect('skipped' in glascoResult).toBe(false);
    if (!('skipped' in glascoResult)) {
      expect(glascoResult.candidates?.map((c) => [c.name, c.votes, c.winner])).toEqual([
        ['Morgan Clear', 72, true],
        ['Quinn DrawWinner', 41, true],
        ['Riley DrawLoser', 41, false],
      ]);
    }

    // 2025 takes precedence over 2023 for 2-year seats in deriveHolders.
    const ksJanRule: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'mon' },
      year_offset: 1,
    };
    const twoYearMayor = office('ks-sample-two-year-mayor', {
      title: 'Sample city Mayor',
      jurisdiction_key: 'census:208118',
      district_key: 'census:208118',
      office_type_id: 'mayor',
      seats: 1,
      body_size: 1,
      term_years: 2,
      partisan: false,
    });
    const makeCertified = (date: string, winnerName: string): BResult => ({
      source_key: `${twoYearMayor.slug}|${date}|general|`,
      office_key: twoYearMayor.slug,
      election_key: null,
      election_date: date,
      kind: 'general',
      party: null,
      turnout_class: 'odd_year_general',
      total_votes: 100,
      winner_votes: 60,
      margin_votes: 20,
      contested: true,
      yes_votes: null,
      no_votes: null,
      retained: null,
      candidates: [
        { name: winnerName, party: null, votes: 60, winner: true },
        { name: 'Runner Up', party: null, votes: 40, winner: false },
      ],
      certified: true,
      source_url: 'https://example.invalid/official.pdf',
      checked_at: '2026-12-26T16:00:00.000Z',
      takes_office_on: null,
      takes_office_basis: null,
    });
    const derived = deriveHolders({
      today: '2026-12-26',
      state: 'KS',
      offices: [twoYearMayor],
      termStarts: new Map([[twoYearMayor.slug, ksJanRule]]),
      results: [
        makeCertified('2023-11-07', 'Old Mayor 2023'),
        makeCertified('2025-11-04', 'Current Mayor 2025'),
      ],
      resultsCheckedAt: '2026-12-26T16:00:00.000Z',
      datasetOf: () => 'ks-county-results',
      holders: [],
      people: new Map(),
    });
    expect(derived.officeholders).toHaveLength(1);
    const seatedPerson = derived.people.find(
      (p) => p.source_key === derived.officeholders[0]?.person_key,
    );
    expect(seatedPerson?.name).toBe('Current Mayor 2025');
  });
});
