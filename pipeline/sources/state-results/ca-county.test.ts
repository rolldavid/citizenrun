import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import type { PipelineEnv } from '../../env.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { loadLocalContestRules } from '../../stages/contests/rules.ts';
import { foldUnitName, placeGroup } from '../../stages/contests/resolve.ts';
import type { UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { classifyCaCountyTitle, resolveCaCountyContests } from './ca-county.ts';
import { resolveResultContest, resolveResultContests } from './contest.ts';
import type { InventoryResolveContext } from './contest.ts';
import { runStateResults } from './index.ts';
import { ExportSidecarSchema, exportKey } from './store.ts';
import type { ContestTally, StateResultsSource } from './types.ts';

const URL_SAC =
  'https://results.saccounty.gov/results/public/api/elections/sacramento-county-ca/69/data';
const URL_MARIN = 'https://pastelections.marincounty.gov/api/download_search.csv';

const SAC_COUNTY: UnitIndexEntry = {
  key: 'census:060670',
  kind: 'county',
  name: 'Sacramento County',
  folded: foldUnitName('Sacramento County', []),
  countyGeoids: ['06067'],
  active: true,
};

const MARIN_COUNTY: UnitIndexEntry = {
  key: 'census:060410',
  kind: 'county',
  name: 'Marin County',
  folded: foldUnitName('Marin County', []),
  countyGeoids: ['06041'],
  active: true,
};

const SD_COUNTY: UnitIndexEntry = {
  key: 'census:060730',
  kind: 'county',
  name: 'San Diego County',
  folded: foldUnitName('San Diego County', []),
  countyGeoids: ['06073'],
  active: true,
};

function makeCountyOffices(prefix: string, unitKey: string, fips: string): ContestOffice[] {
  const countyDistrict = `tiger:county:${fips}`;
  const label =
    prefix === 'sac' ? 'Sacramento County' : prefix === 'sd' ? 'San Diego County' : 'Marin County';
  return [
    {
      slug: `ca-${prefix}-supt`,
      title: `${label} Superintendent of Schools`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'school-superintendent',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-sup-3`,
      title: `${label} Board of Supervisors, District 3`,
      jurisdictionKey: unitKey,
      districtKey: `parent_fallback:${unitKey}:district-3`,
      officeTypeId: 'county-commission',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-superior-court`,
      title: `${label} Superior Court Judge`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'trial-judge',
      seats: 10,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-assessor`,
      title: `${label} Assessor`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'county-assessor',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-auditor`,
      title: `${label} Auditor`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'county-row-other',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-clerk`,
      title: `${label} Clerk`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'county-clerk',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-recorder`,
      title: `${label} Recorder`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'county-row-other',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-treasurer`,
      title: `${label} Treasurer`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'county-treasurer',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-tax-collector`,
      title: `${label} Tax Collector`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'county-row-other',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-sheriff`,
      title: `${label} Sheriff`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'sheriff',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-coroner`,
      title: `${label} Coroner`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'county-row-other',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-public-admin`,
      title: `${label} Public Administrator`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'county-row-other',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-da`,
      title: `${label} District Attorney`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'district-attorney',
      seats: 1,
      placeholder: false,
    },
  ];
}

const PARSE: ParseContext = {
  state: 'CA',
  today: '2026-12-26',
  checkedAt: '2026-12-26T00:00:00Z',
  jurisdictions: [],
  districts: [],
  offices: [
    ...makeCountyOffices('sac', SAC_COUNTY.key, '06067'),
    ...makeCountyOffices('marin', MARIN_COUNTY.key, '06041'),
    ...makeCountyOffices('sd', SD_COUNTY.key, '06073'),
  ],
  elections: [],
  tracks: [],
  officeholders: [],
};

const INVENTORY: InventoryResolveContext = {
  rules: [],
  units: [SAC_COUNTY, MARIN_COUNTY, SD_COUNTY],
  offices: [],
};

function makeTally(
  contestName: string,
  jurisdictionText: string,
  electionLabel: string,
): ContestTally {
  return {
    contestName,
    jurisdictionText,
    districtText: null,
    partyText: null,
    electionLabel,
    magnitude: 1,
    candidates: [
      { name: 'Jordan Alvarez', partyText: null, votes: 62000, writeIn: false },
      { name: 'Taylor Nguyen', partyText: null, votes: 38000, writeIn: false },
    ],
    writeInTotal: 0,
  };
}

describe('California county title rules and bare Treasurer guard', () => {
  it('never maps bare Treasurer, Controller, or Attorney General from Sacramento June 2 or Nov 3 files to county offices', async () => {
    const rules = await loadLocalContestRules();
    const invWithRules: InventoryResolveContext = { ...INVENTORY, rules };
    const enhancedSource = {
      id: 'enhanced-voting' as const,
      resolver: 'inventory' as const,
      severalPerDate: true,
    };

    // Real titles from Sacramento County's June 2, 2026 Primary and November 3, 2026 General files.
    const juneBare = makeTally('Treasurer', 'Sacramento County', 'Primary Election');
    const novBare = makeTally('TREASURER', 'Sacramento County', 'General Election');
    const nonpartisanBare = makeTally(
      'TREASURER - Nonpartisan Party',
      'Sacramento County',
      'General Election',
    );
    const bareController = makeTally('Controller', 'Sacramento County', 'General Election');
    const bareAg = makeTally('Attorney General', 'Sacramento County', 'General Election');

    for (const [tally, date] of [
      [juneBare, '2026-06-02'],
      [novBare, '2026-11-03'],
      [nonpartisanBare, '2026-11-03'],
      [bareController, '2026-11-03'],
      [bareAg, '2026-11-03'],
    ] as const) {
      expect(classifyCaCountyTitle(tally.contestName)).toEqual({
        posts: [],
        rejected: 'state_office',
      });
      expect(resolveCaCountyContests(tally, date, PARSE, enhancedSource, invWithRules)).toEqual([]);
      expect(
        resolveResultContest('CA', tally, date, URL_SAC, PARSE, enhancedSource, invWithRules),
      ).toBeNull();
      // Local contest rules in data/local-contests.yaml must also refuse bare state titles.
      for (const sourceId of [
        'enhanced-voting',
        'ca-county-results',
        'civera-archives',
        'ca-county-files',
      ]) {
        expect(
          placeGroup(
            {
              source: sourceId,
              officeText: tally.contestName,
              districtText: null,
              jurisdictionText: 'Sacramento County',
              countyFips: '06067',
            },
            rules,
            INVENTORY.units,
            'CA',
          ),
          `${sourceId}: ${tally.contestName}`,
        ).toMatchObject({ reason: 'no_rule' });
      }
    }

    // County and combined Treasurer titles still map cleanly.
    expect(
      resolveResultContests(
        'CA',
        makeTally('County Treasurer', 'Sacramento County', 'Primary Election'),
        '2026-06-02',
        URL_SAC,
        PARSE,
        enhancedSource,
        invWithRules,
      ).map((r) => r.officeSlug),
    ).toEqual(['ca-sac-treasurer']);

    expect(
      resolveResultContests(
        'CA',
        makeTally('Treasurer-Tax Collector', 'Sacramento County', 'Primary Election'),
        '2026-06-02',
        URL_SAC,
        PARSE,
        enhancedSource,
        invWithRules,
      ).map((r) => r.officeSlug),
    ).toEqual(['ca-sac-tax-collector', 'ca-sac-treasurer']);

    expect(
      resolveResultContests(
        'CA',
        makeTally('COUNTY TREASURER/TAX COLLECTOR', 'Sacramento County', 'General Election'),
        '2026-11-03',
        URL_SAC,
        PARSE,
        enhancedSource,
        invWithRules,
      ).map((r) => r.officeSlug),
    ).toEqual(['ca-sac-tax-collector', 'ca-sac-treasurer']);
  });

  it('applies all seven ordered CA county title rules and expands combined county titles into up to three posts', () => {
    const civeraSource = {
      id: 'civera-archives' as const,
      resolver: 'inventory' as const,
      severalPerDate: true,
    };

    // Order 2: non-county exclusions (city, town, assembly, senator, governor, secretary,
    // insurance, equalization, public instruction, district boards, soil conservation).
    for (const excluded of [
      'City Clerk',
      'Town Treasurer',
      'Member of the State Assembly, District 12',
      'State Senator, District 2',
      'Governor',
      'Secretary of State',
      'Insurance Commissioner',
      'Member, State Board of Equalization',
      'State Superintendent of Public Instruction',
      'Soil Conservation District Supervisor, District 3',
      'Marin Municipal Water District Director',
      'County Board of Education, Trustee Area 2',
    ]) {
      expect(classifyCaCountyTitle(excluded).posts, excluded).toEqual([]);
    }

    // Order 3: County Superintendent of Schools (without "state").
    expect(classifyCaCountyTitle('County Superintendent of Schools').posts).toEqual([
      { kind: 'school-superintendent', officeTypeId: 'school-superintendent' },
    ]);
    expect(classifyCaCountyTitle('State Superintendent of Schools').posts).toEqual([]);

    // Order 4: Supervisor with district number before or after (District 3; 3rd District; Supervisorial).
    for (const supTitle of [
      'County Supervisor, District 3',
      'Board of Supervisors District 3',
      'Supervisor, 3rd District',
      '3rd District Supervisor',
      'County Supervisor, 3rd Supervisorial District',
      'Supervisor, Supervisorial District 3',
    ]) {
      expect(classifyCaCountyTitle(supTitle).posts, supTitle).toEqual([
        { kind: 'supervisor', officeTypeId: 'county-commission', district: 3 },
      ]);
    }

    // Order 5: Superior Court (whole county; office number is NOT a district).
    expect(classifyCaCountyTitle('Judge of the Superior Court, Office No. 3').posts).toEqual([
      { kind: 'superior-court', officeTypeId: 'trial-judge' },
    ]);
    expect(
      resolveResultContests(
        'CA',
        makeTally('Judge of the Superior Court, Office No. 3', 'Marin County', 'Primary Election'),
        '2026-06-02',
        URL_MARIN,
        PARSE,
        civeraSource,
        INVENTORY,
      ).map((r) => r.officeSlug),
    ).toEqual(['ca-marin-superior-court']);

    // Order 6: joined/combined titles fill up to three posts; Auditor-Controller is the auditor.
    expect(
      resolveResultContests(
        'CA',
        makeTally('Auditor-Controller-Treasurer-Tax Collector', 'Marin County', 'Primary Election'),
        '2026-06-02',
        URL_MARIN,
        PARSE,
        civeraSource,
        INVENTORY,
      ).map((r) => r.officeSlug),
    ).toEqual(['ca-marin-auditor', 'ca-marin-tax-collector', 'ca-marin-treasurer']);

    expect(
      resolveResultContests(
        'CA',
        makeTally('Auditor-Controller', 'Marin County', 'Primary Election'),
        '2026-06-02',
        URL_MARIN,
        PARSE,
        civeraSource,
        INVENTORY,
      ).map((r) => r.officeSlug),
    ).toEqual(['ca-marin-auditor']);

    expect(
      resolveResultContests(
        'CA',
        makeTally('Assessor-Recorder-County Clerk', 'Marin County', 'Primary Election'),
        '2026-06-02',
        URL_MARIN,
        PARSE,
        civeraSource,
        INVENTORY,
      ).map((r) => r.officeSlug),
    ).toEqual(['ca-marin-assessor', 'ca-marin-recorder', 'ca-marin-clerk']);

    expect(
      resolveResultContests(
        'CA',
        makeTally('Sheriff-Coroner-Public Administrator', 'Marin County', 'Primary Election'),
        '2026-06-02',
        URL_MARIN,
        PARSE,
        civeraSource,
        INVENTORY,
      ).map((r) => r.officeSlug),
    ).toEqual(['ca-marin-sheriff', 'ca-marin-coroner', 'ca-marin-public-admin']);

    // Order 7: San Diego County Charter § 401.3 — no county winner from a June file,
    // while November files resolve normally.
    const caTableSource = {
      id: 'ca-county-results' as const,
      resolver: 'inventory' as const,
      severalPerDate: true,
    };
    for (const sdTitle of [
      'Member, Board of Supervisors, District 3',
      'County Sheriff',
      'Assessor/Recorder/County Clerk',
      'Treasurer-Tax Collector',
      'County Superintendent of Schools',
      'Judge of the Superior Court, Office No. 3',
    ]) {
      expect(
        resolveResultContests(
          'CA',
          makeTally(sdTitle, 'San Diego County', 'Primary Election'),
          '2026-06-02',
          URL_MARIN,
          PARSE,
          caTableSource,
          INVENTORY,
        ),
        `June SD must return []: ${sdTitle}`,
      ).toEqual([]);
      expect(
        resolveResultContests(
          'CA',
          makeTally(sdTitle, 'San Diego County', 'General Election'),
          '2026-11-03',
          URL_MARIN,
          PARSE,
          caTableSource,
          INVENTORY,
        ).length,
        `Nov SD must resolve: ${sdTitle}`,
      ).toBeGreaterThanOrEqual(1);
    }
  });

  it('emits all three posts of a combined CA county office in runStateResults without triggering the repeated-winner guard', async () => {
    const bucket = createMemoryBucket();
    const env: PipelineEnv = Object.freeze({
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
    const fakeSource: StateResultsSource = {
      id: 'civera-archives',
      state: 'CA',
      status: 'export',
      resolver: 'inventory',
      severalPerDate: true,
      countyScoped: true,
      certifiedLabel: null,
      parserVersion: 2,
      listDates: () => Promise.resolve([]),
      fetchDate: () => Promise.resolve(null),
      parse: () =>
        Promise.resolve([
          makeTally('Auditor-Controller-Treasurer-Tax Collector', 'Marin County', 'Primary'),
        ]),
    };

    const key = exportKey(fakeSource, '2026-06-02', '2026-07-10', 'marinca-download_search.csv');
    const body = new TextEncoder().encode('placeholder');
    const written = await bucket.putBytes(key, body, 'text/csv');
    await bucket.putJson(
      `${key}.json`,
      {
        url: URL_MARIN,
        fetched_at: '2026-07-10T12:00:00.000Z',
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );

    const ctx = createRunContext({
      env,
      now: new Date('2026-07-15T12:00:00.000Z'),
      bucket,
      fetcher: {
        fetch: () => Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' }),
        download: () => Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' }),
        stream: () => Promise.reject(new Error('unused')),
      },
      log: captureLogger().log,
    });

    const outcome = await runStateResults(ctx, 'CA', {
      parseContext: PARSE,
      certificationByElectionKey: new Map(),
      inventory: INVENTORY,
      sources: [fakeSource],
    });

    expect(outcome.refusedByGuard).toBe(0);
    expect(outcome.rows.map((r) => r.office_key)).toEqual([
      'ca-marin-auditor',
      'ca-marin-tax-collector',
      'ca-marin-treasurer',
    ]);
    for (const row of outcome.rows) {
      expect(row.candidates?.find((c) => c.winner)?.name).toBe('Jordan Alvarez');
    }
  });

  it('resolves multi-county joint California school districts across counties instead of rejecting Joint titles', () => {
    const jointSchoolUnit: UnitIndexEntry = {
      key: 'census:069901',
      name: 'CENTER JOINT UNIFIED SCHOOL DISTRICT',
      kind: 'school_district',
      folded: foldUnitName('CENTER JOINT UNIFIED SCHOOL DISTRICT', []),
      active: true,
      countyGeoids: ['06067', '06061'],
    };
    const jointOffice: ContestOffice = {
      slug: 'ca-center-joint-usd-board',
      title: 'Center Joint Unified School District Board of Trustees',
      officeTypeId: 'school-board',
      jurisdictionKey: jointSchoolUnit.key,
      districtKey: jointSchoolUnit.key,
      placeholder: false,
      seats: 3,
    };
    const jointParse: ParseContext = {
      ...PARSE,
      offices: [...PARSE.offices, jointOffice],
    };
    const jointInventory: InventoryResolveContext = {
      rules: [],
      units: [
        ...INVENTORY.units,
        {
          key: 'census:060610',
          name: 'Placer County',
          kind: 'county',
          folded: foldUnitName('Placer County', []),
          active: true,
          countyGeoids: ['06061'],
        },
        jointSchoolUnit,
      ],
      offices: [],
    };
    const caSource: StateResultsSource = {
      id: 'ca-county-files',
      state: 'CA',
      status: 'export',
      parserVersion: 1,
      severalPerDate: true,
      listDates: () => Promise.resolve([]),
      fetchDate: () => Promise.resolve(null),
      parse: () => Promise.resolve([]),
    };

    const sacResolved = resolveResultContests(
      'CA',
      makeTally('Center Jt Unif Sch Dist Gov Bd Mbr (3)', 'Sacramento County', 'General Election'),
      '2026-11-03',
      'https://results.saccounty.gov/results.csv',
      jointParse,
      caSource,
      jointInventory,
    );
    const placerResolved = resolveResultContests(
      'CA',
      makeTally(
        'Center Joint Unified School District Governing Board Member',
        'Placer County',
        'General Election',
      ),
      '2026-11-03',
      'https://www.placercountyelections.gov/results.csv',
      jointParse,
      caSource,
      jointInventory,
    );

    expect(sacResolved.map((r) => r.officeSlug)).toEqual(['ca-center-joint-usd-board']);
    expect(placerResolved.map((r) => r.officeSlug)).toEqual(['ca-center-joint-usd-board']);
  });
});
