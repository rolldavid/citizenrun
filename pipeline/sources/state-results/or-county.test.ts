import { join } from 'node:path';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { BOfficeSchema, BResultSchema } from '@citizenrun/shared';
import type { BOffice, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../filings/types.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { deriveHolders, seatClaim } from '../../stages/derive/holders.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import type { UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import { isCountyScopedSource, kindFromDate, resolveResultContest } from './contest.ts';
import type { InventoryResolveContext } from './contest.ts';
import { STATE_RESULTS_SOURCES, runStateResults } from './index.ts';
import {
  OR_COUNTY_RESULTS_SOURCE_ID,
  OR_COUNTY_RESULT_FILES,
  OR_DISTRICT_ELECTION_DATES,
  OR_DISTRICT_TERM_START,
  OR_NEWS_ONLY_HELD_COUNTIES,
  SOURCE_IDS,
  evaluateOrPreliminaryNewsResult,
  extractOrDistrictLabel,
  isExcludedOrDistrict,
  isTwoYearTermHeading,
  isUnofficialOrNewsUrl,
  normalizeOrContestHeading,
  orCountyFileName,
  orCountyFilesForDate,
  orCountyMetaFromStored,
  orCountyResults,
  orDistrictTermBounds,
  parseOrCountyCanvassLines,
  parseOrCountyCanvassPdf,
  parseTillamookWebResultsHtml,
  parseWheelerAbstractLines,
  resolveOrCounty,
  shouldOrElectionResultStand,
} from './or-county.ts';
import { ExportSidecarSchema, exportKey } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StoredExport } from './types.ts';

async function buildSyntheticPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let y = 740;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 10, font });
    y -= 14;
  }
  return doc.save();
}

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

function unit(
  key: string,
  kind: UnitIndexEntry['kind'],
  name: string,
  countyGeoids: readonly string[],
): UnitIndexEntry {
  return {
    key,
    kind,
    name,
    folded: foldUnitName(name, []),
    countyGeoids,
    active: true,
  };
}

const UNITS: readonly UnitIndexEntry[] = [
  unit('census:410001', 'county', 'Baker County', ['41001']),
  unit('census:410047', 'county', 'Marion County', ['41047']),
  unit('census:410009', 'county', 'Columbia County', ['41009']),
  unit('census:410055', 'county', 'Sherman County', ['41055']),
  unit('census:410065', 'county', 'Wasco County', ['41065']),
  unit('census:154595', 'special_district', 'Baker Rural Fire Protection District', ['41001']),
  unit('census:154901', 'special_district', 'Stayton Rural Fire Protection District', ['41047']),
  unit('census:154902', 'special_district', 'Mount Angel Rural Fire Protection District', [
    '41047',
  ]),
  unit('census:154903', 'special_district', 'Columbia Rural Fire Protection District', ['41009']),
  unit('census:182472', 'school_district', 'North Wasco County School District 21', ['41065']),
  unit('census:203649', 'school_district', 'Sherman County School District', ['41055', '41065']),
];

const JURISDICTIONS: readonly ContestJurisdiction[] = UNITS.map((u) => ({
  key: u.key,
  kind: u.kind,
  name: u.name,
  parentKey: null,
}));

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'or-baker-rural-fire-board',
    title: 'Baker Rural Fire Protection District Board of Directors',
    jurisdictionKey: 'census:154595',
    districtKey: 'census:154595',
    officeTypeId: 'fire-district-board',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'or-stayton-rfpd-pos-1',
    title: 'Stayton Rural Fire Protection District Board of Directors, Position 1',
    jurisdictionKey: 'census:154901',
    districtKey: 'parent_fallback:census:154901:position-1',
    officeTypeId: 'fire-district-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-mount-angel-rfpd-board',
    title: 'Mount Angel Rural Fire Protection District Board of Directors',
    jurisdictionKey: 'census:154902',
    districtKey: 'census:154902',
    officeTypeId: 'fire-district-board',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'or-columbia-rfpd-board',
    title: 'Columbia Rural Fire Protection District Board of Directors',
    jurisdictionKey: 'census:154903',
    districtKey: 'census:154903',
    officeTypeId: 'fire-district-board',
    seats: 5,
    placeholder: false,
  },
  {
    slug: 'or-north-wasco-sd-21-zone-3',
    title: 'North Wasco County School District 21 Board, Zone 3',
    jurisdictionKey: 'census:182472',
    districtKey: 'parent_fallback:census:182472:zone-3',
    officeTypeId: 'school-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'or-sherman-county-sd-board',
    title: 'Sherman County School District Board',
    jurisdictionKey: 'census:203649',
    districtKey: 'census:203649',
    officeTypeId: 'school-board',
    seats: 5,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'OR',
  today: '2026-12-26',
  checkedAt: '2026-12-26T00:00:00Z',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

const INVENTORY: InventoryResolveContext = {
  rules: [],
  units: UNITS,
  offices: [],
};

describe('or-county-results', () => {
  it('is registered in data/sources.yaml and STATE_RESULTS_SOURCES with countyScoped enabled', async () => {
    expect(SOURCE_IDS).toEqual(['or-county-results']);
    const entry = (await loadSources()).find((s) => s.id === OR_COUNTY_RESULTS_SOURCE_ID);
    expect(entry).toMatchObject({
      state: 'OR',
      results_host: true,
      election_night_reads: false,
      cadence: 'on_publication',
    });
    expect(STATE_RESULTS_SOURCES.OR?.map((s) => s.id)).toEqual([
      'or-sos-results',
      'or-county-results',
      'county-archive-official',
    ]);
    expect(orCountyResults).toMatchObject({
      id: 'or-county-results',
      state: 'OR',
      status: 'export',
      resolver: 'inventory',
      severalPerDate: true,
      countyScoped: true,
      backfillListedDates: true,
    });
    expect(isCountyScopedSource(orCountyResults)).toBe(true);
  });

  it('registers verified May 2023 and May 2025 files across 17 counties (including Tillamook and Wheeler) and never uses unofficial news URLs', async () => {
    const { ctx } = scriptedRun(() => undefined);
    expect(await orCountyResults.listDates(ctx)).toEqual([...OR_DISTRICT_ELECTION_DATES]);

    const counties = new Set(OR_COUNTY_RESULT_FILES.map((entry) => entry.county));
    expect(counties.size).toBe(17);
    expect(orCountyFilesForDate('2023-05-16')).toHaveLength(17);
    expect(orCountyFilesForDate('2025-05-20')).toHaveLength(15);

    // Every URL is unique HTTPS and never points to any unofficial press/radio site.
    const urls = OR_COUNTY_RESULT_FILES.map((entry) => entry.url);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls.every((url) => url.startsWith('https://'))).toBe(true);
    expect(urls.some((url) => isUnofficialOrNewsUrl(url))).toBe(false);

    const tillamook2023 = OR_COUNTY_RESULT_FILES.find(
      (entry) => entry.countyFips === '41057' && entry.date === '2023-05-16',
    );
    expect(tillamook2023).toMatchObject({
      county: 'Tillamook',
      form: 'web_text',
      excludeTwoYearTerms: true,
      url: 'https://www.tillamookcounty.gov/2571/2023-May-Special-Election',
    });

    const wheeler2025 = OR_COUNTY_RESULT_FILES.find(
      (entry) => entry.countyFips === '41069' && entry.date === '2025-05-20',
    );
    expect(wheeler2025?.landingUrl).toBe('https://www.wheelercountyoregon.com/past-elections');

    const wasco2023 = OR_COUNTY_RESULT_FILES.find(
      (entry) => entry.countyFips === '41065' && entry.date === '2023-05-16',
    );
    expect(wasco2023?.url).toBe(
      'https://www.wascocountyor.gov/document_center/Clerk/Elections/OR_Wasco_May16-2023_SpecialDistrict_OfficialCertified_Wasco.pdf',
    );

    // Shifted/scanned Coos 2025 and Washington 2023/2025 require printed vote totals.
    expect(
      OR_COUNTY_RESULT_FILES.filter((entry) => entry.requirePrintedTotal === true).map(
        (entry) => `${entry.countySlug}-${entry.date}`,
      ),
    ).toEqual(['coos-2025-05-20', 'washington-2023-05-16', 'washington-2025-05-20']);
  });

  it('normalizes Marion run-together position/term headings and extracts district labels', () => {
    expect(normalizeOrContestHeading('Stayton RFPD Director Position 14 Year Term')).toBe(
      'Stayton RFPD Director Position 1, 4 Year Term',
    );
    expect(normalizeOrContestHeading('Stayton RFPD Director Position 24-Year Term')).toBe(
      'Stayton RFPD Director Position 2, 4 Year Term',
    );
    expect(normalizeOrContestHeading('North Wasco SD 21 Zone 32 Year Term')).toBe(
      'North Wasco SD 21 Zone 3, 2 Year Term',
    );
    expect(extractOrDistrictLabel('Stayton RFPD Director Position 1, 4 Year Term')).toBe(
      'Position 1',
    );
    expect(extractOrDistrictLabel('North Wasco County School District 21, Zone 3')).toBe('Zone 3');
  });

  it('excludes Mount Angel RFPD (dissolving Dec 31, 2026), dissolved Wasco Columbia RFPD, measures, and No Candidate lines', () => {
    expect(isExcludedOrDistrict('Mount Angel Rural Fire Protection District Director, Pos 1')).toBe(
      true,
    );
    expect(isExcludedOrDistrict('Mt. Angel Fire District Position 3')).toBe(true);
    expect(isExcludedOrDistrict('Stayton Rural Fire Protection District Position 1')).toBe(false);
    expect(
      isExcludedOrDistrict('Columbia Rural Fire Protection District Position 1', '41065'),
    ).toBe(true);
    expect(
      isExcludedOrDistrict('Columbia Rural Fire Protection District Position 1', '41009'),
    ).toBe(false);

    const marionLines = [
      'Official Results',
      'Summary Results Report',
      'May 20, 2025',
      'Mount Angel Rural Fire Protection District, Position 1',
      'Vote For 1',
      'Fixture Excluded One 420 60.00%',
      'Fixture Excluded Two 280 40.00%',
      'Total Votes Cast 700',
      'Stayton Rural Fire Protection District Position 14 Year Term',
      'Vote For 1',
      'Fixture Stayton Winner 810 67.50%',
      'Fixture Stayton Challenger 390 32.50%',
      'Total Votes Cast 1,200',
      'Measure 24-501 Local Option Tax Levy',
      'Yes 600 55.00%',
      'No 490 45.00%',
      'Total Votes Cast 1,090',
      'Baker Rural Fire District Position 2',
      'Vote For 1',
      'No Candidate 0 0.00%',
      'Write-In Totals 12',
      'Total Votes Cast 12',
    ];

    const parsed = parseOrCountyCanvassLines(marionLines, {
      county: 'Marion',
      countyFips: '41047',
      electionDate: '2025-05-20',
      requirePrintedTotal: true,
    });

    expect(parsed.excludedDistricts).toBe(1);
    expect(parsed.skippedBallotQuestions).toBeGreaterThanOrEqual(1);
    expect(parsed.tallies.map((t) => t.contestName)).not.toContain(
      'Mount Angel Rural Fire Protection District, Position 1',
    );
    const stayton = parsed.tallies.find((t) => t.contestName.includes('Stayton'));
    expect(stayton).toMatchObject({
      contestName: 'Stayton Rural Fire Protection District Position 1, 4 Year Term',
      jurisdictionText: 'Marion County',
      districtText: 'Position 1',
      electionLabel: 'Regular District Election',
      candidates: [
        { name: 'Fixture Stayton Challenger', votes: 390, writeIn: false },
        { name: 'Fixture Stayton Winner', votes: 810, writeIn: false },
      ],
    });
    const noCand = parsed.tallies.find((t) => t.contestName.includes('Baker Rural Fire'));
    expect(noCand?.candidates).toEqual([]);
    expect(noCand?.writeInTotal).toBe(12);
  });

  it('withholds contests that fail arithmetic verification when requirePrintedTotal is true', () => {
    const shiftedLines = [
      'Official Final Results',
      'Summary Results Report',
      'May 20, 2025',
      'Baker Rural Fire Protection District Director, Position 1',
      'Vote For 1',
      'Fixture Good One 300 60.00%',
      'Fixture Good Two 200 40.00%',
      'Total Votes Cast 500',
      'Coos Bay School District 9 Director, Position 2',
      'Vote For 1',
      'Fixture Shifted One 300 60.00%',
      'Fixture Shifted Two 150 40.00%',
      'Total Votes Cast 500',
    ];

    const parsed = parseOrCountyCanvassLines(shiftedLines, {
      county: 'Coos',
      countyFips: '41011',
      electionDate: '2025-05-20',
      requirePrintedTotal: true,
    });

    expect(parsed.tallies).toHaveLength(1);
    expect(parsed.tallies[0]?.contestName).toContain('Baker Rural Fire');
    expect(parsed.withheld).toHaveLength(1);
    expect(parsed.withheld[0]?.verification).toBe('withheld_arithmetic_mismatch');
  });

  it('parses synthetic certified PDFs, rejects unofficial PDFs, and resolves county metadata', async () => {
    const officialPdf = await buildSyntheticPdf([
      'Official Results',
      'Summary Results Report',
      'May 16, 2023',
      'Stayton Rural Fire Protection District Position 14 Year Term',
      'Vote For 1',
      'Fixture Alpha 650 65.00%',
      'Fixture Beta 350 35.00%',
      'Total Votes Cast 1,000',
    ]);
    const unofficialPdf = await buildSyntheticPdf([
      'UNOFFICIAL ELECTION NIGHT RESULTS',
      'May 16, 2023',
      'Stayton Rural Fire Protection District, Position 1',
      'Fixture Alpha 650 65.00%',
      'Total Votes Cast 650',
    ]);

    const marionEntry = OR_COUNTY_RESULT_FILES.find(
      (e) => e.countyFips === '41047' && e.date === '2023-05-16',
    );
    expect(marionEntry).toBeDefined();
    if (marionEntry === undefined) throw new Error('missing Marion 2023 entry');
    const stored: StoredExport = {
      date: '2023-05-16',
      objectKey: `datasets/or-county-results-20230516/2026-12-26/${orCountyFileName(marionEntry)}`,
      url: marionEntry.url,
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-26T12:00:00.000Z',
    };

    expect(orCountyMetaFromStored(stored)).toEqual({
      county: 'Marion',
      countyFips: '41047',
      form: 'pdf_text',
      requirePrintedTotal: false,
      excludeTwoYearTerms: true,
    });
    expect(await orCountyResults.certifiedStored?.(stored, officialPdf)).toBe(true);
    expect(await orCountyResults.certifiedStored?.(stored, unofficialPdf)).toBe(false);

    const tallies = await orCountyResults.parseStored?.(stored, officialPdf);
    expect(tallies).toHaveLength(1);
    expect(tallies?.[0]).toMatchObject({
      contestName: 'Stayton Rural Fire Protection District Position 1, 4 Year Term',
      jurisdictionText: 'Marion County',
      districtText: 'Position 1',
    });

    await expect(orCountyResults.parseStored?.(stored, unofficialPdf)).rejects.toThrow(
      ResultsFormatError,
    );
    await expect(
      parseOrCountyCanvassPdf(new TextEncoder().encode('not a pdf'), { county: 'Marion' }),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('enforces county boundaries, refuses cross-county mismatches and Mount Angel RFPD, and maps OR special & school contests', () => {
    const makeTally = (
      contestName: string,
      jurisdictionText: string,
      districtText: string | null = null,
    ): ContestTally => ({
      contestName,
      jurisdictionText,
      districtText,
      partyText: null,
      electionLabel: 'Regular District Election',
      magnitude: 1,
      candidates: [
        { name: 'Fixture Winner', partyText: null, votes: 400, writeIn: false },
        { name: 'Fixture Runner', partyText: null, votes: 250, writeIn: false },
      ],
      writeInTotal: 5,
    });

    // In-county Marion fire district with Position 14 Year Term -> resolves to Position 1 seat.
    expect(
      resolveOrCounty(
        makeTally('Stayton Rural Fire Protection District Position 14 Year Term', 'Marion County'),
        '2025-05-20',
        'https://www.co.marion.or.us/results.pdf',
        PARSE,
        orCountyResults,
        INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'or-stayton-rfpd-pos-1',
      kind: 'general',
      party: null,
      electionKey: null,
    });

    // Mount Angel RFPD is ALWAYS refused even though its unit and office exist in Marion County.
    expect(
      resolveOrCounty(
        makeTally('Mount Angel Rural Fire Protection District, Position 1', 'Marion County'),
        '2023-05-16',
        'https://www.co.marion.or.us/results.pdf',
        PARSE,
        orCountyResults,
        INVENTORY,
      ),
    ).toBeNull();

    // Cross-county refusal: Columbia RFPD belongs only to Columbia County (41009), NEVER Wasco County (41065).
    expect(
      resolveOrCounty(
        makeTally('Columbia Rural Fire Protection District Director', 'Wasco County'),
        '2023-05-16',
        'https://www.wascocountyor.gov/results.pdf',
        PARSE,
        orCountyResults,
        INVENTORY,
      ),
    ).toBeNull();

    // Columbia RFPD in its own Columbia County resolves cleanly.
    expect(
      resolveOrCounty(
        makeTally('Columbia Rural Fire Protection District Director', 'Columbia County'),
        '2023-05-16',
        'https://www.columbiacountyor.gov/results.pdf',
        PARSE,
        orCountyResults,
        INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'or-columbia-rfpd-board',
      kind: 'general',
      party: null,
      electionKey: null,
    });

    // School district zoned seat in Wasco County resolves via resolveResultContest dispatch too.
    expect(
      resolveResultContest(
        'OR',
        makeTally('North Wasco County SD 21 Director, Zone 3', 'Wasco County', 'Zone 3'),
        '2023-05-16',
        'https://www.wascocountyor.gov/results.pdf',
        PARSE,
        orCountyResults,
        INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'or-north-wasco-sd-21-zone-3',
      kind: 'general',
      party: null,
      electionKey: null,
    });

    // Unexpired vacancy contest on a May district ballot resolves as special, not general.
    expect(
      resolveOrCounty(
        makeTally(
          'Baker Rural Fire Protection District Director (2-Year Unexpired Term)',
          'Baker County',
        ),
        '2025-05-20',
        'https://www1.bakercounty.org/results.pdf',
        PARSE,
        orCountyResults,
        INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'or-baker-rural-fire-board',
      kind: 'special',
      party: null,
      electionKey: null,
    });

    // Statutory odd-year May regular district calendar check.
    expect(kindFromDate('OR', '2023-05-16')).toBe('general');
    expect(kindFromDate('OR', '2025-05-20')).toBe('general');
    expect(kindFromDate('OR', '2024-05-21')).toBeNull();
  });

  it('seats May 2023 winners through June 30, 2027 and stacks May 2023 + May 2025 cohorts on a 5-seat fire board', () => {
    expect(orDistrictTermBounds('2023-05-16', 4)).toEqual({
      startsOn: '2023-07-01',
      endsOn: '2027-06-30',
      successorStartsOn: '2027-07-01',
    });
    expect(orDistrictTermBounds('2025-05-20', 4)).toEqual({
      startsOn: '2025-07-01',
      endsOn: '2029-06-30',
      successorStartsOn: '2029-07-01',
    });

    const bakerOffice: BOffice = BOfficeSchema.parse({
      source_key: 'or-baker-rural-fire-board',
      slug: 'or-baker-rural-fire-board',
      title: 'Baker Rural Fire Protection District Board of Directors',
      office_type_id: 'fire-district-board',
      jurisdiction_key: 'census:154595',
      district_key: 'census:154595',
      placeholder: false,
      seats: 5,
      body_size: 5,
      seats_up_next: null,
      vacant_seats_up_next: null,
      term_years: 4,
      term_limit_terms: null,
      partisan: false,
      party_selection: null,
      electorate: null,
      pay_annual_cents: null,
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_change_note: null,
      benefits: [],
      hours_per_week: null,
      full_time: null,
      meeting_times: [],
      fits_day_job: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
      eligibility: [],
      field_meta: {},
    });

    const may2023Result: BResult = BResultSchema.parse({
      source_key: 'or-baker-rural-fire-board|2023-05-16|general|',
      office_key: 'or-baker-rural-fire-board',
      election_key: null,
      election_date: '2023-05-16',
      kind: 'general',
      party: null,
      turnout_class: 'spring_local',
      total_votes: 1500,
      winner_votes: 520,
      margin_votes: 80,
      contested: true,
      candidates: [
        { name: 'Alice Cedar', party: null, votes: 520, winner: true },
        { name: 'Brian Alder', party: null, votes: 490, winner: true },
        { name: 'Carol Spruce', party: null, votes: 440, winner: true },
        { name: 'David Hemlock', party: null, votes: 50, winner: false },
      ],
      certified: true,
      source_url: 'https://www1.bakercounty.org/results-2023.pdf',
      checked_at: '2026-12-26T12:00:00.000Z',
    });

    const may2025Result: BResult = BResultSchema.parse({
      source_key: 'or-baker-rural-fire-board|2025-05-20|general|',
      office_key: 'or-baker-rural-fire-board',
      election_key: null,
      election_date: '2025-05-20',
      kind: 'general',
      party: null,
      turnout_class: 'spring_local',
      total_votes: 1000,
      winner_votes: 550,
      margin_votes: 100,
      contested: true,
      candidates: [
        { name: 'Elena Maple', party: null, votes: 550, winner: true },
        { name: 'Frank Birch', party: null, votes: 450, winner: true },
      ],
      certified: true,
      source_url: 'https://www1.bakercounty.org/results-2025.pdf',
      checked_at: '2026-12-26T12:00:00.000Z',
    });

    // Active on Dec 26, 2026 and on June 30, 2027 (final day of May 2023 term); expired July 1, 2027.
    expect(
      seatClaim(
        may2023Result,
        [may2025Result, may2023Result],
        OR_DISTRICT_TERM_START,
        4,
        '2026-12-26',
      ),
    ).toEqual({
      state: 'seated',
      from: '2023-07-01',
      to: '2027-07-01',
      basis: 'cited_term_start',
    });
    expect(
      seatClaim(
        may2023Result,
        [may2025Result, may2023Result],
        OR_DISTRICT_TERM_START,
        4,
        '2027-06-30',
      ),
    ).toMatchObject({ state: 'seated', from: '2023-07-01', to: '2027-07-01' });
    expect(
      seatClaim(
        may2023Result,
        [may2025Result, may2023Result],
        OR_DISTRICT_TERM_START,
        4,
        '2027-07-01',
      ),
    ).toEqual({ state: 'expired' });

    // Stacking May 2023 (3 seats) + May 2025 (2 seats) fills all 5 Baker Rural Fire seats.
    const derived = deriveHolders({
      today: '2026-12-26',
      state: 'OR',
      offices: [bakerOffice],
      termStarts: new Map([['or-baker-rural-fire-board', OR_DISTRICT_TERM_START]]),
      results: [may2023Result, may2025Result],
      resultsCheckedAt: '2026-12-26T12:00:00.000Z',
      datasetOf: () => OR_COUNTY_RESULTS_SOURCE_ID,
      holders: [],
      people: new Map(),
    });
    expect(derived.officeholders).toHaveLength(5);
    const seated2023 = derived.officeholders.filter((h) => h.since === '2023-07-01');
    const seated2025 = derived.officeholders.filter((h) => h.since === '2025-07-01');
    expect(seated2023).toHaveLength(3);
    expect(seated2025).toHaveLength(2);
    expect(seated2023.every((h) => h.term_end === '2027-07-01')).toBe(true);
    expect(seated2025.every((h) => h.term_end === '2029-07-01')).toBe(true);
  });

  it('runs end-to-end through runStateResults with multi-county aggregation and Mount Angel exclusion', async () => {
    const bucket: DataBucket = createMemoryBucket();
    const putPdf = async (
      date: '2023-05-16' | '2025-05-20',
      countyFips: string,
      lines: readonly string[],
    ): Promise<void> => {
      const entry = OR_COUNTY_RESULT_FILES.find(
        (e) => e.countyFips === countyFips && e.date === date,
      );
      if (entry === undefined) throw new Error(`missing entry ${countyFips} ${date}`);
      const bytes = await buildSyntheticPdf(lines);
      const key = exportKey(orCountyResults, date, '2026-12-26', orCountyFileName(entry));
      const written = await bucket.putBytes(key, bytes, 'application/pdf');
      await bucket.putJson(
        `${key}.json`,
        {
          url: entry.url,
          fetched_at: '2026-12-26T12:00:00.000Z',
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };

    // Marion 2023: Stayton RFPD Position 1 + excluded Mount Angel RFPD.
    await putPdf('2023-05-16', '41047', [
      'Official Results',
      'Summary Results Report',
      'May 16, 2023',
      'Stayton Rural Fire Protection District Position 14 Year Term',
      'Vote For 1',
      'Fixture Marion Winner 500 62.50%',
      'Fixture Marion Runner 300 37.50%',
      'Total Votes Cast 800',
      'Mount Angel Rural Fire Protection District Position 1',
      'Vote For 1',
      'Fixture Dissolving One 250 100.00%',
      'Total Votes Cast 250',
    ]);

    // Cross-county Sherman County School District (spans Sherman 41055 + Wasco 41065):
    // First store only Wasco (41065) -> must stay withheld until Sherman (41055) also reports.
    await putPdf('2023-05-16', '41065', [
      'Official Certified Results',
      'Summary Results Report',
      'May 16, 2023',
      'Sherman County School District Director',
      'Vote For 1',
      'Fixture Cross Alpha 120 60.00%',
      'Fixture Cross Beta 80 40.00%',
      'Total Votes Cast 200',
      'Columbia Rural Fire Protection District Position 1',
      'Vote For 1',
      'Fixture Dissolved Wasco 90 100.00%',
      'Total Votes Cast 90',
    ]);

    const noopFetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' }),
      download: () => Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' }),
      stream: () => Promise.reject(new Error('unused')),
    };
    const captured = captureLogger();
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-26T18:00:00.000Z'),
      bucket,
      fetcher: noopFetcher,
      log: captured.log,
    });

    const partialOutcome = await runStateResults(ctx, 'OR', {
      parseContext: PARSE,
      certificationByElectionKey: new Map(),
      inventory: INVENTORY,
      sources: [{ ...orCountyResults, backfillListedDates: false, expectedExportUrls: undefined }],
    });
    // Stayton seats; Mount Angel and dissolved Wasco Columbia RFPD are absent; cross-county Sherman SD is withheld.
    expect(partialOutcome.rows.map((r) => [r.source_key, r.certified])).toEqual([
      ['or-stayton-rfpd-pos-1|2023-05-16|general|', true],
    ]);

    // Now add Sherman County's slice (41055) -> CrossCountyContestAggregator sums both counties (Beta wins overall!).
    await putPdf('2023-05-16', '41055', [
      'Official Certified Results',
      'Summary Results Report',
      'May 16, 2023',
      'Sherman County School District Director',
      'Vote For 1',
      'Fixture Cross Alpha 100 25.00%',
      'Fixture Cross Beta 300 75.00%',
      'Total Votes Cast 400',
    ]);

    const fullOutcome = await runStateResults(ctx, 'OR', {
      parseContext: PARSE,
      certificationByElectionKey: new Map(),
      inventory: INVENTORY,
      sources: [{ ...orCountyResults, backfillListedDates: false, expectedExportUrls: undefined }],
    });
    const shermanRow = fullOutcome.rows.find(
      (r) => r.source_key === 'or-sherman-county-sd-board|2023-05-16|general|',
    );
    expect(shermanRow).toBeDefined();
    expect(shermanRow?.certified).toBe(true);
    expect(shermanRow?.total_votes).toBe(600);
    expect(shermanRow?.candidates?.find((c) => c.winner)?.name).toBe('Fixture Cross Beta');
    expect(shermanRow?.candidates?.find((c) => c.winner)?.votes).toBe(380);
  });

  it('parses Wheeler County May 2025 & May 2023 signed abstracts and Tillamook May 2023 web text excluding 2-year terms', async () => {
    const fixturesDir = join(import.meta.dirname, '__fixtures__', 'or-county');

    // Wheeler May 2025 signed abstract
    const wheeler2025Sample = await readSavedSample(
      join(fixturesDir, 'wheeler-may-2025-abstract.txt'),
    );
    const wheeler2025Lines = Buffer.from(wheeler2025Sample.bytes).toString('utf8').split(/\r?\n/u);
    const wheeler2025 = parseWheelerAbstractLines(wheeler2025Lines, {
      electionDate: '2025-05-20',
      requireExplicitCertification: true,
    });
    expect(wheeler2025.county).toBe('Wheeler County');
    expect(wheeler2025.countyFips).toBe('41069');
    expect(wheeler2025.tallies).toHaveLength(5);

    // Wheeler May 2023 signed abstract: drops 2-year term and empty No Candidate Filed seats
    const wheeler2023Sample = await readSavedSample(
      join(fixturesDir, 'wheeler-may-2023-abstract.txt'),
    );
    const wheeler2023Lines = Buffer.from(wheeler2023Sample.bytes).toString('utf8').split(/\r?\n/u);
    const wheeler2023 = parseWheelerAbstractLines(wheeler2023Lines, {
      electionDate: '2023-05-16',
      requireExplicitCertification: true,
    });
    expect(wheeler2023.excludedShortTerms).toBe(1);
    expect(wheeler2023.tallies).toHaveLength(2);
    expect(wheeler2023.tallies.some((t) => t.contestName.includes('Position 5'))).toBe(false);

    // Tillamook May 2023 official web text: strictly excludes all 2-year terms (expired 2025)
    expect(isTwoYearTermHeading('Tillamook Fire District, Position 4, 2 Year Term')).toBe(true);
    expect(isTwoYearTermHeading('Neah-Kah-Nie School District 56, Zone 2, Two-Year Term')).toBe(
      true,
    );
    expect(isTwoYearTermHeading('Port of Garibaldi, Position 2, 4-Year Term')).toBe(false);

    const tillamookSample = await readSavedSample(join(fixturesDir, 'tillamook-may-2023-web.html'));
    const tillamookHtml = Buffer.from(tillamookSample.bytes).toString('utf8');
    const tillamook = parseTillamookWebResultsHtml(tillamookHtml, {
      requireExplicitCertification: true,
    });
    expect(tillamook.county).toBe('Tillamook County');
    expect(tillamook.countyFips).toBe('41057');
    expect(tillamook.excludedShortTerms).toBe(2);
    expect(tillamook.tallies.map((t) => t.contestName)).toEqual([
      'Clatsop County Fire District 1, Position 1, 4 Year Term',
      'Port of Garibaldi, Position 2, 4-Year Term',
      'Tillamook Fire District, Position 1, 4 Year Term',
      'Tillamook School District 9, Position 3, 4 Year Term',
    ]);

    // Stored web_text export parses through orCountyResults.parseStored and certifiedStored
    const tillamookEntry = OR_COUNTY_RESULT_FILES.find((e) => e.countyFips === '41057');
    if (tillamookEntry === undefined) throw new Error('missing Tillamook entry');
    expect(orCountyFileName(tillamookEntry)).toBe('41057-tillamook-2023-05-16.html');
    const storedTillamook: StoredExport = {
      date: '2023-05-16',
      objectKey: `datasets/or-county-results-20230516/2026-12-29/${orCountyFileName(tillamookEntry)}`,
      url: tillamookEntry.url,
      sha256: 'b'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-29T12:00:00.000Z',
    };
    expect(await orCountyResults.certifiedStored?.(storedTillamook, tillamookSample.bytes)).toBe(
      true,
    );
    const storedTallies = await orCountyResults.parseStored?.(
      storedTillamook,
      tillamookSample.bytes,
    );
    expect(storedTallies).toHaveLength(4);
  });

  it('strictly guards unofficial Oregon news-site counts and lets newer official pages or votes supersede May 2023', async () => {
    // Five counties totaling 135 news-only seats stay held without an official second proof.
    expect(Object.values(OR_NEWS_ONLY_HELD_COUNTIES).reduce((a, b) => a + b, 0)).toBe(135);
    expect(Object.keys(OR_NEWS_ONLY_HELD_COUNTIES).sort()).toEqual([
      'Douglas',
      'Harney',
      'Jefferson',
      'Morrow',
      'Wallowa',
    ]);

    for (const newsUrl of [
      'https://elkhornmediagroup.com/wallowa-county-election-results-may-20-2025/',
      'https://www.btimesherald.com/2023/05/24/special-election-results/',
      'https://www.nrtoday.com/news/unofficial-final-results-for-may-special-district-elections/article_123.html',
      'https://kqennewsradio.com/2025/05/21/may-special-districts-election-preliminary-results/',
      'https://madraspioneer.com/?p=238',
    ]) {
      expect(isUnofficialOrNewsUrl(newsUrl), newsUrl).toBe(true);
      expect(
        evaluateOrPreliminaryNewsResult({ sourceUrl: newsUrl, hasOfficialSecondProof: false }),
      ).toEqual({
        accepted: false,
        reason: 'unofficial_news_requires_official_second_proof',
      });
      expect(
        evaluateOrPreliminaryNewsResult({ sourceUrl: newsUrl, hasOfficialSecondProof: true }),
      ).toEqual({
        accepted: true,
        reason: 'corroborated_by_official',
      });
    }

    // Stored export from a news host is rejected outright by orCountyResults
    const badNewsStored: StoredExport = {
      date: '2025-05-20',
      objectKey: 'datasets/or-county-results-20250520/2026-12-29/41063-wallowa-2025-05-20.html',
      url: 'https://elkhornmediagroup.com/wallowa-county-election-results-may-20-2025/',
      sha256: 'c'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-29T12:00:00.000Z',
    };
    expect(await orCountyResults.certifiedStored?.(badNewsStored, new Uint8Array())).toBe(false);
    await expect(orCountyResults.parseStored?.(badNewsStored, new Uint8Array())).rejects.toThrow(
      ResultsFormatError,
    );

    // Newer official board page or newer May 2025 election supersedes a May 2023 vote.
    expect(
      shouldOrElectionResultStand({
        electionDate: '2023-05-16',
        newerOfficialPageAsOf: '2026-12-29',
      }),
    ).toBe(false);
    expect(
      shouldOrElectionResultStand({
        electionDate: '2023-05-16',
        newerElectionDate: '2025-05-20',
      }),
    ).toBe(false);
    expect(
      shouldOrElectionResultStand({
        electionDate: '2025-05-20',
        newerOfficialPageAsOf: null,
        newerElectionDate: null,
      }),
    ).toBe(true);
  });

  it('defaults excludeTwoYearTerms to true for Marion 2023 and all 2023 county exports while keeping 2025 2-year seats', async () => {
    const marion2023 = OR_COUNTY_RESULT_FILES.find(
      (f) => f.county === 'Marion' && f.date === '2023-05-16',
    );
    const marion2025 = OR_COUNTY_RESULT_FILES.find(
      (f) => f.county === 'Marion' && f.date === '2025-05-20',
    );
    expect(marion2023).toBeDefined();
    expect(marion2025).toBeDefined();
    if (!marion2023 || !marion2025) return;

    const stored2023: StoredExport = {
      date: '2023-05-16',
      objectKey: 'datasets/or-county-results-20230516/2026-12-29/41047-marion-2023-05-16.pdf',
      url: marion2023.url,
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-29T12:00:00.000Z',
    };
    const stored2025: StoredExport = {
      date: '2025-05-20',
      objectKey: 'datasets/or-county-results-20250520/2026-12-29/41047-marion-2025-05-20.pdf',
      url: marion2025.url,
      sha256: 'b'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-29T12:00:00.000Z',
    };

    expect(orCountyMetaFromStored(stored2023)?.excludeTwoYearTerms).toBe(true);
    expect(orCountyMetaFromStored(stored2025)?.excludeTwoYearTerms).toBe(false);
    // Fallback lookup by FIPS objectKey also excludes 2-year terms for 2023 exports.
    expect(
      orCountyMetaFromStored({
        ...stored2023,
        url: 'https://www.co.marion.or.us/fallback-2023.pdf',
      })?.excludeTwoYearTerms,
    ).toBe(true);

    // End-to-end parseStored on a Marion 2023 PDF drops the expired 2-year seat and keeps the 4-year seat.
    const pdf = await buildSyntheticPdf([
      'Official Cumulative Results',
      'Stayton Rural Fire Protection District, Position 1, 4 Year Term',
      'Vote for 1',
      'Morgan Ellis 612',
      'Total Votes 612',
      'Stayton Rural Fire Protection District, Position 2, 2 Year Unexpired Term',
      'Vote for 1',
      'Jordan Rivera 540',
      'Total Votes 540',
    ]);
    const tallies = (await orCountyResults.parseStored?.(stored2023, pdf)) ?? [];
    expect(tallies.map((t) => t.contestName)).toEqual([
      'Stayton Rural Fire Protection District, Position 1, 4 Year Term',
    ]);
  });

  it('strips trailing ballot-count noise from Oregon county contest headings', () => {
    expect(
      normalizeOrContestHeading(
        'Stayton Rural Fire Protection District Director, Position 1 937 ballots (0 over voted ballots, 0 under voted ballots)',
      ),
    ).toBe('Stayton Rural Fire Protection District Director, Position 1');
    expect(
      normalizeOrContestHeading('Port of Garibaldi Commissioner, Position 2 1,245 ballots cast'),
    ).toBe('Port of Garibaldi Commissioner, Position 2');
  });
});
