import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../lib/xlsx.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { CCD_LEA, CCD_LEA_HEADER, F33, F33_HEADER } from './nces-edge.ts';
import {
  SCHOOL_FINANCE_DATASET,
  SCHOOL_FINANCE_EDITION,
  SCHOOL_FINANCE_FILE,
  SCHOOL_FINANCE_HEADER,
  SCHOOL_FINANCE_SHEET,
} from './school-finance.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { isReadSource, loadSources } from '../lib/data-files.ts';
import { dataDir } from '../lib/paths.ts';
import { NO_FETCHER, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { loadTitleMap } from '../pay/data-files.ts';
import type { RegisterRecord } from '../pay/register.ts';
import { PAY_FILES, PayRegisterRowSchema } from '../pay/schema.ts';
import { makeS03Pay } from '../stages/s03-pay.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { ParsedListingRow } from './census-gus.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema, writeDatasetRows } from './dataset.ts';
import { PAY_REGISTER_ENTRIES } from './pay/index.ts';
import {
  CA_GCC_RAW_DATASET,
  CA_GCC_RAW_REGISTERS,
  CaGccRawHeaderError,
  CaGccRawUnavailableError,
  IA_SALARY_BOOK_ID,
  IA_SALARY_BOOK_URL,
  MN_MMB_PAYROLL_ID,
  SOURCE_IDS,
  SPECIAL_DISTRICT_BOARD_TYPES,
  STATE_PAYROLL_ENTRIES,
  activityOfficeTypes,
  caGccRawRegister,
  iaStateSalaryBookRegister,
  mnAnnualRateCents,
  mnMmbPayrollRegister,
  mnMmbPayrollUrl,
  newestRawEdition,
  parseIaBaseSalaryAnnualCents,
  parseIaSalaryBookBytes,
  parseMnMmbPayrollWorkbook,
  rawExportRecords,
  registersOf,
  storedRawYears,
} from './state-payrolls.ts';

const NOW = new Date('2026-12-14T07:29:00.000Z');
const PAGE = 'https://publicpay.ca.gov/Reports/RawExport.aspx';
const NO_UNITS = { byPid6: new Map(), byName: new Map(), counties: new Map() } as const;

function cityRegister() {
  const spec = CA_GCC_RAW_REGISTERS.find((row) => row.kind === 'city');
  if (spec === undefined) throw new Error('no city register');
  return caGccRawRegister(spec);
}

/** The raw export's header as the 2025 files write it, with one extra fixture name column. */
const HEADER = [
  'Year',
  'EmployerType',
  'EmployerName',
  'DepartmentOrSubdivision',
  'Position',
  'ElectedOfficial',
  'Judicial',
  'OtherPositions',
  'MinPositionSalary',
  'MaxPositionSalary',
  'ReportedBaseWage',
  'RegularPay',
  'OvertimePay',
  'LumpSumPay',
  'OtherPay',
  'TotalWages',
  'DefinedBenefitPlanContribution',
  'EmployeesRetirementCostCovered',
  'DeferredCompensationPlan',
  'HealthDentalVision',
  'TotalRetirementAndHealthContribution',
  'PensionFormula',
  'EmployerURL',
  'EmployerPopulation',
  'LastUpdatedDate',
  'EmployerCounty',
  'SpecialDistrictActivities',
  'IncludesUnfundedLiability',
  'SpecialDistrictType',
  'EmployeeName',
] as const;
type Column = (typeof HEADER)[number];

const FIXTURE_NAME = 'Fixture Person Name';
const FIXTURE_DEPARTMENT = 'Fixture Department Of Records';

type Row = {
  readonly type: string;
  readonly employer: string;
  readonly position: string;
  readonly elected?: boolean;
  readonly min?: string;
  readonly max?: string;
  readonly wages?: string;
  readonly health?: string;
  readonly pension?: string;
  readonly activities?: string;
};

function csvCell(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

/** A raw export CSV of `year` holding `rows`, every row in the fixture county. */
function exportCsv(year: number, rows: readonly Row[], header: readonly string[] = HEADER): string {
  const lines = [header.map(csvCell).join(',')];
  for (const row of rows) {
    const cells: Partial<Record<Column, string>> = {
      Year: String(year),
      EmployerType: row.type,
      EmployerName: row.employer,
      DepartmentOrSubdivision: FIXTURE_DEPARTMENT,
      Position: row.position,
      ElectedOfficial: row.elected === false ? 'False' : 'True',
      Judicial: 'False',
      MinPositionSalary: row.min ?? '',
      MaxPositionSalary: row.max ?? '',
      TotalWages: row.wages ?? '0',
      DefinedBenefitPlanContribution: row.pension ?? '',
      HealthDentalVision: row.health ?? '',
      EmployerCounty: 'Fixture',
      SpecialDistrictActivities: row.activities ?? '',
      EmployeeName: FIXTURE_NAME,
    };
    lines.push(header.map((name) => csvCell(cells[name as Column] ?? '')).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

const COUNCIL: Row = {
  type: 'City',
  employer: 'Fixtureville',
  position: 'Council Member',
  min: '7200',
  max: '7200',
  wages: '7200',
};
const FIRE_DIRECTOR: Row = {
  type: 'Special District',
  employer: 'Fixture Fire Protection District',
  position: 'Director',
  min: '1200',
  max: '1200',
  wages: '1200',
  activities: 'Fire Protection',
};

/** The 2025 file: every kind the reader reads, and the rows it passes over. */
const ROWS_2025: readonly Row[] = [
  COUNCIL,
  COUNCIL,
  COUNCIL,
  { type: 'City', employer: 'Fixtureville', position: 'Mayor', wages: '12000' },
  { type: 'City', employer: 'Fixtureville', position: 'Vice Mayor', wages: '7200' },
  {
    type: 'City',
    employer: 'Fixtureville',
    position: 'City Manager',
    elected: false,
    wages: '250000',
  },
  {
    type: 'County',
    employer: 'Fixture',
    position: 'Board Of Supervisors',
    min: '90000',
    max: '90000',
    wages: '90000',
    health: '18000',
    pension: '9000',
  },
  {
    type: 'County',
    employer: 'Fixture',
    position: 'Board Of Supervisors',
    min: '90000',
    max: '90000',
    wages: '90000',
    health: '18000',
    pension: '9000',
  },
  {
    type: 'County',
    employer: 'Fixture',
    position: 'Sheriff-Coroner',
    min: '150000',
    max: '150000',
  },
  {
    type: 'Special District',
    employer: 'Fixture Water District',
    position: 'Director',
    activities: 'Water Enterprise|Sewer Enterprise',
  },
  {
    type: 'Special District',
    employer: 'Fixture Water District',
    position: 'Director',
    activities: 'Water Enterprise|Sewer Enterprise',
  },
  FIRE_DIRECTOR,
  FIRE_DIRECTOR,
  {
    type: 'Special District',
    employer: 'Fixture Community Services District',
    position: 'Board Member',
    min: '600',
    max: '600',
    activities: 'Fire Protection|Recreation and Park',
  },
  {
    type: 'K-12 Education',
    employer: 'Fixture Unified',
    position: 'Board Member',
    min: '4800',
    max: '4800',
  },
  {
    type: 'K-12 Education',
    employer: 'Fixture Unified',
    position: 'Board Member',
    min: '4800',
    max: '4800',
  },
  {
    type: 'State Department',
    employer: 'Fixture Agency',
    position: 'Director',
    min: '1',
    max: '1',
  },
];

/** The 2024 file: the mayor's amount paid, which makes the single 2025 row a stated pay. */
const ROWS_2024: readonly Row[] = [
  { type: 'City', employer: 'Fixtureville', position: 'Mayor', wages: '12000' },
];

/** Stores `files` as one seeded edition of the raw export dataset. */
async function seed(
  bucket: DataBucket,
  edition: string,
  files: readonly { readonly name: string; readonly body: string }[],
): Promise<void> {
  const entries = [];
  for (const file of files) {
    const bytes = new TextEncoder().encode(file.body);
    await bucket.putBytes(
      bucketKeys.dataset(CA_GCC_RAW_DATASET, edition, file.name),
      bytes,
      'text/csv',
    );
    entries.push({
      name: file.name,
      url: PAGE,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.byteLength,
      etag: null,
      last_modified: null,
    });
  }
  await bucket.putJson(
    bucketKeys.dataset(CA_GCC_RAW_DATASET, edition, EDITION_RECORD_FILE),
    {
      dataset: CA_GCC_RAW_DATASET,
      edition,
      downloaded_on: '2026-12-14',
      source_url: PAGE,
      seeded: true,
      files: entries,
    },
    EditionRecordSchema,
  );
}

function context(bucket: DataBucket): RunContext {
  return fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW, runId: 'state-payrolls' });
}

async function collect(records: AsyncIterable<RegisterRecord>): Promise<RegisterRecord[]> {
  const out: RegisterRecord[] = [];
  for await (const record of records) out.push(record);
  return out;
}

function unit(
  pid6: string,
  tab: ParsedListingRow['tab'],
  unitType: string | null,
  name: string,
): ParsedListingRow {
  return {
    tab,
    pid6,
    unit_name: name,
    unit_type: unitType,
    title: null,
    city: null,
    state: 'CA',
    zip: null,
    web_address: null,
    political_code_description: null,
    population: null,
    population_source_year: null,
    fips_state: '06',
    fips_county: '901',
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

/** The fixture units of the listing: one of each kind the files name. */
const UNITS: readonly ParsedListingRow[] = [
  unit('900001', 'General Purpose', '1 - COUNTY', 'FIXTURE COUNTY'),
  unit('900002', 'General Purpose', '2 - MUNICIPAL', 'CITY OF FIXTUREVILLE'),
  unit('900003', 'Special District', '4 - SPECIAL DISTRICT', 'FIXTURE WATER DISTRICT'),
  unit('900004', 'Special District', '4 - SPECIAL DISTRICT', 'FIXTURE FIRE PROTECTION DISTRICT'),
  unit('900005', 'Special District', '4 - SPECIAL DISTRICT', 'FIXTURE COMMUNITY SERVICES DISTRICT'),
  unit('900006', 'School District', '5 - SCHOOL DISTRICT', 'FIXTURE UNIFIED'),
];

/** A base load of CA naming a listing edition that holds the fixture units. */
async function seedListing(ctx: RunContext, district = false): Promise<void> {
  const base: StageModule = {
    id: 's01-base',
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve(['CA']),
    run: (): Promise<StageResult> =>
      Promise.resolve({
        files: [],
        checks: [],
        datasets: {
          ...(district
            ? Object.fromEntries(
                [
                  ['school-finance', '2024'],
                  ['nces-f33', '2023'],
                  ['nces-ccd-lea', '2024-25'],
                ].map(([name, edition]) => [
                  name,
                  {
                    edition,
                    downloaded_on: '2026-11-01',
                    source_url: 'https://example.test/district.zip',
                  },
                ]),
              )
            : {}),
          'census-gus': {
            edition: '2026',
            downloaded_on: '2026-11-01',
            source_url: 'https://example.test/listing.zip',
          },
        },
      }),
  };
  expect((await runStage(base, ctx, ['CA'], { dryRun: false })).exitCode).toBe(0);
  await writeDatasetRows(
    ctx,
    { dataset: 'census-gus', edition: '2026', file: 'parsed.ndjson.gz' },
    UNITS,
  );
}

/** Runs the pay stage for CA over the module's registers and gives its counters and rows. */
async function runPay(bucket: DataBucket, district = false) {
  const ctx = context(bucket);
  await seedListing(ctx, district);
  const module = makeS03Pay({
    registers: STATE_PAYROLL_ENTRIES,
    statutesDir: join(dataDir(), 'pay', 'no-statutes'),
    dataDir: dataDir(),
    sources: () =>
      Promise.resolve([
        { id: CA_GCC_RAW_DATASET, forbidden: false, adapter: undefined, link_only: undefined },
      ]),
  });
  const editions = await module.fetchRegisters(ctx);
  expect((await runStage(module, ctx, ['CA'], { dryRun: false })).exitCode).toBe(0);
  const rows =
    (await loadStageRows(ctx, 's03-pay', 'CA', PAY_FILES.register, PayRegisterRowSchema)) ?? [];
  return { editions, counts: module.countsOf('CA') ?? {}, rows };
}

describe('activityOfficeTypes', () => {
  it("gives each activity's board office type, and the other type to a multi-purpose district", () => {
    expect(activityOfficeTypes('Water Enterprise')).toEqual(['water-district-board']);
    expect(activityOfficeTypes('Fire Protection')).toEqual(['fire-district-board']);
    expect(activityOfficeTypes('Hospital Enterprise')).toEqual(['hospital-district-board']);
    expect(activityOfficeTypes('Transit Operators')).toEqual(['transit-board']);
    expect(activityOfficeTypes('Electric Enterprise')).toEqual(['public-power-board']);
    expect(activityOfficeTypes('Resource Conservation')).toEqual(['soil-water-conservation-board']);
    expect(activityOfficeTypes('Cemetery')).toEqual(['special-district-other']);
    expect(activityOfficeTypes('')).toEqual(['special-district-other']);
    expect(activityOfficeTypes('Water Enterprise|Sewer Enterprise')).toEqual([
      'special-district-other',
      'water-district-board',
    ]);
    expect(activityOfficeTypes('Ambulance Service|Fire Protection')).toEqual([
      'fire-district-board',
      'special-district-other',
    ]);
  });

  it('a record goes to the registers of its kind, and a district to those of its activities', () => {
    expect(registersOf('city', '')).toEqual(['ca-gcc-raw-export-city']);
    expect(registersOf('county', 'Fire Protection')).toEqual(['ca-gcc-raw-export-county']);
    expect(registersOf('special_district', 'Fire Protection')).toEqual(['ca-gcc-raw-export-fire']);
    expect(registersOf('special_district', 'Fire Protection|Recreation and Park')).toEqual([
      'ca-gcc-raw-export-fire',
      'ca-gcc-raw-export-special-other',
    ]);
    expect(registersOf('township', '')).toEqual([]);
  });
});

describe('the raw export reader', () => {
  it('keeps only the elected rows of cities, counties, districts and schools', async () => {
    const out = [];
    for await (const entry of rawExportRecords(Readable.from([exportCsv(2025, ROWS_2025)]), {
      zipped: false,
      year: 2025,
      sourceUrl: PAGE,
    })) {
      out.push(entry);
    }
    // The appointed city manager and the state department row are passed over.
    expect(out.map((entry) => entry.record.position)).not.toContain('City Manager');
    expect(out).toHaveLength(ROWS_2025.length - 2);
    const sheriff = out.find((entry) => entry.record.position === 'Sheriff-Coroner');
    expect(sheriff?.registers).toEqual(['ca-gcc-raw-export-county']);
    expect(sheriff?.record.rate).toEqual({
      kind: 'salary',
      amount_cents: 15_000_000,
      period: 'year',
    });
    // A position that states no amount paid states no pay: 0 reads as unknown.
    const water = out.find((entry) => entry.registers.includes('ca-gcc-raw-export-water'));
    expect(water?.record.paid_cents).toBeNull();
    expect(water?.record.rate).toBeNull();
  });

  it('never reads a name, an employee id or a department into a record (D-084)', async () => {
    const records = [];
    for await (const entry of rawExportRecords(Readable.from([exportCsv(2025, ROWS_2025)]), {
      zipped: false,
      year: 2025,
      sourceUrl: PAGE,
    })) {
      records.push(entry.record);
    }
    expect(records.length).toBeGreaterThan(0);
    for (const record of records) {
      expect(Object.keys(record).sort()).toEqual(
        [
          'annual_observed',
          'health_cents',
          'paid_cents',
          'position',
          'rate',
          'retirement_cents',
          'source_url',
          'unit',
          'year',
        ].sort(),
      );
      expect(Object.keys(record.unit).sort()).toEqual(['county', 'kind', 'name']);
    }
    const text = JSON.stringify(records);
    expect(text).not.toContain(FIXTURE_NAME);
    expect(text).not.toContain(FIXTURE_DEPARTMENT);
  });

  it('refuses a file whose header has no ElectedOfficial column', async () => {
    const header = HEADER.filter((name) => name !== 'ElectedOfficial');
    const read = async () => {
      for await (const entry of rawExportRecords(
        Readable.from([exportCsv(2025, [COUNCIL], header)]),
        { zipped: false, year: 2025, sourceUrl: PAGE },
      )) {
        expect(entry).toBeUndefined();
      }
    };
    await expect(read()).rejects.toBeInstanceOf(CaGccRawHeaderError);
  });

  it('reads every stored year from 2018 to the one before the current year (D-1024)', async () => {
    const bucket = createMemoryBucket();
    for (const year of ['2017', '2018', '2022', '2023', '2024', '2025', '2026']) {
      await seed(bucket, year, [
        { name: `ca-gcc-cities-${year}.csv`, body: exportCsv(Number(year), []) },
      ]);
    }
    const ctx = context(bucket);
    expect(await storedRawYears(ctx)).toEqual([2025, 2024, 2023, 2022, 2018]);
    expect((await newestRawEdition(ctx))?.edition).toBe('2025');
  });
});

describe('the raw export registers', () => {
  it('are wired into the pay registers, each governed by the dataset row', () => {
    const ids = CA_GCC_RAW_REGISTERS.map((spec) => spec.id);
    expect(ids).toHaveLength(3 + SPECIAL_DISTRICT_BOARD_TYPES.length);
    for (const id of ids) {
      const entry = PAY_REGISTER_ENTRIES.find((row) => row.register.id === id);
      expect(entry?.sourceIds, id).toEqual([CA_GCC_RAW_DATASET]);
      expect(entry?.register.states, id).toEqual(['CA']);
    }
    expect(SOURCE_IDS).toEqual([CA_GCC_RAW_DATASET, IA_SALARY_BOOK_ID, MN_MMB_PAYROLL_ID]);
  });

  it('the dataset row is a read, hand-seeded dataset with its terms', async () => {
    const row = (await loadSources()).find((entry) => entry.id === CA_GCC_RAW_DATASET);
    expect(row?.kind).toBe('dataset');
    expect(row !== undefined && isReadSource(row)).toBe(true);
    expect(row?.mode).toBe('manual');
    expect(row?.schedule !== undefined && 'by_hand' in row.schedule).toBe(true);
    expect(row?.terms_read_on).not.toBeNull();
  });

  it("each register's title map holds elected positions only, a district's under its own type", async () => {
    for (const spec of CA_GCC_RAW_REGISTERS) {
      const rows = await caGccRawRegister(spec).titleMap();
      expect(rows.length, spec.id).toBeGreaterThan(0);
      if (spec.officeType !== null) {
        expect(new Set(rows.map((row) => row.office_type_id)), spec.id).toEqual(
          new Set([spec.officeType]),
        );
      }
      for (const row of rows) {
        expect(row.position, spec.id).not.toMatch(/^(vice mayor|mayor pro tem|city manager)$/i);
      }
    }
    // The file under each map's name is the register's own.
    for (const name of new Set(CA_GCC_RAW_REGISTERS.map((spec) => spec.titleMap))) {
      expect((await loadTitleMap(name))?.register).toBe(name);
    }
  });

  it('preserves a newer matched annual observation even when no one rate is supported', async () => {
    const bucket = createMemoryBucket();
    await seed(bucket, '2024', [
      { name: 'ca-gcc-cities-2024.csv', body: exportCsv(2024, [COUNCIL, COUNCIL]) },
    ]);
    const changed = { ...COUNCIL, min: '7500', max: '7500' };
    await seed(bucket, '2025', [
      { name: 'ca-gcc-cities-2025.csv', body: exportCsv(2025, [COUNCIL, changed]) },
    ]);
    const { rows, counts } = await runPay(bucket);
    expect(rows.map((r) => [r.year, r.pay?.amount_cents ?? null])).toEqual([
      [2024, 720000],
      [2025, null],
    ]);
    expect(counts['register_no_current_rate:ca-gcc-raw-export-city']).toBe(1);
    expect(rows[1]?.quote).toContain('2025: no single annual pay rate established');
    expect(rows[1]?.benefits).toBeNull();
  });

  it('joins the seeded files to the units and groups one pay per unit and office', async () => {
    const bucket = createMemoryBucket();
    await seed(bucket, '2025', [{ name: 'ca-gcc-all-2025.csv', body: exportCsv(2025, ROWS_2025) }]);
    await seed(bucket, '2024', [
      { name: 'ca-gcc-cities-2024.csv', body: exportCsv(2024, ROWS_2024) },
    ]);
    const { editions, counts, rows } = await runPay(bucket);
    expect(editions['ca-gcc-raw-export-city']?.edition).toBe('2025');
    const view = rows.map((row) => [
      row.register,
      row.year,
      row.jurisdiction_key,
      row.office_type_id,
      row.rows_reported,
      row.pay,
      row.benefits,
    ]);
    expect(view).toEqual([
      [
        'ca-gcc-raw-export-city',
        2025,
        'census:900002',
        'city-council',
        3,
        { kind: 'salary', amount_cents: 720_000, period: 'year' },
        null,
      ],
      [
        'ca-gcc-raw-export-city',
        2025,
        'census:900002',
        'mayor',
        1,
        { kind: 'salary', amount_cents: 1_200_000, period: 'year' },
        null,
      ],
      [
        'ca-gcc-raw-export-county',
        2025,
        'census:900001',
        'county-commission',
        2,
        { kind: 'salary', amount_cents: 9_000_000, period: 'year' },
        { health: true, retirement: true },
      ],
      [
        'ca-gcc-raw-export-county',
        2025,
        'census:900001',
        'sheriff',
        1,
        { kind: 'salary', amount_cents: 15_000_000, period: 'year' },
        null,
      ],
      [
        'ca-gcc-raw-export-fire',
        2025,
        'census:900004',
        'fire-district-board',
        2,
        { kind: 'salary', amount_cents: 120_000, period: 'year' },
        null,
      ],
      [
        'ca-gcc-raw-export-fire',
        2025,
        'census:900005',
        'fire-district-board',
        1,
        { kind: 'salary', amount_cents: 60_000, period: 'year' },
        null,
      ],
      [
        'ca-gcc-raw-export-school',
        2025,
        'census:900006',
        'school-board',
        2,
        { kind: 'salary', amount_cents: 480_000, period: 'year' },
        null,
      ],
      [
        'ca-gcc-raw-export-special-other',
        2025,
        'census:900005',
        'special-district-other',
        1,
        { kind: 'salary', amount_cents: 60_000, period: 'year' },
        null,
      ],
    ]);
    // The vice mayor is not mapped; the water district's directors state no pay, so give no row.
    expect(counts['positions_unmapped:ca-gcc-raw-export-city']).toBe(1);
    expect(counts['register_rows:ca-gcc-raw-export-water']).toBe(0);
    expect(counts['register_failed:ca-gcc-raw-export-water']).toBe(0);
    expect(counts['units_unmatched:ca-gcc-raw-export-county']).toBe(0);
    for (const row of rows) {
      expect(row.source_url).toBe(PAGE);
      expect(row.checked_at).toBe(NOW.toISOString());
    }
  });

  it('compares the exact CCD district name and keeps the position rate, never the payroll total', async () => {
    const bucket = createMemoryBucket();
    const fixture = {
      type: 'K-12 Education',
      employer: 'Fixture Regional Unified',
      position: 'Board Member',
      wages: '8900',
    };
    for (const year of [2024, 2025]) {
      const member = year === 2025 ? { ...fixture, min: '2400', max: '2400' } : fixture;
      await seed(bucket, String(year), [
        {
          name: 'k12.csv',
          body: exportCsv(year, [
            member,
            member,
            { ...member, elected: false, min: '1', max: '1' },
          ]),
        },
      ]);
    }
    const fields = (header: readonly string[], record: Record<string, string>) =>
      header.map((name) => record[name] ?? '');
    const put = async (
      file: typeof F33 | typeof CCD_LEA,
      header: readonly string[],
      cells: Record<string, string>,
      sep: string,
    ) => {
      const csv = [header, fields(header, cells)].map((row) => row.join(sep)).join('\n') + '\n';
      await bucket.putBytes(
        bucketKeys.dataset(file.dataset, file.edition, file.file),
        storedZip([{ name: file.entry, data: Buffer.from(csv) }]),
        'application/zip',
      );
    };
    const ids = { LEAID: '0699901', FIPST: '06' };
    await put(
      F33,
      F33_HEADER,
      { ...ids, PID6: '900006', YEAR: '23', UNIT_TYPE: '5', V33: '25' },
      '\t',
    );
    await put(
      CCD_LEA,
      CCD_LEA_HEADER,
      {
        ...ids,
        LEA_NAME: fixture.employer,
        LEA_TYPE: '1',
        CHARTER_LEA: 'NOTCHR',
        UPDATED_STATUS: '1',
      },
      ',',
    );
    const finance = fields(SCHOOL_FINANCE_HEADER, {
      PID6: '900006',
      NCESID: ids.LEAID,
      YRDATA: '2024',
    });
    const financeKey = bucketKeys.dataset(
      SCHOOL_FINANCE_DATASET,
      SCHOOL_FINANCE_EDITION,
      SCHOOL_FINANCE_FILE,
    );
    const financeFile = async (rows: string[][]) =>
      bucket.putBytes(
        financeKey,
        await writeXlsx([{ name: SCHOOL_FINANCE_SHEET, rows: [SCHOOL_FINANCE_HEADER, ...rows] }]),
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
    await financeFile([finance]);
    const result = await runPay(bucket, true);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      year: 2025,
      jurisdiction_key: 'census:900006',
      source_url: PAGE,
      pay: { amount_cents: 240000, period: 'year' },
      rows_reported: 2,
      quote: expect.stringContaining('NCES CCD 2024-25 LEAID 0699901'),
    });
    expect(result.counts['school_name_records:ca-gcc-raw-export-school']).toBe(4);
    expect(JSON.stringify(result.rows)).not.toContain(FIXTURE_NAME);
    await financeFile([finance, finance]);
    const failed = await runPay(bucket, true);
    expect(failed.counts['register_failed:ca-gcc-raw-export-school']).toBe(1);
    expect(failed.rows).toEqual(result.rows);
    const missing = await runPay(bucket);
    expect(missing.rows).toEqual(result.rows);
    await financeFile([finance]);
    await seed(bucket, '2025', [
      {
        name: 'k12.csv',
        body: exportCsv(2025, [{ ...fixture, min: '2400', max: '2400' }, fixture]),
      },
    ]);
    const changed = await runPay(bucket, true);
    expect(changed.counts['pay_varies:ca-gcc-raw-export-school']).toBe(1);
    expect(changed.counts['register_preserved_on_zero:ca-gcc-raw-export-school']).toBe(1);
    expect(changed.counts['matched_units:ca-gcc-raw-export-school']).toBe(0);
    expect(changed.rows).toEqual(result.rows);
    await seed(bucket, '2025', [{ name: 'k12.csv', body: exportCsv(2024, [fixture]) }]);
    expect((await runPay(bucket, true)).counts['register_failed:ca-gcc-raw-export-school']).toBe(1);
  });

  it('with nothing seeded fetches nothing and keeps each register failed, with no rows', async () => {
    const { editions, counts, rows } = await runPay(createMemoryBucket());
    for (const spec of CA_GCC_RAW_REGISTERS) {
      expect(editions[spec.id], spec.id).toBeNull();
      expect(counts[`register_failed:${spec.id}`], spec.id).toBe(1);
    }
    expect(rows).toEqual([]);
    await expect(
      collect(
        cityRegister().rows(context(createMemoryBucket()), 'CA', { state: 'CA', ...NO_UNITS }),
      ),
    ).rejects.toBeInstanceOf(CaGccRawUnavailableError);
  });

  it('gives no record for another state', async () => {
    const bucket = createMemoryBucket();
    await seed(bucket, '2025', [{ name: 'ca-gcc-all-2025.csv', body: exportCsv(2025, ROWS_2025) }]);
    const records = await collect(
      cityRegister().rows(context(bucket), 'NV', { state: 'NV', ...NO_UNITS }),
    );
    expect(records).toEqual([]);
  });

  it('fetches and parses Iowa State Salary Book zipped NDJSON for elected officers and judges without PII', async () => {
    expect(parseIaBaseSalaryAnnualCents('$130,000.00 YR')).toBe(13_000_000);
    expect(parseIaBaseSalaryAnnualCents('$21.87 HR')).toBeNull();

    const ndjson = [
      JSON.stringify({
        fiscal_year: '2025',
        department_name: 'GOVERNOR',
        employee_name: 'Synthetic Old',
        employee_position: 'GOVERNOR',
        employee_base_salary: '$125,000.00 YR',
        employee_salary: 125000,
      }),
      JSON.stringify({
        fiscal_year: '2026',
        department_name: 'GOVERNOR',
        employee_name: 'Synthetic Governor',
        employee_position: 'GOVERNOR',
        employee_base_salary: '$130,000.00 YR',
        employee_salary: 130000,
      }),
      JSON.stringify({
        fiscal_year: '2026',
        department_name: 'JUDICIAL',
        employee_name: 'Synthetic Justice',
        employee_position: 'SUPREME COURT JUSTICE',
        employee_base_salary: '$201,500.00 YR',
        employee_salary: 201500,
      }),
      JSON.stringify({
        fiscal_year: '2026',
        department_name: 'ADMINISTRATIVE SERVICES',
        employee_name: 'Synthetic Staff',
        employee_position: 'CUSTODIAL ASSISTANT',
        employee_base_salary: '$21.87 HR',
        employee_salary: 44000,
      }),
    ].join('\n');

    const zipped = storedZip([
      { name: 'state_of_iowa_salary_book_1001_rows.json', data: Buffer.from(ndjson) },
    ]);
    const parsed = await parseIaSalaryBookBytes(zipped);
    expect(parsed?.year).toBe(2026);
    expect(parsed?.rows).toHaveLength(2);

    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [IA_SALARY_BOOK_URL]: { body: zipped, contentType: 'application/zip' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-02T12:00:00.000Z') });
    const edition = await iaStateSalaryBookRegister.fetch(ctx);
    expect(edition).toEqual({
      edition: 'FY2026',
      downloaded_on: '2027-01-02',
      source_url: IA_SALARY_BOOK_URL,
    });

    const records = await collect(
      iaStateSalaryBookRegister.rows(ctx, 'IA', { state: 'IA', ...NO_UNITS }),
    );
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      year: 2026,
      unit: { state: 'IA' },
      position: 'Governor',
      rate: { kind: 'salary', amount_cents: 13_000_000, period: 'year' },
      paid_cents: 13_000_000,
    });
    expect(JSON.stringify(records)).not.toMatch(/Synthetic/);
    expect(STATE_PAYROLL_ENTRIES.some((e) => e.register.id === IA_SALARY_BOOK_ID)).toBe(true);
  });

  it('fetches and parses Minnesota MMB TransparencyMN payroll XLSX for constitutional officers and judges without PII', async () => {
    expect(mnAnnualRateCents('83.7', 'H')).toBe(17_476_560);
    expect(mnAnnualRateCents('9093.42', 'B')).toBe(23_642_892);

    const xlsx = await writeXlsx([
      {
        name: 'FY26 HR INFO',
        rows: [
          [
            'TEMPORARY_ID',
            'EMPLOYEE_NAME',
            'AGENCY_NAME',
            'JOB_TITLE',
            'COMPENSATION_RATE',
            'COMP_FREQUENCY_CODE',
            'ACTIVE_ON_JUNE_30_2026',
          ],
          ['1001', 'Synthetic Gov', 'Governors Office', 'Governor', '83.7', 'H', 'YES'],
          [
            '1002',
            'Synthetic Judge',
            'Supreme Court',
            'Jud SC Chief Justice',
            '9093.42',
            'B',
            'YES',
          ],
          [
            '1003',
            'Synthetic Retired',
            'Trial Courts',
            'Jud District Court Judge',
            '7312.19',
            'B',
            'NO',
          ],
          [
            '1004',
            'Synthetic Analyst',
            'Commerce Dept',
            'Pub Util Rates Analyst 4',
            '45.00',
            'H',
            'YES',
          ],
        ],
      },
      {
        name: 'FY26 EARNINGS',
        rows: [
          ['TEMPORARY_ID', 'REGULAR_WAGES', 'TOTAL_WAGES'],
          ['1001', '149573.00', '149573.00'],
          ['1002', '236428.92', '236428.92'],
        ],
      },
    ]);

    const parsed = await parseMnMmbPayrollWorkbook(xlsx, 2026);
    expect(parsed).toHaveLength(2);

    const bucket = createMemoryBucket();
    const url2026 = mnMmbPayrollUrl(2026);
    const fetcher = fakeFetcher(bucket, {
      [url2026]: {
        body: Buffer.from(xlsx),
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-02T12:00:00.000Z') });
    const edition = await mnMmbPayrollRegister.fetch(ctx);
    expect(edition).toEqual({
      edition: 'FY2026',
      downloaded_on: '2027-01-02',
      source_url: url2026,
    });

    const records = await collect(
      mnMmbPayrollRegister.rows(ctx, 'MN', { state: 'MN', ...NO_UNITS }),
    );
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      year: 2026,
      unit: { state: 'MN' },
      position: 'Governor',
      rate: { kind: 'salary', amount_cents: 17_476_560, period: 'year' },
      paid_cents: 14_957_300,
    });
    expect(records[1]).toMatchObject({
      year: 2026,
      unit: { state: 'MN' },
      position: 'Chief Justice of the Supreme Court',
      rate: { kind: 'salary', amount_cents: 23_642_892, period: 'year' },
      paid_cents: 23_642_892,
    });
    expect(JSON.stringify(records)).not.toMatch(/Synthetic/);
    expect(STATE_PAYROLL_ENTRIES.some((e) => e.register.id === MN_MMB_PAYROLL_ID)).toBe(true);
  });
});
