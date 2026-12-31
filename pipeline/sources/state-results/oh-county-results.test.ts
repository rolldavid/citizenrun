import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { PipelineEnv } from '../../env.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { loadSources } from '../../lib/data-files.ts';
import { tallyToResult } from './aggregate.ts';
import { resolveResultContest } from './contest.ts';
import type { InventoryResolveContext } from './contest.ts';
import { STATE_RESULTS_SOURCES, runStateResults } from './index.ts';
import {
  OH_CLOSED_RESULT_COUNTIES,
  OH_COUNTY_RESULT_CATALOG,
  OH_PUBLISHABLE_COUNTY_CATALOG,
  OH_SCANNED_COUNTY_CATALOG,
  OH_XML_COUNTY_CATALOG,
  isOhCatalogEntryPublishable,
} from './oh-county-catalog.ts';
import {
  OH_2023_ACTIVE_COUNTY_SOURCES,
  OH_2023_COUNTY_SOURCES,
  OH_2023_ELECTION_DATE,
  OH_2023_FISCAL_OFFICER_TERM,
  OH_2023_FOUR_YEAR_TERM,
  isOh2023ExpiredTermContest,
  isOhNonCandidateLabel,
  oh2023CountyByStored,
  oh2023CountyFileName,
  oh2023LocalTermWindow,
  ohCountyResults,
  parseOhCountyPdf,
  parseOhCountyPdfLines,
  parseOhCountySmartResultsXml,
  resolveOhCounty,
} from './oh-county-results.ts';
import { ExportSidecarSchema, exportKey } from './store.ts';
import type { ContestTally, StoredExport } from './types.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'oh-2023-fixture',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const OFFLINE_404_FETCHER: Fetcher = {
  fetch: () => Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' }),
  download: () => Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' }),
  stream: () => Promise.reject(new Error('unexpected network stream')),
};

const FIXTURE_UNITS: InventoryResolveContext['units'] = [
  {
    key: 'census:390017',
    kind: 'county',
    name: 'Butler County',
    folded: 'butler county',
    countyGeoids: ['39017'],
    active: true,
  },
  {
    key: 'census:390029',
    kind: 'county',
    name: 'Columbiana County',
    folded: 'columbiana county',
    countyGeoids: ['39029'],
    active: true,
  },
  {
    key: 'census:390049',
    kind: 'county',
    name: 'Franklin County',
    folded: 'franklin county',
    countyGeoids: ['39049'],
    active: true,
  },
  {
    key: 'census:390135',
    kind: 'county',
    name: 'Preble County',
    folded: 'preble county',
    countyGeoids: ['39135'],
    active: true,
  },
  {
    key: 'census:390151',
    kind: 'county',
    name: 'Stark County',
    folded: 'stark county',
    countyGeoids: ['39151'],
    active: true,
  },
  {
    key: 'census:390167',
    kind: 'county',
    name: 'Washington County',
    folded: 'washington county',
    countyGeoids: ['39167'],
    active: true,
  },
  // Single-county cities, villages, and same-name townships in distinct counties
  {
    key: 'census:391001',
    kind: 'city',
    name: 'Marietta city',
    folded: 'marietta city',
    countyGeoids: ['39167'],
    active: true,
  },
  {
    key: 'census:391002',
    kind: 'city',
    name: 'Lisbon village',
    folded: 'lisbon village',
    countyGeoids: ['39029'],
    active: true,
  },
  {
    key: 'census:391003',
    kind: 'township',
    name: 'Washington township',
    folded: 'washington township',
    countyGeoids: ['39049'],
    active: true,
  },
  {
    key: 'census:391004',
    kind: 'township',
    name: 'Washington township',
    folded: 'washington township',
    countyGeoids: ['39151'],
    active: true,
  },
  // Multi-county village spanning Butler (39017) and Preble (39135)
  {
    key: 'census:391005',
    kind: 'city',
    name: 'College Corner village',
    folded: 'college corner village',
    countyGeoids: ['39017', '39135'],
    active: true,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-26',
  checkedAt: '2026-12-26T00:00:00Z',
  state: 'OH',
  jurisdictions: [
    { key: 'state:OH', kind: 'state', name: 'Ohio', parentKey: null },
    { key: 'census:390049', kind: 'county', name: 'Franklin County', parentKey: null },
    { key: 'census:391001', kind: 'city', name: 'Marietta city', parentKey: null },
    { key: 'census:391002', kind: 'city', name: 'Lisbon village', parentKey: null },
    { key: 'census:391003', kind: 'township', name: 'Washington township', parentKey: null },
    { key: 'census:391004', kind: 'township', name: 'Washington township', parentKey: null },
    { key: 'census:391005', kind: 'city', name: 'College Corner village', parentKey: null },
  ],
  districts: [],
  offices: [
    {
      slug: 'oh-gov',
      title: 'Governor of Ohio',
      jurisdictionKey: 'state:OH',
      districtKey: 'tiger:state:39',
      officeTypeId: 'governor',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'oh-marietta-mayor',
      title: 'Marietta city Mayor',
      jurisdictionKey: 'census:391001',
      districtKey: 'census:391001',
      officeTypeId: 'mayor',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'oh-marietta-council-w2',
      title: 'Marietta city Council, Ward 2',
      jurisdictionKey: 'census:391001',
      districtKey: 'parent_fallback:census:391001:ward-2',
      officeTypeId: 'city-council',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'oh-lisbon-mayor',
      title: 'Lisbon village Mayor',
      jurisdictionKey: 'census:391002',
      districtKey: 'census:391002',
      officeTypeId: 'mayor',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'oh-lisbon-council',
      title: 'Lisbon village Council',
      jurisdictionKey: 'census:391002',
      districtKey: 'census:391002',
      officeTypeId: 'city-council',
      seats: 6,
      placeholder: false,
    },
    {
      slug: 'oh-franklin-wash-twp-trustee',
      title: 'Washington township Board of Trustees',
      jurisdictionKey: 'census:391003',
      districtKey: 'census:391003',
      officeTypeId: 'township-board',
      seats: 3,
      placeholder: false,
    },
    {
      slug: 'oh-franklin-wash-twp-fo',
      title: 'Washington township Fiscal Officer',
      jurisdictionKey: 'census:391003',
      districtKey: 'census:391003',
      officeTypeId: 'township-officer',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'oh-stark-wash-twp-trustee',
      title: 'Washington township Board of Trustees',
      jurisdictionKey: 'census:391004',
      districtKey: 'census:391004',
      officeTypeId: 'township-board',
      seats: 3,
      placeholder: false,
    },
    {
      slug: 'oh-college-corner-mayor',
      title: 'College Corner village Mayor',
      jurisdictionKey: 'census:391005',
      districtKey: 'census:391005',
      officeTypeId: 'mayor',
      seats: 1,
      placeholder: false,
    },
  ],
  elections: [],
  tracks: [],
  officeholders: [],
};

const INVENTORY: InventoryResolveContext = {
  rules: [],
  units: FIXTURE_UNITS,
  offices: [],
};

function requireCounty(slug: string) {
  const found = OH_2023_COUNTY_SOURCES.find((c) => c.slug === slug);
  if (found === undefined) {
    throw new Error(`Missing OH 2023 county fixture: ${slug}`);
  }
  return found;
}

describe('oh-county-results registry and source registration', () => {
  it('registers all 35 Ohio 2023 county sources, skips image-only Champaign scan, and enforces countyScoped', async () => {
    expect(OH_2023_COUNTY_SOURCES).toHaveLength(35);
    expect(OH_2023_ACTIVE_COUNTY_SOURCES).toHaveLength(34);

    // 7 county-hosted PDFs + 6 SmartResults XML + 22 state-host BOE PDFs (21 active + 1 scan)
    expect(OH_2023_COUNTY_SOURCES.filter((c) => c.format === 'county_pdf')).toHaveLength(7);
    expect(OH_2023_COUNTY_SOURCES.filter((c) => c.format === 'smartresults_xml')).toHaveLength(6);
    expect(
      OH_2023_COUNTY_SOURCES.filter((c) => c.format === 'boe_pdf' || c.format === 'scan'),
    ).toHaveLength(22);

    const champaign = OH_2023_COUNTY_SOURCES.find((c) => c.slug === 'champaign');
    expect(champaign?.skipReason).toBe('image_only_scan');
    expect(OH_2023_ACTIVE_COUNTY_SOURCES.some((c) => c.slug === 'champaign')).toBe(false);

    // Verify shared boe.ohio.gov/<county>/c/elecres/20231107results.pdf pattern across all 22 BOE rows
    for (const entry of OH_2023_COUNTY_SOURCES.filter(
      (c) => c.format === 'boe_pdf' || c.format === 'scan',
    )) {
      expect(entry.url).toBe(
        `https://www.boe.ohio.gov/${entry.slug}/c/elecres/20231107results.pdf`,
      );
    }

    // Cuyahoga and Lucas are election-night snapshots and must never certify
    expect(OH_2023_COUNTY_SOURCES.filter((c) => c.electionNightOnly).map((c) => c.slug)).toEqual([
      'cuyahoga',
      'lucas',
    ]);

    // Every FIPS code and URL is unique
    expect(new Set(OH_2023_COUNTY_SOURCES.map((c) => c.countyFips)).size).toBe(35);
    expect(new Set(OH_2023_COUNTY_SOURCES.map((c) => c.url)).size).toBe(35);

    // Registered cleanly on STATE_RESULTS_SOURCES.OH and data/sources.yaml
    expect(ohCountyResults.countyScoped).toBe(true);
    expect(ohCountyResults.severalPerDate).toBe(true);
    expect(await ohCountyResults.listDates({} as never)).toEqual([OH_2023_ELECTION_DATE]);
    expect(ohCountyResults.expectedExportUrls?.(OH_2023_ELECTION_DATE)).toHaveLength(34);
    expect(ohCountyResults.expectedExportUrls?.('2025-11-04')).toEqual([]);

    expect(STATE_RESULTS_SOURCES.OH?.map((s) => s.id)).toEqual([
      'oh-sos-results',
      'oh-county-results',
      'oh-county-canvass',
      'enhanced-voting',
    ]);

    const sourceEntry = (await loadSources()).find((s) => s.id === 'oh-county-results');
    expect(sourceEntry).toMatchObject({
      state: 'OH',
      results_host: true,
      cadence: 'on_publication',
    });
  });

  it('builds FIPS-prefixed file names and resolves counties from stored exports', () => {
    const columbiana = requireCounty('columbiana');
    const stark = requireCounty('stark');
    expect(oh2023CountyFileName(columbiana)).toBe('39029-columbiana-2023-11-07.pdf');
    expect(oh2023CountyFileName(stark)).toBe('39151-stark-2023-11-07.xml');

    expect(
      oh2023CountyByStored({
        url: columbiana.url,
        objectKey: 'datasets/oh-county-results-20231107/2026-12-26/39029-columbiana-2023-11-07.pdf',
      })?.county,
    ).toBe('Columbiana County');
    expect(
      oh2023CountyByStored({
        url: 'https://example.invalid/custom.pdf',
        objectKey: 'datasets/oh-county-results-20231107/2026-12-26/39151-stark-2023-11-07.xml',
      })?.county,
    ).toBe('Stark County');
  });

  it('classifies 2023 four-year terms (2024-01-01 to 2027-12-31) and rejects expired 2-year terms', () => {
    expect(oh2023LocalTermWindow('Lisbon Village Council')).toEqual(OH_2023_FOUR_YEAR_TERM);
    expect(oh2023LocalTermWindow('Mayor - City of Marietta')).toEqual(OH_2023_FOUR_YEAR_TERM);
    expect(oh2023LocalTermWindow('Washington Township Fiscal Officer')).toEqual(
      OH_2023_FISCAL_OFFICER_TERM,
    );
    expect(isOh2023ExpiredTermContest('City of Marietta Council Ward 2 2-Year Term')).toBe(true);
    expect(
      isOh2023ExpiredTermContest('Village of Lisbon Council Unexpired Term Ending 12/31/2025'),
    ).toBe(true);
    expect(oh2023LocalTermWindow('City of Marietta Council Ward 2 2-Year Term')).toBeNull();
    expect(
      isOh2023ExpiredTermContest('Village of Lisbon Council Unexpired Term Ending 12/31/2027'),
    ).toBe(false);
  });
});

describe('oh-county-results PDF and SmartResults XML parsing', () => {
  it('parses Ohio county PDF lines with exact Vote For, skips levies/placeholders, deduplicates copies, and reconciles totals', () => {
    const reportLines = [
      'Official Canvass — Summary Results Report',
      'Columbiana County — November 7, 2023 General Election',
      'Mayor - Village of Lisbon',
      'Vote For 1',
      'Morgan Ellis 612 60.00%',
      'Jordan Hayes 408 40.00%',
      'Total Votes Cast 1,020',
      'Member of Council - Village of Lisbon',
      'Vote For Four',
      'Avery Parker 540',
      'Taylor Quinn 515',
      'Casey Rowan 490',
      'Riley Mercer 470',
      'Drew Vance 310',
      'Write-In Totals 25',
      'Total Votes Cast 2,350',
      'Village of Lisbon Clerk-Treasurer',
      'Vote For 1',
      'No Valid Petition Filed 0',
      'Total Votes Cast 0',
      'Proposed Tax Levy (Renewal) — Village of Lisbon Fire',
      'Vote For 1',
      'For the Tax Levy 780 65.00%',
      'Against the Tax Levy 420 35.00%',
      'Total Votes Cast 1,200',
      'Corrupted Contest',
      'Vote For 1',
      'Sam Reed 100',
      'Total Votes Cast 999',
    ];

    // Repeat the report twice to simulate Scioto-style duplicate report PDFs.
    const parsed = parseOhCountyPdfLines([...reportLines, ...reportLines], {
      county: 'Columbiana County',
    });

    expect(parsed.official).toBe(true);
    expect(parsed.skippedIssues).toBe(2);
    expect(parsed.skippedNonCandidates).toBe(2);
    expect(parsed.deduplicatedContests).toBe(2);
    expect(parsed.failedTotalCheck).toBe(2);
    expect(parsed.tallies).toHaveLength(2);

    const mayor = parsed.tallies.find((t) => t.contestName === 'Mayor - Village of Lisbon');
    expect(mayor).toMatchObject({
      jurisdictionText: 'Columbiana County',
      magnitude: 1,
      writeInTotal: 0,
      candidates: [
        { name: 'Jordan Hayes', partyText: null, votes: 408, writeIn: false },
        { name: 'Morgan Ellis', partyText: null, votes: 612, writeIn: false },
      ],
    });

    const council = parsed.tallies.find(
      (t) => t.contestName === 'Member of Council - Village of Lisbon',
    );
    expect(council?.magnitude).toBe(4);
    expect(council?.writeInTotal).toBe(25);
    expect(council?.candidates).toHaveLength(5);

    // Non-candidate placeholders are strictly refused
    for (const label of [
      'No Valid Petition Filed',
      'No Candidate Filed',
      'No Petition Filed',
      'None Filed',
    ]) {
      expect(isOhNonCandidateLabel(label), label).toBe(true);
    }
    expect(isOhNonCandidateLabel('Morgan Ellis')).toBe(false);
  });

  it('refuses UNOFFICIAL PDF certification and handles write-in-only contests cleanly', () => {
    const parsed = parseOhCountyPdfLines(
      [
        'UNOFFICIAL ELECTION RESULTS',
        'Washington Township Trustee',
        'Vote For 2',
        'Write-In Totals 45',
        'Total Votes Cast 45',
      ],
      { county: 'Franklin County' },
    );
    expect(parsed.official).toBe(false);
    expect(parsed.tallies).toHaveLength(1);
    expect(parsed.tallies[0]?.candidates).toEqual([]);
    expect(parsed.tallies[0]?.writeInTotal).toBe(45);
  });

  it('parses Ohio liveresults SmartResults XML and holds Cuyahoga/Lucas election-night files uncertified', async () => {
    const xmlFixture = `<?xml version="1.0" encoding="utf-8"?>
<ElectionResult
  ElectionName="November 7, 2023 General Election"
  ElectionDate="2023-11-07"
  GeneratedDate="2023-11-28T15:00:00Z"
  ResultsStatus="Official Final Results"
  IsOfficial="true">
  <Contests>
    <Contest Name="Washington Township Trustee" NumPositions="2">
      <Candidates>
        <Candidate Name="Alex Mercer" Party="NP" TotalVotes="1420" IsWriteIn="false" />
        <Candidate Name="Jordan Brooks" Party="NP" TotalVotes="1310" IsWriteIn="false" />
        <Candidate Name="Taylor Quinn" Party="NP" TotalVotes="890" IsWriteIn="false" />
        <Candidate Name="Write-In" Party="" TotalVotes="12" IsWriteIn="true" />
      </Candidates>
    </Contest>
    <Contest Name="Village of Minerva Clerk" NumPositions="1">
      <Candidates>
        <Candidate Name="No Valid Petition Filed" Party="NP" TotalVotes="0" IsWriteIn="false" />
        <Candidate Name="No Filing" Party="NP" TotalVotes="0" IsWriteIn="false" />
      </Candidates>
    </Contest>
    <Contest Name="Issue 1 State Constitutional Amendment" NumPositions="1">
      <Candidates>
        <Candidate Name="Yes" TotalVotes="5000" />
        <Candidate Name="No" TotalVotes="4000" />
      </Candidates>
    </Contest>
  </Contests>
</ElectionResult>`;

    const bytes = new TextEncoder().encode(xmlFixture);
    const starkEntry = requireCounty('stark');
    const cuyahogaEntry = requireCounty('cuyahoga');
    const lucasEntry = requireCounty('lucas');

    const starkParsed = parseOhCountySmartResultsXml(bytes, { county: starkEntry.county });
    expect(starkParsed.official).toBe(true);
    expect(starkParsed.skippedIssues).toBe(1);
    expect(starkParsed.tallies).toHaveLength(1);
    expect(
      starkParsed.tallies.find((t) => t.contestName === 'Village of Minerva Clerk'),
    ).toBeUndefined();
    expect(starkParsed.tallies[0]).toMatchObject({
      contestName: 'Washington Township Trustee',
      jurisdictionText: 'Stark County',
      magnitude: 2,
      writeInTotal: 12,
    });

    const mkStored = (entry: (typeof OH_2023_COUNTY_SOURCES)[number]): StoredExport => ({
      date: OH_2023_ELECTION_DATE,
      objectKey: `datasets/oh-county-results-20231107/2026-12-26/${oh2023CountyFileName(entry)}`,
      url: entry.url,
      sha256: '0'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-26T12:00:00Z',
    });

    // Stark is official; Cuyahoga and Lucas stay uncertified even if XML carries Official banner
    expect(await ohCountyResults.certifiedStored?.(mkStored(starkEntry), bytes)).toBe(true);
    expect(await ohCountyResults.certifiedStored?.(mkStored(cuyahogaEntry), bytes)).toBe(false);
    expect(await ohCountyResults.certifiedStored?.(mkStored(lucasEntry), bytes)).toBe(false);
  });
});

describe('oh-county-results county-scoped placement, tie/write-in guards, and cross-county aggregation', () => {
  const mkTally = (
    contestName: string,
    jurisdictionText: string,
    candidates: ContestTally['candidates'],
    overrides: Partial<ContestTally> = {},
  ): ContestTally => ({
    contestName,
    jurisdictionText,
    districtText: null,
    partyText: null,
    electionLabel: 'November 7, 2023 General Election',
    magnitude: 1,
    candidates,
    writeInTotal: 0,
    ...overrides,
  });

  it('places municipal council, mayor, village, and township trustee/fiscal officer contests within their county only', () => {
    const washUrl = requireCounty('washington').url;
    const colUrl = requireCounty('columbiana').url;
    const franklinUrl = requireCounty('franklin').url;
    const starkUrl = requireCounty('stark').url;

    const sampleCandidates = [
      { name: 'Morgan Ellis', partyText: null, votes: 420, writeIn: false },
    ];

    // City mayor & ward council in Washington County
    expect(
      resolveResultContest(
        'OH',
        mkTally('Mayor - City of Marietta', 'Washington County', sampleCandidates),
        OH_2023_ELECTION_DATE,
        washUrl,
        PARSE,
        ohCountyResults,
        INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'oh-marietta-mayor',
      kind: 'general',
      party: null,
      electionKey: null,
    });

    expect(
      resolveResultContest(
        'OH',
        mkTally('Marietta City Council Ward 2', 'Washington County', sampleCandidates),
        OH_2023_ELECTION_DATE,
        washUrl,
        PARSE,
        ohCountyResults,
        INVENTORY,
      )?.officeSlug,
    ).toBe('oh-marietta-council-w2');

    // Village mayor & village council in Columbiana County
    expect(
      resolveResultContest(
        'OH',
        mkTally('Member of Council - Village of Lisbon', 'Columbiana County', sampleCandidates, {
          magnitude: 4,
        }),
        OH_2023_ELECTION_DATE,
        colUrl,
        PARSE,
        ohCountyResults,
        INVENTORY,
      )?.officeSlug,
    ).toBe('oh-lisbon-council');

    // Identically named "Washington Township" disambiguates cleanly by reporting county!
    expect(
      resolveResultContest(
        'OH',
        mkTally('Washington Township Trustee', 'Franklin County', sampleCandidates, {
          magnitude: 2,
        }),
        OH_2023_ELECTION_DATE,
        franklinUrl,
        PARSE,
        ohCountyResults,
        INVENTORY,
      )?.officeSlug,
    ).toBe('oh-franklin-wash-twp-trustee');

    expect(
      resolveResultContest(
        'OH',
        mkTally('Washington Township Fiscal Officer', 'Franklin County', sampleCandidates),
        OH_2023_ELECTION_DATE,
        franklinUrl,
        PARSE,
        ohCountyResults,
        INVENTORY,
      )?.officeSlug,
    ).toBe('oh-franklin-wash-twp-fo');

    expect(
      resolveResultContest(
        'OH',
        mkTally('Washington Township Trustee', 'Stark County', sampleCandidates, { magnitude: 2 }),
        OH_2023_ELECTION_DATE,
        starkUrl,
        PARSE,
        ohCountyResults,
        INVENTORY,
      )?.officeSlug,
    ).toBe('oh-stark-wash-twp-trustee');
  });

  it('enforces cross-county refusal, statewide refusal, write-in-only refusal, and expired 2-year term refusal', () => {
    const colUrl = requireCounty('columbiana').url;
    const sampleCandidates = [
      { name: 'Morgan Ellis', partyText: null, votes: 420, writeIn: false },
    ];

    // Cross-county refusal: Marietta (Washington County) MUST NOT place from Columbiana County file
    expect(
      resolveOhCounty(
        mkTally('Mayor - City of Marietta', 'Columbiana County', sampleCandidates),
        OH_2023_ELECTION_DATE,
        colUrl,
        PARSE,
        ohCountyResults,
        INVENTORY,
      ),
    ).toBeNull();

    // Statewide refusal: Governor MUST NOT place from a county source
    expect(
      resolveOhCounty(
        mkTally('Governor of Ohio', 'Columbiana County', sampleCandidates),
        OH_2023_ELECTION_DATE,
        colUrl,
        PARSE,
        ohCountyResults,
        INVENTORY,
      ),
    ).toBeNull();

    // Write-in-only and zero-candidate refusal
    expect(
      resolveResultContest(
        'OH',
        mkTally('Mayor - Village of Lisbon', 'Columbiana County', [], { writeInTotal: 15 }),
        OH_2023_ELECTION_DATE,
        colUrl,
        PARSE,
        ohCountyResults,
        INVENTORY,
      ),
    ).toBeNull();
    expect(
      resolveResultContest(
        'OH',
        mkTally('Mayor - Village of Lisbon', 'Columbiana County', [
          { name: 'Casey Quinn', partyText: null, votes: 15, writeIn: true },
        ]),
        OH_2023_ELECTION_DATE,
        colUrl,
        PARSE,
        ohCountyResults,
        INVENTORY,
      ),
    ).toBeNull();

    // Explicitly expired 2-year term in 2023 is refused
    expect(
      resolveOhCounty(
        mkTally('Marietta City Council Ward 2 2-Year Term', 'Washington County', sampleCandidates),
        OH_2023_ELECTION_DATE,
        colUrl,
        PARSE,
        ohCountyResults,
        INVENTORY,
      ),
    ).toBeNull();
  });

  it('respects exact voteFor magnitude, boundary ties, and aggregate write-in guards in tallyToResult', () => {
    const tiedTally = mkTally(
      'Member of Council - Village of Lisbon',
      'Columbiana County',
      [
        { name: 'Alex Mercer', partyText: null, votes: 500, writeIn: false },
        { name: 'Jordan Brooks', partyText: null, votes: 400, writeIn: false },
        { name: 'Taylor Quinn', partyText: null, votes: 400, writeIn: false },
      ],
      { magnitude: 2 },
    );
    const tiedResult = tallyToResult({
      tally: tiedTally,
      officeSlug: 'oh-lisbon-council',
      electionDate: OH_2023_ELECTION_DATE,
      kind: 'general',
      party: null,
      magnitude: 2,
      electionKey: null,
      turnoutClass: 'odd_year_general',
      certified: true,
      sourceUrl: requireCounty('columbiana').url,
      checkedAt: '2026-12-26T00:00:00.000Z',
    });
    expect('skipped' in tiedResult).toBe(false);
    if (!('skipped' in tiedResult)) {
      expect(tiedResult.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
        'Alex Mercer',
      ]);
      expect(tiedResult.margin_votes).toBeNull();
    }

    const writeInWonTally = mkTally(
      'Mayor - Village of Lisbon',
      'Columbiana County',
      [{ name: 'Alex Mercer', partyText: null, votes: 100, writeIn: false }],
      { magnitude: 1, writeInTotal: 150 },
    );
    const writeInResult = tallyToResult({
      tally: writeInWonTally,
      officeSlug: 'oh-lisbon-mayor',
      electionDate: OH_2023_ELECTION_DATE,
      kind: 'general',
      party: null,
      magnitude: 1,
      electionKey: null,
      turnoutClass: 'odd_year_general',
      certified: true,
      sourceUrl: requireCounty('columbiana').url,
      checkedAt: '2026-12-26T00:00:00.000Z',
    });
    expect('skipped' in writeInResult).toBe(false);
    if (!('skipped' in writeInResult)) {
      expect(writeInResult.candidates?.[0]?.winner).toBe(false);
      expect(writeInResult.winner_votes).toBeNull();
    }
  });

  it('withholds single-county slices of multi-county municipalities and aggregates votes once all counties report', async () => {
    const bucket = createMemoryBucket();
    const butlerEntry = requireCounty('butler');

    const makeXml = (morganVotes: number, jordanVotes: number): Uint8Array =>
      new TextEncoder().encode(`<?xml version="1.0" encoding="utf-8"?>
<ElectionResult ElectionName="November 7, 2023 General Election" ResultsStatus="Official Final Results" IsOfficial="true">
  <Contests>
    <Contest Name="Mayor - Village of College Corner" NumPositions="1">
      <Candidates>
        <Candidate Name="Morgan Ellis" Party="NP" TotalVotes="${String(morganVotes)}" />
        <Candidate Name="Jordan Hayes" Party="NP" TotalVotes="${String(jordanVotes)}" />
      </Candidates>
    </Contest>
  </Contests>
</ElectionResult>`);

    // Store ONLY Butler County (39017) slice of College Corner (which spans 39017 + 39135).
    const butlerBytes = makeXml(120, 80);
    const butlerKey = exportKey(
      ohCountyResults,
      OH_2023_ELECTION_DATE,
      '2026-12-26',
      oh2023CountyFileName(butlerEntry),
    );
    const putButler = await bucket.putBytes(butlerKey, butlerBytes, 'application/xml');
    await bucket.putJson(
      `${butlerKey}.json`,
      {
        url: butlerEntry.url,
        fetched_at: '2026-12-26T10:00:00.000Z',
        sha256: putButler.sha256,
        etag: null,
        last_modified: null,
        bytes: putButler.bytes,
      },
      ExportSidecarSchema,
    );

    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-26T12:00:00.000Z'),
      bucket,
      fetcher: OFFLINE_404_FETCHER,
      log: captureLogger().log,
    });

    const partialOutcome = await runStateResults(ctx, 'OH', {
      parseContext: PARSE,
      certificationByElectionKey: new Map(),
      inventory: INVENTORY,
      sources: [ohCountyResults],
    });
    // Partial single-county slice of College Corner is withheld!
    expect(
      partialOutcome.rows.find((r) => r.office_key === 'oh-college-corner-mayor'),
    ).toBeUndefined();

    // Add a second reporting county slice (Stark 39151) to a two-county fixture spanning 39017 + 39151
    const twoCountyInventory: InventoryResolveContext = {
      rules: [],
      units: FIXTURE_UNITS.map((u) =>
        u.key === 'census:391005' ? { ...u, countyGeoids: ['39017', '39151'] } : u,
      ),
      offices: [],
    };
    const starkEntry = requireCounty('stark');
    const starkBytes = makeXml(50, 140);
    const starkKey = exportKey(
      ohCountyResults,
      OH_2023_ELECTION_DATE,
      '2026-12-26',
      oh2023CountyFileName(starkEntry),
    );
    const putStark = await bucket.putBytes(starkKey, starkBytes, 'application/xml');
    await bucket.putJson(
      `${starkKey}.json`,
      {
        url: starkEntry.url,
        fetched_at: '2026-12-26T10:00:00.000Z',
        sha256: putStark.sha256,
        etag: null,
        last_modified: null,
        bytes: putStark.bytes,
      },
      ExportSidecarSchema,
    );

    const combinedOutcome = await runStateResults(ctx, 'OH', {
      parseContext: PARSE,
      certificationByElectionKey: new Map(),
      inventory: twoCountyInventory,
      sources: [ohCountyResults],
    });
    const combinedRow = combinedOutcome.rows.find(
      (r) => r.office_key === 'oh-college-corner-mayor',
    );
    expect(combinedRow).toBeDefined();
    expect(combinedRow?.certified).toBe(true);
    expect(combinedRow?.total_votes).toBe(390);
    // Combined totals: Jordan Hayes 80+140=220 beats Morgan Ellis 120+50=170!
    expect(combinedRow?.candidates).toEqual([
      { name: 'Jordan Hayes', party: null, votes: 220, winner: true },
      { name: 'Morgan Ellis', party: null, votes: 170, winner: false },
    ]);
  });

  it('preserves office titles above table headers, ignores precinct stats, reconciles over/under votes, and logs dropped contests', () => {
    const logged: { contestName: string; reason: string }[] = [];
    const lines = [
      'OFFICIAL RESULTS',
      'November 7, 2023 General Election',
      // Gallia/Shelby style: table header lines appear after Vote For N before candidates.
      'Crown City Mayor Registered Voters 412 Turnout 48.5%',
      'Vote For 1',
      '1 precincts reported out of 1 total',
      'Day',
      'Candidate Total Vote %',
      'Morgan Ellis 112 56.0%',
      'Jordan Hayes 88 44.0%',
      'Total Votes Cast 200',
      // Ashland/Washington/Meigs style: Number of Precincts & Precincts Reporting must NOT be read as candidates.
      'Green Township Trustee',
      'Vote For 2',
      'Number of Precincts 4',
      'Precincts Reporting 4',
      'Alex Mercer 310 52.5%',
      'Taylor Quinn 280 47.5%',
      'Total Votes Cast 590',
      // Logan style: Contest Totals includes overvotes + undervotes.
      'Trustee - Township of Jefferson',
      'Vote For 1',
      'Casey Brooks 420',
      'Robin Vance 380',
      'Overvotes 2',
      'Undervotes 18',
      'Contest Totals 820',
      // Delaware style: duplicated heading on one line.
      'Mayor - City of Powell Mayor - City of Powell',
      'Vote For 1',
      'Devon Carter 650',
      'Total Votes Cast 650',
      // Mismatched total must be dropped and logged clearly.
      'Broken Total Township Trustee',
      'Vote For 1',
      'Avery Lane 100',
      'Total Votes Cast 999',
    ];

    const parsed = parseOhCountyPdfLines(lines, {
      county: 'Logan County',
      onDroppedContest: (d) => logged.push({ contestName: d.contestName, reason: d.reason }),
    });

    expect(parsed.official).toBe(true);
    expect(parsed.tallies.map((t) => t.contestName)).toEqual([
      'Crown City Mayor',
      'Green Township Trustee',
      'Mayor - City of Powell',
      'Trustee - Township of Jefferson',
    ]);
    expect(parsed.failedTotalCheck).toBe(1);
    expect(parsed.droppedContests).toEqual([
      {
        contestName: 'Broken Total Township Trustee',
        reason: 'total_mismatch',
        printedTotal: 999,
        sumVotes: 100,
        residual: 0,
      },
    ]);
    expect(logged).toEqual([
      { contestName: 'Broken Total Township Trustee', reason: 'total_mismatch' },
    ]);
  });

  it('uses OCR fallback on scanned PDFs with strict printed-total verification', async () => {
    // Minimal valid empty-page PDF (0 text glyphs) triggers OCR fallback.
    const emptyPdfBytes = new TextEncoder().encode(
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000054 00000 n \n0000000105 00000 n \ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n171\n%%EOF',
    );
    const ocrLines = [
      'OFFICIAL CANVASS SUMMARY',
      'November 7, 2023 General Election',
      'Verified Township Trustee',
      'Vote For 1',
      'Morgan Ellis 240',
      'Jordan Hayes 160',
      'Total Votes Cast 400',
      'Missing Total Mayor',
      'Vote For 1',
      'Casey Brooks 120',
    ];

    const parsed = await parseOhCountyPdf(emptyPdfBytes, {
      county: 'Champaign County',
      ocrFallback: true,
      ocrOptions: { runner: () => Promise.resolve(ocrLines) },
    });

    expect(parsed.usedOcr).toBe(true);
    expect(parsed.official).toBe(true);
    expect(parsed.tallies.map((t) => t.contestName)).toEqual(['Verified Township Trustee']);
    expect(parsed.failedTotalCheck).toBe(1);
    expect(parsed.droppedContests[0]).toMatchObject({
      contestName: 'Missing Total Mayor',
      reason: 'missing_printed_total',
    });
  });

  it('tracks all 164 verified 2023/2025 Ohio county files while gating Lorain unofficial and unmarked files', () => {
    expect(OH_COUNTY_RESULT_CATALOG).toHaveLength(164);
    expect(new Set(OH_COUNTY_RESULT_CATALOG.map((e) => e.slug)).size).toBe(83);
    expect(OH_CLOSED_RESULT_COUNTIES).toEqual(['allen', 'clermont', 'mercer', 'morrow', 'portage']);
    expect(OH_SCANNED_COUNTY_CATALOG).toHaveLength(38);
    expect(OH_XML_COUNTY_CATALOG).toHaveLength(13);

    const lorain = OH_COUNTY_RESULT_CATALOG.filter((e) => e.slug === 'lorain');
    expect(lorain).toHaveLength(2);
    expect(lorain.every((e) => e.holdReason === 'marked_unofficial')).toBe(true);
    expect(lorain.some(isOhCatalogEntryPublishable)).toBe(false);

    const unmarked = OH_COUNTY_RESULT_CATALOG.filter((e) => e.certificationMark === 'unmarked');
    expect(unmarked).toHaveLength(59);
    expect(unmarked.every((e) => e.holdReason !== undefined)).toBe(true);
    expect(unmarked.some(isOhCatalogEntryPublishable)).toBe(false);

    expect(OH_PUBLISHABLE_COUNTY_CATALOG.every((e) => e.holdReason === undefined)).toBe(true);
  });
});
