import { join } from 'node:path';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import type { BJurisdiction } from '@citizenrun/shared';
import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { ConflictRowSchema } from '../lib/conflicts.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { StageModule, StageOutput } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { timezoneRegister } from '../lib/timezones.ts';
import { readXlsxSheets, writeXlsx } from '../lib/xlsx.ts';
import type { XlsxValue } from '../lib/xlsx.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { listZip, openZipEntry, toTempFile } from '../lib/zip.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { readB01001 } from '../sources/acs.ts';
import {
  LISTING_FILE,
  LISTING_URL,
  readListing,
  writeParsedListing,
} from '../sources/census-gus.ts';
import type { ParsedListingRow } from '../sources/census-gus.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from '../sources/dataset.ts';
import { DOTGOV_HEADER, DOTGOV_URL } from '../sources/dotgov.ts';
import { CCD_LEA, CCD_LEA_HEADER } from '../sources/nces-edge.ts';
import { WIKIDATA_SPARQL } from '../sources/wikidata.ts';
import { s01Sample, scriptedRun } from '../sources/dataset.fixtures.ts';
import {
  SCHOOL_FINANCE_2022,
  SUMMARY_2022,
  UNIT_FILES,
  readItemLines,
  sumUnitFile,
} from '../sources/gov-finance.ts';
import type { GovFinanceInputs, ReadUnitFile } from '../sources/gov-finance.ts';
import {
  SCHOOL_FINANCE_DATASET,
  SCHOOL_FINANCE_EDITION,
  SCHOOL_FINANCE_FILE,
  SCHOOL_FINANCE_HEADER,
  SCHOOL_FINANCE_URL,
  readSchoolBudgets,
} from '../sources/school-finance.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { stateBudgets } from './base/budgets.ts';
import { CoverageRowSchema } from './base/coverage.ts';
import { TOTAL_EXPENDITURE_CITATION } from './base/finance-items.ts';
import {
  approxDistrictRow,
  approxGeometryRow,
  fallbackRow,
  planApproxDistricts,
  undrawnCounties,
} from './base/districts.ts';
import type { ApproxUnit } from './base/districts.ts';
import { fallbackGeomHash } from './base/geometry.ts';
import type { GeometryRow, MultiPolygonCoords } from './base/geometry.ts';
import { joinRateCheck } from './base/joins.ts';
import type { JoinResult } from './base/joins.ts';
import {
  addedUnitJurisdictionRow,
  stateJurisdictionRow,
  unitJurisdictionRow,
  unitTimezone,
} from './base/jurisdictions.ts';
import {
  MEASURED_2026_COUNTS,
  loadKnownUnitTypes,
  readCheckedListing,
  titleCaseUnitName,
  unitCountsCheck,
  unitKind,
} from './base/listing.ts';
import type { UnitCounts } from './base/listing.ts';
import {
  acsIndex,
  acsPopulation,
  blockSumPopulation,
  jurisdictionPopulation,
} from './base/population.ts';
import type { RegistryDistrict } from './base/registry-boundaries.ts';
import {
  AddedUnitKeyCollisionError,
  BudgetRefreshError,
  STATE_GOVERNMENT_BUDGET_COUNTER,
  WebsiteRefreshError,
  bodyRecorder,
  emitAddedUnitJurisdictions,
  loadSchool,
  resolveOregonRegisterAddedUnits,
  runState,
  s01Base,
  stateGovernmentBudget,
  votingDistrictLayer,
  withBudget,
  withRegistryDistricts,
} from './s01-base.ts';
import {
  FIXTURE_BLOCKS,
  bafZipBytes,
  fixtureAssignmentText,
  fixtureLayer,
  vtdZipBytes,
} from '../sources/__fixtures__/tiger-vtd/zz-vtd-zips.ts';
import type { FixtureLayer } from '../sources/__fixtures__/tiger-vtd/zz-vtd-zips.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { TX_26P } from '../sources/tx-precincts.ts';
import { BAF_ROOT, VTD_ROOT } from '../sources/tiger-vtd.ts';
import type { VtdShape } from './base/vtd-compare.ts';

const LISTING_SAMPLE = 'census-gus/govt-units-2026-first50.xlsx';
const SCHOOL_SAMPLE = 'school-finance/elsec24t-first50.xlsx';
const CHECKED_AT = '2026-11-26T12:00:00.000Z';

type Sheet = { name: string; rows: (string | number | null)[][] };

async function sampleSheets(): Promise<Sheet[]> {
  const sheets: Sheet[] = [];
  for await (const row of readXlsxSheets(
    Readable.from([Buffer.from(await s01Sample(LISTING_SAMPLE))]),
    {},
  )) {
    let sheet = sheets.find((entry) => entry.name === row.sheet);
    if (sheet === undefined) {
      sheet = { name: row.sheet, rows: [] };
      sheets.push(sheet);
    }
    sheet.rows.push(
      row.values.map((value: XlsxValue) => (typeof value === 'boolean' ? String(value) : value)),
    );
  }
  return sheets;
}

function setCell(sheets: Sheet[], tab: string, rowIndex: number, column: string, value: string) {
  const sheet = sheets.find((entry) => entry.name === tab);
  const header = sheet?.rows[0];
  const row = sheet?.rows[rowIndex];
  if (header === undefined || row === undefined) throw new Error('no such row');
  row[header.indexOf(column)] = value;
}

async function changedCopy(change: (sheets: Sheet[]) => void): Promise<Uint8Array> {
  const sheets = await sampleSheets();
  change(sheets);
  return writeXlsx(sheets);
}

async function rowsOf(bytes: Uint8Array): Promise<ParsedListingRow[]> {
  const rows: ParsedListingRow[] = [];
  for await (const row of readListing(Readable.from([Buffer.from(bytes)]))) rows.push(row);
  return rows;
}

const bytesStream = (bytes: Uint8Array) => Readable.from([Buffer.from(bytes)]);

const renameColumn = (sheets: Sheet[]) => {
  const header = sheets.find((sheet) => sheet.name === 'Special District')?.rows[0];
  if (header === undefined) throw new Error('no header');
  header[header.indexOf('FUNCTION_NAME')] = 'FUNCTION';
};

describe('stage 1: the listing', () => {
  it('header validation passes on the saved first 50 rows of each 2026 tab and fails on a copy with one renamed column', async () => {
    const known = await loadKnownUnitTypes();
    const good = await readCheckedListing(bytesStream(await s01Sample(LISTING_SAMPLE)), known);
    expect(good.check).toMatchObject({ name: 'listing_header', passed: true });
    expect(good.rows).toHaveLength(200);
    const bad = await readCheckedListing(bytesStream(await changedCopy(renameColumn)), known);
    expect(bad.rows).toBeNull();
    expect(bad.check.name).toBe('listing_header');
    expect(bad.check.passed).toBe(false);
    expect(bad.check.detail).toContain('Special District');
  });

  it('kinds map from UNIT_TYPE and ACTIVE N is flagged', async () => {
    const rows = await rowsOf(await s01Sample(LISTING_SAMPLE));
    const general = rows.filter((row) => row.tab === 'General Purpose').slice(0, 5);
    // The first five General Purpose rows of the saved sample, read by hand: the counties of
    // Autauga, Baldwin, Barbour, Bibb and Blount, each UNIT_TYPE "1 - COUNTY".
    expect(general.map((row) => [row.pid6, row.unit_type, unitKind(row)])).toEqual([
      ['100001', '1 - COUNTY', 'county'],
      ['160514', '1 - COUNTY', 'county'],
      ['189541', '1 - COUNTY', 'county'],
      ['183723', '1 - COUNTY', 'county'],
      ['160515', '1 - COUNTY', 'county'],
    ]);
    const firstOf = (tab: string): ParsedListingRow => {
      const found = rows.find((row) => row.tab === tab);
      if (found === undefined) throw new Error(`no ${tab} row`);
      return found;
    };
    expect(unitKind(firstOf('Special District'))).toBe('special_district');
    expect(unitKind(firstOf('School District'))).toBe('school_district');
    expect(unitKind(firstOf('DEP School Dist'))).toBe('school_district');
    expect(unitKind({ tab: 'General Purpose', unit_type: '2 - MUNICIPAL', pid6: '1' })).toBe(
      'city',
    );
    expect(unitKind({ tab: 'General Purpose', unit_type: '3-TOWNSHIP', pid6: '1' })).toBe(
      'township',
    );

    // The sample holds no inactive unit, so one row is copied with ACTIVE set to N.
    const inactive = await rowsOf(
      await changedCopy((sheets) => {
        setCell(sheets, 'General Purpose', 1, 'ACTIVE', 'N');
      }),
    );
    const autauga = inactive.find((row) => row.pid6 === '100001');
    expect(autauga?.active).toBe(false);
    if (autauga === undefined) throw new Error('no row');
    const row = unitJurisdictionRow({
      state: 'AL',
      kind: 'county',
      listed: autauga,
      name: 'Autauga County',
      parentKey: null,
      website: null,
      register: timezoneRegister([]),
      budget: null,
      label: null,
      checkedAt: CHECKED_AT,
    });
    expect(row).toMatchObject({
      source_key: 'census:100001',
      census_active: false,
      population: 61464,
      field_meta: {
        population: {
          source_url: LISTING_URL,
          quote: 'PID6 100001: COUNTY OF AUTAUGA',
          confidence: 'medium',
          checked_at: CHECKED_AT,
          population_source: 'census-gus',
          population_year: 2024,
        },
      },
    });
  });

  it('an unknown UNIT_TYPE code fails listing_header', async () => {
    const known = await loadKnownUnitTypes();
    const unknownCode = await changedCopy((sheets) => {
      setCell(sheets, 'General Purpose', 2, 'UNIT_TYPE', '7 - BOROUGH');
    });
    const read = await readCheckedListing(bytesStream(unknownCode), known);
    expect(read.rows).toBeNull();
    expect(read.check).toEqual({
      name: 'listing_header',
      passed: false,
      detail: 'unknown General Purpose UNIT_TYPE: 7 - BOROUGH',
    });
    const unknownString = await changedCopy((sheets) => {
      setCell(sheets, 'General Purpose', 2, 'UNIT_TYPE', '1 - PARISH');
    });
    expect((await readCheckedListing(bytesStream(unknownString), known)).check.passed).toBe(false);
  });

  it('titleCaseUnitName follows the fixed rule', () => {
    expect(titleCaseUnitName('ADAMS SCHOOL DISTRICT 14')).toBe('Adams School District 14');
    expect(titleCaseUnitName('TOWN OF THE PINES')).toBe('Town of the Pines');
    expect(titleCaseUnitName('SCHOOL DISTRICT NO. IV')).toBe('School District No. IV');
    expect(titleCaseUnitName('R-1 SCHOOL DIST')).toBe('R-1 School Dist');
    expect(titleCaseUnitName('THE VILLAGE OF IV, AND XX.')).toBe('The Village of IV, and XX.');
  });

  it('unit_counts passes on the measured 2026 counts and fails one off', () => {
    expect(unitCountsCheck('2026', MEASURED_2026_COUNTS, null)).toEqual({
      name: 'unit_counts',
      passed: true,
      detail:
        'county 3031, city 19489, township 16173, special_district 40511, school_district 12525, dependent_school 1323',
    });
    const oneOff = { ...MEASURED_2026_COUNTS, township: 16172 };
    const check = unitCountsCheck('2026', oneOff, null);
    expect(check.passed).toBe(false);
    expect(check.detail).toContain('township');
  });

  it('a later edition may move 5% and no more', () => {
    const before: UnitCounts = {
      county: 1000,
      city: 1000,
      township: 1000,
      special_district: 1000,
      school_district: 1000,
      dependent_school: 1000,
    };
    expect(unitCountsCheck('2031', { ...before, city: 1050 }, before).passed).toBe(true);
    expect(unitCountsCheck('2031', { ...before, city: 950 }, before).passed).toBe(true);
    expect(unitCountsCheck('2031', { ...before, city: 1051 }, before).passed).toBe(false);
    expect(unitCountsCheck('2031', before, null).passed).toBe(false);
  });
});

describe('stage 1: joins, populations, districts and zones', () => {
  const result = (counts: JoinResult['counts']): JoinResult => ({
    joins: new Map(),
    owners: new Map(),
    shared: [],
    counts,
  });

  it('join_rate fails at 98.9% and passes at 99.0%', () => {
    const zero = { units: 0, matched: 0 };
    const at = (matched: number) =>
      joinRateCheck(
        result({
          county: { units: 1000, matched: 1000 },
          city: { units: 1000, matched },
          township: zero,
          school_district: { units: 100, matched: 80 },
        }),
      );
    expect(at(989).joinRate.passed).toBe(false);
    expect(at(989).joinRate.detail).toContain('below 99.0%: city');
    expect(at(990).joinRate.passed).toBe(true);
    // A kind with no units passes; the school rate is reported apart and never blocks.
    expect(at(990).joinRate.detail).toContain('township 0/0');
    expect(at(990).schoolRate).toEqual({
      name: 'school_join_rate',
      passed: false,
      detail: 'school_district 80/100',
    });
  });

  it('the B01001 18-and-over sum of one saved ACS row', async () => {
    const rows = [];
    for await (const row of readB01001(
      Readable.from([Buffer.from(await s01Sample('acs/b01001-dc-nc.dat'))]),
    )) {
      rows.push(row);
    }
    const url =
      'https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/acsdt5y2024-b01001.dat';
    // The same row and hand-computed values as the reader's test: total 681294; 18 and over
    // 259287 (male E007 to E025) + 294693 (female E031 to E049) = 553980.
    expect(acsPopulation(acsIndex(rows, '11'), 'county', '11001', url, CHECKED_AT)).toEqual({
      population: 681294,
      population_18: 553980,
      meta: {
        source_url: url,
        quote: 'GEO_ID 0500000US11001: B01001',
        confidence: 'medium',
        checked_at: CHECKED_AT,
        population_source: 'acs5',
        population_year: 2024,
      },
    });
    // A congressional district takes a block sum, never an ACS row.
    expect(acsPopulation(acsIndex(rows, '11'), 'cd', '1198', url, CHECKED_AT)).toBeNull();
  });

  it('backfills school-district jurisdiction population from 1-to-1 TIGER district population while leaving special districts null', () => {
    const reg = timezoneRegister([]);
    const acsMeta = {
      source_url:
        'https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/acsdt5y2024-b01001.dat',
      quote: 'GEO_ID 9700000US4808940: B01001',
      confidence: 'medium' as const,
      checked_at: CHECKED_AT,
      population_source: 'acs5' as const,
      population_year: 2024,
    };
    const schoolListed: ParsedListingRow = {
      tab: 'School District',
      pid6: '213227',
      unit_name: 'AUSTIN INDEPENDENT SCHOOL DISTRICT',
      unit_type: null,
      title: null,
      city: null,
      state: 'TX',
      zip: null,
      web_address: null,
      political_code_description: null,
      population: null,
      population_source_year: null,
      fips_state: '48',
      fips_county: '453',
      fips_place: null,
      county_area_name: 'Travis',
      active: true,
      function_name: null,
      school_enrollment: null,
      enrollment_year: null,
      school_level_description: '03 - ELEMENTARY AND SECONDARY',
      parent_pid6: null,
      parent_unit_name: null,
    };
    const backfilled = unitJurisdictionRow({
      state: 'TX',
      kind: 'school_district',
      listed: schoolListed,
      name: 'Austin Independent School District',
      parentKey: null,
      website: null,
      register: reg,
      budget: null,
      label: null,
      districtPopulation: { population: 692145, meta: acsMeta },
      checkedAt: CHECKED_AT,
    });
    expect(backfilled.population).toBe(692145);
    expect(backfilled.field_meta['population']).toEqual(acsMeta);

    // Without a 1-to-1 district population, school districts stay null.
    const unjoinedSchool = unitJurisdictionRow({
      state: 'TX',
      kind: 'school_district',
      listed: schoolListed,
      name: 'Austin Independent School District',
      parentKey: null,
      website: null,
      register: reg,
      budget: null,
      label: null,
      districtPopulation: null,
      checkedAt: CHECKED_AT,
    });
    expect(unjoinedSchool.population).toBeNull();
    expect(unjoinedSchool.field_meta['population']).toBeUndefined();

    // Non-school special districts are never backfilled via jurisdictionPopulation.
    expect(
      jurisdictionPopulation(
        {
          tab: 'Special District',
          pid6: '990020',
          unit_name: 'FIXTURE WATER DISTRICT',
          population: null,
          population_source_year: null,
        },
        CHECKED_AT,
        { population: 12345, meta: acsMeta },
      ),
    ).toBeNull();
  });

  it('approximate districts and their fallback rows', async () => {
    // Made-up ZZ units: a special district in county 99001, a dependent school system with no
    // NCES match whose parent (the county) has an exact district, and one in a county the layer lacks.
    const unit = (over: Partial<ApproxUnit> & Pick<ApproxUnit, 'pid6' | 'kind' | 'tab'>) =>
      ({
        fips_state: '99',
        fips_county: '001',
        parent_pid6: null,
        name: `Fixture unit ${over.pid6}`,
        ...over,
      }) satisfies ApproxUnit;
    const { approx, unplaced } = planApproxDistricts({
      units: [
        unit({ pid6: '990010', kind: 'county', tab: 'General Purpose' }),
        unit({ pid6: '990020', kind: 'special_district', tab: 'Special District' }),
        unit({
          pid6: '990030',
          kind: 'school_district',
          tab: 'DEP School Dist',
          parent_pid6: '990010',
        }),
        unit({ pid6: '990040', kind: 'school_district', tab: 'School District' }),
        unit({
          pid6: '990050',
          kind: 'special_district',
          tab: 'Special District',
          fips_county: '077',
        }),
      ],
      exactByPid6: new Map([['990010', 'tiger:county:99001']]),
      countyGeoids: new Set(['99001']),
    });
    expect(unplaced).toEqual(['990050']);
    expect(approx.map((district) => [district.key, district.level, district.via])).toEqual([
      ['county_approx:census:990020', 'special', 'tiger:county:99001'],
      ['parent_fallback:census:990030:all', 'local', 'tiger:county:99001'],
      ['county_approx:census:990040', 'local', 'tiger:county:99001'],
    ]);
    const [special, dependent] = approx;
    if (special === undefined || dependent === undefined) throw new Error('no district');
    expect(approxDistrictRow(special)).toEqual({
      source_key: 'county_approx:census:990020',
      jurisdiction_key: 'census:990020',
      name: 'Fixture unit 990020',
      level: 'special',
      geometry_quality: 'county_approx',
      geom_hash: fallbackGeomHash(['tiger:county:99001']),
      population: null,
      population_18: null,
      lean: null,
      lean_basis: null,
      field_meta: {},
    });
    expect(fallbackRow(special)).toEqual({
      source_key: 'county_approx:census:990020|tiger:county:99001',
      district_key: 'county_approx:census:990020',
      via_district_key: 'tiger:county:99001',
    });
    expect(approxDistrictRow(dependent).geometry_quality).toBe('parent_fallback');
    const via: GeometryRow = {
      source_key: 'tiger:county:99001',
      lookup_wkb: 'ab',
      display_wkb: 'cd',
      label_point: [-80.5, 35.5],
      outline_svg: 'M0 0L1000 0L1000 1000Z',
      outline_bbox: [0, 0, 10, 10],
      geom_hash: 'e'.repeat(64),
    };
    const square = [
      [
        [
          [-81, 35],
          [-80, 35],
          [-80, 36],
          [-81, 35],
        ] as [number, number][],
      ],
    ];
    expect(await approxGeometryRow(dependent, via, square)).toEqual({
      source_key: 'parent_fallback:census:990030:all',
      lookup_wkb: null,
      display_wkb: null,
      label_point: [-80.5, 35.5],
      outline_svg: 'M0 0L1000 0L1000 1000Z',
      outline_bbox: [0, 0, 10, 10],
      geom_hash: fallbackGeomHash(['tiger:county:99001']),
    });
  });

  it('a matched registry district is exact and has no fallback', () => {
    // Made-up ZZ units: two special districts in county 99001; a registry layer drew the first.
    const unit = (pid6: string): ApproxUnit => ({
      pid6,
      tab: 'Special District',
      fips_state: '99',
      fips_county: '001',
      parent_pid6: null,
      kind: 'special_district',
      name: `Fixture water district ${pid6}`,
    });
    const { approx } = planApproxDistricts({
      units: [unit('990020'), unit('990060')],
      exactByPid6: new Map(),
      countyGeoids: new Set(['99001']),
    });
    const drawnKey = 'county_approx:census:990020';
    const geometry: GeometryRow = {
      source_key: drawnKey,
      lookup_wkb: 'ab',
      display_wkb: 'cd',
      label_point: [-80.5, 35.5],
      outline_svg: 'M0 0L1000 0L1000 1000Z',
      outline_bbox: [0, 0, 10, 10],
      geom_hash: 'f'.repeat(64),
    };
    const drawn: RegistryDistrict = {
      key: drawnKey,
      pid6: '990020',
      jurisdictionKey: 'census:990020',
      name: 'Fixture water district 990020',
      layer: 'Fixture registry layer',
      publisher: 'Fixture State Department of Local Affairs',
      geometry,
      lookupWkbHex: 'ab',
      display: [],
    };
    const plUrl = 'https://www2.census.gov/fixture/pl94171.zip';
    const sums = new Map([[drawnKey, { p1: 1234, p3: 987, blocks: 7 }]]);
    const result = withRegistryDistricts(approx, [drawn], (key) => {
      const sum = sums.get(key);
      return sum === undefined ? null : blockSumPopulation(sum, plUrl, CHECKED_AT);
    });
    // The drawn district is exact under its own key, with the block-sum population.
    expect(result.districts).toHaveLength(1);
    expect(result.districts[0]).toMatchObject({
      source_key: drawnKey,
      jurisdiction_key: 'census:990020',
      level: 'special',
      geometry_quality: 'exact',
      geom_hash: 'f'.repeat(64),
      population: 1234,
      population_18: 987,
    });
    expect(result.districts[0]?.field_meta['population']).toMatchObject({
      source_url: plUrl,
      population_source: 'pl94171-block-sum',
    });
    expect(result.geometry).toEqual([geometry]);
    // It leaves the stand-ins, so no county_approx row and no fallback row is written for it.
    expect(result.approx.map((district) => district.key)).toEqual(['county_approx:census:990060']);
    expect(result.approx.map(fallbackRow).map((row) => row.district_key)).not.toContain(drawnKey);
    // With no registry layer, every stand-in stays.
    expect(withRegistryDistricts(approx, [], () => null).approx).toEqual(approx);
  });

  it('a municipality or township whose TIGER feature is missing stands in through its county', () => {
    // A borough the listing has (FIPS_PLACE given) but the year's PLACE and COUSUB layers lack, and
    // a township likewise; a county unit with no join is never given a stand-in.
    const unit = (pid6: string, kind: ApproxUnit['kind'], fips_county = '001'): ApproxUnit => ({
      pid6,
      tab: 'General Purpose',
      fips_state: '99',
      fips_county,
      parent_pid6: null,
      kind,
      name: `Fixture unit ${pid6}`,
    });
    const { approx, unplaced } = planApproxDistricts({
      units: [
        unit('990060', 'city'),
        unit('990070', 'township'),
        unit('990080', 'city', '003'),
        unit('990090', 'county', '005'),
        unit('990100', 'city', '077'),
      ],
      exactByPid6: new Map([['990080', 'tiger:place:9900800']]),
      countyGeoids: new Set(['99001', '99003', '99005']),
    });
    expect(
      approx.map((d) => [d.key, d.jurisdictionKey, d.level, d.quality, d.via, d.name]),
    ).toEqual([
      [
        'county_approx:census:990060',
        'census:990060',
        'local',
        'county_approx',
        'tiger:county:99001',
        'Fixture unit 990060',
      ],
      [
        'county_approx:census:990070',
        'census:990070',
        'local',
        'county_approx',
        'tiger:county:99001',
        'Fixture unit 990070',
      ],
    ]);
    expect(unplaced).toEqual(['990100']);
  });

  it('every county of the layer is drawn, also one no unit uses', () => {
    // County 99005 has no government in the listing and no unit standing in through it.
    expect(
      undrawnCounties(
        new Set(['99005', '99001', '99003']),
        new Set(['tiger:county:99001', 'county_approx:census:990020', 'tiger:county:99003']),
      ),
    ).toEqual(['tiger:county:99005']);
    expect(undrawnCounties(new Set(['99001']), new Set(['tiger:county:99001']))).toEqual([]);
  });

  it('time zones follow the register', () => {
    const register = timezoneRegister([
      {
        state: 'ZZ',
        default: 'America/Chicago',
        county_overrides: [{ county_geoid: '99002', zone: 'America/Denver' }],
        source_url: 'https://www.ecfr.gov/current/title-49/part-71',
        quote: 'A fixture quote.',
        citation: '49 CFR 71 (fixture)',
      },
    ]);
    const unit = (kind: 'county' | 'special_district', county: string | null) => ({
      kind,
      fips_state: '99',
      fips_county: county,
    });
    expect(unitTimezone(register, 'ZZ', unit('county', '001'))).toBe('America/Chicago');
    expect(unitTimezone(register, 'ZZ', unit('county', '002'))).toBe('America/Denver');
    expect(unitTimezone(register, 'ZZ', unit('special_district', '002'))).toBe('America/Denver');
    // With a county override in the state, a unit with no county code cannot be placed.
    expect(unitTimezone(register, 'ZZ', unit('special_district', null))).toBeNull();
    expect(unitTimezone(register, 'YY', unit('county', '001'))).toBeNull();
    const state = stateJurisdictionRow({
      state: 'ZZ',
      name: 'Fixture State',
      population: null,
      register,
      label: null,
      checkedAt: CHECKED_AT,
    });
    expect(state.timezone).toBe('America/Chicago');
    expect(state.field_meta['timezone']).toMatchObject({
      confidence: 'medium',
      rule_citation: '49 CFR 71 (fixture)',
    });
    expect(
      stateJurisdictionRow({
        state: 'YY',
        name: 'Other Fixture State',
        population: null,
        register,
        label: null,
        checkedAt: CHECKED_AT,
      }).timezone,
    ).toBeNull();
  });
});

/** Stores the saved school finance sample with its edition record; `seeded` as a hand seed does. */
async function storeSchoolFinance(bucket: MemoryBucket, seeded: boolean): Promise<void> {
  const bytes = await s01Sample(SCHOOL_SAMPLE);
  await bucket.putBytes(
    bucketKeys.dataset(SCHOOL_FINANCE_DATASET, SCHOOL_FINANCE_EDITION, SCHOOL_FINANCE_FILE),
    bytes,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  await bucket.putJson(
    bucketKeys.dataset(SCHOOL_FINANCE_DATASET, SCHOOL_FINANCE_EDITION, EDITION_RECORD_FILE),
    {
      dataset: SCHOOL_FINANCE_DATASET,
      edition: SCHOOL_FINANCE_EDITION,
      downloaded_on: '2026-11-26',
      source_url: SCHOOL_FINANCE_URL,
      seeded,
      files: [
        {
          name: SCHOOL_FINANCE_FILE,
          url: SCHOOL_FINANCE_URL,
          sha256: 'b'.repeat(64),
          bytes: bytes.byteLength,
          etag: null,
          last_modified: null,
        },
      ],
    },
    EditionRecordSchema,
  );
}

describe('stage 1: the module and the state run', () => {
  it('declares its blocking checks and the 51 states', async () => {
    expect(s01Base.id).toBe('s01-base');
    expect(s01Base.blockingChecks).toEqual([
      'listing_header',
      'unit_counts',
      'join_rate',
      'geometry_valid',
      'finance_item_codes',
    ]);
    const { ctx } = scriptedRun(() => undefined);
    const states = await s01Base.states(ctx);
    expect(states).toHaveLength(51);
    expect(states).toContain('DC');
    expect(states).not.toContain('US');
  });

  it('a listing header failure stops the state early', async () => {
    const workbook = await changedCopy(renameColumn);
    const zip = storedZip([{ name: LISTING_FILE, data: workbook }]);
    const { ctx, fetcher } = scriptedRun((url) =>
      url === LISTING_URL ? { kind: 'body', contentType: 'application/zip', body: zip } : undefined,
    );
    const out: StageOutput = {
      writeRows() {
        throw new Error('a stage that failed its listing header writes nothing');
      },
    };
    const result = await runState(ctx, 'NC', { dryRun: false, out });
    expect(result.files).toEqual([]);
    expect(result.checks).toHaveLength(1);
    expect(result.checks[0]).toMatchObject({ name: 'listing_header', passed: false });
    expect(fetcher.requests.map((request) => [request.mode, request.url])).toEqual([
      ['download', LISTING_URL],
    ]);
  });

  it('a hand-seeded school finance file is read and asks for no seed', async () => {
    const page = { kind: 'body', contentType: 'text/html', body: '<html></html>' } as const;
    const { bucket, ctx } = scriptedRun((url) => (url === SCHOOL_FINANCE_URL ? page : undefined));
    expect(await loadSchool(ctx)).toEqual({ map: null, needsSeed: true });

    await storeSchoolFinance(bucket, true);
    const loaded = await loadSchool(ctx);
    expect(loaded.needsSeed).toBe(false);
    expect(loaded.map?.size).toBeGreaterThan(0);
  });

  it('school districts carry their budget', async () => {
    // The saved listing and school finance samples, stored as the base stage leaves them.
    const { bucket, ctx } = scriptedRun(() => undefined);
    await storeSchoolFinance(bucket, false);
    const schoolBudgets = await readSchoolBudgets(ctx);
    const units = (await rowsOf(await s01Sample(LISTING_SAMPLE))).filter(
      (row) => row.fips_state === '01',
    );
    // No government finance file was read: only the school file gives budgets.
    const noFinance: GovFinanceInputs = {
      unitFiles: [],
      unknownCodes: [],
      aggregate: null,
      summary: null,
      school2022: null,
      used: [],
    };
    const budgeted = stateBudgets({
      state: 'AL',
      fips: '01',
      units: units.map((listed) => ({ pid6: listed.pid6, kind: unitKind(listed) })),
      finance: noFinance,
      schoolBudgets,
      now: new Date(CHECKED_AT),
    });
    const rows = units.map((listed) => {
      const kind = unitKind(listed);
      return unitJurisdictionRow({
        state: 'AL',
        kind,
        listed,
        name: listed.unit_name,
        parentKey: null,
        website: null,
        register: timezoneRegister([]),
        budget: budgeted.budgets.get(listed.pid6) ?? null,
        label: null,
        checkedAt: CHECKED_AT,
      });
    });
    const byKey = new Map(rows.map((row) => [row.source_key, row]));
    // Baldwin County School District, read by hand: TOTALEXP 617631 thousand dollars.
    expect(byKey.get('census:100191')).toMatchObject({
      kind: 'school_district',
      budget_cents: 61_763_100_000,
      budget_year: 2024,
      field_meta: {
        budget_cents: {
          source_url: SCHOOL_FINANCE_URL,
          quote: 'PID6 100191, TOTALEXP 617631',
          confidence: 'medium',
          checked_at: '2026-11-26T00:00:00.000Z',
        },
      },
    });
    // Gulf Shores City School District is not among the saved 50 rows; Baldwin County is a county.
    expect(byKey.get('census:250371')).toMatchObject({ budget_cents: null, budget_year: null });
    expect(byKey.get('census:160514')).toMatchObject({ budget_cents: null, budget_year: null });
    const withBudget = rows.filter((row) => row.budget_cents !== null);
    expect(withBudget.every((row) => row.kind === 'school_district')).toBe(true);
    expect(withBudget).toHaveLength(24);
  });
});

// ---------------------------------------------------------------------------------------------
// base --refresh budgets

const GOV_FINANCE_FIXTURE = join(
  import.meta.dirname,
  '..',
  'sources',
  '__fixtures__',
  'gov-finance',
  '2022-individual-unit-file-de.zip',
);
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const REFRESH_NOW = new Date('2026-12-06T12:00:00.000Z');

type Cell = string | number | null;

/**
 * The saved Delaware cut of the 2022 zip with a state by level file written for the test: one
 * Delaware level 3 line (E89) holding `localThousands`.
 */
async function censusZipWithStateLevel(localThousands: number): Promise<Uint8Array> {
  const saved = (await readSavedSample(GOV_FINANCE_FIXTURE)).bytes;
  const temp = await toTempFile(Readable.from([Buffer.from(saved)]), '.zip');
  try {
    const entries = [];
    for (const entry of await listZip(temp.path)) {
      entries.push({
        name: entry.name,
        data: await buffer(await openZipEntry(temp.path, entry.name)),
      });
    }
    const line = `103 E89${String(localThousands).padStart(13)}${'0.00'.padStart(12)} 22\r\n`;
    entries.push({ name: '2022_Individual_Unit_files/22statetypepu.txt', data: Buffer.from(line) });
    return storedZip(entries);
  } finally {
    await temp.remove();
  }
}

/** A summary sheet in the 2022 table's layout, with each state's local direct expenditure. */
function summaryWorkbook(local: Readonly<Record<string, number>>): Promise<Uint8Array> {
  const states = [...PIPELINE_STATES].sort((a, b) => (a.name < b.name ? -1 : 1));
  const names: Cell[] = [null, 'Description', 'United States Total', null, null, null, null];
  const levels: Cell[] = [
    null,
    null,
    'State & local',
    'State & local',
    ' State',
    ' Local',
    ' Local',
  ];
  const kinds: Cell[] = [null, null, 'amount1', 'CV', 'amount', 'amount1', 'CV'];
  const line: Cell[] = [56, 'Direct expenditure', 1, 0, 1, 1, 0];
  for (const state of states) {
    names.push(state.name, null, null, null, null);
    levels.push('State & local', 'State & local', ' State', ' Local', ' Local');
    kinds.push('amount1', 'CV', 'amount', 'amount1', 'CV');
    line.push(1, 0, 1, local[state.code] ?? 1, 0);
  }
  return writeXlsx([{ name: SUMMARY_2022.sheet, rows: [names, levels, kinds, line] }]);
}

/** The 2022 school file with one row: Caesar Rodney School District, Delaware. */
function schoolWorkbook(totalExp: number): Promise<Uint8Array> {
  const row = SCHOOL_FINANCE_HEADER.map((name): Cell => {
    if (name === 'PID6') return '101855';
    if (name === 'FIPST') return '10';
    if (name === 'TOTALEXP') return totalExp;
    return null;
  });
  return writeXlsx([{ name: SCHOOL_FINANCE_2022.sheet, rows: [[...SCHOOL_FINANCE_HEADER], row] }]);
}

async function storeDataset(
  bucket: ReturnType<typeof scriptedRun>['bucket'],
  where: { dataset: string; edition: string; file: string; url: string },
  bytes: Uint8Array,
  contentType: string,
): Promise<void> {
  await bucket.putBytes(
    bucketKeys.dataset(where.dataset, where.edition, where.file),
    bytes,
    contentType,
  );
  await bucket.putJson(
    bucketKeys.dataset(where.dataset, where.edition, EDITION_RECORD_FILE),
    {
      dataset: where.dataset,
      edition: where.edition,
      downloaded_on: '2026-11-26',
      source_url: where.url,
      seeded: false,
      files: [
        {
          name: where.file,
          url: where.url,
          sha256: 'c'.repeat(64),
          bytes: bytes.byteLength,
          etag: null,
          last_modified: null,
        },
      ],
    },
    EditionRecordSchema,
  );
}

const OLD_META = {
  source_url: 'https://www2.census.gov/programs-surveys/gov-finances/tables/2022/old.csv',
  quote: 'an earlier figure',
  confidence: 'medium',
  checked_at: '2026-01-01T00:00:00.000Z',
} as const;
const POPULATION_META = {
  source_url: LISTING_URL,
  quote: 'POPULATION 1',
  confidence: 'medium',
  checked_at: '2026-01-01T00:00:00.000Z',
} as const;

function jurisdiction(
  pid6: string | null,
  kind: BJurisdiction['kind'],
  budget: { cents: number; year: number } | null,
): BJurisdiction {
  return BJurisdictionSchema.parse({
    source_key: pid6 === null ? 'state:DE' : `census:${pid6}`,
    kind,
    name: `Unit ${pid6 ?? 'DE'}`,
    state: 'DE',
    census_id: pid6,
    parent_key: null,
    population: 1,
    website: null,
    timezone: 'America/New_York',
    budget_cents: budget?.cents ?? null,
    budget_year: budget?.year ?? null,
    census_active: pid6 === null ? null : true,
    label_lng: null,
    label_lat: null,
    field_meta:
      budget === null
        ? { population: POPULATION_META }
        : { budget_cents: OLD_META, population: POPULATION_META },
  });
}

/** A complete stage 1 output for Delaware, written through the runner as a base run leaves it. */
async function previousOutput(ctx: ReturnType<typeof scriptedRun>['ctx']): Promise<void> {
  const module: StageModule = {
    id: 's01-base',
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve(['DE']),
    async run(_ctx, _state, opts) {
      const files = [
        await opts.out.writeRows('jurisdictions', [
          jurisdiction('101812', 'city', null),
          jurisdiction('101829', 'special_district', { cents: 1, year: 2022 }),
          jurisdiction('101855', 'school_district', null),
          jurisdiction('124143', 'county', { cents: 5, year: 2017 }),
          jurisdiction(null, 'state', null),
        ]),
        await opts.out.writeRows('districts', [
          { source_key: 'tiger:county:10001', name: 'Kent', population: 1.5 },
          { source_key: 'tiger:county:10003', name: 'New Castle', population: null },
        ]),
        await opts.out.writeRows('coverage', [
          { name: 'budgets:units', value: 99 },
          { name: 'finance_state_failed', value: 1 },
          { name: 'units:county', value: 1 },
        ]),
      ];
      return {
        files,
        checks: [
          { name: 'listing_header', passed: true, detail: 'four tabs' },
          { name: 'finance_state_total:DE', passed: false, detail: 'an earlier run' },
        ],
        datasets: {
          'census-gus': {
            edition: '2026',
            downloaded_on: '2026-11-26',
            source_url:
              'https://www2.census.gov/programs-surveys/gus/datasets/2026/gov_units_2026.zip',
          },
        },
      };
    },
  };
  const result = await runStage(module, ctx, ['DE'], { dryRun: false });
  expect(result.exitCode).toBe(0);
}

async function rowsOfStage<T>(
  bucket: ReturnType<typeof scriptedRun>['bucket'],
  name: string,
  schema: Parameters<typeof readStageRows<T>>[4],
): Promise<T[]> {
  const rows: T[] = [];
  for await (const row of readStageRows(bucket, 's01-base', 'DE', name, schema)) rows.push(row);
  return rows;
}

describe('stage 1: base --refresh budgets', () => {
  it('changes only the budget fields and the budget counters', async () => {
    const { bucket, ctx } = scriptedRun(() => undefined, REFRESH_NOW);
    const census = UNIT_FILES.find((file) => file.year === 2022);
    if (census === undefined) throw new Error('the census year has a unit file');
    // The saved cut's local direct expenditure: 91,020 + 145,388 + 2 thousand dollars. The summary
    // table's line 56 is far off: only the state by level file is the check's reference.
    await storeDataset(bucket, census, await censusZipWithStateLevel(236_410), 'application/zip');
    await storeDataset(bucket, SUMMARY_2022, await summaryWorkbook({ DE: 300_000 }), XLSX);
    await storeDataset(bucket, SCHOOL_FINANCE_2022, await schoolWorkbook(149_627), XLSX);
    await previousOutput(ctx);
    const before = await readStageMeta(bucket, 's01-base', 'DE');
    const beforeRows = await rowsOfStage(bucket, 'jurisdictions', BJurisdictionSchema);

    const run = await runStage(s01Base, ctx, ['DE'], { dryRun: false, refresh: 'budgets' });
    expect(run.exitCode).toBe(0);
    const after = await readStageMeta(bucket, 's01-base', 'DE');
    // The same files in the same order; only the coverage gains the budget counters.
    expect(after?.files.map((file) => [file.name, file.rows])).toEqual([
      ['jurisdictions', 5],
      ['districts', 2],
      ['coverage', 15],
    ]);
    expect(before?.files.map((file) => file.name)).toEqual([
      'jurisdictions',
      'districts',
      'coverage',
    ]);
    // The districts are copied unchanged, to the byte.
    expect(after?.files.find((file) => file.name === 'districts')?.sha256).toBe(
      before?.files.find((file) => file.name === 'districts')?.sha256,
    );

    const rows = await rowsOfStage(bucket, 'jurisdictions', BJurisdictionSchema);
    const strip = (row: BJurisdiction) => {
      const rest: Partial<BJurisdiction> = { ...row };
      delete rest.budget_cents;
      delete rest.budget_year;
      const fieldMeta = { ...row.field_meta };
      delete fieldMeta['budget_cents'];
      return { ...rest, field_meta: fieldMeta };
    };
    expect(rows.map(strip)).toEqual(beforeRows.map(strip));
    const byKey = new Map(rows.map((row) => [row.source_key, row]));
    const computed = (pid6: string, thousands: number) => ({
      budget_cents: thousands * 100_000,
      budget_year: 2022,
      field_meta: {
        budget_cents: {
          source_url: census.url,
          quote: `PID6 ${pid6}: total expenditure ${String(thousands)} (2022)`,
          confidence: 'medium',
          checked_at: '2026-11-26T00:00:00.000Z',
          rule_citation: TOTAL_EXPENDITURE_CITATION,
        },
        population: POPULATION_META,
      },
    });
    // Kent County (124143) and Farmington Town (101812) carry only Census-imputed ('I') lines
    // in the 2022 file, so neither is published as a reported budget.
    expect(byKey.get('census:124143')).toMatchObject({
      budget_cents: null,
      budget_year: null,
      field_meta: { population: POPULATION_META },
    });
    expect(byKey.get('census:124143')?.field_meta).not.toHaveProperty('budget_cents');
    // Caesar Rodney School District (101855) carries reported ('R') lines and keeps its budget.
    expect(byKey.get('census:101855')).toMatchObject(computed('101855', 149_627));
    expect(byKey.get('census:101812')).toMatchObject({
      budget_cents: null,
      budget_year: null,
      field_meta: { population: POPULATION_META },
    });
    // Hartly Tax Ditch states no expenditure: its earlier budget is gone, with its proof.
    expect(byKey.get('census:101829')).toMatchObject({
      budget_cents: null,
      budget_year: null,
      field_meta: { population: POPULATION_META },
    });
    expect(byKey.get('census:101829')?.field_meta).not.toHaveProperty('budget_cents');
    // The state government (type 0, ID 100000227523, reported 'R'): E27 42,682 + M21 2,309 + M27 60.
    expect(byKey.get('state:DE')).toMatchObject(computed('227523', 45_051));
    expect(Object.keys(byKey.get('state:DE')?.field_meta ?? {})).toEqual([
      'population',
      'budget_cents',
    ]);

    const coverage = await rowsOfStage(bucket, 'coverage', CoverageRowSchema);
    const counters = new Map(coverage.map((row) => [row.name, row.value]));
    expect(counters.get('units:county')).toBe(1);
    expect(counters.get('budgets:units')).toBe(4);
    expect(counters.get('budgets:with_budget')).toBe(1);
    expect(counters.get('finance_imputed_only')).toBe(2);
    expect(counters.get('finance_state_failed')).toBe(0);
    expect(counters.get('finance_state_diff_permille')).toBe(0);
    expect(counters.get('finance_no_expenditure_items')).toBe(1);
    expect(counters.get(STATE_GOVERNMENT_BUDGET_COUNTER)).toBe(1);

    expect(after?.checks.map((check) => [check.name, check.passed])).toEqual([
      ['listing_header', true],
      ['finance_item_codes', true],
      ['finance_state_total:DE', true],
      ['finance_school_check:DE', true],
    ]);
    expect(Object.keys(after?.datasets ?? {}).sort()).toEqual([
      'census-gus',
      'gov-finance',
      'gov-finance-summary-2022',
      'school-finance-2022',
    ]);
    // No school district differed: the conflicts file is written empty.
    const conflicts = await bucket.getStream(bucketKeys.conflictsReport('s01-base', 'DE'));
    if (conflicts === null) throw new Error('the conflicts file is written');
    const conflictRows = [];
    for await (const row of readNdjsonGz(conflicts.body, ConflictRowSchema)) conflictRows.push(row);
    expect(conflictRows).toEqual([]);
  });

  it('a state with no stage 1 output, and the nation, fail without writing', async () => {
    const { bucket, ctx } = scriptedRun(() => undefined, REFRESH_NOW);
    const out: StageOutput = {
      writeRows() {
        throw new Error('a refresh with nothing to refresh writes nothing');
      },
    };
    await expect(
      s01Base.run(ctx, 'DE', { dryRun: false, out, refresh: 'budgets' }),
    ).rejects.toBeInstanceOf(BudgetRefreshError);
    await expect(
      s01Base.run(ctx, 'US', { dryRun: false, out, refresh: 'budgets' }),
    ).rejects.toBeInstanceOf(BudgetRefreshError);
    expect(await readStageMeta(bucket, 's01-base', 'DE')).toBeNull();
  });

  it('withBudget clears a budget and its proof, or sets them', () => {
    const row = jurisdiction('124143', 'county', { cents: 5, year: 2017 });
    expect(withBudget(row, null)).toMatchObject({ budget_cents: null, budget_year: null });
    expect(withBudget(row, null).field_meta).toEqual({ population: POPULATION_META });
    const unbudgeted = jurisdiction('101812', 'city', null);
    const set = withBudget(unbudgeted, { cents: 7, year: 2024, meta: OLD_META });
    expect(set).toMatchObject({ budget_cents: 7, budget_year: 2024 });
    expect(Object.keys(set.field_meta)).toEqual(['population', 'budget_cents']);
  });
});

// ---------------------------------------------------------------------------------------------
// The state government's budget

/** One 32-character unit file line: ID, item code, amount in thousands, year and a flag. */
const unitLine = (id: string, item: string, thousands: number, year: number): string =>
  `${id}${item}${String(thousands).padStart(12)}${String(year)}R`;

/** A made-up unit file of the given year, summed through the reader as a real one is. */
async function unitFileOf(year: number, lines: readonly string[]): Promise<ReadUnitFile> {
  const spec = UNIT_FILES.find((file) => file.year === year);
  if (spec === undefined) throw new Error(`no unit file of ${String(year)}`);
  const sums = await sumUnitFile(readItemLines(Readable.from([`${lines.join('\r\n')}\r\n`])), null);
  return { spec, sums, checkedAt: '2026-11-26T00:00:00.000Z' };
}

const financeOf = (
  unitFiles: readonly ReadUnitFile[],
  unknownCodes: readonly string[] = [],
): GovFinanceInputs => ({
  unitFiles,
  unknownCodes,
  aggregate: null,
  summary: null,
  school2022: null,
  used: [],
});

// Made-up ZZ governments under FIPS 99: the state government (type 0) and a county (type 1).
const ZZ_STATE = '990000700001';
const ZZ_COUNTY = '991001100002';
const STATE_BUDGET_NOW = new Date('2026-12-06T12:00:00.000Z');

describe('stage 1: the state government budget', () => {
  it('state:ZZ receives budget_cents and budget_year from type 0 rows', async () => {
    const finance = financeOf([
      // The newest file's state government states no expenditure: the 2023 file is read.
      await unitFileOf(2024, [unitLine(ZZ_STATE, 'T01', 800, 2024)]),
      await unitFileOf(2023, [
        unitLine(ZZ_STATE, 'E27', 1_000, 2023),
        unitLine(ZZ_STATE, 'M21', 250, 2023),
        unitLine(ZZ_STATE, 'T01', 9_999, 2023),
        unitLine(ZZ_COUNTY, 'E27', 5, 2023),
      ]),
      await unitFileOf(2022, [unitLine(ZZ_STATE, 'E27', 777, 2022)]),
    ]);
    const budget = stateGovernmentBudget(finance, '99', STATE_BUDGET_NOW);
    const census2023 = UNIT_FILES.find((file) => file.year === 2023);
    expect(budget).toMatchObject({
      cents: 125_000_000,
      year: 2023,
      meta: {
        source_url: census2023?.url,
        quote: 'PID6 700001: total expenditure 1250 (2023)',
        confidence: 'medium',
        checked_at: '2026-11-26T00:00:00.000Z',
        rule_citation: TOTAL_EXPENDITURE_CITATION,
      },
    });
    const row = withBudget(
      stateJurisdictionRow({
        state: 'ZZ',
        name: 'Zed',
        population: null,
        register: timezoneRegister([]),
        label: null,
        checkedAt: CHECKED_AT,
      }),
      budget,
    );
    expect(BJurisdictionSchema.parse(row)).toMatchObject({
      source_key: 'state:ZZ',
      kind: 'state',
      census_id: null,
      budget_cents: 125_000_000,
      budget_year: 2023,
      field_meta: { budget_cents: { quote: 'PID6 700001: total expenditure 1250 (2023)' } },
    });
  });

  it('no budget when a code is unclassified, the state government is missing, doubled or negative', async () => {
    const one = await unitFileOf(2022, [unitLine(ZZ_STATE, 'E27', 10, 2022)]);
    expect(stateGovernmentBudget(financeOf([one]), '99', STATE_BUDGET_NOW)).not.toBeNull();
    // Any unclassified item code writes no computed figure anywhere.
    expect(stateGovernmentBudget(financeOf([one], ['ZZZ']), '99', STATE_BUDGET_NOW)).toBeNull();
    // Another state's government is not this one's; no file at all gives nothing.
    expect(stateGovernmentBudget(financeOf([one]), '10', STATE_BUDGET_NOW)).toBeNull();
    expect(stateGovernmentBudget(financeOf([]), '99', STATE_BUDGET_NOW)).toBeNull();
    // Only a county states expenditure.
    const countyOnly = await unitFileOf(2022, [unitLine(ZZ_COUNTY, 'E27', 10, 2022)]);
    expect(stateGovernmentBudget(financeOf([countyOnly]), '99', STATE_BUDGET_NOW)).toBeNull();
    // Two type 0 governments in one state: which one is the state is not known.
    const doubled = await unitFileOf(2022, [
      unitLine(ZZ_STATE, 'E27', 10, 2022),
      unitLine('990000700002', 'E27', 20, 2022),
    ]);
    expect(stateGovernmentBudget(financeOf([doubled]), '99', STATE_BUDGET_NOW)).toBeNull();
    // A net negative total (recoveries beyond spending) is no budget, and no older file stands in.
    const negative = await unitFileOf(2023, [unitLine(ZZ_STATE, 'E27', -10, 2023)]);
    expect(stateGovernmentBudget(financeOf([negative, one]), '99', STATE_BUDGET_NOW)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// Websites: step 10's listed addresses and discovery, and base --part websites

const WEBSITES_NOW = new Date('2026-12-01T04:13:00.000Z');
const ALPHA_ADDRESS = 'www.fixture-alpha.example.test';
const HTML_TYPE = 'text/html; charset=utf-8';

function listingRow(
  pid6: string,
  name: string,
  webAddress: string | null,
  fipsState = '10',
): ParsedListingRow {
  return {
    tab: 'General Purpose',
    pid6,
    unit_name: name,
    unit_type: '2 - MUNICIPAL',
    title: null,
    city: null,
    state: fipsState === '10' ? 'DE' : 'DC',
    zip: null,
    web_address: webAddress,
    political_code_description: null,
    population: 10,
    population_source_year: 2024,
    fips_state: fipsState,
    fips_county: '001',
    fips_place: null,
    county_area_name: null,
    active: true,
    function_name: null,
    school_enrollment: null,
    enrollment_year: null,
    school_level_description: null,
    parent_pid6: null,
    parent_unit_name: null,
  };
}

function siteUnit(pid6: string, kind: BJurisdiction['kind'], name: string): BJurisdiction {
  return BJurisdictionSchema.parse({
    source_key: `census:${pid6}`,
    kind,
    name,
    state: 'DE',
    census_id: pid6,
    parent_key: null,
    population: 10,
    website: null,
    timezone: 'America/New_York',
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: null,
    label_lat: null,
    field_meta: {
      population: POPULATION_META,
      timezone: { ...POPULATION_META, quote: 'zone' },
    },
  });
}

function districtRow(key: string, jurisdictionKey: string, quality = 'exact') {
  return {
    source_key: key,
    jurisdiction_key: jurisdictionKey,
    name: key,
    level: 'local',
    geometry_quality: quality,
    geom_hash: 'a'.repeat(64),
    population: 10,
    population_18: 8,
    lean: null,
    lean_basis: null,
    field_meta: {},
  };
}

/**
 * A Delaware stage 1 output of three fixture units, the listing they come from, and a fetcher that
 * answers the registry, Wikidata and the sites.
 */
async function websitesSetup() {
  const registry = [
    DOTGOV_HEADER.join(','),
    'FIXTUREALPHAZZ.GOV,City,Town of Fixture Alpha,,Alpha,DE,fixture@example.test',
    'FIXTUREBRAVOZZ.GOV,City,City of Fixture Bravo,,Bravo,DE,fixture@example.test',
    '',
  ].join('\n');
  const sparql = JSON.stringify({
    head: { vars: [] },
    results: {
      bindings: [
        {
          item: { type: 'uri', value: 'http://www.wikidata.org/entity/Q999200011' },
          fips: { type: 'literal', value: '1000001' },
          site: { type: 'uri', value: 'https://alpha-elsewhere.example.test/' },
        },
      ],
    },
  });
  const pages: Record<string, string> = {
    [`https://${ALPHA_ADDRESS}/`]: '<title>Fixture Alpha, Delaware</title>',
    'https://fixturealphazz.gov/': '<title>Fixture Alpha</title>',
    'https://alpha-elsewhere.example.test/': '<title>Fixture Alpha</title>',
    'https://fixturebravozz.gov/': '<title>Welcome to Fixture Bravo, DE</title>',
  };
  const run = scriptedRun((url) => {
    if (url === DOTGOV_URL) return { kind: 'body', contentType: 'text/csv', body: registry };
    if (url.startsWith(WIKIDATA_SPARQL)) {
      return { kind: 'body', contentType: 'application/sparql-results+json', body: sparql };
    }
    const page = pages[url];
    return page === undefined ? undefined : { kind: 'body', contentType: HTML_TYPE, body: page };
  }, WEBSITES_NOW);
  await writeParsedListing(run.ctx, [
    listingRow('990001', 'CITY OF FIXTURE ALPHA', ALPHA_ADDRESS),
    listingRow('990002', 'CITY OF FIXTURE BRAVO', null),
    listingRow('990003', 'FIXTURE DITCH', null),
    listingRow('990009', 'CITY OF FIXTURE BRAVO', null, '11'),
  ]);
  const previous: StageModule = {
    id: 's01-base',
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve(['DE']),
    async run(_ctx, _state, opts) {
      const files = [
        await opts.out.writeRows('jurisdictions', [
          siteUnit('990001', 'city', 'Fixture Alpha city'),
          siteUnit('990002', 'city', 'Fixture Bravo city'),
          siteUnit('990003', 'special_district', 'Fixture Ditch'),
          jurisdiction(null, 'state', null),
        ]),
        await opts.out.writeRows('districts', [
          districtRow('county_approx:census:990003', 'census:990003', 'county_approx'),
          districtRow('tiger:county:10001', 'state:DE'),
          districtRow('tiger:place:1000001', 'census:990001'),
          districtRow('tiger:place:1000002', 'census:990002'),
        ]),
        await opts.out.writeRows('district_fallbacks', [
          {
            source_key: 'county_approx:census:990003|tiger:county:10001',
            district_key: 'county_approx:census:990003',
            via_district_key: 'tiger:county:10001',
          },
        ]),
        await opts.out.writeRows('coverage', [
          { name: 'units:city', value: 2 },
          { name: 'units_website_valid', value: 0 },
          { name: 'units_with_website', value: 9 },
          { name: 'website_invalid', value: 9 },
        ]),
      ];
      return {
        files,
        checks: [{ name: 'listing_header', passed: true, detail: 'four tabs' }],
        datasets: {
          'census-gus': {
            edition: '2026',
            downloaded_on: '2026-11-26',
            source_url: LISTING_URL,
          },
        },
      };
    },
  };
  expect((await runStage(previous, run.ctx, ['DE'], { dryRun: false })).exitCode).toBe(0);
  return run;
}

describe('stage 1: websites', () => {
  it('a listed address is never replaced by a discovered one', async () => {
    const { bucket, ctx, fetcher } = await websitesSetup();
    const result = await runStage(s01Base, ctx, ['DE'], { dryRun: false, part: 'websites' });
    expect(result.exitCode).toBe(0);
    const rows = new Map(
      (await rowsOfStage(bucket, 'jurisdictions', BJurisdictionSchema)).map((row) => [
        row.source_key,
        row,
      ]),
    );
    const checkedAt = WEBSITES_NOW.toISOString();
    // The registry and Wikidata both name a site for Fixture Alpha, which lists its own address.
    expect(rows.get('census:990001')?.website).toBe(`https://${ALPHA_ADDRESS}/`);
    expect(rows.get('census:990001')?.field_meta['website']).toEqual({
      source_url: LISTING_URL,
      quote: `PID6 990001: WEB_ADDRESS ${ALPHA_ADDRESS}`,
      confidence: 'medium',
      checked_at: checkedAt,
    });
    const asked = fetcher.requests.map((request) => request.url);
    expect(asked).not.toContain('https://fixturealphazz.gov/');
    expect(asked).not.toContain('https://alpha-elsewhere.example.test/');
    // Fixture Bravo lists none: the registry names its site, kept after its home page named it.
    expect(rows.get('census:990002')?.website).toBe('https://fixturebravozz.gov/');
    expect(rows.get('census:990002')?.field_meta['website']).toEqual({
      source_url: DOTGOV_URL,
      quote: 'fixturebravozz.gov | City of Fixture Bravo | DE',
      confidence: 'medium',
      checked_at: checkedAt,
    });
    // The site's home page was requested once: the name check read the validation's body.
    expect(asked.filter((url) => url === 'https://fixturebravozz.gov/')).toHaveLength(1);
    expect(rows.get('census:990003')?.website).toBeNull();
    const counters = new Map(
      (await rowsOfStage(bucket, 'coverage', CoverageRowSchema)).map((row) => [
        row.name,
        row.value,
      ]),
    );
    expect(Object.fromEntries(counters)).toEqual({
      'units:city': 2,
      units_with_website: 1,
      units_website_from_nces: 0,
      units_website_valid: 1,
      website_invalid: 0,
      website_unchecked: 0,
      'website_discovered:civicpatch': 0,
      'website_discovered:dotgov': 1,
      'website_discovered:ipeds': 0,
      'website_discovered:wikidata': 0,
      website_discovery_unconfirmed: 0,
    });
  });

  it('part websites keeps the other files', async () => {
    const { bucket, ctx } = await websitesSetup();
    const before = await readStageMeta(bucket, 's01-base', 'DE');
    const beforeRows = await rowsOfStage(bucket, 'jurisdictions', BJurisdictionSchema);
    const run = await runStage(s01Base, ctx, ['DE'], { dryRun: false, part: 'websites' });
    expect(run.exitCode).toBe(0);
    const after = await readStageMeta(bucket, 's01-base', 'DE');
    expect(after?.files.map((file) => file.name)).toEqual(before?.files.map((file) => file.name));
    for (const name of ['districts', 'district_fallbacks']) {
      const sha = (meta: typeof after) => meta?.files.find((file) => file.name === name)?.sha256;
      expect(sha(after), name).toBe(sha(before));
    }
    // Only the website and its proof change; the proof takes its place after population.
    const rows = await rowsOfStage(bucket, 'jurisdictions', BJurisdictionSchema);
    const strip = (row: BJurisdiction) => {
      const fieldMeta = { ...row.field_meta };
      delete fieldMeta['website'];
      return { ...row, website: null, field_meta: fieldMeta };
    };
    expect(rows.map(strip)).toEqual(beforeRows.map(strip));
    expect(Object.keys(rows.find((row) => row.census_id === '990002')?.field_meta ?? {})).toEqual([
      'population',
      'website',
      'timezone',
    ]);
    expect(rows.find((row) => row.source_key === 'state:DE')).toEqual(
      beforeRows.find((row) => row.source_key === 'state:DE'),
    );
    expect(after?.checks).toEqual(before?.checks);
    expect(Object.keys(after?.datasets ?? {}).sort()).toEqual(['census-gus', 'dotgov-domains']);
    expect(after?.datasets['dotgov-domains']).toMatchObject({
      edition: '2026-12-01',
      source_url: DOTGOV_URL,
    });
  });

  it('a school unit the listing gives no address takes its NCES directory website, never a discovered one', async () => {
    const schoolAddress = 'www.fixture-schools.example.test';
    const cells: Partial<Record<(typeof CCD_LEA_HEADER)[number], string>> = {
      SCHOOL_YEAR: '2024-2025',
      FIPST: '10',
      ST: 'DE',
      LEA_NAME: 'Fixture Unified School District',
      LEAID: '1000004',
      WEBSITE: schoolAddress,
      UPDATED_STATUS: '1',
      LEA_TYPE: '1',
      CHARTER_LEA: 'NOTCHR',
    };
    const directory = storedZip([
      {
        name: CCD_LEA.entry,
        data: Buffer.from(
          `${CCD_LEA_HEADER.join(',')}\r\n${CCD_LEA_HEADER.map((name) => cells[name] ?? '').join(',')}\r\n`,
        ),
      },
    ]);
    const registry = [
      DOTGOV_HEADER.join(','),
      'FIXTURESCHOOLSZZ.GOV,School District,Fixture Unified School District,,Alpha,DE,fixture@example.test',
      '',
    ].join('\n');
    const { bucket, ctx, fetcher } = scriptedRun((url) => {
      if (url === CCD_LEA.url) {
        return { kind: 'body', contentType: 'application/x-zip-compressed', body: directory };
      }
      if (url === DOTGOV_URL) return { kind: 'body', contentType: 'text/csv', body: registry };
      if (url === `https://${schoolAddress}/` || url === 'https://fixtureschoolszz.gov/') {
        return { kind: 'body', contentType: HTML_TYPE, body: '<title>Fixture Unified</title>' };
      }
      return undefined;
    }, WEBSITES_NOW);
    await writeParsedListing(ctx, [listingRow('990004', 'FIXTURE UNIFIED SCHOOL DISTRICT', null)]);
    const previous: StageModule = {
      id: 's01-base',
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['DE']),
      async run(_ctx, _state, opts) {
        const files = [
          await opts.out.writeRows('jurisdictions', [
            siteUnit('990004', 'school_district', 'Fixture Unified School District'),
          ]),
          await opts.out.writeRows('districts', [
            districtRow('tiger:unsd:1000004', 'census:990004'),
          ]),
          await opts.out.writeRows('coverage', [{ name: 'units:school_district', value: 1 }]),
        ];
        return { files, checks: [], datasets: {} };
      },
    };
    expect((await runStage(previous, ctx, ['DE'], { dryRun: false })).exitCode).toBe(0);

    const result = await runStage(s01Base, ctx, ['DE'], { dryRun: false, part: 'websites' });
    expect(result.exitCode).toBe(0);
    const [row] = await rowsOfStage(bucket, 'jurisdictions', BJurisdictionSchema);
    expect(row?.website).toBe(`https://${schoolAddress}/`);
    expect(row?.field_meta['website']).toEqual({
      source_url: CCD_LEA.url,
      quote: `LEAID 1000004: WEBSITE ${schoolAddress}`,
      confidence: 'medium',
      checked_at: WEBSITES_NOW.toISOString(),
    });
    const asked = fetcher.requests.map((request) => request.url);
    expect(asked).not.toContain(DOTGOV_URL);
    expect(asked).not.toContain('https://fixtureschoolszz.gov/');
    expect(asked.some((url) => url.startsWith(WIKIDATA_SPARQL))).toBe(false);
    const counters = Object.fromEntries(
      (await rowsOfStage(bucket, 'coverage', CoverageRowSchema)).map((c) => [c.name, c.value]),
    );
    expect(counters).toMatchObject({
      units_with_website: 1,
      units_website_from_nces: 1,
      units_website_valid: 1,
      'website_discovered:dotgov': 0,
      'website_discovered:wikidata': 0,
    });
    const meta = await readStageMeta(bucket, 's01-base', 'DE');
    expect(meta?.datasets[CCD_LEA.dataset]).toMatchObject({
      edition: CCD_LEA.edition,
      source_url: CCD_LEA.url,
    });
  });

  it('falls back to the verified NCES website when a school district Census address is dead', async () => {
    const deadCensusAddress = 'old-dead-district.k12.de.us';
    const liveNcesAddress = 'fixtureunified.org';
    const liveCensusAddress = 'live-district.org';
    const unusedNcesAddress = 'unused-nces-fallback.org';
    const rowFor = (leaid: string, name: string, website: string): string => {
      const cells: Partial<Record<(typeof CCD_LEA_HEADER)[number], string>> = {
        FIPST: '10',
        ST: 'DE',
        LEA_NAME: name,
        LEAID: leaid,
        WEBSITE: website,
        UPDATED_STATUS: '1',
        LEA_TYPE: '1',
        CHARTER_LEA: 'NOTCHR',
      };
      return CCD_LEA_HEADER.map((col) => cells[col] ?? '').join(',');
    };
    const directory = storedZip([
      {
        name: CCD_LEA.entry,
        data: Buffer.from(
          `${CCD_LEA_HEADER.join(',')}\r\n` +
            `${rowFor('1000004', 'Fixture Unified School District', liveNcesAddress)}\r\n` +
            `${rowFor('1000005', 'Live Census School District', unusedNcesAddress)}\r\n`,
        ),
      },
    ]);
    const { bucket, ctx, fetcher } = scriptedRun((url) => {
      if (url === CCD_LEA.url) {
        return { kind: 'body', contentType: 'application/x-zip-compressed', body: directory };
      }
      if (url === `https://${deadCensusAddress}/`) {
        return { kind: 'body', status: 404, contentType: HTML_TYPE, body: 'Not Found' };
      }
      if (url === `https://${liveNcesAddress}/`) {
        return { kind: 'body', contentType: HTML_TYPE, body: '<title>Fixture Unified</title>' };
      }
      if (url === `https://${liveCensusAddress}/`) {
        return { kind: 'body', contentType: HTML_TYPE, body: '<title>Live Census</title>' };
      }
      return undefined;
    }, WEBSITES_NOW);
    await writeParsedListing(ctx, [
      listingRow('990004', 'FIXTURE UNIFIED SCHOOL DISTRICT', deadCensusAddress),
      listingRow('990005', 'LIVE CENSUS SCHOOL DISTRICT', liveCensusAddress),
    ]);
    const previous: StageModule = {
      id: 's01-base',
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['DE']),
      async run(_ctx, _state, opts) {
        const files = [
          await opts.out.writeRows('jurisdictions', [
            siteUnit('990004', 'school_district', 'Fixture Unified School District'),
            siteUnit('990005', 'school_district', 'Live Census School District'),
          ]),
          await opts.out.writeRows('districts', [
            districtRow('tiger:unsd:1000004', 'census:990004'),
            districtRow('tiger:unsd:1000005', 'census:990005'),
          ]),
          await opts.out.writeRows('coverage', [{ name: 'units:school_district', value: 2 }]),
        ];
        return { files, checks: [], datasets: {} };
      },
    };
    expect((await runStage(previous, ctx, ['DE'], { dryRun: false })).exitCode).toBe(0);

    const result = await runStage(s01Base, ctx, ['DE'], { dryRun: false, part: 'websites' });
    expect(result.exitCode).toBe(0);
    const byKey = new Map(
      (await rowsOfStage(bucket, 'jurisdictions', BJurisdictionSchema)).map((r) => [
        r.source_key,
        r,
      ]),
    );
    expect(byKey.get('census:990004')?.website).toBe(`https://${liveNcesAddress}/`);
    expect(byKey.get('census:990004')?.field_meta['website']).toEqual({
      source_url: CCD_LEA.url,
      quote: `LEAID 1000004: WEBSITE ${liveNcesAddress}`,
      confidence: 'medium',
      checked_at: WEBSITES_NOW.toISOString(),
    });
    // A live Census address is kept as-is without fetching its NCES fallback URL.
    expect(byKey.get('census:990005')?.website).toBe(`https://${liveCensusAddress}/`);
    const asked = fetcher.requests.map((request) => request.url);
    expect(asked).toContain(`https://${deadCensusAddress}/`);
    expect(asked).toContain(`https://${liveNcesAddress}/`);
    expect(asked).not.toContain(`https://${unusedNcesAddress}/`);

    const counters = Object.fromEntries(
      (await rowsOfStage(bucket, 'coverage', CoverageRowSchema)).map((c) => [c.name, c.value]),
    );
    expect(counters).toMatchObject({
      units_with_website: 2,
      units_website_from_nces: 1,
      units_website_valid: 2,
      website_invalid: 0,
    });
  });

  it('sends any invalid listed address (not only parked domains) to discovery and recovers a live .gov site', async () => {
    const deadCitySite = 'dead-city-site.example.org';
    const liveGovSite = 'fixturetown-de.gov';
    const dotgovCsv = `${DOTGOV_HEADER.join(',')}\n${liveGovSite},City,City of Fixturetown,,Fixturetown,DE,\n`;
    const { bucket, ctx } = scriptedRun((url) => {
      if (url === DOTGOV_URL) {
        return { kind: 'body', contentType: 'text/csv', body: dotgovCsv };
      }
      if (url === `https://${liveGovSite}/`) {
        return {
          kind: 'body',
          contentType: 'text/html',
          body: '<html><head><title>City of Fixturetown, DE</title></head><body><h1>City of Fixturetown</h1></body></html>',
        };
      }
      if (url.startsWith(WIKIDATA_SPARQL)) {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: '{"results":{"bindings":[]}}',
        };
      }
      return { kind: 'error', status: 404, reason: 'http_status' };
    }, WEBSITES_NOW);
    await writeParsedListing(ctx, [listingRow('990010', 'CITY OF FIXTURETOWN', deadCitySite)]);
    const previous: StageModule = {
      id: 's01-base',
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['DE']),
      async run(_ctx, _state, opts) {
        const files = [
          await opts.out.writeRows('jurisdictions', [
            siteUnit('990010', 'city', 'Fixturetown city'),
            jurisdiction(null, 'state', null),
          ]),
          await opts.out.writeRows('districts', [
            districtRow('tiger:place:1000010', 'census:990010'),
          ]),
          await opts.out.writeRows('coverage', [{ name: 'units:city', value: 1 }]),
        ];
        return {
          files,
          checks: [],
          datasets: {},
        };
      },
    };
    expect((await runStage(previous, ctx, ['DE'], { dryRun: false })).exitCode).toBe(0);

    const result = await runStage(s01Base, ctx, ['DE'], { dryRun: false, part: 'websites' });
    expect(result.exitCode).toBe(0);
    const rows = await rowsOfStage(bucket, 'jurisdictions', BJurisdictionSchema);
    expect(rows.find((r) => r.source_key === 'census:990010')?.website).toBe(
      `https://${liveGovSite}/`,
    );
    const counters = Object.fromEntries(
      (await rowsOfStage(bucket, 'coverage', CoverageRowSchema)).map((c) => [c.name, c.value]),
    );
    expect(counters).toMatchObject({
      units_with_website: 1,
      website_invalid: 1,
      'website_discovered:dotgov': 1,
    });
  });

  it('a state with no stage 1 output, and the nation, fail without writing', async () => {
    const { bucket, ctx } = scriptedRun(() => undefined, WEBSITES_NOW);
    const out: StageOutput = {
      writeRows() {
        throw new Error('a refresh with nothing to refresh writes nothing');
      },
    };
    await expect(
      s01Base.run(ctx, 'DE', { dryRun: false, out, part: 'websites' }),
    ).rejects.toBeInstanceOf(WebsiteRefreshError);
    await expect(
      s01Base.run(ctx, 'US', { dryRun: false, out, part: 'websites' }),
    ).rejects.toBeInstanceOf(WebsiteRefreshError);
    expect(await readStageMeta(bucket, 's01-base', 'DE')).toBeNull();
  });
});

describe('stage 1: voting districts', () => {
  // The made-up VTD20 and block assignment files (fixture state FIPS 99) served as South Dakota's.
  const BLOCKS_KEY = 'datasets/pl94171/2020/blocks-SD.ndjson.gz';
  const PL_URL = 'https://example.test/pl94171/sd2020.pl.zip';
  const MASK: MultiPolygonCoords = [
    [
      [
        [-1, -1],
        [3, -1],
        [3, 3],
        [-1, 3],
        [-1, -1],
      ],
    ],
  ];

  async function run(rollout: readonly string[], vtdLayer?: FixtureLayer, assignment?: string) {
    const vtd = await vtdZipBytes(vtdLayer);
    const baf = await bafZipBytes(assignment);
    const listing =
      '<html><body><a href="tl_2020_46_vtd20.zip">tl_2020_46_vtd20.zip</a></body></html>';
    const { ctx, bucket, fetcher } = scriptedRun((url) => {
      if (url === VTD_ROOT) return { kind: 'body', contentType: 'text/html', body: listing };
      if (url === `${VTD_ROOT}tl_2020_46_vtd20.zip`) {
        return { kind: 'body', contentType: 'application/zip', body: vtd };
      }
      if (url === `${BAF_ROOT}BlockAssign_ST46_SD.zip`) {
        return { kind: 'body', contentType: 'application/zip', body: baf };
      }
      return undefined;
    });
    await bucket.putBytes(BLOCKS_KEY, encodeNdjsonGz([...FIXTURE_BLOCKS]), 'application/gzip');
    const compared: VtdShape[][] = [];
    const layer = await votingDistrictLayer(
      ctx,
      'SD',
      {
        rollout: new Set(rollout),
        stateFips: '46',
        mask: MASK,
        blocksKey: BLOCKS_KEY,
        plFileUrl: PL_URL,
      },
      {
        compare: (_ctx, _state, vtds) => {
          compared.push([...vtds]);
          return Promise.resolve({
            status: 'compared',
            counters: { 'vtd:vest_agree': 2, 'vtd:vest_differ': 1 },
            report: { key: 'reports/precincts/SD.ndjson.gz', rows: 1 },
            edition: '2021-06-01',
          });
        },
      },
    );
    return { layer, compared, requests: fetcher.requests.map((request) => request.url) };
  }

  it('a precinct state gets voting districts', async () => {
    const { layer, compared } = await run(['SD']);
    if (layer === null) throw new Error('SD is in the rollout');
    expect(
      layer.districts.map((d) => [
        d.source_key,
        d.jurisdiction_key,
        d.name,
        d.level,
        d.geometry_quality,
        d.population,
        d.population_18,
      ]),
    ).toEqual([
      [
        'tiger:vtd:99001000001',
        'state:SD',
        'Precinct Fixture North (2020 map)',
        'special',
        'exact',
        30,
        23,
      ],
      [
        'tiger:vtd:99001000002',
        'state:SD',
        'Precinct Fixture 1 (2020 map)',
        'special',
        'exact',
        40,
        30,
      ],
      [
        'tiger:vtd:99003000001',
        'state:SD',
        'Precinct Fixture 1 (2020 map)',
        'special',
        'exact',
        80,
        60,
      ],
    ]);
    // One exact geometry row per district, with its hash; the check passes.
    expect(layer.geometry.map((g) => [g.source_key, g.geom_hash])).toEqual(
      layer.districts.map((d) => [d.source_key, d.geom_hash]),
    );
    expect(layer.geometry.every((g) => g.lookup_wkb !== null && g.display_wkb !== null)).toBe(true);
    expect(layer.check.passed).toBe(true);
    // The pseudo district is counted, never written; its county is not all actual.
    expect(layer.counties).toEqual([
      { county_geoid: '99001', actual: 2, pseudo: 0 },
      { county_geoid: '99003', actual: 1, pseudo: 1 },
    ]);
    expect(layer.counters).toEqual({
      'vtd:actual': 3,
      'vtd:pseudo': 1,
      'vtd:counties_all_actual': 1,
      'vtd:invalid_code_features': 0,
      'vtd:invalid_code_blocks': 0,
      'vtd:counties_with_invalid_codes': 0,
      'vtd:vest_agree': 2,
      'vtd:vest_differ': 1,
    });
    // VEST is compared after geometry, with the shapes of the districts kept.
    expect(compared).toHaveLength(1);
    expect(compared[0]?.map((shape) => shape.geoid20)).toEqual([
      '99001000001',
      '99001000002',
      '99003000001',
    ]);
    expect(compared[0]?.every((shape) => /^[0-9a-f]+$/.test(shape.wkbHex))).toBe(true);
    expect(layer.used).toEqual([
      ['tiger-vtd20', '2020'],
      ['tiger-baf2020', '2020'],
      ['vest', '2021-06-01'],
    ]);
  });

  it('skips unsupported codes in both sources and compares only retained shapes', async () => {
    const source = await fixtureLayer();
    for (const { properties } of source.features) {
      if (properties['GEOID20'] === '99001000001') properties['GEOID20'] = '99001#00001';
    }
    const text = (await fixtureAssignmentText()).replaceAll('|001|000001', '|001|#00001');
    const { layer, compared } = await run(['SD'], source, text);
    expect(layer?.counters).toMatchObject({
      'vtd:actual': 2,
      'vtd:pseudo': 1,
      'vtd:counties_all_actual': 0,
      'vtd:invalid_code_features': 1,
      'vtd:invalid_code_blocks': 2,
      'vtd:counties_with_invalid_codes': 1,
    });
    expect(layer?.counties).toEqual([
      { county_geoid: '99001', actual: 1, pseudo: 0, incomplete: true },
      { county_geoid: '99003', actual: 1, pseudo: 1 },
    ]);
    expect(layer?.districts.map((d) => [d.source_key, d.population])).toEqual([
      ['tiger:vtd:99001000002', 40],
      ['tiger:vtd:99003000001', 80],
    ]);
    expect(compared[0]?.map((d) => d.geoid20)).toEqual(['99001000002', '99003000001']);
    await expect(run(['SD'], source)).rejects.toThrow(/99001000001/);
  });

  it('a bad assignment alone marks its county incomplete and still requires a known block', async () => {
    const text = (await fixtureAssignmentText()).replace('|000002', '|?');
    const { layer } = await run(['SD'], undefined, text);
    expect(layer?.counties[0]).toEqual({
      county_geoid: '99001',
      actual: 2,
      pseudo: 0,
      incomplete: true,
    });
    expect(layer?.districts[1]?.population).toBeNull();
    expect(layer?.counters).toMatchObject({
      'vtd:invalid_code_blocks': 1,
      'vtd:counties_all_actual': 0,
    });
    await expect(
      run(['SD'], undefined, text.replace('990010001002000', '990010001002999')),
    ).rejects.toThrow(/missing from the block table/);
  });

  it('reports a fully skipped layer without attempting a comparison', async () => {
    const source = await fixtureLayer();
    for (const { properties } of source.features) {
      const geoid = properties['GEOID20'] ?? '';
      properties['GEOID20'] = geoid.slice(0, 5) + '#' + geoid.slice(6);
    }
    const text = (await fixtureAssignmentText()).replaceAll(/\|(?:00000[12]|ZZZZZZ)/g, '|#00000');
    const { layer, compared } = await run(['SD'], source, text);
    expect(layer?.districts).toEqual([]);
    expect(layer?.geometry).toEqual([]);
    expect(layer?.counties).toEqual(
      ['99001', '99003'].map((county_geoid) => ({
        county_geoid,
        actual: 0,
        pseudo: 0,
        incomplete: true,
      })),
    );
    expect(layer?.counters).toMatchObject({
      'vtd:invalid_code_features': 4,
      'vtd:invalid_code_blocks': 5,
      'vtd:counties_with_invalid_codes': 2,
    });
    expect(compared).toEqual([]);
  });

  it('a voting district left without a shape holds the state back, not the bundle', async () => {
    // Fixture Second County's actual district comes with no shape.
    const shapeless = await fixtureLayer();
    for (const feature of shapeless.features) {
      if (feature.properties['GEOID20'] === '99003000001') feature.geometry = null;
    }
    const { layer, compared } = await run(['SD'], shapeless);
    if (layer === null) throw new Error('SD is in the rollout');
    expect(layer.districts).toEqual([]);
    expect(layer.geometry).toEqual([]);
    expect(layer.check.passed).toBe(true);
    expect(layer.check.detail).toMatch(/^held: .*tiger:vtd:99003000001/);
    expect(compared).toEqual([]);
    // The file's counts stay; with no district, stage 4 keeps every county's stand-in.
    expect(layer.counters).toEqual({
      'vtd:actual': 3,
      'vtd:pseudo': 1,
      'vtd:counties_all_actual': 1,
      'vtd:invalid_code_features': 0,
      'vtd:invalid_code_blocks': 0,
      'vtd:counties_with_invalid_codes': 0,
    });
  });

  it('still holds all districts if a retained shape is missing alongside an invalid code', async () => {
    const source = await fixtureLayer();
    for (const feature of source.features) {
      if (feature.properties['GEOID20'] === '99003000001') feature.geometry = null;
      if (feature.properties['GEOID20'] === '99001000002')
        feature.properties['GEOID20'] = '99001#00002';
    }
    const text = (await fixtureAssignmentText()).replace('|000002', '|#00002');
    const { layer, compared } = await run(['SD'], source, text);
    expect(layer?.check.detail).toMatch(/^held: .*tiger:vtd:99003000001/);
    expect(layer?.districts).toEqual([]);
    expect(layer?.counters['vtd:invalid_code_features']).toBe(1);
    expect(compared).toEqual([]);
  });

  it('checks the pinned Texas archive before seat rollout and never substitutes TIGER', async () => {
    const { ctx, fetcher } = scriptedRun((url) =>
      url === TX_26P.shape
        ? { kind: 'body', contentType: 'application/zip', body: Buffer.from('changed') }
        : undefined,
    );
    const input = {
      rollout: new Set<string>(),
      stateFips: '48',
      mask: MASK,
      blocksKey: BLOCKS_KEY,
      plFileUrl: PL_URL,
    };
    await expect(votingDistrictLayer(ctx, 'TX', { ...input, stateFips: '47' })).rejects.toThrow(
      'Inconsistent Texas map state',
    );
    await expect(votingDistrictLayer(ctx, 'TX', input)).rejects.toThrow(
      'Texas precinct archive changed',
    );
    expect(fetcher.requests.map((r) => r.url)).toEqual([TX_26P.shape]);
  });

  it('a state outside the rollout does not', async () => {
    const { layer, compared, requests } = await run(['MT']);
    expect(layer).toBeNull();
    expect(compared).toEqual([]);
    expect(requests).toEqual([]);
  });

  it('a state without VEST keeps its districts and has no VEST counters', async () => {
    const vtd = await vtdZipBytes();
    const baf = await bafZipBytes();
    const listing =
      '<html><body><a href="tl_2020_46_vtd20.zip">tl_2020_46_vtd20.zip</a></body></html>';
    const { ctx, bucket } = scriptedRun((url) => {
      if (url === VTD_ROOT) return { kind: 'body', contentType: 'text/html', body: listing };
      if (url === `${VTD_ROOT}tl_2020_46_vtd20.zip`) {
        return { kind: 'body', contentType: 'application/zip', body: vtd };
      }
      if (url === `${BAF_ROOT}BlockAssign_ST46_SD.zip`) {
        return { kind: 'body', contentType: 'application/zip', body: baf };
      }
      return undefined;
    });
    await bucket.putBytes(BLOCKS_KEY, encodeNdjsonGz([...FIXTURE_BLOCKS]), 'application/gzip');
    const layer = await votingDistrictLayer(
      ctx,
      'SD',
      {
        rollout: new Set(['SD']),
        stateFips: '46',
        mask: MASK,
        blocksKey: BLOCKS_KEY,
        plFileUrl: PL_URL,
      },
      { compare: () => Promise.resolve({ status: 'no_vest', reason: 'missing:SD' }) },
    );
    expect(layer?.districts).toHaveLength(3);
    expect(layer?.counters).toEqual({
      'vtd:actual': 3,
      'vtd:pseudo': 1,
      'vtd:counties_all_actual': 1,
      'vtd:invalid_code_features': 0,
      'vtd:invalid_code_blocks': 0,
      'vtd:counties_with_invalid_codes': 0,
    });
    expect(layer?.used).toEqual([
      ['tiger-vtd20', '2020'],
      ['tiger-baf2020', '2020'],
    ]);
  });

  it('bodyRecorder records both requested and final URLs so listed home pages are cached without a second request', async () => {
    const sha = 'a'.repeat(64);
    const cacheKey = bucketKeys.rawCache(sha, 'html');
    let fetches = 0;
    const recorded = bodyRecorder({
      fetch: () => {
        fetches += 1;
        return Promise.resolve({
          kind: 'ok',
          finalUrl: 'https://www.listedtown.example.gov/home?ref=1',
          status: 200,
          contentType: 'text/html; charset=utf-8',
          etag: '"v1"',
          lastModified: null,
          sha256: sha,
          bytes: 120,
          cacheKey,
        });
      },
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    });

    await recorded.fetcher.fetch({ url: 'https://listedtown.example.gov/', class: 'crawl' });
    expect(fetches).toBe(1);
    expect(recorded.body('https://listedtown.example.gov/')?.sha256).toBe(sha);
    expect(recorded.body('https://www.listedtown.example.gov/home')?.cacheKey).toBe(cacheKey);
    expect(recorded.body('https://www.listedtown.example.gov/home?ref=1')?.status).toBe(200);
  });
});

describe('added non-Census units emission in s01-base', () => {
  const register = timezoneRegister([
    {
      state: 'ME',
      default: 'America/New_York',
      county_overrides: [],
      source_url: 'https://www.ecfr.gov/current/title-49/part-71',
      quote: 'Maine is in the Eastern time zone.',
      citation: '49 CFR 71.4',
    },
    {
      state: 'SD',
      default: 'America/Chicago',
      county_overrides: [{ county_geoid: '46103', zone: 'America/Denver' }],
      source_url: 'https://www.ecfr.gov/current/title-49/part-71',
      quote: 'South Dakota spans Central and Mountain time zones.',
      citation: '49 CFR 71.6',
    },
  ]);

  const meUnit = {
    key: 'bia-tribe:252',
    name: 'Passamaquoddy Tribe - Indian Township',
    kind: 'special_district' as const,
    state: 'ME',
    parent: 'bia-tribe:251',
    source_url:
      'https://services1.arcgis.com/UxqqIfhng71wUT9x/arcgis/rest/services/TribalLeadership_Directory/FeatureServer/0',
    class: 'tribal-affiliate',
  };
  const sdUnit = {
    key: 'coop-ein:123456789',
    name: 'Example Rural Telephone Cooperative',
    kind: 'coop' as const,
    state: 'SD',
    parent: 'state:SD',
    source_url: 'https://www.irs.gov/pub/irs-soi/eo3.csv',
    class: 'telephone-coop',
  };
  const sampleUnits = [meUnit, sdUnit];

  it('emits a valid BJurisdiction with its own key, kind, parent, and provenance', () => {
    const meRow = addedUnitJurisdictionRow({
      unit: meUnit,
      register,
      checkedAt: CHECKED_AT,
    });
    expect(BJurisdictionSchema.parse(meRow)).toEqual(meRow);
    expect(meRow.source_key).toBe('bia-tribe:252');
    expect(meRow.kind).toBe('special_district');
    expect(meRow.state).toBe('ME');
    expect(meRow.census_id).toBeNull();
    expect(meRow.parent_key).toBe('bia-tribe:251');
    expect(meRow.timezone).toBe('America/New_York');
    expect(meRow.field_meta['name']?.source_url).toBe(meUnit.source_url);

    // Multi-timezone state leaves timezone null when county is not specified.
    const sdRows = emitAddedUnitJurisdictions({
      addedUnits: sampleUnits,
      state: 'SD',
      existingKeys: new Set(['state:SD']),
      register,
      checkedAt: CHECKED_AT,
    });
    expect(sdRows).toHaveLength(1);
    expect(sdRows[0]?.source_key).toBe('coop-ein:123456789');
    expect(sdRows[0]?.kind).toBe('coop');
    expect(sdRows[0]?.parent_key).toBe('state:SD');
    expect(sdRows[0]?.timezone).toBeNull();
  });

  it('refuses key collisions with existing jurisdictions', () => {
    expect(() =>
      emitAddedUnitJurisdictions({
        addedUnits: sampleUnits,
        state: 'ME',
        existingKeys: new Set(['state:ME', 'bia-tribe:252']),
        register,
        checkedAt: CHECKED_AT,
      }),
    ).toThrow(AddedUnitKeyCollisionError);
  });

  it('resolves missing Oregon voting districts from the state register and handles fetch failures safely', async () => {
    const payload = JSON.stringify([
      { district_name: 'Meadowbrook Sanitary District', district_type: 'Sanitary', county: 'Lane' },
      { district_name: 'Existing Valley Fire RFPD', district_type: 'Fire', county: 'Lane' },
      {
        district_name: 'Meadowbrook Sanitary District Zone 2',
        district_type: 'Sanitary',
        county: 'Lane',
      },
    ]);
    const run = scriptedRun(() => undefined, new Date(CHECKED_AT));
    const streamCtx = {
      log: run.ctx.log,
      fetcher: {
        ...run.ctx.fetcher,
        async stream(
          req: Parameters<typeof run.ctx.fetcher.stream>[0],
          consume: Parameters<typeof run.ctx.fetcher.stream>[1],
        ) {
          const bytes = Buffer.from(payload, 'utf8');
          await consume(Readable.from([bytes]), {
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: bytes.length,
          });
          return {
            kind: 'streamed' as const,
            bytes: bytes.length,
            finalUrl: req.url,
            status: 200,
            aborted: false,
          };
        },
      },
    };

    const added = await resolveOregonRegisterAddedUnits(
      streamCtx,
      ['Existing Valley Rural Fire Protection District'],
      new Set(['state:OR']),
    );
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      key: 'or-sos:meadowbrook-sanitary-district',
      name: 'Meadowbrook Sanitary District',
      kind: 'special_district',
      state: 'OR',
      parent: 'state:OR',
    });

    const emitted = emitAddedUnitJurisdictions({
      addedUnits: added,
      state: 'OR',
      existingKeys: new Set(['state:OR']),
      register,
      checkedAt: CHECKED_AT,
    });
    expect(emitted[0]?.source_key).toBe('or-sos:meadowbrook-sanitary-district');

    // Fetch failure returns [] safely without crashing base.
    const failingCtx = {
      log: run.ctx.log,
      fetcher: {
        ...run.ctx.fetcher,
        stream: () => Promise.reject(new Error('offline')),
      },
    };
    await expect(
      resolveOregonRegisterAddedUnits(failingCtx, [], new Set(['state:OR'])),
    ).resolves.toEqual([]);
  });

  it('returns only the official Sedgwick County precinct map for KS without loading 2020 VTDs for other counties', async () => {
    const ksEntry = {
      state: 'KS',
      state_fips: '20',
      dataset: 'ks-sedgwick-precincts',
      edition: '2026-12-18',
      map_year: 2026,
      format: 'arcgis_geojson' as const,
      url: 'https://services7.arcgis.com/McLat6HlPl45bNBv/arcgis/rest/services/Sedgwick_County_Voter_Districts/FeatureServer/6',
      source_url:
        'https://services7.arcgis.com/McLat6HlPl45bNBv/arcgis/rest/services/Sedgwick_County_Voter_Districts/FeatureServer/6',
      key_field: 'Precinct',
      county_field: 'Precinct',
      county_fips_mode: 'fixed' as const,
      label_field: 'Precinct',
      object_id_field: 'OBJECTID',
      expected_count: 1,
      expected_counties: 1,
      counties: ['20173'],
      replaces_2020_vtd: true,
      max_record_count: 2000,
      checked_on: '2026-12-27',
      notes: 'Synthetic Sedgwick County KS test layer',
    };
    const geojson = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { OBJECTID: 1, Precinct: 'DB346' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-97.35, 37.65],
                [-97.3, 37.65],
                [-97.3, 37.7],
                [-97.35, 37.7],
                [-97.35, 37.65],
              ],
            ],
          },
        },
      ],
    });
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url.startsWith(ksEntry.url)) {
        return { kind: 'body', contentType: 'application/geo+json', body: geojson };
      }
      return undefined;
    });
    const layer = await votingDistrictLayer(ctx, 'KS', {
      rollout: new Set(['KS']),
      stateFips: '20',
      mask: [
        [
          [
            [-102.05, 36.99],
            [-94.59, 36.99],
            [-94.59, 40.01],
            [-102.05, 40.01],
            [-102.05, 36.99],
          ],
        ],
      ],
      blocksKey: 'unused',
      plFileUrl: 'https://example.invalid/pl.zip',
      precinctMaps: [ksEntry],
    });
    expect(layer).not.toBeNull();
    expect(layer?.districts.map((d) => d.source_key)).toEqual(['precinct:KS:20173:DB346']);
    expect(layer?.districts.some((d) => d.source_key.startsWith('tiger:vtd:'))).toBe(false);
    // Must NEVER request the 2020 Census TIGER VTD archive for Kansas.
    expect(fetcher.requests.every((r) => r.url.startsWith(ksEntry.url))).toBe(true);
  });
});
